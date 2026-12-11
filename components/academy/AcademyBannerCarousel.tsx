'use client'

import Link from 'next/link'
import { useEffect, useState } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import type { AcademyBanner } from '@/lib/academy/config'

export default function AcademyBannerCarousel({
  banners, fallbackTitle, fallbackSubtitle,
}: {
  banners: AcademyBanner[]
  fallbackTitle: string
  fallbackSubtitle: string
}) {
  const slides = banners.length ? banners : [{
    title: fallbackTitle, subtitle: fallbackSubtitle, imageUrl: '', href: '/khoa-hoc', ctaLabel: 'Xem khóa học',
  }]
  const [index, setIndex] = useState(0)
  useEffect(() => {
    if (slides.length < 2) return
    const timer = window.setInterval(() => setIndex(value => (value + 1) % slides.length), 6000)
    return () => window.clearInterval(timer)
  }, [slides.length])
  const slide = slides[Math.min(index, slides.length - 1)]

  return (
    <section aria-label="Banner nổi bật" className="relative min-h-72 overflow-hidden rounded-3xl bg-brk-primary text-brk-on-primary lg:min-h-96">
      {slide.imageUrl && (
        // Banner do quản trị site cấu hình.
        // eslint-disable-next-line @next/next/no-img-element
        <img src={slide.imageUrl} alt="" className="absolute inset-0 h-full w-full object-cover" />
      )}
      <div
        className="absolute inset-0"
        style={{ background: 'linear-gradient(90deg, color-mix(in srgb, var(--color-primary) 88%, transparent), color-mix(in srgb, var(--color-primary) 18%, transparent))' }}
      />
      <div className="relative flex min-h-72 max-w-2xl flex-col justify-center p-6 sm:p-10 lg:min-h-96">
        <h1 className="text-3xl font-black leading-tight sm:text-4xl lg:text-5xl">{slide.title || fallbackTitle}</h1>
        {(slide.subtitle || fallbackSubtitle) && (
          <p className="mt-4 max-w-xl text-base leading-7 sm:text-lg" style={{ opacity: 0.92 }}>
            {slide.subtitle || fallbackSubtitle}
          </p>
        )}
        {slide.href && (
          <Link href={slide.href} className="mt-7 inline-flex w-fit rounded-full bg-brk-accent px-6 py-3 font-bold text-brk-on-accent hover:brightness-110">
            {slide.ctaLabel || 'Khám phá ngay'}
          </Link>
        )}
      </div>
      {slides.length > 1 && (
        <>
          <button type="button" aria-label="Banner trước" onClick={() => setIndex((index - 1 + slides.length) % slides.length)} className="absolute left-3 top-1/2 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full bg-brk-surface text-brk-primary">
            <ChevronLeft className="h-5 w-5" />
          </button>
          <button type="button" aria-label="Banner tiếp theo" onClick={() => setIndex((index + 1) % slides.length)} className="absolute right-3 top-1/2 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full bg-brk-surface text-brk-primary">
            <ChevronRight className="h-5 w-5" />
          </button>
          <div className="absolute bottom-4 left-1/2 flex -translate-x-1/2 gap-2">
            {slides.map((item, itemIndex) => (
              <button
                key={`${item.title}-${itemIndex}`} type="button" aria-label={`Banner ${itemIndex + 1}`}
                aria-current={itemIndex === index}
                onClick={() => setIndex(itemIndex)}
                className="h-2.5 rounded-full"
                style={{
                  width: itemIndex === index ? 28 : 10,
                  background: itemIndex === index ? 'var(--color-accent)' : 'color-mix(in srgb, var(--color-on-primary) 55%, transparent)',
                }}
              />
            ))}
          </div>
        </>
      )}
    </section>
  )
}
