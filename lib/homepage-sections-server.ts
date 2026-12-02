import { cache } from 'react'
import prisma from '@/lib/prisma'
import {
  DEFAULT_HOMEPAGE_SECTIONS_CONFIG,
  sanitizeHomepageSectionsConfig,
  type HomepageSectionsConfig,
} from './homepage-sections'

export const HOMEPAGE_SECTIONS_CONFIG_KEY = 'homepage_sections'

// Doc cau hinh 4 nhom trang chu tu SystemConfig; chua co hoac loi thi dung
// mac dinh de trang chu khong bao gio vo vi cau hinh.
export const getHomepageSectionsConfig = cache(async (): Promise<HomepageSectionsConfig> => {
  try {
    const row = await prisma.systemConfig.findUnique({ where: { key: HOMEPAGE_SECTIONS_CONFIG_KEY } })
    if (!row?.value) return DEFAULT_HOMEPAGE_SECTIONS_CONFIG
    return sanitizeHomepageSectionsConfig(row.value)
  } catch (error) {
    console.error('[HOMEPAGE SECTIONS] getHomepageSectionsConfig:', error)
    return DEFAULT_HOMEPAGE_SECTIONS_CONFIG
  }
})
