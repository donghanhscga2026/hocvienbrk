import Link from 'next/link'
import { Search } from 'lucide-react'
import type { AcademyCatalogData, AcademyCatalogQuery, AcademyViewer } from '@/lib/academy/data'
import AcademyCourseCard from './AcademyCourseCard'

function pageHref(query: AcademyCatalogQuery, page: number) {
  const params = new URLSearchParams()
  if (query.q) params.set('q', query.q)
  if (query.category) params.set('category', query.category)
  if (query.price !== 'all') params.set('price', query.price)
  if (query.minPrice != null) params.set('min', String(query.minPrice))
  if (query.maxPrice != null) params.set('max', String(query.maxPrice))
  if (query.sort !== 'newest') params.set('sort', query.sort)
  if (page > 1) params.set('page', String(page))
  const text = params.toString()
  return text ? `/khoa-hoc?${text}` : '/khoa-hoc'
}

const inputClass = 'w-full rounded-xl border border-brk-outline bg-brk-surface px-3 py-2.5 text-sm text-brk-on-surface outline-none focus:border-brk-primary'

export default function AcademyCatalog({
  data, query, viewer,
}: {
  data: AcademyCatalogData
  query: AcademyCatalogQuery
  viewer: AcademyViewer
}) {
  const pages = Array.from({ length: data.totalPages }, (_, index) => index + 1)
    .filter(page => page === 1 || page === data.totalPages || Math.abs(page - data.page) <= 2)
  return (
    <main className="mx-auto w-full max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
      <div className="rounded-3xl bg-brk-primary px-6 py-8 text-brk-on-primary sm:px-8">
        <h1 className="text-3xl font-black sm:text-4xl">Khóa học</h1>
        <p className="mt-2" style={{ opacity: 0.9 }}>
          {data.total.toLocaleString('vi-VN')} khóa học đang mở
          {query.q ? ` cho “${query.q}”` : ''}
        </p>
      </div>

      <form method="get" action="/khoa-hoc" className="mt-6 grid gap-3 rounded-2xl border border-brk-outline bg-brk-surface p-4 md:grid-cols-2 xl:grid-cols-[1.5fr_1fr_1fr_1fr_1fr_auto]">
        <label className="grid gap-1 text-sm font-semibold text-brk-primary">
          Tìm kiếm
          <span className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-brk-muted" aria-hidden="true" />
            <input name="q" defaultValue={query.q} placeholder="Tên khóa, giảng viên…" className={`${inputClass} pl-9`} />
          </span>
        </label>
        <label className="grid gap-1 text-sm font-semibold text-brk-primary">
          Danh mục
          <select name="category" defaultValue={query.category} className={inputClass}>
            <option value="">Tất cả danh mục</option>
            {data.categories.map(category => (
              <option key={category.id} value={category.slug}>{category.name} ({category.courseCount})</option>
            ))}
          </select>
        </label>
        <label className="grid gap-1 text-sm font-semibold text-brk-primary">
          Học phí
          <select name="price" defaultValue={query.price} className={inputClass}>
            <option value="all">Tất cả</option>
            <option value="free">Miễn phí</option>
            <option value="paid">Có phí</option>
          </select>
        </label>
        <label className="grid gap-1 text-sm font-semibold text-brk-primary">
          Giá từ
          <input name="min" inputMode="numeric" defaultValue={query.minPrice ?? ''} placeholder="0" className={inputClass} />
        </label>
        <label className="grid gap-1 text-sm font-semibold text-brk-primary">
          Giá đến
          <input name="max" inputMode="numeric" defaultValue={query.maxPrice ?? ''} placeholder="Không giới hạn" className={inputClass} />
        </label>
        <label className="grid gap-1 text-sm font-semibold text-brk-primary">
          Sắp xếp
          <select name="sort" defaultValue={query.sort} className={inputClass}>
            <option value="newest">Mới nhất</option>
            <option value="hot">Nhiều học viên</option>
            <option value="rating">Đánh giá cao</option>
            <option value="price-asc">Giá thấp đến cao</option>
            <option value="price-desc">Giá cao đến thấp</option>
            <option value="name">Tên A–Z</option>
          </select>
        </label>
        <div className="flex items-end gap-2 md:col-span-2 xl:col-span-6">
          <button type="submit" className="min-h-11 rounded-xl bg-brk-accent px-6 font-bold text-brk-on-accent hover:brightness-110">Lọc khóa học</button>
          <Link href="/khoa-hoc" className="inline-flex min-h-11 items-center rounded-xl border border-brk-outline px-5 font-semibold text-brk-primary hover:bg-brk-background">Xóa lọc</Link>
        </div>
      </form>

      {data.courses.length ? (
        <div className="mt-6 grid gap-5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {data.courses.map(course => <AcademyCourseCard key={course.id} course={course} viewer={viewer} />)}
        </div>
      ) : (
        <p className="mt-6 rounded-2xl border border-brk-outline bg-brk-surface p-8 text-center text-brk-muted">
          Không tìm thấy khóa học phù hợp. Hãy thử bỏ bớt điều kiện lọc.
        </p>
      )}

      {data.totalPages > 1 && (
        <nav aria-label="Phân trang khóa học" className="mt-8 flex flex-wrap items-center justify-center gap-2">
          {data.page > 1 && <Link href={pageHref(query, data.page - 1)} className="rounded-xl border border-brk-outline bg-brk-surface px-4 py-2 font-semibold text-brk-primary">Trước</Link>}
          {pages.map((page, index) => (
            <span key={page} className="flex items-center gap-2">
              {index > 0 && page - pages[index - 1] > 1 && <span className="text-brk-muted">…</span>}
              <Link
                href={pageHref(query, page)} aria-current={page === data.page ? 'page' : undefined}
                className={`rounded-xl px-4 py-2 font-bold ${page === data.page ? 'bg-brk-primary text-brk-on-primary' : 'border border-brk-outline bg-brk-surface text-brk-primary'}`}
              >
                {page}
              </Link>
            </span>
          ))}
          {data.page < data.totalPages && <Link href={pageHref(query, data.page + 1)} className="rounded-xl border border-brk-outline bg-brk-surface px-4 py-2 font-semibold text-brk-primary">Tiếp</Link>}
        </nav>
      )}
    </main>
  )
}
