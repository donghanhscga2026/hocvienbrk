'use client'

import { useRef, useState } from 'react'
import Link from 'next/link'
import { formatBytes, INVENTORY_KIND_LABELS, type InventoryKind, type InventoryRow } from '@/lib/media-inventory/shared'
import { isMigratableFolder, MIGRATION_LOCK_REASONS } from '@/lib/media-inventory/migration-shared'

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
  destination: { configured: boolean; bucket: string | null }
}

type MigrationTotals = {
  migrated: number
  skipped: number
  failed: number
  failures: { path: string; error: string }[]
  savedBytes: number
  compressionNotes: { path: string; error: string }[]
  perCategory: Record<string, { migrated: number; skipped: number; failed: number; savedBytes: number }>
}

const buttonBase = 'inline-flex min-h-11 items-center justify-center rounded-lg border px-3 text-sm disabled:opacity-50'
const button = buttonBase + ' border-slate-300 bg-white text-slate-800'
const primaryButton = buttonBase + ' border-emerald-700 bg-emerald-700 font-semibold text-white'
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
const emptyTotals = (): MigrationTotals => ({ migrated: 0, skipped: 0, failed: 0, failures: [], savedBytes: 0, compressionNotes: [], perCategory: {} })

export default function MediaInventory() {
  const [data, setData] = useState<Inventory | null>(null)
  const [loading, setLoading] = useState(false)
  const [message, setMessage] = useState('')
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [confirming, setConfirming] = useState(false)
  const [migrating, setMigrating] = useState(false)
  const [totals, setTotals] = useState<MigrationTotals | null>(null)
  const [remaining, setRemaining] = useState<number | null>(null)
  const [migrationDone, setMigrationDone] = useState(false)
  const [migrationError, setMigrationError] = useState('')
  const requestId = useRef(0)
  const stopRef = useRef(false)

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

  const selectedRows = (data?.rows || []).filter(row => selected.has(row.folder) && isMigratableFolder(row.folder))
  const selectedFiles = selectedRows.reduce((sum, row) => sum + row.fileCount, 0)
  const selectedSize = selectedRows.reduce((sum, row) => sum + row.totalSize, 0)
  const destinationReady = Boolean(data?.destination.configured && data.destination.bucket)
  const processed = totals ? totals.migrated + totals.skipped + totals.failed : 0
  const progressTotal = remaining !== null ? processed + remaining : selectedFiles
  const progressPercent = progressTotal > 0 ? Math.min(100, Math.round((processed / progressTotal) * 100)) : 0

  function toggle(folder: string) {
    setSelected(current => {
      const next = new Set(current)
      if (next.has(folder)) next.delete(folder)
      else next.add(folder)
      return next
    })
  }

  async function runMigration() {
    setConfirming(false)
    setMigrating(true)
    setMigrationError('')
    setMigrationDone(false)
    setTotals(emptyTotals())
    setRemaining(null)
    stopRef.current = false
    let cursor: string | null = null
    try {
      for (;;) {
        if (stopRef.current) {
          setMigrationError('Đã dừng giữa chừng. Bấm “Chuyển tiếp” để chạy lại từ đầu, file đã chuyển sẽ được bỏ qua.')
          return
        }
        const response: Response = await fetch('/api/admin/media-inventory/migrate', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ folders: [...selected], cursor }),
          cache: 'no-store',
          signal: AbortSignal.timeout(120000),
        })
        const body: {
          error?: string
          migrated: number
          skipped: number
          failed: number
          failures: { path: string; error: string }[]
          savedBytes: number
          compressionNotes: { path: string; error: string }[]
          perCategory: MigrationTotals['perCategory']
          nextCursor: string | null
          remaining: number
          done: boolean
        } | null = await response.json().catch(() => null)
        if (!response.ok || !body) throw new Error(body?.error || 'Đợt chuyển chưa hoàn tất.')
        setTotals(current => {
          const base = current || emptyTotals()
          const perCategory = { ...base.perCategory }
          for (const [folder, value] of Object.entries(body.perCategory as MigrationTotals['perCategory'])) {
            const old = perCategory[folder] || { migrated: 0, skipped: 0, failed: 0, savedBytes: 0 }
            perCategory[folder] = {
              migrated: old.migrated + value.migrated,
              skipped: old.skipped + value.skipped,
              failed: old.failed + value.failed,
              savedBytes: old.savedBytes + (value.savedBytes || 0),
            }
          }
          return {
            migrated: base.migrated + body.migrated,
            skipped: base.skipped + body.skipped,
            failed: base.failed + body.failed,
            failures: [...base.failures, ...body.failures].slice(0, 100),
            savedBytes: base.savedBytes + (body.savedBytes || 0),
            compressionNotes: [...base.compressionNotes, ...(body.compressionNotes || [])].slice(0, 100),
            perCategory,
          }
        })
        setRemaining(body.remaining)
        cursor = body.nextCursor
        if (body.done || !cursor) {
          setMigrationDone(true)
          return
        }
      }
    } catch (error) {
      setMigrationError(
        (error instanceof Error && error.name === 'TimeoutError'
          ? 'Đợt chuyển chờ quá lâu nên đã dừng. '
          : error instanceof Error ? `${error.message} ` : 'Đợt chuyển chưa hoàn tất. ')
        + 'Bấm “Chuyển tiếp” để chạy lại, file đã chuyển sẽ được bỏ qua.',
      )
    } finally {
      setMigrating(false)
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
          Ảnh và file còn trong kho Supabase <span className="break-all font-mono text-xs">uploads</span>, gom theo loại. Tick loại muốn chuyển rồi bấm chuyển sang kho Backblaze chung; bản gốc trên Supabase vẫn giữ nguyên. Chỉ Admin xem và chuyển được.
        </p>
      </div>
      <button disabled={loading || migrating} className={primaryButton + ' shrink-0'} onClick={() => void scan(Boolean(data))}>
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
        <p className="mt-1 text-sm">
          {destinationReady
            ? <>Kho đích: <strong className="break-all">{data.destination.bucket}</strong> trên Backblaze.</>
            : <span className="text-amber-800">Kho ảnh chung chưa được nối (thiếu cấu hình B2_PUBLIC_* trên Vercel) nên chưa chuyển được.</span>}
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
        {data.rows.map(row => {
          const migratable = isMigratableFolder(row.folder)
          const lockReason = MIGRATION_LOCK_REASONS[row.folder]
            || (row.kind === 'system' ? 'Ảnh/file hệ thống, giữ Supabase.' : '')
          const categoryTotals = totals?.perCategory[row.folder]
          return <article key={row.folder} className="min-w-0 p-3 sm:p-4">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              {migratable
                ? <label className="flex min-h-11 cursor-pointer items-center gap-2">
                    <input
                      type="checkbox"
                      className="h-5 w-5 shrink-0"
                      checked={selected.has(row.folder)}
                      disabled={migrating}
                      onChange={() => toggle(row.folder)}
                      aria-label={`Chọn chuyển ${row.label}`}
                    />
                    <h2 className="text-base font-bold">{row.label}</h2>
                  </label>
                : <h2 className="flex min-h-11 items-center text-base font-bold">{row.label}</h2>}
              <span className="break-all font-mono text-xs text-slate-500">{row.folder}/</span>
              <span className={'rounded-full border px-2 py-0.5 text-xs font-semibold ' + kindStyles[row.kind]}>{INVENTORY_KIND_LABELS[row.kind]}</span>
              {!migratable && <span className="rounded-full border border-slate-300 bg-slate-50 px-2 py-0.5 text-xs text-slate-600">Không chuyển</span>}
            </div>
            <p className="mt-1 text-sm">
              <strong>{count(row.fileCount)} file</strong> · <strong>{formatBytes(row.totalSize)}</strong>
              {row.referencedCount !== null && <> · đang dùng {count(row.referencedCount)} ({formatBytes(row.referencedSize || 0)}) · chưa thấy dùng {count(row.orphanCount || 0)} ({formatBytes(row.orphanSize || 0)})</>}
            </p>
            <p className="mt-0.5 text-xs text-slate-500">Cũ nhất {fileDate(row.oldest)} · mới nhất {fileDate(row.newest)} · {row.note}</p>
            {!migratable && lockReason && <p className="mt-0.5 text-xs text-slate-500">{lockReason}</p>}
            {categoryTotals && <p className="mt-1 text-sm text-emerald-800">
              Đã xử lý loại này: chuyển {count(categoryTotals.migrated)} · bỏ qua {count(categoryTotals.skipped)} · lỗi {count(categoryTotals.failed)}
              {categoryTotals.savedBytes > 0 && <> · nén tiết kiệm {formatBytes(categoryTotals.savedBytes)}</>}
            </p>}
            {row.samples.length > 0 && <p className="mt-1 break-all text-xs leading-5 text-slate-500">Ví dụ: {row.samples.join(' · ')}</p>}
          </article>
        })}
        {!data.rows.length && <p className="p-6 text-center text-sm text-slate-500">Kho uploads chưa có file nào.</p>}
      </section>

      <section aria-label="Chuyển sang kho chung" className="rounded-xl border border-slate-200 bg-white p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm">
            {selectedRows.length
              ? <>Đã chọn <strong>{selectedRows.map(row => row.label).join(', ')}</strong>: {count(selectedFiles)} file · {formatBytes(selectedSize)}</>
              : 'Tick chọn loại ảnh muốn chuyển ở bảng trên.'}
          </p>
          <div className="flex flex-wrap gap-2">
            {migrating && <button className={button} onClick={() => { stopRef.current = true }}>Dừng</button>}
            <button
              disabled={!selectedRows.length || migrating || !destinationReady}
              className={primaryButton}
              onClick={() => setConfirming(true)}
            >
              {migrating ? 'Đang chuyển…' : totals && !migrationDone ? 'Chuyển tiếp' : 'Chuyển sang kho chung'}
            </button>
          </div>
        </div>
        {!destinationReady && <p className="mt-2 text-sm text-amber-800">Chưa nối kho chung nên nút chuyển đang khóa. Nối kho xong, quét lại để mở nút.</p>}

        {totals && <div className="mt-3">
          <div className="h-3 overflow-hidden rounded-full bg-slate-200" role="progressbar" aria-valuenow={progressPercent} aria-valuemin={0} aria-valuemax={100}>
            <div className="h-full bg-emerald-600 transition-all" style={{ width: `${progressPercent}%` }} />
          </div>
          <p className="mt-2 text-sm" role="status">
            {migrationDone ? 'Chuyển xong. ' : migrating ? 'Đang chuyển theo đợt nhỏ. ' : ''}
            Thành công {count(totals.migrated)} · bỏ qua {count(totals.skipped)} · lỗi {count(totals.failed)}
            {totals.savedBytes > 0 && <> · nén tiết kiệm {formatBytes(totals.savedBytes)}</>}
            {remaining !== null && remaining > 0 ? ` · còn ${count(remaining)} file` : ''}
          </p>
          {migrationDone && <p className="mt-1 text-sm text-slate-600">
            Ảnh đã chuyển hiển thị qua địa chỉ kho chung; bản gốc trên Supabase vẫn giữ nguyên. Quét lại để xem số liệu mới. File lỗi (nếu có) vẫn dùng địa chỉ cũ, bấm “Chuyển tiếp” để thử lại riêng các file đó.
          </p>}
          {totals.compressionNotes.length > 0 && <div className="mt-2 max-h-48 overflow-auto rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs leading-5">
            <p className="font-semibold">Ảnh không nén được nên đã chép nguyên bản gốc (vẫn chuyển thành công):</p>
            {totals.compressionNotes.map(note => <p key={note.path} className="break-all">{note.path} — {note.error}</p>)}
          </div>}
          {totals.failures.length > 0 && <div className="mt-2 max-h-48 overflow-auto rounded-lg border border-red-200 bg-red-50 p-3 text-xs leading-5">
            <p className="font-semibold">File chưa chuyển được (vẫn dùng địa chỉ cũ):</p>
            {totals.failures.map(failure => <p key={failure.path} className="break-all">{failure.path} — {failure.error}</p>)}
          </div>}
        </div>}
        {migrationError && <p role="alert" className="mt-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm">{migrationError}</p>}
      </section>

      <p className="text-xs leading-5 text-slate-500">{data.referenceNote}</p>
      <p className="text-xs leading-5 text-slate-500">
        Cách đọc để quyết định chuyển kho: loại ghi “Ứng viên chuyển kho chung” tick chọn và chuyển được ngay; “Chờ Hương quyết” đang khóa vì kho chung chưa có thư mục đích cho các loại đó; ảnh chứng từ thanh toán riêng tư và file hệ thống giữ nguyên trên Supabase.
      </p>
    </>}

    {confirming && <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4" role="dialog" aria-modal="true" aria-label="Xác nhận chuyển ảnh sang kho chung">
      <section className="max-h-[90vh] w-full max-w-lg overflow-auto rounded-xl bg-white p-5">
        <h2 className="text-lg font-bold">Chuyển ảnh sang kho chung?</h2>
        <ul className="mt-3 space-y-1 text-sm">
          {selectedRows.map(row => <li key={row.folder}>{row.label}: {count(row.fileCount)} file · {formatBytes(row.totalSize)}</li>)}
        </ul>
        <p className="mt-3 text-sm">Tổng cộng <strong>{count(selectedFiles)} file</strong> · <strong>{formatBytes(selectedSize)}</strong>, chuyển tới kho <strong className="break-all">{data?.destination.bucket}</strong> trên Backblaze.</p>
        <p className="mt-2 text-sm leading-6 text-slate-600">
          Ảnh jpg/png/webp được nén nhẹ trước khi chuyển (cạnh tối đa 1600px, định dạng WebP), ảnh động GIF giữ nguyên; bản nén không nhỏ hơn bản gốc thì giữ bản gốc. Ảnh đã chuyển trước đó mà chưa nén cũng được nén lại trong lượt này, bản chưa nén thừa trong kho chung sẽ bị xóa. Từng ảnh đưa sang kho chung, kiểm tra đủ dung lượng rồi mới đổi địa chỉ trong dữ liệu. Bản gốc trên Supabase giữ nguyên, không xóa; có bảng đối chiếu địa chỉ cũ–mới nên quay lui được. File nào lỗi sẽ giữ địa chỉ cũ và được liệt kê ở cuối. Chuyển theo đợt nhỏ, dừng giữa chừng rồi chuyển tiếp vẫn an toàn.
        </p>
        <div className="mt-4 flex flex-wrap justify-end gap-2">
          <button className={button} onClick={() => setConfirming(false)}>Chưa chuyển</button>
          <button className={primaryButton} onClick={() => void runMigration()}>Chuyển ngay</button>
        </div>
      </section>
    </div>}
  </main>
}
