import 'server-only'

import { cache } from 'react'
import { getCurrentSiteProfile, getSiteRuntimeConfig, type RuntimeSiteProfile } from '@/lib/site-profile/runtime'
import { readPublishedAcademyConfig } from './service'
import { academyThemeStyle } from './theme'
import type { AcademyConfig } from './config'

export interface AcademySiteContext {
  profile: RuntimeSiteProfile
  config: AcademyConfig
  name: string
  tagline: string
  description: string
  logoUrl: string
  faviconUrl: string
  ogImageUrl: string
  themeId: string | null
  themeName: string | null
  colors: ReturnType<typeof academyThemeStyle>['colors']
  dark: boolean
  style: ReturnType<typeof academyThemeStyle>['style']
}

/**
 * Ngữ cảnh site academy của request hiện tại: SiteProfile (chọn theo hostname
 * hoặc SITE_PROFILE_KEY), cấu hình đã xuất bản và bộ màu Theme của profile.
 * Dùng cho cả deployment SITE_VARIANT=academy lẫn trang opt-in academy trên
 * deployment classic.
 */
export const getAcademySiteContext = cache(async (): Promise<AcademySiteContext | null> => {
  const profile = await getCurrentSiteProfile()
  if (!profile) return null
  const runtime = getSiteRuntimeConfig(profile)
  const config = await readPublishedAcademyConfig(profile.slug)
  const theme = academyThemeStyle(profile.theme?.colors)
  const name = runtime.branding.name || profile.title || 'Học viện'
  return {
    profile,
    config,
    name,
    tagline: profile.subtitle || '',
    description: config.seo.description || profile.metaDescription || profile.subtitle || '',
    logoUrl: runtime.branding.logoUrl || '',
    faviconUrl: runtime.branding.faviconUrl || '',
    ogImageUrl: config.seo.imageUrl || profile.metaImage || profile.heroImage || runtime.branding.logoUrl || '',
    themeId: profile.themeId,
    themeName: profile.theme?.name || null,
    colors: theme.colors,
    dark: theme.dark,
    style: theme.style,
  }
})
