import Link from 'next/link'
import { BookOpen, CalendarDays, Check, ChevronDown, Users } from 'lucide-react'
import { isValidImageUrl } from '@/lib/image-validation'
import type { AcademyCourseDetailData, AcademyViewer } from '@/lib/academy/data'
import AcademyBuyButton from './AcademyBuyButton'
import AcademyCourseCard, { AcademyStars, formatAcademyPrice } from './AcademyCourseCard'

function plainText(value: string | null) {
  return (value || '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n\n')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

export default function AcademyCourseDetail({
  data, viewer,
}: {
  data: AcademyCourseDetailData
  viewer: AcademyViewer
}) {
  const { course } = data
  const description = plainText(course.mo_ta_dai || course.mo_ta_ngan)
  const shortDescription = plainText(course.mo_ta_ngan)
  return (
    <main className="mx-auto w-full max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
      <nav aria-label="Đường dẫn" className="mb-5 flex flex-wrap gap-2 text-sm text-brk-muted">
        <Link href="/" className="font-semibold text-brk-primary hover:underline">Trang chủ</Link>
        <span aria-hidden="true">/</span>
        <Link href="/khoa-hoc" className="font-semibold text-brk-primary hover:underline">Khóa học</Link>
        {course.categoryName && (
          <>
            <span aria-hidden="true">/</span>
            <Link href={`/khoa-hoc?category=${encodeURIComponent(course.categorySlug || '')}`} className="font-semibold text-brk-primary hover:underline">
              {course.categoryName}
            </Link>
          </>
        )}
      </nav>

      <div className="grid items-start gap-8 lg:grid-cols-[minmax(0,1fr)_360px]">
        <div className="min-w-0">
          <section className="overflow-hidden rounded-3xl border border-brk-outline bg-brk-surface">
            <div className="relative aspect-[16/9] bg-brk-background">
              {isValidImageUrl(course.link_anh_bia) ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={course.link_anh_bia!} alt={course.name_lop} className="h-full w-full object-cover" />
              ) : (
                <span className="flex h-full items-center justify-center px-8 text-center text-3xl font-black text-brk-on-primary" style={{ background: 'linear-gradient(135deg, var(--color-primary), color-mix(in srgb, var(--color-primary) 55%, var(--color-accent)))' }}>
                  {course.name_lop}
                </span>
              )}
            </div>
            <div className="p-6 sm:p-8">
              <p className="text-sm font-bold uppercase tracking-wide text-brk-accent">{course.categoryName || course.category}</p>
              <h1 className="mt-2 text-3xl font-black leading-tight text-brk-primary sm:text-4xl">{course.name_lop}</h1>
              {shortDescription && <p className="mt-4 text-base leading-7 text-brk-muted">{shortDescription}</p>}
              <div className="mt-5 flex flex-wrap items-center gap-x-5 gap-y-2 text-sm text-brk-muted">
                <AcademyStars rating={course.rating} count={course.ratingCount} />
                {course.activeStudentCount > 0 && (
                  <span className="inline-flex items-center gap-1.5"><Users className="h-4 w-4" /> {course.activeStudentCount.toLocaleString('vi-VN')} học viên đang học</span>
                )}
                {data.lessons.length > 0 && (
                  <span className="inline-flex items-center gap-1.5"><BookOpen className="h-4 w-4" /> {data.lessons.length} bài học</span>
                )}
                {course.date_join && (
                  <span className="inline-flex items-center gap-1.5"><CalendarDays className="h-4 w-4" /> {course.date_join}</span>
                )}
              </div>
              {data.teacher && (
                <p className="mt-5 text-sm text-brk-muted">
                  Giảng viên:{' '}
                  <Link href={`/giang-vien/${data.teacher.id}`} className="font-bold text-brk-primary hover:underline">{data.teacher.name}</Link>
                </p>
              )}
            </div>
          </section>

          {description && (
            <section className="mt-6 rounded-3xl border border-brk-outline bg-brk-surface p-6 sm:p-8">
              <h2 className="text-2xl font-black text-brk-primary">Giới thiệu khóa học</h2>
              <div className="mt-4 whitespace-pre-wrap leading-8 text-brk-on-surface">{description}</div>
            </section>
          )}

          {(data.salesContent.audience.length > 0 || data.salesContent.outcomes.length > 0) && (
            <section className="mt-6 grid gap-6 md:grid-cols-2">
              {data.salesContent.audience.length > 0 && (
                <div className="rounded-3xl border border-brk-outline bg-brk-surface p-6">
                  <h2 className="text-xl font-black text-brk-primary">Khóa học dành cho ai?</h2>
                  <ul className="mt-4 grid gap-3">
                    {data.salesContent.audience.map(item => (
                      <li key={item} className="flex gap-2 leading-6"><Check className="mt-1 h-4 w-4 shrink-0 text-brk-accent" /> {item}</li>
                    ))}
                  </ul>
                </div>
              )}
              {data.salesContent.outcomes.length > 0 && (
                <div className="rounded-3xl border border-brk-outline bg-brk-surface p-6">
                  <h2 className="text-xl font-black text-brk-primary">Học xong làm được gì?</h2>
                  <ul className="mt-4 grid gap-3">
                    {data.salesContent.outcomes.map(item => (
                      <li key={item} className="flex gap-2 leading-6"><Check className="mt-1 h-4 w-4 shrink-0 text-brk-accent" /> {item}</li>
                    ))}
                  </ul>
                </div>
              )}
            </section>
          )}

          {data.lessons.length > 0 && (
            <section id="giao-trinh" className="mt-6 rounded-3xl border border-brk-outline bg-brk-surface p-6 sm:p-8">
              <h2 className="text-2xl font-black text-brk-primary">Giáo trình</h2>
              <p className="mt-1 text-sm text-brk-muted">{data.lessons.length} bài học</p>
              <div className="mt-5 divide-y divide-brk-outline rounded-2xl border border-brk-outline">
                {data.lessons.map((lesson, index) => (
                  <details key={lesson.id} className="group" open={index === 0}>
                    <summary className="flex cursor-pointer list-none items-center justify-between gap-4 px-4 py-3.5 font-semibold text-brk-on-surface hover:bg-brk-background">
                      <span><span className="mr-2 text-brk-accent">Bài {lesson.order}</span>{lesson.title}</span>
                      <ChevronDown className="h-4 w-4 shrink-0 text-brk-muted transition group-open:rotate-180" aria-hidden="true" />
                    </summary>
                    <p className="px-4 pb-4 text-sm text-brk-muted">
                      {viewer.enrollments[course.id]?.status === 'ACTIVE'
                        ? 'Bạn đã có quyền vào học bài này.'
                        : 'Nội dung bài học mở sau khi đăng ký và kích hoạt khóa học.'}
                    </p>
                  </details>
                ))}
              </div>
            </section>
          )}

          {data.teacher && (
            <section className="mt-6 rounded-3xl border border-brk-outline bg-brk-surface p-6 sm:p-8">
              <h2 className="text-2xl font-black text-brk-primary">Giảng viên</h2>
              <div className="mt-5 flex flex-col gap-4 sm:flex-row">
                {data.teacher.image ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={data.teacher.image} alt="" loading="lazy" className="h-24 w-24 rounded-full object-cover" />
                ) : (
                  <span className="flex h-24 w-24 shrink-0 items-center justify-center rounded-full bg-brk-primary text-3xl font-black text-brk-on-primary">
                    {data.teacher.name.trim().charAt(0).toLocaleUpperCase('vi-VN')}
                  </span>
                )}
                <div>
                  <Link href={`/giang-vien/${data.teacher.id}`} className="text-xl font-extrabold text-brk-primary hover:underline">{data.teacher.name}</Link>
                  {data.teacher.headline && <p className="mt-1 font-semibold text-brk-accent">{data.teacher.headline}</p>}
                  {data.teacher.introduction && <p className="mt-3 whitespace-pre-wrap leading-7 text-brk-muted">{data.teacher.introduction}</p>}
                </div>
              </div>
            </section>
          )}

          {data.testimonials.length > 0 && (
            <section className="mt-6 rounded-3xl border border-brk-outline bg-brk-surface p-6 sm:p-8">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h2 className="text-2xl font-black text-brk-primary">Đánh giá của học viên</h2>
                <AcademyStars rating={course.rating} count={course.ratingCount} />
              </div>
              <div className="mt-5 grid gap-4 md:grid-cols-2">
                {data.testimonials.map(item => (
                  <figure key={item.id} className="rounded-2xl border border-brk-outline bg-brk-background p-5">
                    <AcademyStars rating={item.rating} count={1} />
                    <blockquote className="mt-3 leading-7 text-brk-on-surface">“{item.content}”</blockquote>
                    <figcaption className="mt-4 flex items-center gap-3">
                      {item.avatar ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={item.avatar} alt="" loading="lazy" className="h-10 w-10 rounded-full object-cover" />
                      ) : (
                        <span className="flex h-10 w-10 items-center justify-center rounded-full bg-brk-primary font-bold text-brk-on-primary">
                          {item.name.trim().charAt(0).toLocaleUpperCase('vi-VN')}
                        </span>
                      )}
                      <span>
                        <span className="block font-bold text-brk-primary">{item.name}</span>
                        {item.role && <span className="block text-xs text-brk-muted">{item.role}</span>}
                      </span>
                    </figcaption>
                  </figure>
                ))}
              </div>
            </section>
          )}

          {data.salesContent.faq.length > 0 && (
            <section className="mt-6 rounded-3xl border border-brk-outline bg-brk-surface p-6 sm:p-8">
              <h2 className="text-2xl font-black text-brk-primary">Câu hỏi thường gặp</h2>
              <div className="mt-5 divide-y divide-brk-outline rounded-2xl border border-brk-outline">
                {data.salesContent.faq.map(item => (
                  <details key={item.question} className="group">
                    <summary className="flex cursor-pointer list-none items-center justify-between gap-4 px-4 py-3.5 font-semibold hover:bg-brk-background">
                      {item.question}
                      <ChevronDown className="h-4 w-4 shrink-0 text-brk-muted transition group-open:rotate-180" aria-hidden="true" />
                    </summary>
                    <p className="whitespace-pre-wrap px-4 pb-4 leading-7 text-brk-muted">{item.answer}</p>
                  </details>
                ))}
              </div>
            </section>
          )}
        </div>

        <aside className="rounded-3xl border border-brk-outline bg-brk-surface p-6 lg:sticky lg:top-36" style={{ boxShadow: '0 16px 36px color-mix(in srgb, var(--color-on-surface) 12%, transparent)' }}>
          <p className="text-sm font-bold uppercase tracking-wide text-brk-muted">Học phí</p>
          <p className="mt-2 text-4xl font-black" style={{ color: 'color-mix(in srgb, var(--color-accent) 72%, var(--color-primary))' }}>
            {formatAcademyPrice(course.phi_coc)}
          </p>
          <div className="mt-5 grid gap-2">
            <AcademyBuyButton course={course} viewer={viewer} className="w-full" />
            {data.lessons.length > 0 && (
              <a href="#giao-trinh" className="inline-flex min-h-11 items-center justify-center rounded-xl border border-brk-primary px-5 font-bold text-brk-primary hover:bg-brk-background">
                Xem giáo trình
              </a>
            )}
          </div>
          <ul className="mt-6 grid gap-3 text-sm text-brk-muted">
            {data.lessons.length > 0 && <li className="flex gap-2"><BookOpen className="h-4 w-4 shrink-0 text-brk-accent" /> {data.lessons.length} bài học</li>}
            {course.activeStudentCount > 0 && <li className="flex gap-2"><Users className="h-4 w-4 shrink-0 text-brk-accent" /> {course.activeStudentCount.toLocaleString('vi-VN')} học viên đang học</li>}
            {course.rating != null && <li><AcademyStars rating={course.rating} count={course.ratingCount} /></li>}
            <li className="flex gap-2"><Check className="h-4 w-4 shrink-0 text-brk-accent" /> Thanh toán QR và kích hoạt tự động theo luồng hiện có</li>
          </ul>
        </aside>
      </div>

      {data.related.length > 0 && (
        <section className="mt-12">
          <h2 className="text-2xl font-black text-brk-primary sm:text-3xl">Khóa học liên quan</h2>
          <div className="mt-5 grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
            {data.related.map(item => <AcademyCourseCard key={item.id} course={item} viewer={viewer} />)}
          </div>
        </section>
      )}
    </main>
  )
}
