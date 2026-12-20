'use client'

import React from 'react'
import { useFloatingAssistantOptional } from './AssistantProvider'

// Icon "?" trên header — cùng cỡ với các icon khác trên header (nút 36px,
// dấu ? 20px) ở cả 2 trạng thái theo trang hiện tại:
// - Trang CÓ bài hướng dẫn: thêm hiệu ứng gây chú ý (vòng sáng + lật 3D).
// - Trang CHƯA có bài: màu tối, đứng im.
export default function AssistantHeaderIcon({ tone = 'dark' }: { tone?: 'dark' | 'light' }) {
  const assistant = useFloatingAssistantOptional()
  if (!assistant) return null
  const { setIsOpen, prefetchGuide, displayMode, guideData, toolGuideData } = assistant
  const hasGuide = !!(guideData || toolGuideData)

  return (
    <button
      onClick={() => setIsOpen(true)}
      onMouseEnter={prefetchGuide}
      onFocus={prefetchGuide}
      className={`shrink-0 flex items-center justify-center rounded-lg ${tone === 'light' ? 'hover:bg-brk-background' : 'hover:bg-white/10'} transition-colors overflow-hidden ${hasGuide ? 'header-icon-attention' : ''}`}
      style={{ width: '36px', height: '36px' }}
      title={hasGuide ? 'Trang này có hướng dẫn — bấm để xem' : 'Trợ lý hướng dẫn'}
      aria-label={hasGuide ? 'Mở trợ lý hướng dẫn (trang này có hướng dẫn)' : 'Mở trợ lý hướng dẫn'}
    >
      {displayMode === 'avatar' && guideData?.agentVideoUrl ? (
        <div className="w-9 h-9 rounded-full overflow-hidden border-2 border-white/30">
          <video
            src={guideData.agentVideoUrl}
            autoPlay
            loop
            muted
            playsInline
            className="w-full h-full object-cover"
          />
        </div>
      ) : hasGuide ? (
        <span
          className="inline-block text-[20px] leading-none"
          style={{
            animation: 'headerIcon3d 3s ease-in-out infinite',
            transformStyle: 'preserve-3d',
            perspective: '500px',
            filter: 'drop-shadow(0 0 6px rgba(250, 204, 21, 0.85))',
          }}
        >
          ❓
        </span>
      ) : (
        <span
          className="inline-block text-[20px] leading-none"
          style={{ filter: 'grayscale(1) brightness(0.5)', opacity: 0.6 }}
        >
          ❓
        </span>
      )}
      <style>{`
        @keyframes headerIcon3d {
          0%, 100% { transform: perspective(500px) rotateY(0deg) scale(1); }
          50% { transform: perspective(500px) rotateY(180deg) scale(1.12); }
        }
        @keyframes headerIconRing {
          0% { box-shadow: 0 0 0 0 rgba(250, 204, 21, 0.55); }
          70% { box-shadow: 0 0 0 9px rgba(250, 204, 21, 0); }
          100% { box-shadow: 0 0 0 0 rgba(250, 204, 21, 0); }
        }
        .header-icon-attention {
          animation: headerIconRing 2s ease-out infinite;
          border-radius: 9999px;
        }
      `}</style>
    </button>
  )
}
