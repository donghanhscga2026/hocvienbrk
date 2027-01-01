'use client'

import { useRef, useState } from 'react'
import Link from 'next/link'
import { formatBytes, INVENTORY_KIND_LABELS, type InventoryKind, type InventoryRow } from '@/lib/media-inventory/shared'

type Inventory = {
  scannedAt: string
  cached: boolean
  totalFiles: number
  totalSize: number
  rows: InventoryRow[]
  storageTruncated: boolean
  truncatedReasons: string[]
  uncheckedSources: string[]
  missingSources: string[]
  referenceNote: string
}

const button = 'inline-flex min-h-11 items-center justify-center rounded-lg border border-slate-300 bg-white px-3 text-sm disabled:opacity-50'
const kindStyles: Record<InventoryKind, string> = {
  candidate: 'border-emerald-300 bg-emerald-50 text-emerald-800',
  review: 'border-amber-300 bg-amber-50 text-amber-800',
  private: 'border-red-300 bg-red-50 text-red-800',
  system: 'border-slate-300 bg-slate-100 text-slate-700',
}
const sourceNames: Record<string, string> = { Course: 'Khóa học', Lesson: 'Bài học', Post: 'Bài viết', SiteProfile: 'Website', LandingPage: 'Trang giới thiệu', CoursePage: 'Trang khóa học', CourseSection: 'Nội dung trang khóa học', CoursePageVersion: 'Phiên bản trang khóa học', CoursePageTemplate: 'Mẫu cũ', LessonComment: 'Bình luận bài học', Payment: 'Thanh toán', SystemConfig: 'Cấu hình hệ thống', User: 'Ảnh đại diện' }

function fileDate(value: string | null) {
  return value && Number.isFinite(Date.parse(value))
    ? new Date(value).toLocaleDateString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' })
    : 'chưa rõ'
}
function count(value: number) {
  return value.toLocaleString('vi-VN')
}

export default function MediaInventory() {
  const [data, setData] = useState<Inventory | null>(null)
  const [loading, setLoading] = useState(false)
  const [message, setMessage] = useState('')
  const requestId = useRef(0)

  async function scan(refresh: boolean) {
    const id = ++requestId.current
    setLoading(true)
    setMessage('')
    try {
      const response = await fetch('/api/admin/media-inventory' + (refresh ? '?refresh=1' : ''), {
        cache: 'no-store',
        signal: AbortSignal.timeout(90000),
      })
      const body = await response.json().catch(() => null)
      if (!response.ok || !body) throw new Error(body?.error || 'Máy chủ chưa hoàn tất quét kho. Hãy thử lại.')
      if (id === requestId.current) setData(body)
    } catch (error) {
      if (id === requestId.current) {
        setMessage(error instanceof Error && error.name === 'TimeoutError'
          ? 'Quét kho quá lâu nên đã dừng chờ. Hãy bấm quét lại.'
          : error instanceof Error ? error.message : 'Không quét được kho ảnh.')
      }
    } finally {
      if (id === requestId.current) setLoading(false)
    }
  }

  return <main className="mx-auto max-w-5xl space-y-4 p-4 text-slate-900 sm:p-6">
    <nav className="flex flex-wrap gap-4 text-sm text-emerald-800">
      <Link href="/tools">← Công cụ quản lý</Link>
      <Link href="/tools/media" className="underline">Thư viện media</Link>
      <Link href="/tools/assignment-storage" className="underline">Kho ảnh nộp bài</Link>
    </nav>
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0">
        <h1 className="text-2xl font-bold">Kiểm kê ảnh Supabase</h1>
        <p className="mt-1 text-sm text-slate-600">
          Ảnh và file còn trong kho Supabase <span className="break-all font-mono text-xs">uploads</span>, gom theo loại để chọn loại nào chuyển sang kho Backblaze chung. Chỉ đọc: không chuyển, không xóa, không đổi đường dẫn. Chỉ Admin xem được.
        </p>
      </div>
      <button disabled={loading} className={button + ' shrink-0 bg-emerald-700 font-semibold text-white'} onClick={() => void scan(Boolean(data))}>
        {loading ? 'Đang quét kho…' : data ? 'Quét lại' : 'Quét kho ảnh'}
      </button>
    </div>

    {message && <p role="alert" className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm">{message}</p>}
    {loading && <p role="status" className="text-sm text-slate-600">Đang liệt kê file trong kho và đối chiếu nơi đang dùng, có thể mất một lúc…</p>}

    {!data && !loading && <section className="rounded-xl border border-slate-200 bg-white p-4 text-sm leading-6 text-slate-600">
      <p>Bấm <strong>Quét kho ảnh</strong> để đếm số file và dung lượng theo từng loại: ảnh bìa khóa học, ảnh đại diện, ảnh bài giảng, ảnh bình luận, ảnh bài viết, ảnh mẫu khóa học, ảnh chứng từ thanh toán và file hệ thống.</p>
      <p className="mt-2">Kết quả được giữ 5 phút để mở lại không phải quét nặng; bấm Quét lại khi muốn số mới nhất.</p>
    </section>}

    {data && <>
      <section aria-label="Tổng quan kho" className="rounded-xl border border-slate-200 bg-white p-4">
        <p className="text-sm">
          Tổng cộng <strong>{count(data.totalFiles)} file</strong> · <strong>{formatBytes(data.totalSize)}</strong>
          {' '}· quét lúc {new Date(data.scannedAt).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' })}
          {data.cached ? ' (kết quả giữ từ lần quét trước, tối đa 5 phút)' : ''}
        </p>
        {data.storageTruncated && <div role="alert" className="mt-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm">
          <p className="font-semibold">Số liệu chưa đầy đủ:</p>
          {data.truncatedReasons.map(reason => <p key={reason}>{reason}</p>)}
        </div>}
        {data.uncheckedSources.length > 0 && <p role="alert" className="mt-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm">
          Chưa đối chiếu được nơi đang dùng trong: {data.uncheckedSources.map(source => sourceNames[source] || source).join(', ')}. Số file “chưa thấy dùng” có thể cao hơn thực tế.
        </p>}
      </section>

      <section aria-label="Kiểm kê theo loại" className="divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white">
        {data.rows.map(row => <article key={row.folder} className="min-w-0 p-3 sm:p-4">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <h2 className="text-base font-bold">{row.label}</h2>
            <span className="break-all font-mono text-xs text-slate-500">{row.folder}/</span>
            <span className={'rounded-full border px-2 py-0.5 text-xs font-semibold ' + kindStyles[row.kind]}>{INVENTORY_KIND_LABELS[row.kind]}</span>
          </div>
          <p className="mt-1 text-sm">
            <strong>{count(row.fileCount)} file</strong> · <strong>{formatBytes(row.totalSize)}</strong>
            {row.referencedCount !== null && <> · đang dùng {count(row.referencedCount)} ({formatBytes(row.referencedSize || 0)}) · chưa thấy dùng {count(row.orphanCount || 0)} ({formatBytes(row.orphanSize || 0)})</>}
          </p>
          <p className="mt-0.5 text-xs text-slate-500">Cũ nhất {fileDate(row.oldest)} · mới nhất {fileDate(row.newest)} · {row.note}</p>
          {row.samples.length > 0 && <p className="mt-1 break-all text-xs leading-5 text-slate-500">Ví dụ: {row.samples.join(' · ')}</p>}
        </article>)}
        {!data.rows.length && <p className="p-6 text-center text-sm text-slate-500">Kho uploads chưa có file nào.</p>}
      </section>

      <p className="text-xs leading-5 text-slate-500">{data.referenceNote}</p>
      <p className="text-xs leading-5 text-slate-500">
        Cách đọc để quyết định chuyển kho: loại ghi “Ứng viên chuyển kho chung” là ảnh công khai của người dùng; “Chờ Hương quyết” cần chốt trước khi chuyển; ảnh chứng từ thanh toán riêng tư và file hệ thống giữ nguyên trên Supabase. Trang này chỉ kiểm kê, chưa chuyển file nào.
      </p>
    </>}
  </main>
}
