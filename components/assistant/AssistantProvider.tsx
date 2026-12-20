'use client'

import React, { createContext, useContext, useState, useCallback, useEffect, useRef, type ReactNode } from 'react'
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
  prefetchGuide: () => void
  displayMode: DisplayMode
  guideData: AssistantGuideData | null
  toolGuideData: AssistantGuideData | null
  activeTab: 'guide' | 'features'
  setActiveTab: (tab: 'guide' | 'features') => void
}

const AssistantContext = createContext<AssistantContextType | null>(null)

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

export function AssistantProvider({ children }: { children: ReactNode }) {
  const pathname = usePathname()
  const { data: session } = useSession()
  const role = (session?.user as { role?: string } | undefined)?.role || ''
  const [isOpen, setIsOpen] = useState(false)
  const [displayMode, setDisplayMode] = useState<DisplayMode>('icon')
  const [guideData, setGuideData] = useState<AssistantGuideData | null>(null)
  const [toolGuideData, setToolGuideData] = useState<AssistantGuideData | null>(null)
  const [activeTab, setActiveTab] = useState<'guide' | 'features'>('guide')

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

  // [Tối ưu Vercel 21/12/2026] Tải lười: trước đây mỗi lần chuyển trang
  // đều gọi /api/assistant-guide (2–4 truy vấn DB) dù khách không mở trợ
  // lý. Nay chỉ tải khi mở popup, hoặc prefetch khi rê chuột/focus vào
  // nút trợ lý. Đánh đổi: icon header không còn hiệu ứng "trang có hướng
  // dẫn"/avatar video trước khi tải lần đầu. Route lọc theo role nên
  // không cache CDN.
  const loadedKeyRef = useRef<string | null>(null)
  const ensureGuide = useCallback(() => {
    const key = pathname + '|' + role
    if (loadedKeyRef.current === key) return
    loadedKeyRef.current = key
    void fetchGuide(pathname, role)
  }, [pathname, role, fetchGuide])

  const setIsOpenWithLoad = useCallback((open: boolean) => {
    if (open) ensureGuide()
    setIsOpen(open)
  }, [ensureGuide])

  useEffect(() => {
    setIsOpen(false)
    loadedKeyRef.current = null
    setGuideData(null)
    setToolGuideData(null)
  }, [pathname, role])

  useEffect(() => {
    fetch('/api/assistant-guide/config').then(r => r.json()).then(json => {
      if (json.success) setDisplayMode(json.data.displayMode)
    }).catch(() => {})
  }, [])

  return (
    <AssistantContext.Provider value={{
      isOpen, setIsOpen: setIsOpenWithLoad, prefetchGuide: ensureGuide, displayMode, guideData, toolGuideData,
      activeTab, setActiveTab,
    }}>
      {children}
      {isOpen && <AssistantPopup />}
    </AssistantContext.Provider>
  )
}

