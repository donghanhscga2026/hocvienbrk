import { z } from 'zod'

/**
 * Cấu hình hiển thị của giao diện academy.
 *
 * Cố ý KHÔNG có trường màu trong schema này: màu là bộ nhận diện thương
 * hiệu của site, lấy từ Theme.colors của SiteProfile (xem lib/academy/theme.ts).
 * Mọi trường đều có mặc định để cấu hình cũ/rỗng/thiếu trường vẫn đọc được.
 */

const text = (max: number) => z.string().trim().max(max).catch('')
const href = z.string().trim().max(1000).refine(
  value => value === '' || value.startsWith('/') && !value.startsWith('//') || /^https:\/\//i.test(value) || /^(mailto:|tel:)/i.test(value),
  'Liên kết phải là đường dẫn nội bộ, HTTPS, mailto: hoặc tel:.',
).catch('')

export const academyLinkSchema = z.object({
  label: text(120),
  href,
}).strip()

export const academyBannerSchema = z.object({
  title: text(180),
  subtitle: text(360),
  imageUrl: href,
  href,
  ctaLabel: text(80),
}).strip()

export const academyPartnerSchema = z.object({
  name: text(160),
  logoUrl: href,
  href,
}).strip()

export const ACADEMY_SECTION_TYPES = [
  'categories', 'hot', 'new', 'category', 'keywords', 'teachers', 'posts', 'partners', 'cta',
] as const
export type AcademySectionType = typeof ACADEMY_SECTION_TYPES[number]

export const academySectionSchema = z.object({
  id: z.string().trim().min(1).max(80).catch('section'),
  type: z.enum(ACADEMY_SECTION_TYPES).catch('hot'),
  enabled: z.boolean().catch(true),
  order: z.number().int().min(0).max(999).catch(0),
  title: text(180),
  subtitle: text(360),
  categoryId: z.number().int().positive().nullable().catch(null),
  limit: z.number().int().min(1).max(24).catch(8),
}).strip()
export type AcademySection = z.infer<typeof academySectionSchema>

const defaultSections: AcademySection[] = [
  { id: 'categories', type: 'categories', enabled: true, order: 10, title: 'Danh mục khóa học', subtitle: '', categoryId: null, limit: 12 },
  { id: 'hot', type: 'hot', enabled: true, order: 20, title: 'Khóa học nổi bật', subtitle: 'Được nhiều học viên đang theo học nhất', categoryId: null, limit: 8 },
  { id: 'new', type: 'new', enabled: true, order: 30, title: 'Khóa học mới', subtitle: 'Vừa được mở trên hệ thống', categoryId: null, limit: 8 },
  { id: 'category-rows', type: 'category', enabled: true, order: 40, title: '', subtitle: '', categoryId: null, limit: 8 },
  { id: 'keywords', type: 'keywords', enabled: true, order: 50, title: 'Từ khóa nổi bật', subtitle: '', categoryId: null, limit: 12 },
  { id: 'teachers', type: 'teachers', enabled: true, order: 60, title: 'Giảng viên', subtitle: '', categoryId: null, limit: 8 },
  { id: 'posts', type: 'posts', enabled: true, order: 70, title: 'Tin tức & sự kiện', subtitle: '', categoryId: null, limit: 6 },
  { id: 'partners', type: 'partners', enabled: true, order: 80, title: 'Đối tác', subtitle: '', categoryId: null, limit: 12 },
  { id: 'cta', type: 'cta', enabled: true, order: 90, title: '', subtitle: '', categoryId: null, limit: 1 },
]

export const academyConfigSchema = z.object({
  menu: z.array(academyLinkSchema).max(12).catch([
    { label: 'Trang chủ', href: '/' },
    { label: 'Khóa học', href: '/khoa-hoc' },
    { label: 'Giảng viên', href: '/giang-vien' },
    { label: 'Bài viết', href: '/bai-viet' },
    { label: 'Giới thiệu', href: '/gioi-thieu' },
  ]),
  banners: z.array(academyBannerSchema).max(6).catch([]),
  promos: z.array(academyBannerSchema).max(3).catch([]),
  sections: z.array(academySectionSchema).max(24).catch(defaultSections),
  keywords: z.array(text(80)).max(24).catch([]),
  partners: z.array(academyPartnerSchema).max(24).catch([]),
  cta: z.object({
    title: text(220),
    subtitle: text(420),
    buttonLabel: text(80),
    href,
  }).strip().catch({ title: '', subtitle: '', buttonLabel: '', href: '' }),
  footer: z.object({
    description: text(600),
    address: text(300),
    email: text(160),
    phone: text(60),
    links: z.array(academyLinkSchema).max(12).catch([]),
    copyright: text(240),
  }).strip().catch({ description: '', address: '', email: '', phone: '', links: [], copyright: '' }),
  contact: z.object({
    phone: text(60),
    zaloUrl: href,
  }).strip().catch({ phone: '', zaloUrl: '' }),
  seo: z.object({
    title: text(180),
    description: text(360),
    imageUrl: href,
  }).strip().catch({ title: '', description: '', imageUrl: '' }),
}).strip()

export type AcademyConfig = z.infer<typeof academyConfigSchema>
export type AcademyLink = z.infer<typeof academyLinkSchema>
export type AcademyBanner = z.infer<typeof academyBannerSchema>
export type AcademyPartner = z.infer<typeof academyPartnerSchema>

export const defaultAcademyConfig: AcademyConfig = academyConfigSchema.parse({})

/**
 * Chuẩn hóa cấu hình đã lưu: trường thiếu/sai kiểu nhận mặc định, trường lạ
 * bị bỏ. Không bao giờ ném lỗi vì dữ liệu cũ — trang công khai phải luôn mở.
 */
export function normalizeAcademyConfig(raw: unknown): AcademyConfig {
  const source = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw as Record<string, unknown> : {}
  const parsed = academyConfigSchema.parse(source)
  const seen = new Set<string>()
  const sections = parsed.sections
    .map((section, index) => ({ ...section, id: section.id || `section-${index + 1}` }))
    .filter(section => {
      if (seen.has(section.id)) return false
      seen.add(section.id)
      return true
    })
    .sort((a, b) => a.order - b.order || a.id.localeCompare(b.id))
  return {
    ...parsed,
    menu: parsed.menu.filter(item => item.label && item.href),
    banners: parsed.banners.filter(item => item.title || item.imageUrl),
    promos: parsed.promos.filter(item => item.title || item.imageUrl),
    sections: sections.length ? sections : structuredClone(defaultSections),
    keywords: Array.from(new Set(parsed.keywords.filter(Boolean))),
    partners: parsed.partners.filter(item => item.name),
    footer: { ...parsed.footer, links: parsed.footer.links.filter(item => item.label && item.href) },
  }
}
