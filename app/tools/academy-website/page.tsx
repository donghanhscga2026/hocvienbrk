import { notFound, redirect } from 'next/navigation'
import { auth } from '@/auth'
import prisma from '@/lib/prisma'
import { managedProfile } from '@/lib/website/management'
import { getCurrentSiteProfile } from '@/lib/site-profile/runtime'
import { listAcademyThemes, readAcademyState } from '@/lib/academy/service'
import { academyThemeColors } from '@/lib/academy/theme'
import AcademyWebsiteEditor from '@/components/academy/AcademyWebsiteEditor'

export const metadata = { title: 'Quản trị website academy', robots: { index: false, follow: false } }

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ profileId?: string }>
}) {
  const session = await auth()
  if (!session?.user) redirect('/login?callbackUrl=%2Ftools%2Facademy-website')
  const params = await searchParams
  let profileId = params.profileId ? Number(params.profileId) : NaN
  if (!Number.isSafeInteger(profileId) || profileId < 1) {
    const current = await getCurrentSiteProfile()
    if (!current) notFound()
    profileId = current.id
  }
  let managed
  try {
    managed = await managedProfile(profileId)
  } catch {
    notFound()
  }
  const profile = await prisma.siteProfile.findUnique({
    where: { id: managed.id },
    select: {
      id: true, slug: true, title: true, themeId: true,
      theme: { select: { name: true, colors: true } },
    },
  })
  if (!profile) notFound()
  const [state, themes] = await Promise.all([
    readAcademyState(prisma, profile.slug),
    listAcademyThemes(prisma),
  ])
  return (
    <AcademyWebsiteEditor
      profile={{
        id: profile.id,
        slug: profile.slug,
        title: profile.title,
        themeId: profile.themeId,
        themeName: profile.theme?.name || null,
        colors: academyThemeColors(profile.theme?.colors),
      }}
      initialState={state}
      themes={themes}
    />
  )
}
