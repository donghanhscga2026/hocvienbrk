'use client'

import React, { useEffect, useState } from 'react'
import { usePathname } from 'next/navigation'
import { useSession } from 'next-auth/react'
import dynamic from 'next/dynamic'
import { useFooterConfig } from '@/components/footer/useFooterConfig'
import type { FooterContextKey } from '@/lib/footer-config'

const ShareModal = dynamic(() => import('@/components/share/ShareModal'), { ssr: false })

// Footer điều khiển cố định của nhánh nền tảng mặc định (vd giautoandien.io.vn).
// Bộ nút + thứ tự lấy từ cấu hình quản trị (Phần B GĐ2, /api/footer-config);
// màu sắc dùng token brk theo theme giống MainHeader cho đồng bộ.
// Nút Chia sẻ gánh luôn tính năng chia sẻ link affiliate (trước nằm ở icon
// trên header, đã ẩn khỏi header): đã đăng nhập thì mở hộp thoại chia sẻ
// affiliate, chưa đăng nhập thì chia sẻ link trang hiện tại như cũ.
// Ẩn ở khu quản trị và trang xác thực (đã có khung tác vụ riêng).
const HIDDEN_PREFIXES = ['/tools', '/admin', '/management', '/login', '/register', '/forgot-password']

export default function PlatformFooter() {
  const pathname = usePathname() || '/'
  const [copied, setCopied] = useState(false)
  const [showShare, setShowShare] = useState(false)
  const { data: session } = useSession()
  const userId = session?.user?.id != null ? String(session.user.id) : null
  const { config, buttonsFor } = useFooterConfig('platform')

  const learning = /^\/(?:courses|khoa-hoc)\/[^/]+\/learn\/?$/.test(pathname)
  const courseDetail = /^\/(?:khoa-hoc|courses)\/[^/]+\/?$/.test(pathname)
  const hidden = HIDDEN_PREFIXES.some(p => pathname === p || pathname.startsWith(p + '/'))
  const contextKey: FooterContextKey = learning ? 'learn' : courseDetail ? 'courseDetail' : 'general'
  const visible = !hidden && config.enabled
  const buttons = visible ? buttonsFor(contextKey) : []

  useEffect(() => {
    // Trang học bài tự chừa khoảng bằng thanh tab + offset; trang thường cần
    // padding đáy để nội dung cuối không bị footer che.
    document.body.classList.toggle('has-platform-footer', visible && !learning && buttons.length > 0)
    return () => document.body.classList.remove('has-platform-footer')
  }, [visible, learning, buttons.length])

  if (!visible || buttons.length === 0) return null

  const share = async () => {
    // Đã đăng nhập: mở hộp thoại chia sẻ link affiliate (gộp từ header xuống).
    if (userId) {
      setShowShare(true)
      return
    }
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
    'flex min-h-10 flex-1 sm:flex-none flex-row items-center justify-center gap-1.5 rounded-xl px-3 text-xs sm:text-sm font-semibold text-brk-on-surface/75 hover:bg-brk-background hover:text-brk-on-surface transition-colors'

  const renderButton = (id: string) => {
    switch (id) {
      case 'enroll':
        return (
          <a key={id} href={`${pathname.replace(/\/$/, '')}/learn`} className={`${btn} flex-[1.5] bg-brk-primary text-brk-on-primary hover:opacity-90 sm:flex-none sm:px-6`}>
            <svg viewBox="0 0 24 24" className="h-5 w-5" fill="currentColor" aria-hidden="true"><path d="M8 5.5v13l11-6.5z" /></svg>
            <span>Vào học</span>
          </a>
        )
      case 'care':
        return (
          <button key={id} type="button" onClick={() => window.dispatchEvent(new CustomEvent('care-qa:open'))} className={btn}>
            <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="M21 11.5a8.5 8.5 0 0 1-8.5 8.5c-1.5 0-3-.4-4.2-1.1L3 20l1.1-5.3A8.5 8.5 0 1 1 21 11.5Z" /><path d="M9.6 9.2a2.5 2.5 0 1 1 3.3 2.4c-.7.3-.9.8-.9 1.6" /><circle cx="12" cy="16.6" r="0.5" fill="currentColor" stroke="none" /></svg>
            <span>Hỏi đáp</span>
          </button>
        )
      case 'share':
        return (
          <button key={id} type="button" onClick={() => void share()} className={btn}>
            {copied ? (
              <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true"><path d="m5 13 4 4L19 7" /></svg>
            ) : (
              <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><circle cx="6" cy="12" r="2.5" /><circle cx="17.5" cy="5.5" r="2.5" /><circle cx="17.5" cy="18.5" r="2.5" /><path d="m8.2 10.8 7-4M8.2 13.2l7 4" /></svg>
            )}
            <span>{copied ? 'Đã chép link' : 'Chia sẻ'}</span>
          </button>
        )
      case 'toTop':
        return (
          <button key={id} type="button" onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })} className={btn}>
            <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="M12 19V5m-6 6 6-6 6 6" /></svg>
            <span>Lên đầu trang</span>
          </button>
        )
      default:
        return null
    }
  }

  return (
    <>
      <footer className="fixed inset-x-0 bottom-0 z-30 border-t border-brk-outline bg-brk-surface/95 pb-[env(safe-area-inset-bottom)] shadow-[0_-8px_24px_rgba(0,0,0,0.15)] backdrop-blur" aria-label="Thanh tính năng">
        <div className="mx-auto flex max-w-7xl items-stretch justify-around gap-1 px-2 py-1.5 sm:justify-center sm:gap-2">
          {buttons.map(renderButton)}
        </div>
      </footer>
      {showShare && (
        <ShareModal
          isOpen={showShare}
          onClose={() => setShowShare(false)}
          course={{ id_khoa: '', name_lop: 'Trang cá nhân - Cộng đồng MFC' }}
          affiliateCode={userId}
          shareType="header"
        />
      )}
    </>
  )
}
