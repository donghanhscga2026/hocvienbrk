'use client'

import { useEffect, useState } from 'react'
import {
  DEFAULT_FOOTER_CONFIG,
  FOOTER_BUTTONS,
  FOOTER_CONTEXTS,
  footerButtonsFor,
  sanitizeFooterConfig,
  type FooterConfig,
  type FooterContextKey,
} from '@/lib/footer-config'

// Quản trị thanh tính năng (footer điều khiển) — Phần B GĐ2.
// Một cấu hình chung cho cả hai giao diện; mỗi giao diện chỉ hiển thị nút
// thuộc về mình (nút Trợ lý chỉ có ở trang thương hiệu vì giao diện nền
// tảng đã có icon Trợ lý trên thanh đầu trang).
export default function FooterButtonsTab() {
  const [config, setConfig] = useState<FooterConfig>(DEFAULT_FOOTER_CONFIG)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState('')
  const [previewContext, setPreviewContext] = useState<FooterContextKey>('general')

  useEffect(() => {
    fetch('/api/footer-config')
      .then(r => r.json())
      .then(json => {
        if (json?.success) setConfig(sanitizeFooterConfig(json.data))
      })
      .catch(() => setMessage('Không tải được cấu hình hiện tại, đang hiển thị mặc định.'))
      .finally(() => setLoading(false))
  }, [])

  const toggle = (ctx: FooterContextKey, id: string) => {
    setConfig(prev => {
      const list = prev.contexts[ctx]
      const next = list.includes(id) ? list.filter(x => x !== id) : [...list, id]
      return { ...prev, contexts: { ...prev.contexts, [ctx]: next } }
    })
  }

  const move = (ctx: FooterContextKey, id: string, dir: -1 | 1) => {
    setConfig(prev => {
      const list = [...prev.contexts[ctx]]
      const i = list.indexOf(id)
      const j = i + dir
      if (i < 0 || j < 0 || j >= list.length) return prev
      ;[list[i], list[j]] = [list[j], list[i]]
      return { ...prev, contexts: { ...prev.contexts, [ctx]: list } }
    })
  }

  const save = async () => {
    setSaving(true)
    setMessage('')
    try {
      const res = await fetch('/api/footer-config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(config),
      })
      const json = await res.json()
      if (json?.success) {
        setConfig(sanitizeFooterConfig(json.data))
        setMessage('Đã lưu. Thanh tính năng trên các trang sẽ dùng cấu hình mới.')
      } else {
        setMessage('Lưu thất bại. Anh/chị kiểm tra lại quyền quản trị rồi thử lại.')
      }
    } catch {
      setMessage('Lưu thất bại do lỗi mạng. Thử lại sau ít phút.')
    } finally {
      setSaving(false)
    }
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center py-16">
        <div className="h-8 w-8 animate-spin rounded-full border-4 border-gray-200 border-t-black" />
      </div>
    )
  }

  const previewButtons = footerButtonsFor(config, 'domain', previewContext)

  return (
    <div className="mx-auto max-w-3xl space-y-4 p-4">
      <div className="rounded-2xl bg-white p-4 shadow-sm">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-bold text-gray-900">Bật thanh tính năng</h2>
            <p className="mt-0.5 text-xs text-gray-500">
              Thanh cố định ở cuối màn hình trên trang học viên. Tắt công tắc này sẽ ẩn thanh ở mọi trang và mọi giao diện.
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={config.enabled}
            onClick={() => setConfig(prev => ({ ...prev, enabled: !prev.enabled }))}
            className={`relative h-7 w-12 flex-none rounded-full transition-colors ${config.enabled ? 'bg-black' : 'bg-gray-300'}`}
          >
            <span className={`absolute top-1 h-5 w-5 rounded-full bg-white shadow transition-all ${config.enabled ? 'left-6' : 'left-1'}`} />
          </button>
        </div>
      </div>

      {FOOTER_CONTEXTS.map(({ key, label }) => {
        const enabledList = config.contexts[key]
        const defs = FOOTER_BUTTONS.filter(b => b.contexts.includes(key))
        const ordered = [
          ...enabledList.map(id => defs.find(d => d.id === id)!).filter(Boolean),
          ...defs.filter(d => !enabledList.includes(d.id)),
        ]
        return (
          <div key={key} className="rounded-2xl bg-white p-4 shadow-sm">
            <h3 className="text-sm font-bold text-gray-900">{label}</h3>
            <div className="mt-3 divide-y divide-gray-100">
              {ordered.map(def => {
                const on = enabledList.includes(def.id)
                const idx = enabledList.indexOf(def.id)
                return (
                  <div key={def.id} className="flex items-center gap-2 py-2.5">
                    <div className="min-w-0 flex-1">
                      <p className={`text-sm font-semibold ${on ? 'text-gray-900' : 'text-gray-400'}`}>{def.label}</p>
                      <p className="text-[11px] text-gray-400">
                        {def.branches.length === 2 ? 'Cả hai giao diện' : 'Chỉ trang thương hiệu (nền tảng đã có sẵn trên thanh đầu trang)'}
                      </p>
                    </div>
                    <div className="flex flex-none items-center gap-1">
                      <button
                        type="button"
                        disabled={!on || idx <= 0}
                        onClick={() => move(key, def.id, -1)}
                        className="rounded-lg px-2 py-1 text-sm text-gray-500 hover:bg-gray-100 disabled:opacity-30"
                        aria-label={`Đưa nút ${def.label} lên trước`}
                      >
                        ↑
                      </button>
                      <button
                        type="button"
                        disabled={!on || idx >= enabledList.length - 1}
                        onClick={() => move(key, def.id, 1)}
                        className="rounded-lg px-2 py-1 text-sm text-gray-500 hover:bg-gray-100 disabled:opacity-30"
                        aria-label={`Đưa nút ${def.label} xuống sau`}
                      >
                        ↓
                      </button>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={on}
                        onClick={() => toggle(key, def.id)}
                        className={`relative h-6 w-11 rounded-full transition-colors ${on ? 'bg-black' : 'bg-gray-300'}`}
                      >
                        <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all ${on ? 'left-[22px]' : 'left-0.5'}`} />
                      </button>
                    </div>
                  </div>
                )
              })}
            </div>
          </div>
        )
      })}

      <div className="rounded-2xl bg-white p-4 shadow-sm">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="text-sm font-bold text-gray-900">Xem trước</h3>
          <div className="ml-auto flex gap-1">
            {FOOTER_CONTEXTS.map(({ key, label }) => (
              <button
                key={key}
                type="button"
                onClick={() => setPreviewContext(key)}
                className={`rounded-lg px-2.5 py-1 text-[11px] font-bold ${previewContext === key ? 'bg-black text-yellow-400' : 'bg-gray-100 text-gray-500'}`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
        <div className="mx-auto mt-3 max-w-sm rounded-2xl border border-gray-200 bg-gray-50 p-2">
          {config.enabled && previewButtons.length > 0 ? (
            <div className="flex items-stretch justify-around gap-1 rounded-xl border-t border-gray-200 bg-white px-2 py-2">
              {previewButtons.map(id => {
                const def = FOOTER_BUTTONS.find(b => b.id === id)!
                return (
                  <span
                    key={id}
                    className={`flex min-h-10 flex-1 items-center justify-center rounded-lg px-2 text-[11px] font-semibold ${
                      id === 'enroll' ? 'bg-orange-500 text-white' : 'text-gray-600'
                    }`}
                  >
                    {def.label}
                  </span>
                )
              })}
            </div>
          ) : (
            <p className="py-3 text-center text-xs text-gray-400">Thanh đang tắt hoặc ngữ cảnh này không còn nút nào.</p>
          )}
        </div>
        <p className="mt-2 text-[11px] leading-relaxed text-gray-400">
          Xem trước hiển thị đủ nút của trang thương hiệu. Ở giao diện nền tảng, nút Trợ lý không xuất hiện vì đã có sẵn trên thanh đầu trang.
          Lưu ý: nếu tắt hết nút ở ngữ cảnh Trang học bài, thanh tab của trang học vẫn giữ một khoảng trống phía dưới.
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-2 pb-6">
        <button
          type="button"
          onClick={() => void save()}
          disabled={saving}
          className="rounded-xl bg-black px-5 py-2.5 text-sm font-bold text-yellow-400 shadow-sm disabled:opacity-50"
        >
          {saving ? 'Đang lưu…' : 'Lưu cấu hình'}
        </button>
        <button
          type="button"
          onClick={() => setConfig(JSON.parse(JSON.stringify(DEFAULT_FOOTER_CONFIG)) as FooterConfig)}
          className="rounded-xl bg-gray-100 px-4 py-2.5 text-sm font-semibold text-gray-600"
        >
          Về mặc định
        </button>
        {message && <p className="w-full text-xs text-gray-600">{message}</p>}
      </div>
    </div>
  )
}
