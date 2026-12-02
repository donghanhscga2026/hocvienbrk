'use client'

import React, { createContext, useContext, useState, useCallback, useEffect, type ReactNode } from 'react'
import { usePathname } from 'next/navigation'
import { useSession } from 'next-auth/react'
import AssistantPopup from './AssistantPopup'

export type DisplayMode = 'icon' | 'avatar'

export interface AssistantGuideSection {
  type: 'color_legend' | 'features' | 'text' | 'tips'
  title: string
  items?: Array<{
    color?: string
    label?: string
    desc?: string
    feature?: string
    text?: string
  }>
  content?: string
}

export interface AssistantGuideStep {
  id: number
  stepOrder: number
  title: string
  body: string | null
  imageUrl: string | null
  videoUrl: string | null
  targetSelector: string | null
}

export interface AssistantGuideData {
  id: number
  pagePath: string | null
  title: string
  script: string | null
  textContent: string | null
  videoUrl: string | null
  agentVideoUrl: string | null
  toolSlug: string | null
  sections: AssistantGuideSection[] | null
  roles: string[]
  steps: AssistantGuideStep[]
}

interface AssistantContextType {
  isOpen: boolean
  setIsOpen: (open: boolean) => void
  displayMode: DisplayMode
  guideData: AssistantGuideData | null
  toolGuideData: AssistantGuideData | null
  activeTab: 'guide' | 'features'
  setActiveTab: (tab: 'guide' | 'features') => void
  showToast: boolean
  dismissToast: () => void
}

const AssistantContext = createContext<AssistantContextType | null>(null)

const TOAST_SEEN_KEY = 'assist_toast_seen'

export function useFloatingAssistant() {
  const ctx = useContext(AssistantContext)
  if (!ctx) throw new Error('useFloatingAssistant must be used within AssistantProvider')
  return ctx
}

// Bản không ném lỗi: dùng cho các thành phần header có thể được render độc lập
// (ngoài AssistantProvider) — không có provider thì coi như không có trợ lý.
export function useFloatingAssistantOptional() {
  return useContext(AssistantContext)
}

export function AssistantProvider({ children, toastEnabled = true }: { children: ReactNode; toastEnabled?: boolean }) {
  const pathname = usePathname()
  const { data: session } = useSession()
  const role = (session?.user as { role?: string } | undefined)?.role || ''
  const [isOpen, setIsOpen] = useState(false)
  const [displayMode, setDisplayMode] = useState<DisplayMode>('icon')
  const [guideData, setGuideData] = useState<AssistantGuideData | null>(null)
  const [toolGuideData, setToolGuideData] = useState<AssistantGuideData | null>(null)
  const [activeTab, setActiveTab] = useState<'guide' | 'features'>('guide')
  const [showToast, setShowToast] = useState(false)

  const fetchGuide = useCallback(async (pagePath: string, userRole: string) => {
    try {
      const params = new URLSearchParams({ pagePath })
      if (userRole) params.set('role', userRole)
      const res = await fetch(`/api/assistant-guide?${params.toString()}`)
      const json = await res.json()
      if (json.success && json.data) {
        if (json.data.pageGuide) {
          setGuideData(json.data.pageGuide)
        }
        if (json.data.toolGuide) {
          setToolGuideData(json.data.toolGuide)
          if (json.data.toolGuide.sections) {
            setActiveTab('features')
          }
        }
      } else {
        setGuideData(null)
        setToolGuideData(null)
      }
    } catch {
      setGuideData(null)
      setToolGuideData(null)
    }
  }, [])

  useEffect(() => {
    setIsOpen(false)
    void Promise.resolve().then(() => fetchGuide(pathname, role))
  }, [pathname, role, fetchGuide])

  useEffect(() => {
    if (!toastEnabled || (!guideData && !toolGuideData)) return
    const seen: Record<string, boolean> = JSON.parse(localStorage.getItem(TOAST_SEEN_KEY) || '{}')
    if (!seen[pathname]) {
      const timer = setTimeout(() => setShowToast(true), 2000)
      return () => clearTimeout(timer)
    }
  }, [pathname, guideData, toolGuideData, toastEnabled])

  useEffect(() => {
    fetch('/api/assistant-guide/config').then(r => r.json()).then(json => {
      if (json.success) setDisplayMode(json.data.displayMode)
    }).catch(() => {})
  }, [])

  const dismissToast = useCallback(() => {
    setShowToast(false)
    try {
      const seen: Record<string, boolean> = JSON.parse(localStorage.getItem(TOAST_SEEN_KEY) || '{}')
      seen[pathname] = true
      localStorage.setItem(TOAST_SEEN_KEY, JSON.stringify(seen))
    } catch {}
  }, [pathname])

  const hasGuide = !!(guideData || toolGuideData)

  return (
    <AssistantContext.Provider value={{
      isOpen, setIsOpen, displayMode, guideData, toolGuideData,
      activeTab, setActiveTab, showToast, dismissToast,
    }}>
      {children}
      {toastEnabled && showToast && hasGuide && (
        <AssistantToast
          guideData={guideData}
          toolGuideData={toolGuideData}
          onOpen={() => { setIsOpen(true); dismissToast() }}
          onDismiss={dismissToast}
        />
      )}
      {isOpen && <AssistantPopup />}
    </AssistantContext.Provider>
  )
}

function AssistantToast({
  guideData, toolGuideData, onOpen, onDismiss,
}: {
  guideData: AssistantGuideData | null
  toolGuideData: AssistantGuideData | null
  onOpen: () => void
  onDismiss: () => void
}) {
  // Không tự tắt nữa — giữ đến khi user bấm "Xem" hoặc "Để sau" (trước đây tự tắt sau 5s nên dễ bỏ lỡ)
  return (
    <div className="fixed bottom-6 right-6 z-[300] animate-slide-up">
      <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 p-4 max-w-xs">
        <div className="flex items-start gap-3">
          <span className="text-2xl shrink-0 mt-0.5">💡</span>
          <div className="min-w-0">
            <p className="text-sm font-bold text-slate-800">
              {guideData?.title || toolGuideData?.title || 'Trợ lý ảo'}
            </p>
            <p className="text-xs text-slate-500 mt-0.5">
              Trang này có hướng dẫn, bấm xem để biết thêm.
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2 mt-3">
          <button
            onClick={onOpen}
            className="flex-1 py-1.5 bg-gradient-to-r from-violet-600 to-purple-600 text-white text-xs font-bold rounded-lg hover:opacity-90 transition-opacity"
          >
            Xem
          </button>
          <button
            onClick={onDismiss}
            className="py-1.5 px-3 bg-slate-100 text-slate-600 text-xs font-bold rounded-lg hover:bg-slate-200 transition-colors"
          >
            Để sau
          </button>
        </div>
      </div>
      <style>{`
        @keyframes slideUp {
          from { opacity: 0; transform: translateY(20px); }
          to { opacity: 1; transform: translateY(0); }
        }
        .animate-slide-up {
          animation: slideUp 0.3s ease-out;
        }
      `}</style>
    </div>
  )
}
