import { revalidatePath, revalidateTag } from 'next/cache'
import prisma from '@/lib/prisma'
import { auth } from '@/auth'
import { crmBody, crmFailure, crmResponse } from '@/lib/crm/http'
import { CrmError } from '@/lib/crm/service'
import { managedProfile } from '@/lib/website/management'
import { getCurrentSiteProfile } from '@/lib/site-profile/runtime'
import {
  listAcademyThemes, readAcademyState, saveAcademyState, saveAcademyTheme,
} from '@/lib/academy/service'
import { academyThemeColors } from '@/lib/academy/theme'

async function resolveManagedProfile(request: Request) {
  const rawProfileId = new URL(request.url).searchParams.get('profileId')
  let profileId = rawProfileId ? Number(rawProfileId) : NaN
  if (!Number.isSafeInteger(profileId) || profileId < 1) {
    const current = await getCurrentSiteProfile()
    if (!current) throw new CrmError('Không tìm thấy website academy.', 404)
    profileId = current.id
  }
  // Kiểm quyền ở server: ADMIN, chủ SiteProfile hoặc WEBSITE_MANAGER.
  const profile = await managedProfile(profileId, false, request)
  const session = await auth()
  const actorId = session?.user?.id == null ? NaN : Number(session.user.id)
  if (!Number.isSafeInteger(actorId) || actorId < 0) throw new CrmError('Vui lòng đăng nhập.', 401)
  return { profile, actorId }
}

function revalidateAcademy() {
  revalidateTag('academy-config', { expire: 0 })
  revalidateTag('site-profile', { expire: 0 })
  revalidateTag('site-theme', { expire: 0 })
  revalidatePath('/')
  revalidatePath('/khoa-hoc')
  revalidatePath('/tools/academy-website')
}

export async function GET(request: Request) {
  try {
    const { profile } = await resolveManagedProfile(request)
    const fullProfile = await prisma.siteProfile.findUnique({
      where: { id: profile.id },
      select: {
        id: true, slug: true, title: true, themeId: true,
        theme: { select: { id: true, name: true, colors: true } },
      },
    })
    if (!fullProfile) throw new CrmError('Không tìm thấy website academy.', 404)
    const [state, themes] = await Promise.all([
      readAcademyState(prisma, fullProfile.slug),
      listAcademyThemes(prisma),
    ])
    return crmResponse({
      profile: {
        id: fullProfile.id,
        slug: fullProfile.slug,
        title: fullProfile.title,
        themeId: fullProfile.themeId,
        themeName: fullProfile.theme?.name || null,
        colors: academyThemeColors(fullProfile.theme?.colors),
      },
      state,
      themes,
    })
  } catch (error) {
    return crmFailure(error)
  }
}

export async function PUT(request: Request) {
  try {
    const { profile, actorId } = await resolveManagedProfile(request)
    const body = await crmBody(request, 500_000)
    const state = await saveAcademyState(prisma, actorId, profile.id, body)
    if ((body as { action?: string }).action !== 'draft') revalidateAcademy()
    return crmResponse({ state })
  } catch (error) {
    return crmFailure(error)
  }
}

export async function POST(request: Request) {
  try {
    const { profile, actorId } = await resolveManagedProfile(request)
    const body = await crmBody(request, 100_000)
    const theme = await saveAcademyTheme(prisma, actorId, profile.id, body)
    revalidateAcademy()
    return crmResponse({ theme })
  } catch (error) {
    return crmFailure(error)
  }
}
