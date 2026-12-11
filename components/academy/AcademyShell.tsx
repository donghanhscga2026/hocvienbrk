'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { useState, type CSSProperties, type ReactNode } from 'react'
import { Menu, MessageCircle, Phone, Search, UserRound, X } from 'lucide-react'
import type { AcademyConfig } from '@/lib/academy/config'
import AcademyScope from './AcademyScope'

export interface AcademyShellBrand {
  name: string
  tagline: string
  logoUrl: string
  dark: boolean
  style: CSSProperties
  config: AcademyConfig
  userName: string | null
}

function BrandMark({ brand, inverse = false }: { brand: AcademyShellBrand; inverse?: boolean }) {
  return (
    <Link href="/" className="flex min-w-0 items-center gap-3">
      {brand.logoUrl ? (
        // Logo do site cấu hình, có thể nằm trên host ngoài danh sách ảnh tối ưu.
        // eslint-disable-next-line @next/next/no-img-element
        <img src={brand.logoUrl} alt="" className="h-11 w-11 shrink-0 rounded-xl object-contain" />
      ) : (
        <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-brk-primary text-lg font-black text-brk-on-primary">
          {brand.name.trim().charAt(0).toLocaleUpperCase('vi-VN') || 'A'}
        </span>
      )}
      <span className="min-w-0">
        <span className={`block truncate text-lg font-black leading-tight ${inverse ? 'text-brk-on-primary' : 'text-brk-primary'}`}>
          {brand.name}
        </span>
        {brand.tagline && (
          <span className={`block truncate text-xs ${inverse ? 'text-brk-on-primary' : 'text-brk-muted'}`} style={inverse ? { opacity: 0.82 } : undefined}>
            {brand.tagline}
          </span>
        )}
      </span>
    </Link>
  )
}

export default function AcademyShell({ brand, children }: { brand: AcademyShellBrand; children: ReactNode }) {
  const pathname = usePathname()
  const [menuOpen, setMenuOpen] = useState(false)
  const { config } = brand
  const phone = config.contact.phone || config.footer.phone
  const isActive = (href: string) => href === '/' ? pathname === '/' : pathname.startsWith(href.split('?')[0])

  return (
    <AcademyScope style={brand.style} dark={brand.dark} className="flex min-h-dvh flex-col">
      <div data-academy-shell className="flex min-h-dvh flex-col">
        <header className="sticky top-0 z-40 border-b border-brk-outline bg-brk-surface">
          <div className="mx-auto flex w-full max-w-7xl items-center gap-3 px-4 py-3 sm:px-6 lg:px-8">
            <BrandMark brand={brand} />
            <form action="/khoa-hoc" method="get" role="search" className="mx-auto hidden w-full max-w-xl items-center md:flex">
              <label className="sr-only" htmlFor="academy-search">Tìm khóa học</label>
              <div className="flex w-full overflow-hidden rounded-full border border-brk-outline bg-brk-background focus-within:border-brk-primary">
                <input
                  id="academy-search" name="q" type="search" placeholder="Tìm khóa học, giảng viên…"
                  className="min-w-0 flex-1 bg-transparent px-5 py-2.5 text-sm text-brk-on-surface outline-none placeholder:text-brk-muted"
                />
                <button type="submit" aria-label="Tìm kiếm" className="flex items-center gap-2 bg-brk-primary px-5 text-sm font-bold text-brk-on-primary hover:brightness-110">
                  <Search className="h-4 w-4" aria-hidden="true" /> Tìm
                </button>
              </div>
            </form>
            <div className="ml-auto flex items-center gap-2 md:ml-0">
              <Link
                href={brand.userName ? '/my-space' : '/login'}
                className="inline-flex min-h-11 items-center gap-2 rounded-full border border-brk-outline px-4 text-sm font-bold text-brk-primary hover:bg-brk-background"
              >
                <UserRound className="h-4 w-4" aria-hidden="true" />
                <span className="max-w-32 truncate">{brand.userName || 'Đăng nhập'}</span>
              </Link>
              <button
                type="button" onClick={() => setMenuOpen(open => !open)} aria-expanded={menuOpen}
                aria-label={menuOpen ? 'Đóng menu' : 'Mở menu'}
                className="inline-flex h-11 w-11 items-center justify-center rounded-full border border-brk-outline text-brk-primary lg:hidden"
              >
                {menuOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
              </button>
            </div>
          </div>
          <form action="/khoa-hoc" method="get" role="search" className="px-4 pb-3 md:hidden">
            <label className="sr-only" htmlFor="academy-search-mobile">Tìm khóa học</label>
            <div className="flex overflow-hidden rounded-full border border-brk-outline bg-brk-background">
              <input id="academy-search-mobile" name="q" type="search" placeholder="Tìm khóa học…" className="min-w-0 flex-1 bg-transparent px-4 py-2.5 text-sm outline-none placeholder:text-brk-muted" />
              <button type="submit" aria-label="Tìm kiếm" className="bg-brk-primary px-4 text-brk-on-primary"><Search className="h-4 w-4" /></button>
            </div>
          </form>
          <nav aria-label="Menu chính" className="hidden bg-brk-primary lg:block">
            <div className="mx-auto flex w-full max-w-7xl items-center gap-1 px-4 sm:px-6 lg:px-8">
              {config.menu.map(item => (
                <Link
                  key={`${item.label}-${item.href}`} href={item.href}
                  aria-current={isActive(item.href) ? 'page' : undefined}
                  className="px-4 py-3 text-sm font-bold uppercase tracking-wide text-brk-on-primary hover:underline"
                  style={isActive(item.href) ? { background: 'color-mix(in srgb, var(--color-accent) 82%, var(--color-primary))' } : undefined}
                >
                  {item.label}
                </Link>
              ))}
            </div>
          </nav>
          {menuOpen && (
            <nav aria-label="Menu di động" className="border-t border-brk-outline bg-brk-surface px-4 py-2 lg:hidden">
              {config.menu.map(item => (
                <Link key={`${item.label}-${item.href}`} href={item.href} onClick={() => setMenuOpen(false)} className="block rounded-lg px-3 py-3 font-semibold text-brk-primary hover:bg-brk-background">
                  {item.label}
                </Link>
              ))}
            </nav>
          )}
        </header>

        <div className="flex-1">{children}</div>

        <footer className="bg-brk-primary text-brk-on-primary">
          <div className="mx-auto grid w-full max-w-7xl gap-8 px-4 py-12 sm:px-6 md:grid-cols-3 lg:px-8">
            <div>
              <BrandMark brand={brand} inverse />
              {config.footer.description && <div className="mt-4 text-sm leading-6" style={{ opacity: 0.88 }}>{config.footer.description}</div>}
            </div>
            <div>
              <div className="font-extrabold uppercase tracking-wide">Liên kết</div>
              <div className="mt-4 grid gap-2 text-sm">
                {(config.footer.links.length ? config.footer.links : config.menu).map(item => (
                  <Link key={`${item.label}-${item.href}`} href={item.href} className="hover:underline" style={{ opacity: 0.9 }}>{item.label}</Link>
                ))}
              </div>
            </div>
            <div>
              <div className="font-extrabold uppercase tracking-wide">Liên hệ</div>
              <div className="mt-4 grid gap-2 text-sm" style={{ opacity: 0.9 }}>
                {config.footer.address && <div>{config.footer.address}</div>}
                {config.footer.email && <a href={`mailto:${config.footer.email}`} className="hover:underline">{config.footer.email}</a>}
                {phone && <a href={`tel:${phone.replace(/[^\d+]/g, '')}`} className="hover:underline">{phone}</a>}
              </div>
            </div>
          </div>
          <div className="border-t" style={{ borderColor: 'color-mix(in srgb, var(--color-on-primary) 28%, transparent)' }}>
            <div className="mx-auto w-full max-w-7xl px-4 py-4 text-sm sm:px-6 lg:px-8" style={{ opacity: 0.85 }}>
              {config.footer.copyright || `© ${new Date().getFullYear()} ${brand.name}`}
            </div>
          </div>
        </footer>

        {(phone || config.contact.zaloUrl) && (
          <div className="fixed bottom-5 right-5 z-40 flex flex-col gap-2">
            {phone && (
              <a href={`tel:${phone.replace(/[^\d+]/g, '')}`} aria-label={`Gọi ${phone}`} className="flex h-12 w-12 items-center justify-center rounded-full bg-brk-primary text-brk-on-primary" style={{ boxShadow: '0 10px 24px color-mix(in srgb, var(--color-primary) 45%, transparent)' }}>
                <Phone className="h-5 w-5" />
              </a>
            )}
            {config.contact.zaloUrl && (
              <a href={config.contact.zaloUrl} target="_blank" rel="noopener noreferrer" aria-label="Liên hệ Zalo" className="flex h-12 w-12 items-center justify-center rounded-full bg-brk-accent text-brk-on-accent" style={{ boxShadow: '0 10px 24px color-mix(in srgb, var(--color-accent) 45%, transparent)' }}>
                <MessageCircle className="h-5 w-5" />
              </a>
            )}
          </div>
        )}
      </div>
    </AcademyScope>
  )
}
