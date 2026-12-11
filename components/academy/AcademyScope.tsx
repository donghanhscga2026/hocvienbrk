import type { CSSProperties, ReactNode } from 'react'

/**
 * Phạm vi theme academy: CSS variables lấy từ Theme.colors của SiteProfile.
 * Dùng ở shell deployment academy và quanh nội dung opt-in trên classic.
 */
export default function AcademyScope({
  style, dark, children, className = '',
}: {
  style: CSSProperties
  dark: boolean
  children: ReactNode
  className?: string
}) {
  return (
    <div
      data-academy-theme={dark ? 'dark' : 'light'}
      className={`bg-brk-background text-brk-on-surface ${className}`}
      style={style}
    >
      {children}
    </div>
  )
}
