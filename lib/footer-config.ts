// Cấu hình thanh tính năng (footer điều khiển) — Phần B GĐ2.
// Một cấu hình chung lưu ở SystemConfig (key 'footer_buttons'); mỗi nhánh
// (platform/domain) chỉ hiển thị các nút thuộc nhánh của mình, theo đúng
// thứ tự trong cấu hình. Xem thêm app/api/footer-config/route.ts.

export type FooterBranch = 'platform' | 'domain'
export type FooterContextKey = 'general' | 'courseDetail' | 'learn'

export interface FooterButtonDef {
  id: string
  label: string
  branches: FooterBranch[]
  contexts: FooterContextKey[]
}

export const FOOTER_BUTTONS: FooterButtonDef[] = [
  { id: 'enroll', label: 'Vào học', branches: ['platform', 'domain'], contexts: ['courseDetail'] },
  { id: 'assistant', label: 'Trợ lý', branches: ['domain'], contexts: ['general', 'courseDetail', 'learn'] },
  { id: 'care', label: 'Hỏi đáp', branches: ['platform', 'domain'], contexts: ['learn'] },
  { id: 'share', label: 'Chia sẻ', branches: ['platform', 'domain'], contexts: ['general', 'courseDetail', 'learn'] },
  { id: 'toTop', label: 'Lên đầu trang', branches: ['platform', 'domain'], contexts: ['general'] },
]

export const FOOTER_CONTEXTS: Array<{ key: FooterContextKey; label: string }> = [
  { key: 'general', label: 'Trang thường' },
  { key: 'courseDetail', label: 'Chi tiết khóa học' },
  { key: 'learn', label: 'Trang học bài' },
]

export interface FooterConfig {
  enabled: boolean
  contexts: Record<FooterContextKey, string[]>
}

export const DEFAULT_FOOTER_CONFIG: FooterConfig = {
  enabled: true,
  contexts: {
    general: ['assistant', 'share', 'toTop'],
    courseDetail: ['enroll', 'share', 'assistant'],
    learn: ['assistant', 'care', 'share'],
  },
}

const MAX_BUTTONS_PER_CONTEXT = 5

export function sanitizeFooterConfig(input: unknown): FooterConfig {
  const raw = (input && typeof input === 'object' ? input : {}) as {
    enabled?: unknown
    contexts?: Record<string, unknown>
  }
  const contexts = {} as Record<FooterContextKey, string[]>
  for (const { key } of FOOTER_CONTEXTS) {
    const list = raw.contexts?.[key]
    if (!Array.isArray(list)) {
      contexts[key] = [...DEFAULT_FOOTER_CONFIG.contexts[key]]
      continue
    }
    const seen = new Set<string>()
    const cleaned: string[] = []
    for (const item of list) {
      if (typeof item !== 'string' || seen.has(item)) continue
      const def = FOOTER_BUTTONS.find(b => b.id === item)
      if (!def || !def.contexts.includes(key)) continue
      seen.add(item)
      cleaned.push(item)
      if (cleaned.length >= MAX_BUTTONS_PER_CONTEXT) break
    }
    contexts[key] = cleaned
  }
  return {
    enabled: typeof raw.enabled === 'boolean' ? raw.enabled : true,
    contexts,
  }
}

// Danh sách nút thực tế một nhánh sẽ hiển thị trong một ngữ cảnh,
// theo đúng thứ tự cấu hình.
export function footerButtonsFor(config: FooterConfig, branch: FooterBranch, context: FooterContextKey): string[] {
  return config.contexts[context].filter(id => {
    const def = FOOTER_BUTTONS.find(b => b.id === id)
    return !!def && def.branches.includes(branch)
  })
}
