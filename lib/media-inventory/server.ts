import 'server-only'
import { Prisma } from '@prisma/client'
import prisma from '@/lib/prisma'
import { mediaStorage } from '@/lib/admin-media'
import { publicMediaConfig } from '@/lib/public-media/server'
import { aggregateInventory, normalizeReference, topFolder, type InventoryFile, type InventoryRow } from './shared'
import { isMigratableFolder } from './migration-shared'
import type { InventoryFileDetail } from './files-shared'

/**
 * Quét chỉ đọc kho Supabase Storage `uploads` và đối chiếu tham chiếu trong
 * dữ liệu để kiểm kê theo loại. Không chuyển, không xóa, không đổi đường dẫn.
 * Mọi vòng quét đều có giới hạn và báo rõ khi bị cắt ngắn.
 */

const PAGE_SIZE = 1000
const MAX_FILES = 30000
const MAX_FOLDERS = 1000
const MAX_DEPTH = 8
const STORAGE_DEADLINE_MS = 25000
const REFERENCE_DEADLINE_MS = 20000
const MAX_REFERENCES_PER_SOURCE = 60000
const CACHE_MS = 5 * 60 * 1000
/** Trần danh sách từng ảnh trả về giao diện (chỉ 4 loại chuyển được). */
const MAX_DETAIL_FILES = 5000
const MAPPING_PREFIX = 'media-migration:'
// File giữ chỗ Supabase tự tạo trong thư mục rỗng, không phải ảnh thật.
const PLACEHOLDER = '.emptyFolderPlaceholder'

export type MediaInventory = {
  scannedAt: string
  cached: boolean
  bucket: 'uploads'
  totalFiles: number
  totalSize: number
  rows: InventoryRow[]
  /** Quét kho bị cắt ngắn (chạm giới hạn file/thư mục/thời gian): số liệu là tối thiểu. */
  storageTruncated: boolean
  truncatedReasons: string[]
  /** Nguồn dữ liệu chưa kiểm tra được tham chiếu: số "chưa thấy dùng" có thể cao hơn thực tế. */
  uncheckedSources: string[]
  missingSources: string[]
  referenceNote: string
  /** Kho Backblaze chung đích của đợt chuyển; bucket null khi chưa nối. */
  destination: { configured: boolean; bucket: string | null }
  /** Từng ảnh của 4 loại chuyển được, để tick chọn chuyển/xóa riêng. */
  files: InventoryFileDetail[]
  /** Danh sách từng ảnh bị cắt vì vượt trần; số liệu theo loại vẫn đủ. */
  detailTruncated: boolean
  /** Tiến độ chuyển đọc từ bản đồ đối chiếu, còn nguyên sau khi tải lại trang. */
  migration: { mappedFiles: number; originalsDeleted: number }
}

type StorageEntry = { id: string | null; name: string; created_at?: string | null; updated_at?: string | null; metadata?: { size?: number } | null }

async function scanStorage(): Promise<{ files: InventoryFile[]; truncatedReasons: string[] }> {
  const storage = mediaStorage()
  const files: InventoryFile[] = []
  const truncatedReasons: string[] = []
  const deadline = Date.now() + STORAGE_DEADLINE_MS
  const queue: string[] = ['']
  const seenFolders = new Set<string>([''])
  let stopped = false

  async function scanFolder(folder: string) {
    for (let offset = 0; !stopped; offset += PAGE_SIZE) {
      if (Date.now() >= deadline) {
        stopped = true
        truncatedReasons.push('Hết thời gian quét kho, số liệu mới là một phần.')
        return
      }
      const { data, error } = await storage.list(folder, {
        limit: PAGE_SIZE, offset, sortBy: { column: 'name', order: 'asc' },
      })
      if (error) throw error
      const entries = (data || []) as StorageEntry[]
      for (const entry of entries) {
        const path = folder ? `${folder}/${entry.name}` : entry.name
        if (!entry.id) {
          // Thư mục con: xếp hàng quét tiếp trong giới hạn độ sâu/số thư mục.
          if (path.split('/').length > MAX_DEPTH) {
            truncatedReasons.push(`Thư mục lồng quá ${MAX_DEPTH} cấp chưa được quét hết.`)
          } else if (seenFolders.size >= MAX_FOLDERS) {
            truncatedReasons.push(`Kho có hơn ${MAX_FOLDERS} thư mục, phần còn lại chưa được quét.`)
          } else if (!seenFolders.has(path)) {
            seenFolders.add(path)
            queue.push(path)
          }
          continue
        }
        if (entry.name === PLACEHOLDER) continue
        if (files.length >= MAX_FILES) {
          stopped = true
          truncatedReasons.push(`Kho có hơn ${MAX_FILES.toLocaleString('vi-VN')} file, mới đếm ${MAX_FILES.toLocaleString('vi-VN')} file đầu.`)
          return
        }
        files.push({ path, size: Number(entry.metadata?.size || 0), createdAt: entry.created_at || null, updatedAt: entry.updated_at || null })
      }
      if (entries.length < PAGE_SIZE) return
    }
  }

  // Tối đa 4 thư mục quét cùng lúc để không dồn tải lên Storage. Hàng đợi
  // rỗng chưa phải xong nếu thư mục đang quét còn sinh thư mục con.
  let active = 0
  const workers = Array.from({ length: 4 }, async () => {
    while (!stopped) {
      const folder = queue.shift()
      if (folder === undefined) {
        if (active === 0) return
        await new Promise(resolve => setTimeout(resolve, 50))
        continue
      }
      active += 1
      try { await scanFolder(folder) } finally { active -= 1 }
    }
  })
  await Promise.all(workers)
  return { files, truncatedReasons: [...new Set(truncatedReasons)] }
}

// Cùng các nguồn nội dung chính như kiểm tra nơi sử dụng trong thư viện media.
const REFERENCE_SOURCES = ['Course', 'Lesson', 'Post', 'SiteProfile', 'LandingPage', 'CoursePage', 'CourseSection', 'CoursePageVersion', 'CoursePageTemplate', 'LessonComment', 'Payment', 'SystemConfig', 'User']
const OPTIONAL_SOURCES = new Set(['CoursePage', 'CourseSection', 'CoursePageVersion', 'CoursePageTemplate'])
const STORAGE_TABLES: Record<string, string> = { CoursePage: 'course_pages', CourseSection: 'course_sections', CoursePageVersion: 'course_page_versions', CoursePageTemplate: 'course_page_templates' }
const KNOWN_FOLDERS = 'courses|avatars|lessons|comments|payments|posts|course-templates|course-template-sources|media|backups|site|other'

/**
 * Trích mọi đường dẫn file trong kho `uploads` được nhắc tới trong dữ liệu:
 * dạng đầy đủ `.../uploads/<đường dẫn>` và dạng rút gọn `<thư mục>/<file>`.
 * Chỉ đọc cột nội dung; với User chỉ đọc cột ảnh đại diện.
 */
async function collectReferencedPaths(): Promise<{ paths: Map<string, Set<string>>; unchecked: string[]; missing: string[]; truncated: string[] }> {
  const paths = new Map<string, Set<string>>()
  const unchecked: string[] = []
  const missing: string[] = []
  const truncated: string[] = []
  const deadline = Date.now() + REFERENCE_DEADLINE_MS
  for (let index = 0; index < REFERENCE_SOURCES.length; index++) {
    const table = REFERENCE_SOURCES[index]
    if (Date.now() >= deadline) { unchecked.push(...REFERENCE_SOURCES.slice(index)); break }
    try {
      const documents = table === 'User'
        ? Prisma.sql`SELECT image AS content FROM public."User" WHERE image IS NOT NULL`
        : table === 'SystemConfig'
        // Bỏ metadata/thùng rác của thư viện media và bản đồ đối chiếu
        // chuyển kho: chúng nhắc đường dẫn file nhưng không phải nơi đang
        // dùng ảnh (nếu không bỏ, ảnh đã chuyển luôn bị tính là đang dùng).
        ? Prisma.sql`SELECT to_jsonb(t)::text AS content FROM public."SystemConfig" t WHERE COALESCE(to_jsonb(t)->>'key','') NOT LIKE 'admin-media:%' AND COALESCE(to_jsonb(t)->>'key','') NOT LIKE 'media-migration:%'`
        : Prisma.sql`SELECT to_jsonb(t)::text AS content FROM public.${Prisma.raw('"' + (STORAGE_TABLES[table] || table) + '"')} t`
      const rows = await prisma.$transaction(async tx => {
        await tx.$executeRaw(Prisma.sql`SELECT set_config('statement_timeout','8000',true)`)
        return tx.$queryRaw<{ ref: string }[]>(Prisma.sql`
          WITH documents AS MATERIALIZED (${documents})
          SELECT DISTINCT ref FROM (
            SELECT (regexp_matches(content, 'uploads/([A-Za-z0-9._~%/-]+)', 'g'))[1] AS ref FROM documents
            UNION
            SELECT (regexp_matches(content, '(?:^|[^A-Za-z0-9/_-])((?:${Prisma.raw(KNOWN_FOLDERS)})/[A-Za-z0-9._~%/-]+)', 'g'))[1] AS ref FROM documents
          ) refs LIMIT ${MAX_REFERENCES_PER_SOURCE + 1}`)
      }, { maxWait: 1000, timeout: 10000 })
      if (rows.length > MAX_REFERENCES_PER_SOURCE) truncated.push(table)
      for (const row of rows.slice(0, MAX_REFERENCES_PER_SOURCE)) {
        const normalized = normalizeReference(row.ref)
        if (!normalized) continue
        const sources = paths.get(normalized) || new Set<string>()
        sources.add(table)
        paths.set(normalized, sources)
      }
    } catch (error) {
      const isMissing = OPTIONAL_SOURCES.has(table) && error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2010' && error.meta?.code === '42P01'
      ;(isMissing ? missing : unchecked).push(table)
      if (!isMissing) console.error('[Media inventory references]', table, error instanceof Error ? error.message : 'Unknown error')
    }
  }
  return { paths, unchecked, missing, truncated }
}

type MappingInfo = {
  newUrl: string | null
  compressed: boolean | null
  savedBytes: number
  originalDeletedAt: string | null
}

/** Đọc bản đồ đối chiếu chuyển kho để biết ảnh nào đã chuyển/đã nén. */
async function collectMappings(): Promise<Map<string, MappingInfo>> {
  const mappings = new Map<string, MappingInfo>()
  try {
    const rows = await prisma.systemConfig.findMany({
      where: { key: { startsWith: MAPPING_PREFIX } },
      select: { value: true },
      take: 10000,
    })
    for (const row of rows) {
      const value = row.value as Record<string, unknown> | null
      if (!value || typeof value.oldPath !== 'string') continue
      mappings.set(value.oldPath, {
        newUrl: typeof value.newUrl === 'string' ? value.newUrl : null,
        compressed: typeof value.compressed === 'boolean' ? value.compressed : null,
        savedBytes: Number(value.savedBytes || 0) || 0,
        originalDeletedAt: typeof value.originalDeletedAt === 'string' ? value.originalDeletedAt : null,
      })
    }
  } catch (error) {
    console.error('[Media inventory mappings]', error instanceof Error ? error.message : 'Unknown error')
  }
  return mappings
}

let cache: { at: number; data: MediaInventory } | null = null

/** Sau khi chuyển/xóa ảnh, bỏ kết quả đệm để lần quét sau thấy số mới. */
export function invalidateMediaInventoryCache() {
  cache = null
}
let inFlight: Promise<MediaInventory> | null = null

export async function getMediaInventory(refresh = false): Promise<MediaInventory> {
  if (!refresh && cache && Date.now() - cache.at < CACHE_MS) return { ...cache.data, cached: true }
  if (inFlight) return inFlight
  inFlight = (async () => {
    const { files, truncatedReasons } = await scanStorage()
    const references = await collectReferencedPaths()
    const mappings = await collectMappings()
    if (references.truncated.length) {
      truncatedReasons.push(`Tham chiếu trong ${references.truncated.join(', ')} quá nhiều, mới đối chiếu một phần.`)
    }
    const rows = aggregateInventory(files, new Set(references.paths.keys()), new Set(mappings.keys()))
    const storage = mediaStorage()
    const detailFiles: InventoryFileDetail[] = []
    let detailTruncated = false
    for (const file of files) {
      const folder = topFolder(file.path)
      if (!isMigratableFolder(folder)) continue
      if (detailFiles.length >= MAX_DETAIL_FILES) { detailTruncated = true; break }
      const sources = references.paths.get(file.path)
      const mapping = mappings.get(file.path)
      const modified = file.updatedAt || file.createdAt || null
      detailFiles.push({
        path: file.path,
        folder,
        filename: file.path.split('/').pop() || file.path,
        size: file.size > 0 ? file.size : 0,
        modifiedAt: modified && Number.isFinite(Date.parse(modified)) ? new Date(modified).toISOString() : null,
        url: storage.getPublicUrl(file.path).data.publicUrl,
        // Chưa đối chiếu đủ mà không thấy nơi dùng thì chưa chắc là thừa.
        referenced: sources ? true : references.unchecked.length ? null : false,
        referenceSources: sources ? [...sources] : [],
        migrated: Boolean(mapping?.newUrl),
        compressed: mapping ? mapping.compressed : null,
        savedBytes: mapping?.savedBytes || 0,
        newUrl: mapping?.newUrl || null,
      })
    }
    const data: MediaInventory = {
      scannedAt: new Date().toISOString(),
      cached: false,
      bucket: 'uploads',
      totalFiles: files.length,
      totalSize: files.reduce((sum, file) => sum + (file.size > 0 ? file.size : 0), 0),
      rows,
      storageTruncated: truncatedReasons.length > 0,
      truncatedReasons,
      uncheckedSources: references.unchecked,
      missingSources: references.missing,
      destination: (() => {
        const config = publicMediaConfig()
        return { configured: config != null, bucket: config?.bucket || null }
      })(),
      files: detailFiles,
      detailTruncated,
      migration: {
        mappedFiles: mappings.size,
        originalsDeleted: [...mappings.values()].filter(mapping => mapping.originalDeletedAt).length,
      },
      referenceNote: 'Đang dùng nghĩa là đường dẫn file còn xuất hiện trong dữ liệu chính (khóa học, bài học, bài viết, website, trang giới thiệu, trang/mẫu khóa học kể cả lịch sử phiên bản, bình luận, thanh toán, cấu hình hệ thống, ảnh đại diện). Chưa thấy dùng chưa chắc là file thừa: file có thể được dùng trong mã nguồn, website ngoài hoặc file HTML/ZIP đã tải lên.',
    }
    cache = { at: Date.now(), data }
    return data
  })()
  try {
    return await inFlight
  } finally {
    inFlight = null
  }
}
