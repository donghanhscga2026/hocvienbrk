import Link from 'next/link'
import { ArrowRight, ChevronRight, GraduationCap } from 'lucide-react'
import type { AcademySiteContext } from '@/lib/academy/context'
import type { AcademyHomeData, AcademyViewer, AcademyCourseCardData } from '@/lib/academy/data'
import type { AcademySection } from '@/lib/academy/config'
import AcademyBannerCarousel from './AcademyBannerCarousel'
import AcademyCourseCard from './AcademyCourseCard'

function SectionHeading({ section, href }: { section: AcademySection; href?: string }) {
  if (!section.title && !section.subtitle) return null
  return (
    <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
      <div>
        {section.title && <h2 className="text-2xl font-black text-brk-primary sm:text-3xl">{section.title}</h2>}
        {section.subtitle && <p className="mt-1 text-sm text-brk-muted">{section.subtitle}</p>}
      </div>
      {href && (
        <Link href={href} className="inline-flex items-center gap-1 text-sm font-bold text-brk-accent hover:underline">
          Xem tất cả <ArrowRight className="h-4 w-4" aria-hidden="true" />
        </Link>
      )}
    </div>
  )
}

function CourseRow({ courses, viewer }: { courses: AcademyCourseCardData[]; viewer: AcademyViewer }) {
  if (!courses.length) return null
  return (
    <div className="-mx-4 flex snap-x gap-4 overflow-x-auto px-4 pb-3 sm:mx-0 sm:px-0">
      {courses.map(course => (
        <div key={course.id} className="w-[82vw] max-w-sm shrink-0 snap-start sm:w-80">
          <AcademyCourseCard course={course} viewer={viewer} />
        </div>
      ))}
    </div>
  )
}

export default function AcademyHome({
  context, data, viewer,
}: {
  context: AcademySiteContext
  data: AcademyHomeData
  viewer: AcademyViewer
}) {
  const { config } = context
  const categoriesEnabled = config.sections.some(section => section.type === 'categories' && section.enabled)

  const renderSection = (section: AcademySection) => {
    if (!section.enabled) return null
    switch (section.type) {
      case 'categories':
        return null // Cột danh mục nằm cạnh banner ở đầu trang.
      case 'hot':
        return data.hot.length ? (
          <section key={section.id} className="py-8">
            <SectionHeading section={section} href="/khoa-hoc?sort=hot" />
            <CourseRow courses={data.hot} viewer={viewer} />
          </section>
        ) : null
      case 'new':
        return data.newest.length ? (
          <section key={section.id} className="py-8">
            <SectionHeading section={section} href="/khoa-hoc?sort=newest" />
            <CourseRow courses={data.newest} viewer={viewer} />
          </section>
        ) : null
      case 'category':
        return (
          <div key={section.id}>
            {data.categoryRows
              .filter(row => section.categoryId == null || row.category.id === section.categoryId)
              .map(row => (
                <section key={row.category.id} className="py-8">
                  <SectionHeading
                    section={{ ...section, title: section.categoryId == null ? row.category.name : section.title || row.category.name }}
                    href={`/khoa-hoc?category=${encodeURIComponent(row.category.slug)}`}
                  />
                  <CourseRow courses={row.courses} viewer={viewer} />
                </section>
              ))}
          </div>
        )
      case 'keywords':
        return config.keywords.length ? (
          <section key={section.id} className="py-8">
            <SectionHeading section={section} />
            <div className="flex flex-wrap gap-2">
              {config.keywords.slice(0, section.limit).map(keyword => (
                <Link key={keyword} href={`/khoa-hoc?q=${encodeURIComponent(keyword)}`} className="rounded-full border border-brk-outline bg-brk-surface px-4 py-2 text-sm font-semibold text-brk-primary hover:border-brk-accent hover:text-brk-accent">
                  {keyword}
                </Link>
              ))}
            </div>
          </section>
        ) : null
      case 'teachers':
        return data.teachers.length ? (
          <section key={section.id} className="py-8">
            <SectionHeading section={section} href="/giang-vien" />
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {data.teachers.slice(0, section.limit).map(teacher => (
                <Link key={teacher.id} href={`/giang-vien/${teacher.id}`} className="rounded-2xl border border-brk-outline bg-brk-surface p-5 text-center hover:border-brk-accent">
                  {teacher.image ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={teacher.image} alt="" loading="lazy" className="mx-auto h-20 w-20 rounded-full object-cover" />
                  ) : (
                    <span className="mx-auto flex h-20 w-20 items-center justify-center rounded-full bg-brk-primary text-2xl font-black text-brk-on-primary">
                      {teacher.name.trim().charAt(0).toLocaleUpperCase('vi-VN')}
                    </span>
                  )}
                  <span className="mt-3 block font-extrabold text-brk-primary">{teacher.name}</span>
                  {teacher.headline && <span className="mt-1 block text-sm text-brk-muted">{teacher.headline}</span>}
                  <span className="mt-2 block text-xs font-semibold text-brk-accent">{teacher.courseCount} khóa học</span>
                </Link>
              ))}
            </div>
          </section>
        ) : null
      case 'posts':
        return data.posts.length ? (
          <section key={section.id} className="py-8">
            <SectionHeading section={section} href="/bai-viet" />
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {data.posts.slice(0, section.limit).map(post => (
                <Link key={post.id} href={`/bai-viet/${post.id}`} className="overflow-hidden rounded-2xl border border-brk-outline bg-brk-surface hover:border-brk-accent">
                  {post.image ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={post.image} alt="" loading="lazy" className="aspect-[16/9] w-full object-cover" />
                  ) : (
                    <span className="flex aspect-[16/9] items-center justify-center bg-brk-background text-brk-primary">
                      <GraduationCap className="h-12 w-12" aria-hidden="true" />
                    </span>
                  )}
                  <span className="block p-4">
                    <span className="block text-xs font-bold uppercase tracking-wide text-brk-accent">
                      {post.categoryName || 'Tin tức'} · {new Date(post.createdAt).toLocaleDateString('vi-VN')}
                    </span>
                    <span className="mt-2 line-clamp-2 block font-extrabold leading-snug text-brk-primary">{post.title}</span>
                  </span>
                </Link>
              ))}
            </div>
          </section>
        ) : null
      case 'partners':
        return config.partners.length ? (
          <section key={section.id} className="py-8">
            <SectionHeading section={section} />
            <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-6">
              {config.partners.slice(0, section.limit).map(partner => {
                const content = partner.logoUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={partner.logoUrl} alt={partner.name} loading="lazy" className="max-h-16 w-full object-contain" />
                ) : <span className="font-extrabold text-brk-primary">{partner.name}</span>
                const className = 'flex min-h-24 items-center justify-center rounded-2xl border border-brk-outline bg-brk-surface p-4 text-center'
                return partner.href ? (
                  <a key={partner.name} href={partner.href} target={partner.href.startsWith('http') ? '_blank' : undefined} rel="noopener noreferrer" className={className}>{content}</a>
                ) : <div key={partner.name} className={className}>{content}</div>
              })}
            </div>
          </section>
        ) : null
      case 'cta':
        return config.cta.title ? (
          <section key={section.id} className="py-8">
            <div className="rounded-3xl bg-brk-primary px-6 py-10 text-center text-brk-on-primary sm:px-10">
              <h2 className="text-2xl font-black sm:text-3xl">{config.cta.title}</h2>
              {config.cta.subtitle && <p className="mx-auto mt-3 max-w-2xl leading-7" style={{ opacity: 0.9 }}>{config.cta.subtitle}</p>}
              {config.cta.href && (
                <Link href={config.cta.href} className="mt-6 inline-flex rounded-full bg-brk-accent px-6 py-3 font-bold text-brk-on-accent hover:brightness-110">
                  {config.cta.buttonLabel || 'Bắt đầu ngay'}
                </Link>
              )}
            </div>
          </section>
        ) : null
      default:
        return null
    }
  }

  return (
    <main className="mx-auto w-full max-w-7xl px-4 py-6 sm:px-6 lg:px-8">
      <div className={`grid gap-5 ${categoriesEnabled && data.categories.length ? 'lg:grid-cols-[280px_1fr]' : ''}`}>
        {categoriesEnabled && data.categories.length > 0 && (
          <aside className="overflow-hidden rounded-3xl border border-brk-outline bg-brk-surface">
            <h2 className="bg-brk-primary px-5 py-4 font-extrabold uppercase tracking-wide text-brk-on-primary">
              Danh mục khóa học
            </h2>
            <nav aria-label="Danh mục khóa học" className="max-h-[28rem] overflow-y-auto p-2">
              {data.categories.map(category => (
                <Link key={category.id} href={`/khoa-hoc?category=${encodeURIComponent(category.slug)}`} className="flex items-center justify-between gap-3 rounded-xl px-3 py-3 text-sm font-semibold text-brk-on-surface hover:bg-brk-background hover:text-brk-primary">
                  <span>{category.name}</span>
                  <span className="inline-flex items-center gap-1 text-xs text-brk-muted">
                    {category.courseCount} <ChevronRight className="h-4 w-4" aria-hidden="true" />
                  </span>
                </Link>
              ))}
            </nav>
          </aside>
        )}
        <AcademyBannerCarousel
          banners={config.banners}
          fallbackTitle={context.name}
          fallbackSubtitle={context.tagline || context.description}
        />
      </div>

      {config.promos.length > 0 && (
        <div className="mt-5 grid gap-4 md:grid-cols-3">
          {config.promos.slice(0, 3).map((promo, index) => {
            const content = (
              <>
                {promo.imageUrl && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={promo.imageUrl} alt="" loading="lazy" className="absolute inset-0 h-full w-full object-cover" />
                )}
                <span className="absolute inset-0" style={{ background: 'linear-gradient(90deg, color-mix(in srgb, var(--color-primary) 82%, transparent), color-mix(in srgb, var(--color-accent) 35%, transparent))' }} />
                <span className="relative block p-5 text-brk-on-primary">
                  <span className="block text-lg font-extrabold">{promo.title}</span>
                  {promo.subtitle && <span className="mt-1 block text-sm" style={{ opacity: 0.9 }}>{promo.subtitle}</span>}
                  {promo.ctaLabel && <span className="mt-3 inline-flex items-center gap-1 text-sm font-bold">{promo.ctaLabel} <ArrowRight className="h-4 w-4" /></span>}
                </span>
              </>
            )
            const className = 'relative min-h-32 overflow-hidden rounded-2xl bg-brk-primary'
            return promo.href ? (
              <Link key={`${promo.title}-${index}`} href={promo.href} className={className}>{content}</Link>
            ) : <div key={`${promo.title}-${index}`} className={className}>{content}</div>
          })}
        </div>
      )}

      {data.totalCourses === 0 && (
        <p className="mt-10 rounded-2xl border border-brk-outline bg-brk-surface p-6 text-brk-muted">
          Chưa có khóa học nào trong phạm vi hiển thị của website này.
        </p>
      )}
      {config.sections.map(renderSection)}
    </main>
  )
}
