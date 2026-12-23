import type { MetadataRoute } from 'next'
import { headers } from 'next/headers'

// [Tối ưu Vercel 23/12/2026] Thay public/robots.txt tĩnh (chỉ Allow: /):
// chặn bot vào khu quản trị/API (mỗi lượt bot là một lượt render/function)
// và chỉ đúng sitemap theo host của từng nhà.
export default async function robots(): Promise<MetadataRoute.Robots> {
  const host = (await headers()).get('host') || 'giautoandien.io.vn'
  return {
    rules: {
      userAgent: '*',
      allow: '/',
      disallow: ['/tools/', '/admin/', '/dashboard/', '/api/', '/site-domain/'],
    },
    sitemap: `https://${host}/sitemap.xml`,
  }
}
