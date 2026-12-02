'use client'

import { useEffect, useState } from 'react'
import {
  DEFAULT_FOOTER_CONFIG,
  footerButtonsFor,
  sanitizeFooterConfig,
  type FooterBranch,
  type FooterConfig,
  type FooterContextKey,
} from '@/lib/footer-config'

// Nạp cấu hình thanh tính năng từ /api/footer-config. Trong lúc chờ (hoặc khi
// lỗi mạng) dùng cấu hình mặc định để footer hiển thị ngay, không nhấp nháy.
export function useFooterConfig(branch: FooterBranch) {
  const [config, setConfig] = useState<FooterConfig>(DEFAULT_FOOTER_CONFIG)

  useEffect(() => {
    let cancelled = false
    fetch('/api/footer-config')
      .then(r => r.json())
      .then(json => {
        if (!cancelled && json?.success) setConfig(sanitizeFooterConfig(json.data))
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [])

  return {
    config,
    buttonsFor: (context: FooterContextKey) => footerButtonsFor(config, branch, context),
  }
}
