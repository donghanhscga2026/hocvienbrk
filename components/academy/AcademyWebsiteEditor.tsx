'use client'

import { useMemo, useState, type CSSProperties } from 'react'
import type { AcademyConfig, AcademySection } from '@/lib/academy/config'
import type { AcademyState, AcademyThemeOption } from '@/lib/academy/service'
import { ACADEMY_THEME_TOKENS, type AcademyThemeToken } from '@/lib/academy/theme'
import type { ThemeColors } from '@/app/contexts/theme-config'

export interface AcademyEditorProfile {
  id: number
  slug: string
  title: string | null
  themeId: string | null
  themeName: string | null
  colors: ThemeColors
}

const tokenLabels: Record<AcademyThemeToken, string> = {
  primary: 'Màu thương hiệu / tiêu đề / nút chính / footer',
  onPrimary: 'Chữ trên màu thương hiệu',
  surface: 'Nền thẻ và header',
  onSurface: 'Chữ chính',
  background: 'Nền trang',
  muted: 'Chữ phụ',
  accent: 'Mua ngay / sao / điểm nhấn',
  outline: 'Đường viền',
}

const inputClass = 'w-full rounded-xl border border-brk-outline bg-brk-surface px-3 py-2.5 text-sm text-brk-on-surface outline-none focus:border-brk-primary'
const labelClass = 'grid gap-1.5 text-sm font-semibold text-brk-primary'

function linksToText(items: { label: string; href: string }[]) {
  return items.map(item => `${item.label} | ${item.href}`).join('\n')
}
function textToLinks(text: string) {
  return text.split('\n').map(line => {
    const [label = '', href = ''] = line.split('|').map(part => part.trim())
    return { label, href }
  }).filter(item => item.label && item.href)
}
function bannersToText(items: AcademyConfig['banners']) {
  return items.map(item => [item.title, item.subtitle, item.imageUrl, item.href, item.ctaLabel].join(' | ')).join('\n')
}
function textToBanners(text: string) {
  return text.split('\n').map(line => {
    const [title = '', subtitle = '', imageUrl = '', href = '', ctaLabel = ''] = line.split('|').map(part => part.trim())
    return { title, subtitle, imageUrl, href, ctaLabel }
  }).filter(item => item.title || item.imageUrl)
}
function partnersToText(items: AcademyConfig['partners']) {
  return items.map(item => [item.name, item.logoUrl, item.href].join(' | ')).join('\n')
}
function textToPartners(text: string) {
  return text.split('\n').map(line => {
    const [name = '', logoUrl = '', href = ''] = line.split('|').map(part => part.trim())
    return { name, logoUrl, href }
  }).filter(item => item.name)
}

export default function AcademyWebsiteEditor({
  profile, initialState, themes,
}: {
  profile: AcademyEditorProfile
  initialState: AcademyState
  themes: AcademyThemeOption[]
}) {
  const [state, setState] = useState(initialState)
  const [config, setConfig] = useState<AcademyConfig>(initialState.draft)
  const [menuText, setMenuText] = useState(linksToText(initialState.draft.menu))
  const [bannerText, setBannerText] = useState(bannersToText(initialState.draft.banners))
  const [promoText, setPromoText] = useState(bannersToText(initialState.draft.promos))
  const [partnerText, setPartnerText] = useState(partnersToText(initialState.draft.partners))
  const [footerLinkText, setFooterLinkText] = useState(linksToText(initialState.draft.footer.links))
  const [keywordText, setKeywordText] = useState(initialState.draft.keywords.join(', '))
  const [selectedThemeId, setSelectedThemeId] = useState(profile.themeId || '')
  const [themeName, setThemeName] = useState(profile.themeName || `Nhận diện ${profile.title || profile.slug}`)
  const [colors, setColors] = useState<ThemeColors>(profile.colors)
  const [busy, setBusy] = useState('')
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')

  const previewStyle = useMemo(() => ({
    '--color-primary': colors.primary,
    '--color-on-primary': colors.onPrimary,
    '--color-surface': colors.surface,
    '--color-on-surface': colors.onSurface,
    '--color-background': colors.background,
    '--color-muted': colors.muted,
    '--color-accent': colors.accent,
    '--color-outline': colors.outline,
  }) as CSSProperties, [colors])

  function applyConfig(next: AcademyConfig) {
    setConfig(next)
    setMenuText(linksToText(next.menu))
    setBannerText(bannersToText(next.banners))
    setPromoText(bannersToText(next.promos))
    setPartnerText(partnersToText(next.partners))
    setFooterLinkText(linksToText(next.footer.links))
    setKeywordText(next.keywords.join(', '))
  }

  function currentConfig(): AcademyConfig {
    return {
      ...config,
      menu: textToLinks(menuText),
      banners: textToBanners(bannerText),
      promos: textToBanners(promoText).slice(0, 3),
      partners: textToPartners(partnerText),
      keywords: keywordText.split(',').map(item => item.trim()).filter(Boolean),
      footer: { ...config.footer, links: textToLinks(footerLinkText) },
      sections: [...config.sections].sort((a, b) => a.order - b.order),
    }
  }

  async function request(method: 'PUT' | 'POST', body: unknown) {
    const response = await fetch(`/api/academy/website?profileId=${profile.id}`, {
      method,
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
    const payload = await response.json().catch(() => ({}))
    if (!response.ok) throw new Error(payload.error || 'Chưa lưu được. Vui lòng thử lại.')
    return payload
  }

  async function saveConfig(action: 'draft' | 'publish' | 'restore') {
    setBusy(action); setError(''); setMessage('')
    try {
      const payload = await request('PUT', {
        action,
        revision: state.revision,
        settings: action === 'restore' ? undefined : currentConfig(),
      })
      setState(payload.state)
      applyConfig(payload.state.draft)
      setMessage(action === 'draft' ? 'Đã lưu bản nháp.' : action === 'publish' ? 'Đã xuất bản cấu hình academy.' : 'Đã khôi phục bản trước.')
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Chưa lưu được cấu hình.')
    } finally {
      setBusy('')
    }
  }

  async function saveTheme(mode: 'assign' | 'custom') {
    setBusy(mode); setError(''); setMessage('')
    try {
      const payload = await request('POST', mode === 'assign'
        ? { mode, themeId: selectedThemeId }
        : { mode, name: themeName, colors })
      setSelectedThemeId(payload.theme.themeId)
      setThemeName(payload.theme.name)
      setColors(payload.theme.colors)
      setMessage(mode === 'assign' ? 'Đã gán bộ màu cho website.' : 'Đã lưu bộ nhận diện riêng của website.')
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Chưa lưu được bộ màu.')
    } finally {
      setBusy('')
    }
  }

  function updateSection(id: string, patch: Partial<AcademySection>) {
    setConfig(current => ({
      ...current,
      sections: current.sections.map(section => section.id === id ? { ...section, ...patch } : section),
    }))
  }

  return (
    <main className="mx-auto w-full max-w-6xl px-4 py-8 sm:px-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-3xl font-black text-brk-primary">Quản trị website academy</h1>
          <p className="mt-2 text-sm text-brk-muted">
            {profile.title || profile.slug} · mã site <strong>{profile.slug}</strong> · bản cấu hình {state.revision}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" disabled={!!busy} onClick={() => void saveConfig('draft')} className="min-h-11 rounded-xl border border-brk-primary px-4 font-bold text-brk-primary disabled:opacity-60">Lưu nháp</button>
          <button type="button" disabled={!!busy} onClick={() => void saveConfig('publish')} className="min-h-11 rounded-xl bg-brk-accent px-4 font-bold text-brk-on-accent disabled:opacity-60">Xuất bản</button>
          <button type="button" disabled={!!busy || !state.previous} onClick={() => void saveConfig('restore')} className="min-h-11 rounded-xl border border-brk-outline px-4 font-semibold text-brk-muted disabled:opacity-50">Khôi phục bản trước</button>
        </div>
      </div>
      {message && <p role="status" className="mt-4 rounded-xl border border-brk-outline bg-brk-surface p-3 font-semibold text-brk-primary">{message}</p>}
      {error && <p role="alert" className="mt-4 rounded-xl border border-brk-accent bg-brk-surface p-3 font-semibold text-brk-accent">{error}</p>}

      <section className="mt-8 rounded-3xl border border-brk-outline bg-brk-surface p-5 sm:p-6">
        <h2 className="text-2xl font-black text-brk-primary">Bộ nhận diện thương hiệu</h2>
        <p className="mt-2 text-sm leading-6 text-brk-muted">
          Toàn bộ màu academy lấy từ 8 token theme này. Chọn bộ có sẵn hoặc sửa thành bộ riêng của site;
          bộ tùy biến không ghi đè theme dùng chung của site khác.
        </p>
        <div className="mt-5 grid gap-4 lg:grid-cols-[1fr_360px]">
          <div className="grid gap-4">
            <div className="grid gap-3 sm:grid-cols-[1fr_auto] sm:items-end">
              <label className={labelClass}>
                Bộ màu có sẵn
                <select
                  value={selectedThemeId}
                  onChange={event => {
                    setSelectedThemeId(event.target.value)
                    const theme = themes.find(item => item.id === event.target.value)
                    if (theme) { setColors(theme.colors); setThemeName(theme.name) }
                  }}
                  className={inputClass}
                >
                  <option value="">Chọn bộ màu…</option>
                  {themes.map(theme => (
                    <option key={theme.id} value={theme.id}>
                      {theme.name} ({theme.id}){theme.profileCount ? ` · ${theme.profileCount} site` : ''}
                    </option>
                  ))}
                </select>
              </label>
              <button type="button" disabled={!!busy || !selectedThemeId} onClick={() => void saveTheme('assign')} className="min-h-11 rounded-xl bg-brk-primary px-4 font-bold text-brk-on-primary disabled:opacity-60">
                Gán bộ đã chọn
              </button>
            </div>
            <label className={labelClass}>
              Tên bộ nhận diện riêng
              <input value={themeName} onChange={event => setThemeName(event.target.value)} className={inputClass} />
            </label>
            <div className="grid gap-3 sm:grid-cols-2">
              {ACADEMY_THEME_TOKENS.map(token => (
                <label key={token} className={labelClass}>
                  {tokenLabels[token]} <span className="font-normal text-brk-muted">({token})</span>
                  <span className="flex gap-2">
                    <input
                      type="color" value={colors[token].slice(0, 7)}
                      onChange={event => setColors(current => ({ ...current, [token]: event.target.value }))}
                      className="h-11 w-14 shrink-0 cursor-pointer rounded-xl border border-brk-outline bg-brk-surface p-1"
                      aria-label={`Chọn ${tokenLabels[token]}`}
                    />
                    <input
                      value={colors[token]}
                      onChange={event => setColors(current => ({ ...current, [token]: event.target.value }))}
                      className={inputClass}
                    />
                  </span>
                </label>
              ))}
            </div>
            <button type="button" disabled={!!busy} onClick={() => void saveTheme('custom')} className="min-h-11 w-fit rounded-xl bg-brk-accent px-5 font-bold text-brk-on-accent disabled:opacity-60">
              Lưu bộ nhận diện riêng
            </button>
          </div>
          <div style={previewStyle} className="overflow-hidden rounded-2xl border" >
            <div style={{ background: 'var(--color-surface)', borderColor: 'var(--color-outline)' }} className="border-b p-4">
              <div style={{ color: 'var(--color-primary)' }} className="text-lg font-black">{profile.title || 'Tên học viện'}</div>
              <div style={{ color: 'var(--color-muted)' }} className="text-sm">Xem trước nhận diện</div>
            </div>
            <div style={{ background: 'var(--color-background)' }} className="p-4">
              <div style={{ background: 'var(--color-surface)', borderColor: 'var(--color-outline)' }} className="rounded-2xl border p-4">
                <div style={{ color: 'var(--color-primary)' }} className="font-extrabold">Tiêu đề khóa học</div>
                <p style={{ color: 'var(--color-muted)' }} className="mt-1 text-sm">Mô tả ngắn của khóa học.</p>
                <div className="mt-4 flex items-center justify-between gap-3">
                  <strong style={{ color: 'color-mix(in srgb, var(--color-accent) 72%, var(--color-primary))' }}>999.000đ</strong>
                  <span style={{ background: 'var(--color-accent)', color: 'var(--color-on-primary)' }} className="rounded-xl px-4 py-2 text-sm font-bold">Mua ngay</span>
                </div>
              </div>
            </div>
            <div style={{ background: 'var(--color-primary)', color: 'var(--color-on-primary)' }} className="p-4 text-sm font-semibold">Footer của website</div>
          </div>
        </div>
      </section>

      <section className="mt-6 rounded-3xl border border-brk-outline bg-brk-surface p-5 sm:p-6">
        <h2 className="text-2xl font-black text-brk-primary">Menu, banner và nội dung trang chủ</h2>
        <p className="mt-2 text-sm text-brk-muted">Mỗi dòng một mục, các cột cách nhau bằng dấu |. Liên kết nội bộ bắt đầu bằng /; liên kết ngoài dùng https://.</p>
        <div className="mt-5 grid gap-4 lg:grid-cols-2">
          <label className={labelClass}>Menu chính <span className="font-normal text-brk-muted">Tên | Liên kết</span>
            <textarea rows={6} value={menuText} onChange={event => setMenuText(event.target.value)} className={inputClass} />
          </label>
          <label className={labelClass}>Từ khóa nổi bật <span className="font-normal text-brk-muted">Cách nhau bằng dấu phẩy</span>
            <textarea rows={6} value={keywordText} onChange={event => setKeywordText(event.target.value)} className={inputClass} />
          </label>
          <label className={labelClass}>Banner chính <span className="font-normal text-brk-muted">Tiêu đề | Mô tả | Ảnh | Liên kết | Chữ nút</span>
            <textarea rows={6} value={bannerText} onChange={event => setBannerText(event.target.value)} className={inputClass} />
          </label>
          <label className={labelClass}>Ba banner phụ <span className="font-normal text-brk-muted">Tiêu đề | Mô tả | Ảnh | Liên kết | Chữ nút</span>
            <textarea rows={6} value={promoText} onChange={event => setPromoText(event.target.value)} className={inputClass} />
          </label>
          <label className={labelClass}>Đối tác <span className="font-normal text-brk-muted">Tên | Logo | Liên kết</span>
            <textarea rows={5} value={partnerText} onChange={event => setPartnerText(event.target.value)} className={inputClass} />
          </label>
          <label className={labelClass}>Liên kết footer <span className="font-normal text-brk-muted">Tên | Liên kết</span>
            <textarea rows={5} value={footerLinkText} onChange={event => setFooterLinkText(event.target.value)} className={inputClass} />
          </label>
        </div>
      </section>

      <section className="mt-6 rounded-3xl border border-brk-outline bg-brk-surface p-5 sm:p-6">
        <h2 className="text-2xl font-black text-brk-primary">Khu vực trang chủ</h2>
        <div className="mt-5 grid gap-3">
          {[...config.sections].sort((a, b) => a.order - b.order).map(section => (
            <div key={section.id} className="grid gap-3 rounded-2xl border border-brk-outline p-4 md:grid-cols-[auto_90px_1fr_1fr_110px_90px] md:items-end">
              <label className="flex items-center gap-2 text-sm font-bold text-brk-primary">
                <input type="checkbox" checked={section.enabled} onChange={event => updateSection(section.id, { enabled: event.target.checked })} />
                {section.type}
              </label>
              <label className={labelClass}>Thứ tự
                <input type="number" value={section.order} onChange={event => updateSection(section.id, { order: Number(event.target.value) || 0 })} className={inputClass} />
              </label>
              <label className={labelClass}>Tiêu đề
                <input value={section.title} onChange={event => updateSection(section.id, { title: event.target.value })} className={inputClass} />
              </label>
              <label className={labelClass}>Mô tả
                <input value={section.subtitle} onChange={event => updateSection(section.id, { subtitle: event.target.value })} className={inputClass} />
              </label>
              <label className={labelClass}>Mã danh mục
                <input type="number" value={section.categoryId ?? ''} disabled={section.type !== 'category'} onChange={event => updateSection(section.id, { categoryId: Number(event.target.value) || null })} className={inputClass} />
              </label>
              <label className={labelClass}>Số mục
                <input type="number" min={1} max={24} value={section.limit} onChange={event => updateSection(section.id, { limit: Number(event.target.value) || 8 })} className={inputClass} />
              </label>
            </div>
          ))}
        </div>
      </section>

      <section className="mt-6 grid gap-6 lg:grid-cols-2">
        <div className="rounded-3xl border border-brk-outline bg-brk-surface p-5 sm:p-6">
          <h2 className="text-xl font-black text-brk-primary">Kêu gọi hành động</h2>
          <div className="mt-4 grid gap-3">
            <label className={labelClass}>Tiêu đề<input value={config.cta.title} onChange={event => setConfig(current => ({ ...current, cta: { ...current.cta, title: event.target.value } }))} className={inputClass} /></label>
            <label className={labelClass}>Mô tả<textarea rows={3} value={config.cta.subtitle} onChange={event => setConfig(current => ({ ...current, cta: { ...current.cta, subtitle: event.target.value } }))} className={inputClass} /></label>
            <label className={labelClass}>Chữ nút<input value={config.cta.buttonLabel} onChange={event => setConfig(current => ({ ...current, cta: { ...current.cta, buttonLabel: event.target.value } }))} className={inputClass} /></label>
            <label className={labelClass}>Liên kết<input value={config.cta.href} onChange={event => setConfig(current => ({ ...current, cta: { ...current.cta, href: event.target.value } }))} className={inputClass} /></label>
          </div>
        </div>
        <div className="rounded-3xl border border-brk-outline bg-brk-surface p-5 sm:p-6">
          <h2 className="text-xl font-black text-brk-primary">Footer và liên hệ nổi</h2>
          <div className="mt-4 grid gap-3">
            <label className={labelClass}>Mô tả footer<textarea rows={3} value={config.footer.description} onChange={event => setConfig(current => ({ ...current, footer: { ...current.footer, description: event.target.value } }))} className={inputClass} /></label>
            <label className={labelClass}>Địa chỉ<input value={config.footer.address} onChange={event => setConfig(current => ({ ...current, footer: { ...current.footer, address: event.target.value } }))} className={inputClass} /></label>
            <label className={labelClass}>Email<input value={config.footer.email} onChange={event => setConfig(current => ({ ...current, footer: { ...current.footer, email: event.target.value } }))} className={inputClass} /></label>
            <label className={labelClass}>Điện thoại<input value={config.contact.phone} onChange={event => setConfig(current => ({ ...current, contact: { ...current.contact, phone: event.target.value }, footer: { ...current.footer, phone: event.target.value } }))} className={inputClass} /></label>
            <label className={labelClass}>Liên kết Zalo<input value={config.contact.zaloUrl} onChange={event => setConfig(current => ({ ...current, contact: { ...current.contact, zaloUrl: event.target.value } }))} className={inputClass} /></label>
            <label className={labelClass}>Dòng bản quyền<input value={config.footer.copyright} onChange={event => setConfig(current => ({ ...current, footer: { ...current.footer, copyright: event.target.value } }))} className={inputClass} /></label>
          </div>
        </div>
        <div className="rounded-3xl border border-brk-outline bg-brk-surface p-5 sm:p-6 lg:col-span-2">
          <h2 className="text-xl font-black text-brk-primary">SEO</h2>
          <div className="mt-4 grid gap-3 md:grid-cols-3">
            <label className={labelClass}>Tiêu đề<input value={config.seo.title} onChange={event => setConfig(current => ({ ...current, seo: { ...current.seo, title: event.target.value } }))} className={inputClass} /></label>
            <label className={labelClass}>Mô tả<input value={config.seo.description} onChange={event => setConfig(current => ({ ...current, seo: { ...current.seo, description: event.target.value } }))} className={inputClass} /></label>
            <label className={labelClass}>Ảnh chia sẻ<input value={config.seo.imageUrl} onChange={event => setConfig(current => ({ ...current, seo: { ...current.seo, imageUrl: event.target.value } }))} className={inputClass} /></label>
          </div>
        </div>
      </section>
    </main>
  )
}
