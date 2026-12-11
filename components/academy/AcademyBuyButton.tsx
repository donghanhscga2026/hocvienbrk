'use client'

import { useState } from 'react'
import dynamic from 'next/dynamic'
import { useRouter } from 'next/navigation'
import { enrollInCourseAction } from '@/app/actions/course-actions'
import { getClientRef } from '@/lib/affiliate/get-client-ref'
import type { AcademyCourseCardData, AcademyViewer } from '@/lib/academy/data'

const RegistrationFlowModal = dynamic(
  () => import('@/components/course-page/RegistrationFlowModal'),
  {
    ssr: false,
    loading: () => (
      <div role="status" className="fixed bottom-4 left-1/2 z-[250] -translate-x-1/2 rounded-xl border border-brk-outline bg-brk-surface px-5 py-3 text-sm text-brk-on-surface">
        Đang mở…
      </div>
    ),
  },
)

export default function AcademyBuyButton({
  course, viewer, className = '',
}: {
  course: AcademyCourseCardData
  viewer: AcademyViewer
  className?: string
}) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const enrollment = viewer.enrollments[course.id]
  const isActive = enrollment?.status === 'ACTIVE' || enrollment?.status === 'COMPLETED'
  const label = isActive
    ? 'Vào học'
    : enrollment?.status === 'PENDING'
      ? 'Tiếp tục thanh toán'
      : course.phi_coc === 0 ? 'Đăng ký miễn phí' : 'Mua ngay'

  async function act() {
    setError('')
    if (isActive) {
      router.push(`/courses/${course.id_khoa}/learn`)
      return
    }
    if (viewer.userId == null) {
      router.push(`/login?callbackUrl=${encodeURIComponent(`/khoa-hoc/${course.id_khoa}`)}`)
      return
    }
    if (course.phi_coc === 0 && enrollment?.status !== 'PENDING') {
      setLoading(true)
      try {
        const result = await enrollInCourseAction(course.id, getClientRef())
        if (result.success) router.push(`/courses/${course.id_khoa}/learn`)
        else setError(result.message || 'Chưa đăng ký được khóa học.')
      } catch (caught) {
        setError(caught instanceof Error ? caught.message : 'Chưa đăng ký được khóa học.')
      } finally {
        setLoading(false)
      }
      return
    }
    setOpen(true)
  }

  return (
    <>
      <button
        type="button"
        onClick={() => void act()}
        disabled={loading}
        className={`inline-flex min-h-11 items-center justify-center rounded-xl bg-brk-accent px-5 py-2.5 text-sm font-bold text-brk-on-accent transition hover:brightness-110 disabled:opacity-60 ${className}`}
      >
        {loading ? 'Đang xử lý…' : label}
      </button>
      {error && <p role="alert" className="mt-2 text-sm font-medium text-brk-accent">{error}</p>}
      {open && (
        <RegistrationFlowModal
          course={course}
          userPhone={viewer.userPhone}
          userId={viewer.userId}
          initialEnrollment={enrollment ? { id: enrollment.enrollmentId, status: enrollment.status } : undefined}
          onClose={() => { setOpen(false); router.refresh() }}
          onEnrolled={() => router.refresh()}
        />
      )}
    </>
  )
}
