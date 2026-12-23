import type { MetadataRoute } from 'next'
import { headers } from 'next/headers'
import { unstable_cache } from 'next/cache'
import prisma from '@/lib/prisma'

// [Tối ưu Vercel 23/12/2026] Trước đây chưa có sitemap: bot gọi /sitemap.xml
// rơi vào trang [slug] và render nguyên layout (~31KB, soft-404). Nay sitemap
// thật, danh sách khóa cache 1 giờ; host lấy từ request để đúng từng nhà
// (giautoandien.io.vn, wi300.vn, domain riêng).
const getSitemapCourses = unstable_cache(
  async () => prisma.course.findMany({
    where: { status: true },
    select: { id_khoa: true, updatedAt: true, productGroup: true },
    orderBy: { updatedAt: 'desc' },
    take: 1000,
  }),
  ['sitemap-courses'],
  { revalidate: 3600 },
)

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const host = (await headers()).get('host') || 'giautoandien.io.vn'
  const base = `https://${host}`
  const staticPages: MetadataRoute.Sitemap = [
    { url: `${base}/`, changeFrequency: 'daily', priority: 1 },
    { url: `${base}/khoa-hoc`, changeFrequency: 'daily', priority: 0.9 },
    { url: `${base}/bai-viet`, changeFrequency: 'daily', priority: 0.7 },
    { url: `${base}/gioi-thieu`, changeFrequency: 'monthly', priority: 0.5 },
  ]
  try {
    const courses = await getSitemapCourses()
    return [
      ...staticPages,
      ...courses.map(course => ({
        url: `${base}/${course.productGroup === 'SERVICE' ? 'dich-vu' : course.productGroup === 'DIGITAL' ? 'san-pham' : 'khoa-hoc'}/${encodeURIComponent(course.id_khoa)}`,
        lastModified: course.updatedAt,
        changeFrequency: 'weekly' as const,
        priority: 0.8,
      })),
    ]
  } catch {
    return staticPages
  }
}
