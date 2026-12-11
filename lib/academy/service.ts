import 'server-only'

import type { PrismaClient } from '@prisma/client'
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto'
import { unstable_cache } from 'next/cache'
import { z } from 'zod'
import { CrmError } from '@/lib/crm/service'
import { canManageWebsite } from '@/lib/website/management'
import {
  academyConfigSchema, defaultAcademyConfig, normalizeAcademyConfig, type AcademyConfig,
} from './config'
import { academyThemeColors, sanitizeThemeColors } from './theme'

/**
 * Lưu cấu hình academy tách namespace theo SiteProfile. Deployment academy
 * chọn profile bằng SITE_PROFILE_KEY nên khóa thực tế đi theo site đó; quản
 * trị từ hệ thống chính vẫn ghi đúng profile được chọn, không đụng WI300.
 */
export function academyKey(scope: string, env: Record<string, string | undefined> = process.env) {
  const base = `academy:appearance:v1:${encodeURIComponent(scope)}`
  return env.VERCEL_ENV === 'preview'
    ? `${base}:preview:${encodeURIComponent(env.VERCEL_GIT_COMMIT_REF || 'preview')}`
    : base
}

const stateSchema = z.object({
  revision: z.number().int().min(0),
  published: academyConfigSchema,
  draft: academyConfigSchema,
  previous: academyConfigSchema.nullable(),
}).strip()
export type AcademyState = {
  revision: number
  published: AcademyConfig
  draft: AcademyConfig
  previous: AcademyConfig | null
}

const encryptedSchema = z.object({
  version: z.literal(1), iv: z.string(), tag: z.string(), payload: z.string(),
}).strip()

function secretCandidates() {
  return [process.env.ACADEMY_APPEARANCE_SECRET, process.env.WI300_APPEARANCE_SECRET,
    process.env.AUTH_SECRET, process.env.NEXTAUTH_SECRET]
    .filter((secret): secret is string => !!secret && secret.length >= 16)
}
function derivedKey(secret: string) {
  return createHash('sha256').update(`academy-appearance-v1:${secret}`).digest()
}
function encryptionKey() {
  const [secret] = secretCandidates()
  if (!secret) throw new CrmError('Máy chủ chưa có khóa bảo vệ cấu hình giao diện.', 503)
  return derivedKey(secret)
}

function decode(value: unknown, key: string): AcademyState {
  const record = encryptedSchema.parse(value)
  let lastError: unknown
  for (const secret of secretCandidates()) {
    try {
      const decipher = createDecipheriv('aes-256-gcm', derivedKey(secret), Buffer.from(record.iv, 'base64'))
      decipher.setAAD(Buffer.from(key))
      decipher.setAuthTag(Buffer.from(record.tag, 'base64'))
      const json = Buffer.concat([
        decipher.update(Buffer.from(record.payload, 'base64')), decipher.final(),
      ]).toString('utf8')
      const parsed = stateSchema.parse(JSON.parse(json))
      return {
        revision: parsed.revision,
        published: normalizeAcademyConfig(parsed.published),
        draft: normalizeAcademyConfig(parsed.draft),
        previous: parsed.previous ? normalizeAcademyConfig(parsed.previous) : null,
      }
    } catch (error) { lastError = error }
  }
  throw lastError || new CrmError('Không đọc được cấu hình giao diện.', 503)
}

function encode(state: AcademyState, key: string) {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', encryptionKey(), iv)
  cipher.setAAD(Buffer.from(key))
  const payload = Buffer.concat([cipher.update(JSON.stringify(state), 'utf8'), cipher.final()])
  return {
    version: 1, iv: iv.toString('base64'),
    tag: cipher.getAuthTag().toString('base64'), payload: payload.toString('base64'),
  }
}

const emptyState = (): AcademyState => ({
  revision: 0,
  published: structuredClone(defaultAcademyConfig),
  draft: structuredClone(defaultAcademyConfig),
  previous: null,
})

export async function readAcademyState(db: PrismaClient, scope: string): Promise<AcademyState> {
  const key = academyKey(scope)
  const row = await db.systemConfig.findUnique({ where: { key }, select: { value: true } })
  if (row) return decode(row.value, key)
  if (key.includes(':preview:')) {
    const liveKey = key.split(':preview:')[0]
    const live = await db.systemConfig.findUnique({ where: { key: liveKey }, select: { value: true } })
    if (live) {
      const { published } = decode(live.value, liveKey)
      return { revision: 0, published, draft: structuredClone(published), previous: null }
    }
  }
  return emptyState()
}

const readPublishedCached = unstable_cache(
  async (scope: string) => {
    const { default: prisma } = await import('@/lib/prisma')
    return (await readAcademyState(prisma, scope)).published
  },
  ['academy-published-config-v1'],
  { revalidate: 300, tags: ['academy-config'] },
)

/** Cấu hình đã xuất bản cho trang công khai; lỗi đọc thì dùng mặc định. */
export async function readPublishedAcademyConfig(scope: string): Promise<AcademyConfig> {
  try {
    return normalizeAcademyConfig(await readPublishedCached(scope))
  } catch (error) {
    console.error('[Academy config read]', error instanceof Error ? error.name : 'Unknown')
    return structuredClone(defaultAcademyConfig)
  }
}

type ManagedProfileRow = {
  id: number
  slug: string
  userId: number | null
  themeId: string | null
  members: { userId: number; role: string }[]
}

async function assertCanManage(db: PrismaClient, actorId: number, profileId: number): Promise<ManagedProfileRow> {
  if (!Number.isSafeInteger(actorId) || actorId < 0) throw new CrmError('Vui lòng đăng nhập.', 401)
  const [actor, profile] = await Promise.all([
    db.user.findUnique({ where: { id: actorId }, select: { id: true, role: true } }),
    db.siteProfile.findUnique({
      where: { id: profileId },
      select: { id: true, slug: true, userId: true, themeId: true, members: { select: { userId: true, role: true } } },
    }),
  ])
  if (!actor) throw new CrmError('Vui lòng đăng nhập lại.', 401)
  if (!profile || !canManageWebsite(profile, actor)) {
    throw new CrmError('Không tìm thấy website hoặc bạn chưa được cấp quyền quản trị.', 404)
  }
  return profile
}

const saveInputSchema = z.object({
  action: z.enum(['draft', 'publish', 'restore']),
  revision: z.number().int().min(0),
  settings: academyConfigSchema.optional(),
}).strip()

export async function saveAcademyState(
  db: PrismaClient, actorId: number, profileId: number, raw: unknown,
): Promise<AcademyState> {
  const input = saveInputSchema.parse(raw)
  if (input.action !== 'restore' && !input.settings) throw new CrmError('Thiếu cài đặt giao diện.')
  return db.$transaction(async tx => {
    const profile = await assertCanManage(tx as PrismaClient, actorId, profileId)
    const key = academyKey(profile.slug)
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key}))`
    const current = await readAcademyState(tx as PrismaClient, profile.slug)
    if (input.revision !== current.revision) {
      throw new CrmError('Cài đặt đã được người khác sửa. Tải lại trước khi lưu.', 409)
    }
    if (input.action === 'restore' && !current.previous) {
      throw new CrmError('Chưa có bản trước để khôi phục.')
    }
    const settings = input.action === 'restore'
      ? current.previous!
      : normalizeAcademyConfig(input.settings)
    const state: AcademyState = {
      revision: current.revision + 1,
      draft: settings,
      published: input.action === 'draft' ? current.published : settings,
      previous: input.action === 'draft' ? current.previous : current.published,
    }
    const value = encode(state, key)
    await tx.systemConfig.upsert({
      where: { key }, create: { key, value }, update: { value },
    })
    return state
  }, { timeout: 15000 })
}

export interface AcademyThemeOption {
  id: string
  name: string
  description: string | null
  colors: ReturnType<typeof academyThemeColors>
  isLocked: boolean
  profileCount: number
}

export async function listAcademyThemes(db: PrismaClient): Promise<AcademyThemeOption[]> {
  const themes = await db.theme.findMany({
    orderBy: [{ isActive: 'desc' }, { name: 'asc' }],
    select: {
      id: true, name: true, description: true, colors: true, isLocked: true,
      _count: { select: { siteProfiles: true } },
    },
  })
  return themes.map(theme => ({
    id: theme.id, name: theme.name, description: theme.description,
    colors: academyThemeColors(theme.colors), isLocked: theme.isLocked,
    profileCount: theme._count.siteProfiles,
  }))
}

const themeInputSchema = z.discriminatedUnion('mode', [
  z.object({ mode: z.literal('assign'), themeId: z.string().trim().min(1).max(120) }).strip(),
  z.object({
    mode: z.literal('custom'),
    name: z.string().trim().min(1).max(160),
    colors: z.record(z.string(), z.unknown()),
  }).strip(),
])

/**
 * Gán theme có sẵn hoặc tạo/sửa bộ màu riêng của site. Bộ tùy biến luôn ghi
 * vào bản ghi theme riêng của profile (academy-<slug>) nên không sửa theme
 * dùng chung làm đổi nhận diện của site khác.
 */
export async function saveAcademyTheme(
  db: PrismaClient, actorId: number, profileId: number, raw: unknown,
) {
  const input = themeInputSchema.parse(raw)
  return db.$transaction(async tx => {
    const profile = await assertCanManage(tx as PrismaClient, actorId, profileId)
    if (input.mode === 'assign') {
      const theme = await tx.theme.findUnique({ where: { id: input.themeId }, select: { id: true, name: true, colors: true } })
      if (!theme) throw new CrmError('Không tìm thấy bộ màu đã chọn.', 404)
      await tx.siteProfile.update({ where: { id: profile.id }, data: { themeId: theme.id } })
      return { themeId: theme.id, name: theme.name, colors: academyThemeColors(theme.colors) }
    }
    const colors = sanitizeThemeColors(input.colors)
    if (!colors) throw new CrmError('Bộ màu phải đủ 8 màu dạng mã hex hợp lệ.')
    const baseId = `academy-${profile.slug}`.toLowerCase().replace(/[^a-z0-9-]/g, '-').slice(0, 100)
    let themeId = baseId
    const existing = await tx.theme.findUnique({
      where: { id: themeId },
      select: { id: true, siteProfiles: { select: { id: true } } },
    })
    if (existing && existing.siteProfiles.some(item => item.id !== profile.id)) {
      themeId = `${baseId}-${profile.id}`.slice(0, 110)
    }
    const theme = await tx.theme.upsert({
      where: { id: themeId },
      create: {
        id: themeId, name: input.name,
        description: `Bộ nhận diện riêng của website ${profile.slug}`,
        colors: { ...colors }, typography: {}, layout: {}, isLocked: false, isActive: false,
      },
      update: { name: input.name, colors: { ...colors } },
      select: { id: true, name: true, colors: true },
    })
    await tx.siteProfile.update({ where: { id: profile.id }, data: { themeId: theme.id } })
    return { themeId: theme.id, name: theme.name, colors: academyThemeColors(theme.colors) }
  }, { timeout: 15000 })
}
