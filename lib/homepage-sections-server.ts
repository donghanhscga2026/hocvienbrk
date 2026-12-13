import { cache } from 'react'
import { unstable_cache } from 'next/cache'
import prisma from '@/lib/prisma'
import {
  DEFAULT_HOMEPAGE_SECTIONS_CONFIG,
  sanitizeHomepageSectionsConfig,
  type HomepageSectionsConfig,
} from './homepage-sections'

export const HOMEPAGE_SECTIONS_CONFIG_KEY = 'homepage_sections'

// [Tối ưu Vercel gói S] Cấu hình 3 nhóm trang chủ là dữ liệu công khai toàn
// cục (một key SystemConfig, không session/tenant): giữ ở Data Cache 300
// giây thay vì truy vấn DB ở mọi lượt xem trang chủ. Đánh đổi: quản trị sửa
// cấu hình xong, trang chủ hiện bản mới chậm nhất sau ~5 phút. Lỗi đọc DB
// ném ra ngoài lớp cache để bản mặc định không bị giữ lại 300 giây.
const readHomepageSectionsConfig = unstable_cache(
  async (): Promise<HomepageSectionsConfig> => {
    const row = await prisma.systemConfig.findUnique({ where: { key: HOMEPAGE_SECTIONS_CONFIG_KEY } })
    if (!row?.value) return DEFAULT_HOMEPAGE_SECTIONS_CONFIG
    return sanitizeHomepageSectionsConfig(row.value)
  },
  ['homepage-sections-config-v1'],
  { revalidate: 300, tags: ['homepage-sections-config'] },
)

// Doc cau hinh 3 nhom trang chu tu SystemConfig; chua co hoac loi thi dung
// mac dinh de trang chu khong bao gio vo vi cau hinh.
export const getHomepageSectionsConfig = cache(async (): Promise<HomepageSectionsConfig> => {
  try {
    return await readHomepageSectionsConfig()
  } catch (error) {
    console.error('[HOMEPAGE SECTIONS] getHomepageSectionsConfig:', error)
    return DEFAULT_HOMEPAGE_SECTIONS_CONFIG
  }
})
