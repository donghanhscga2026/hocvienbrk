import Link from 'next/link'
import { BookOpen, Star, Users } from 'lucide-react'
import { isValidImageUrl } from '@/lib/image-validation'
import type { AcademyCourseCardData, AcademyViewer } from '@/lib/academy/data'
import AcademyBuyButton from './AcademyBuyButton'

export function formatAcademyPrice(value: number) {
  return value === 0 ? 'Miễn phí' : `${value.toLocaleString('vi-VN')}đ`
}

export function AcademyStars({ rating, count }: { rating: number | null; count: number }) {
  if (rating == null || count === 0) return null
  return (
    <span className="inline-flex items-center gap-1 text-sm" aria-label={`Đánh giá ${rating} trên 5 từ ${count} nhận xét`}>
      <span className="flex" aria-hidden="true">
        {[1, 2, 3, 4, 5].map(star => (
          <Star
            key={star}
            className="h-4 w-4"
            style={{
              color: star <= Math.round(rating) ? 'var(--color-accent)' : 'var(--color-outline)',
              fill: star <= Math.round(rating) ? 'var(--color-accent)' : 'transparent',
            }}
          />
        ))}
      </span>
      <strong className="text-brk-on-surface">{rating.toLocaleString('vi-VN')}</strong>
      <span className="text-brk-muted">({count})</span>
    </span>
  )
}

export default function AcademyCourseCard({
  course, viewer,
}: {
  course: AcademyCourseCardData
  viewer: AcademyViewer
}) {
  const href = `/khoa-hoc/${course.id_khoa}`
  return (
    <article
      className="flex h-full flex-col overflow-hidden rounded-2xl border border-brk-outline bg-brk-surface"
      style={{ boxShadow: '0 10px 28px color-mix(in srgb, var(--color-on-surface) 10%, transparent)' }}
    >
      <Link href={href} className="relative block aspect-[16/9] overflow-hidden bg-brk-background">
        {isValidImageUrl(course.link_anh_bia) ? (
          // Ảnh khóa học có thể đến từ nhiều host do giảng viên cấu hình.
          // eslint-disable-next-line @next/next/no-img-element
          <img src={course.link_anh_bia!} alt={course.name_lop} loading="lazy" className="h-full w-full object-cover" />
        ) : (
          <span
            className="flex h-full w-full items-center justify-center px-6 text-center text-xl font-extrabold text-brk-on-primary"
            style={{ background: 'linear-gradient(135deg, var(--color-primary), color-mix(in srgb, var(--color-primary) 55%, var(--color-accent)))' }}
          >
            {course.name_lop}
          </span>
        )}
        <span className="absolute left-3 top-3 rounded-full bg-brk-primary px-3 py-1 text-xs font-bold text-brk-on-primary">
          {course.categoryName || course.category || 'Khóa học'}
        </span>
        {course.phi_coc === 0 && (
          <span className="absolute right-3 top-3 rounded-full bg-brk-accent px-3 py-1 text-xs font-bold text-brk-on-accent">
            Miễn phí
          </span>
        )}
      </Link>
      <div className="flex flex-1 flex-col p-4">
        <div className="flex min-h-6 items-center justify-between gap-2">
          <AcademyStars rating={course.rating} count={course.ratingCount} />
          {course.activeStudentCount > 0 && (
            <span className="inline-flex items-center gap-1 text-xs text-brk-muted">
              <Users className="h-4 w-4" aria-hidden="true" />
              {course.activeStudentCount.toLocaleString('vi-VN')} học viên
            </span>
          )}
        </div>
        <h3 className="mt-2 line-clamp-2 text-base font-extrabold leading-snug text-brk-primary">
          <Link href={href} className="hover:underline">{course.name_lop}</Link>
        </h3>
        {course.teacherName && <p className="mt-2 text-sm text-brk-muted">{course.teacherName}</p>}
        {course.mo_ta_ngan && <p className="mt-2 line-clamp-2 text-sm leading-6 text-brk-muted">{course.mo_ta_ngan}</p>}
        <div className="mt-auto pt-4">
          {course.lessonCount > 0 && (
            <p className="mb-3 inline-flex items-center gap-1.5 text-xs font-medium text-brk-muted">
              <BookOpen className="h-4 w-4" aria-hidden="true" /> {course.lessonCount} bài học
            </p>
          )}
          <div className="flex items-end justify-between gap-3">
            <p
              className="text-lg font-extrabold"
              style={{ color: 'color-mix(in srgb, var(--color-accent) 72%, var(--color-primary))' }}
            >
              {formatAcademyPrice(course.phi_coc)}
            </p>
            <AcademyBuyButton course={course} viewer={viewer} />
          </div>
        </div>
      </div>
    </article>
  )
}
