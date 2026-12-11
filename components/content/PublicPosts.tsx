import Link from 'next/link'
import prisma from '@/lib/prisma'
import { contentUrl } from '@/lib/content/seo'
import { readContentRecords } from '@/lib/content/seo-storage'
export default async function PublicPosts({ categoryId, page = 0 }: { categoryId?: number; page?: number }) {
  const where = { published: true, ...(categoryId === undefined ? {} : { categoryId }) }
  const [posts, total] = await Promise.all([prisma.post.findMany({ where, orderBy: [{ pin: 'desc' }, { createdAt: 'desc' }], take: 12, skip: page * 12 }), prisma.post.count({ where })])
  // [Tối ưu Vercel 11/12/2026] Đọc SEO của cả trang bằng 1 truy vấn gộp
  // (readContentRecords) thay vì 1 truy vấn cho từng bài (tối đa 12 truy
  // vấn/lượt xem). Không cache danh sách bài: cờ published phải luôn tươi
  // theo bất biến không cache publish.
  const seoRecords = await readContentRecords(prisma, 'post', posts.map(post => post.id))
  const items = posts.map(post => ({ ...post, url: contentUrl('post', post.id, seoRecords.get(String(post.id))!.seo) }))
  return <><div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">{items.map(post => <article key={post.id} className="min-w-0 rounded-2xl border border-brk-outline bg-white p-5"><h2 className="break-words text-xl font-bold"><Link href={post.url}>{post.title}</Link></h2><p className="mt-3 line-clamp-4 break-words text-sm leading-6 text-brk-muted">{post.content}</p><Link href={post.url} className="mt-3 inline-flex min-h-11 items-center text-brk-primary">Đọc bài viết →</Link></article>)}</div>{!total && <p>Chưa có bài viết trong mục này.</p>}<nav aria-label="Phân trang bài viết" className="mt-6 flex flex-wrap justify-between gap-3">{page > 0 && <Link href={'?page=' + (page - 1)} className="inline-flex min-h-11 items-center">← Trang trước</Link>}{(page + 1) * 12 < total && <Link href={'?page=' + (page + 1)} className="inline-flex min-h-11 items-center">Trang sau →</Link>}</nav></>
}
