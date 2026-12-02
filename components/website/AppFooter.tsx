'use client'

import React, { useState } from 'react'
import { useFloatingAssistantOptional } from '@/components/assistant/AssistantProvider'
import { useFooterConfig } from '@/components/footer/useFooterConfig'
import type { FooterContextKey } from '@/lib/footer-config'

// Footer điều khiển cố định của trang thương hiệu (DomainShell) — Phần B.
// Bộ nút + thứ tự lấy từ cấu hình quản trị (GĐ2, /api/footer-config) và
// KHÔNG trùng với header của shell (đã có: thương hiệu, menu trang,
// Đăng nhập/Tài khoản). Thanh tab của CoursePlayer nằm ngay phía trên
// ở trang học bài.
export default function AppFooter({
  path,
  learning,
  courseDetail,
  primary,
  onPrimary,
}: {
  path: string
  learning: boolean
  courseDetail: boolean
  primary: string
  onPrimary: string
}) {
  const assistant = useFloatingAssistantOptional()
  const [copied, setCopied] = useState(false)
  const { config, buttonsFor } = useFooterConfig('domain')
  const hasGuide = !!(assistant?.guideData || assistant?.toolGuideData)

  const contextKey: FooterContextKey = learning ? 'learn' : courseDetail ? 'courseDetail' : 'general'
  const buttons = config.enabled ? buttonsFor(contextKey) : []
  if (buttons.length === 0) return null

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

  const toTop = () => {
    document.querySelector('[data-website-scroll]')?.scrollTo({ top: 0, behavior: 'smooth' })
  }

  const btn =
    'flex min-h-12 flex-1 sm:flex-none flex-col sm:flex-row items-center justify-center gap-0.5 sm:gap-2 rounded-xl px-3 text-[11px] sm:text-sm font-semibold text-brk-on-surface/75 hover:bg-brk-primary/5 transition-colors'

  const renderButton = (id: string) => {
    switch (id) {
      case 'enroll':
        return (
          <a
            key={id}
            href={`${path.replace(/\/$/, '')}/learn`}
            className={`${btn} flex-[1.5] sm:flex-none sm:px-6`}
            style={{ background: primary, color: onPrimary }}
          >
            <svg viewBox="0 0 24 24" className="h-5 w-5" fill="currentColor" aria-hidden="true"><path d="M8 5.5v13l11-6.5z" /></svg>
            <span>Vào học</span>
          </a>
        )
      case 'assistant':
        if (!assistant) return null
        return (
          <button key={id} type="button" onClick={() => assistant.setIsOpen(true)} className={`${btn} ${hasGuide ? 'app-footer-attention' : ''}`}>
            {hasGuide ? (
              <span className="inline-block text-[22px] leading-none app-footer-flip" aria-hidden="true">❓</span>
            ) : (
              <span className="inline-block text-[15px] leading-none" style={{ filter: 'grayscale(1) brightness(0.5)', opacity: 0.6 }} aria-hidden="true">❓</span>
            )}
            <span>Trợ lý</span>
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
          <button key={id} type="button" onClick={toTop} className={btn}>
            <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="M12 19V5m-6 6 6-6 6 6" /></svg>
            <span>Lên đầu trang</span>
          </button>
        )
      default:
        return null
    }
  }

  return (
    <footer className="flex-none border-t border-brk-outline bg-brk-surface pb-[env(safe-area-inset-bottom)]" aria-label="Thanh tính năng">
      <div className="mx-auto flex max-w-7xl items-stretch justify-around gap-1 px-2 py-2 sm:justify-center sm:gap-2">
        {buttons.map(renderButton)}
      </div>
      <style>{`
        @keyframes appFooterFlip {
          0%, 100% { transform: perspective(500px) rotateY(0deg) scale(1); }
          50% { transform: perspective(500px) rotateY(180deg) scale(1.12); }
        }
        @keyframes appFooterRing {
          0% { box-shadow: 0 0 0 0 rgba(250, 204, 21, 0.45); }
          70% { box-shadow: 0 0 0 8px rgba(250, 204, 21, 0); }
          100% { box-shadow: 0 0 0 0 rgba(250, 204, 21, 0); }
        }
        .app-footer-flip { animation: appFooterFlip 3s ease-in-out infinite; filter: drop-shadow(0 0 5px rgba(250, 204, 21, 0.85)); }
        .app-footer-attention { animation: appFooterRing 2s ease-out infinite; }
      `}</style>
    </footer>
  )
}
