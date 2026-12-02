'use client'

import React, { useEffect, useState } from 'react'
import { usePathname } from 'next/navigation'

// Footer điều khiển cố định của nhánh nền tảng mặc định (vd giautoandien.io.vn) — Phần B GĐ1.
// Nhánh này không có shell bọc ngoài (mỗi trang tự gắn MainHeader), nên footer gắn ở
// cấp layout dạng fixed, kèm chừa khoảng đáy cho nội dung (class has-platform-footer).
// Bộ nút theo ngữ cảnh và KHÔNG trùng MainHeader (đã có: trang chủ/menu, chuông
// thông báo, icon ❓ trợ lý, tài khoản):
// - Trang thường: Chia sẻ · Lên đầu trang
// - Chi tiết khóa học: Vào học (chính) · Chia sẻ
// - Trang học bài: Chia sẻ (thanh tab của CoursePlayer nằm ngay phía trên)
// Ẩn ở khu quản trị và trang xác thực (đã có khung tác vụ riêng).
const HIDDEN_PREFIXES = ['/tools', '/admin', '/management', '/login', '/register', '/forgot-password']

export default function PlatformFooter() {
  const pathname = usePathname() || '/'
  const [copied, setCopied] = useState(false)

  const learning = /^\/(?:courses|khoa-hoc)\/[^/]+\/learn\/?$/.test(pathname)
  const courseDetail = /^\/(?:khoa-hoc|courses)\/[^/]+\/?$/.test(pathname)
  const hidden = HIDDEN_PREFIXES.some(p => pathname === p || pathname.startsWith(p + '/'))

  useEffect(() => {
    // Trang học bài tự chừa khoảng bằng thanh tab + offset; trang thường cần
    // padding đáy để nội dung cuối không bị footer che.
    document.body.classList.toggle('has-platform-footer', !hidden && !learning)
    return () => document.body.classList.remove('has-platform-footer')
  }, [hidden, learning])

  if (hidden) return null

  const share = async () => {
    const url = window.location.href
    try {
      if (navigator.share) {
        await navigator.share({ url, title: document.title })
        return
      }
      throw new Error('no-share')
    } catch {
      try {
        await navigator.clipboard.writeText(url)
        setCopied(true)
        setTimeout(() => setCopied(false), 1600)
      } catch {}
    }
  }

  const btn =
    'flex min-h-12 flex-1 sm:flex-none flex-col sm:flex-row items-center justify-center gap-0.5 sm:gap-2 rounded-xl px-3 text-[11px] sm:text-sm font-semibold text-zinc-600 dark:text-zinc-300 hover:bg-zinc-900/5 dark:hover:bg-white/10 transition-colors'

  return (
    <footer className="fixed inset-x-0 bottom-0 z-30 border-t border-zinc-200 bg-white/95 pb-[env(safe-area-inset-bottom)] backdrop-blur dark:border-zinc-800 dark:bg-zinc-900/95" aria-label="Thanh tính năng">
      <div className="mx-auto flex max-w-7xl items-stretch justify-around gap-1 px-2 py-2 sm:justify-center sm:gap-2">
        {courseDetail && (
          <a href={`${pathname.replace(/\/$/, '')}/learn`} className={`${btn} flex-[1.5] bg-orange-500 text-white hover:bg-orange-600 sm:flex-none sm:px-6 dark:text-white`}>
            <svg viewBox="0 0 24 24" className="h-5 w-5" fill="currentColor" aria-hidden="true"><path d="M8 5.5v13l11-6.5z" /></svg>
            <span>Vào học</span>
          </a>
        )}
        <button type="button" onClick={() => void share()} className={btn}>
          {copied ? (
            <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true"><path d="m5 13 4 4L19 7" /></svg>
          ) : (
            <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><circle cx="6" cy="12" r="2.5" /><circle cx="17.5" cy="5.5" r="2.5" /><circle cx="17.5" cy="18.5" r="2.5" /><path d="m8.2 10.8 7-4M8.2 13.2l7 4" /></svg>
          )}
          <span>{copied ? 'Đã chép link' : 'Chia sẻ'}</span>
        </button>
        {!learning && !courseDetail && (
          <button type="button" onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })} className={btn}>
            <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="M12 19V5m-6 6 6-6 6 6" /></svg>
            <span>Lên đầu trang</span>
          </button>
        )}
      </div>
    </footer>
  )
}
