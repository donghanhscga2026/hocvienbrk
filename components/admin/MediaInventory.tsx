'use client'

import { useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { formatBytes, INVENTORY_KIND_LABELS, type InventoryKind, type InventoryRow } from '@/lib/media-inventory/shared'
import { isMigratableFolder, MIGRATION_LOCK_REASONS } from '@/lib/media-inventory/migration-shared'
import {
  FILE_FILTER_LABELS,
  MIGRATION_MAX_RETRIES,
  filterInventoryFiles,
  migrationRetryDelayMs,
  paginateInventoryFiles,
  type FileFilter,
  type FileSort,
  type InventoryFileDetail,
} from '@/lib/media-inventory/files-shared'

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
  files: InventoryFileDetail[]
  detailTruncated: boolean
  migration: { mappedFiles: number; originalsDeleted: number }
}

type MigrationTotals = {
  migrated: number
  skipped: number
  failed: number
  failures: { path: string; error: string }[]
  savedBytes: number
  compressionNotes: { path: string; error: string }[]
  warnings: string[]
  perCategory: Record<string, { migrated: number; skipped: number; failed: number; savedBytes: number }>
}

type MigrationBatchBody = {
  error?: string
  migrated: number
  skipped: number
  failed: number
  failures: { path: string; error: string }[]
  savedBytes: number
  compressionNotes: { path: string; error: string }[]
  warnings?: string[]
  perCategory: MigrationTotals['perCategory']
  nextCursor: string | null
  remaining: number
  done: boolean
  processedPaths?: string[]
  invalidPaths?: string[]
}

type DeleteResult = {
  path: string
  status: 'deleted' | 'blocked-used' | 'blocked-unchecked' | 'invalid' | 'error'
  message: string
  references?: { type: string; id: string; title?: string; href?: string; scope: string }[]
  migrated?: boolean
}

type RunState = {
  mode: 'category' | 'selected'
  folders: string[]
  cursor: string | null
  queue: string[]
}

const PAGE_SIZE = 24
const buttonBase = 'inline-flex min-h-11 items-center justify-center rounded-lg border px-3 text-sm disabled:opacity-50'
const button = buttonBase + ' border-slate-300 bg-white text-slate-800'
const primaryButton = buttonBase + ' border-emerald-700 bg-emerald-700 font-semibold text-white'
const dangerButton = buttonBase + ' border-red-700 bg-red-700 font-semibold text-white'
const smallButton = 'inline-flex min-h-11 items-center justify-center rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-800 disabled:opacity-50'
const kindStyles: Record<InventoryKind, string> = {
  candidate: 'border-emerald-300 bg-emerald-50 text-emerald-800',
  review: 'border-amber-300 bg-amber-50 text-amber-800',
  private: 'border-red-300 bg-red-50 text-red-800',
  system: 'border-slate-300 bg-slate-100 text-slate-700',
}
const sourceNames: Record<string, string> = { Course: 'Khóa học', Lesson: 'Bài học', Post: 'Bài viết', SiteProfile: 'Website', LandingPage: 'Trang giới thiệu', CoursePage: 'Trang khóa học', CourseSection: 'Nội dung trang khóa học', CoursePageVersion: 'Phiên bản trang khóa học', CoursePageTemplate: 'Mẫu cũ', LessonComment: 'Bình luận bài học', Payment: 'Thanh toán', SystemConfig: 'Cấu hình hệ thống', User: 'Ảnh đại diện' }
const scopeNames: Record<string, string> = { current: 'đang dùng', published: 'đang công khai', history: 'lịch sử phiên bản', legacy: 'mẫu cũ' }

function fileDate(value: string | null) {
  return value && Number.isFinite(Date.parse(value))
    ? new Date(value).toLocaleDateString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' })
    : 'chưa rõ'
}
function count(value: number) {
  return value.toLocaleString('vi-VN')
}
const emptyTotals = (): MigrationTotals => ({ migrated: 0, skipped: 0, failed: 0, failures: [], savedBytes: 0, compressionNotes: [], warnings: [], perCategory: {} })
const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

export default function MediaInventory() {
  const [data, setData] = useState<Inventory | null>(null)
  const [loading, setLoading] = useState(false)
  const [message, setMessage] = useState('')
  const [selectedFolders, setSelectedFolders] = useState<Set<string>>(new Set())
  const [confirming, setConfirming] = useState<null | 'category' | 'selected' | 'delete'>(null)
  const [migrating, setMigrating] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [totals, setTotals] = useState<MigrationTotals | null>(null)
  const [remaining, setRemaining] = useState<number | null>(null)
  const [migrationDone, setMigrationDone] = useState(false)
  const [migrationError, setMigrationError] = useState('')
  const [migrationNote, setMigrationNote] = useState('')
  const [canResume, setCanResume] = useState(false)
  const [expandedFolder, setExpandedFolder] = useState<string | null>(null)
  const [fileQuery, setFileQuery] = useState('')
  const [fileFilter, setFileFilter] = useState<FileFilter>('all')
  const [fileSort, setFileSort] = useState<FileSort>('size')
  const [filePage, setFilePage] = useState(1)
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [deleteResults, setDeleteResults] = useState<DeleteResult[] | null>(null)
  const [deleteError, setDeleteError] = useState('')
  const requestId = useRef(0)
  const stopRef = useRef(false)
  const runRef = useRef<RunState | null>(null)

  const busy = migrating || deleting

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

  const selectedRows = (data?.rows || []).filter(row => selectedFolders.has(row.folder) && isMigratableFolder(row.folder))
  const selectedFiles = selectedRows.reduce((sum, row) => sum + row.fileCount, 0)
  const selectedSize = selectedRows.reduce((sum, row) => sum + row.totalSize, 0)
  const destinationReady = Boolean(data?.destination.configured && data.destination.bucket)
  const processed = totals ? totals.migrated + totals.skipped + totals.failed : 0
  const progressTotal = remaining !== null ? processed + remaining : selectedFiles
  const progressPercent = progressTotal > 0 ? Math.min(100, Math.round((processed / progressTotal) * 100)) : 0

  const filesByPath = useMemo(
    () => new Map((data?.files || []).map(file => [file.path, file])),
    [data],
  )
  const pickedFiles = [...picked].map(path => filesByPath.get(path)).filter((file): file is InventoryFileDetail => Boolean(file))
  const pickedSize = pickedFiles.reduce((sum, file) => sum + file.size, 0)
  const pickedUsed = pickedFiles.filter(file => file.referenced === true).length
  const pickedUnused = pickedFiles.filter(file => file.referenced === false).length
  const pickedMigrated = pickedFiles.filter(file => file.migrated).length

  function toggleFolder(folder: string) {
    setSelectedFolders(current => {
      const next = new Set(current)
      if (next.has(folder)) next.delete(folder)
      else next.add(folder)
      return next
    })
  }

  function togglePicked(path: string) {
    setPicked(current => {
      const next = new Set(current)
      if (next.has(path)) next.delete(path)
      else next.add(path)
      return next
    })
  }

  function pickMany(paths: string[], pick: boolean) {
    setPicked(current => {
      const next = new Set(current)
      for (const path of paths) {
        if (pick) next.add(path)
        else next.delete(path)
      }
      return next
    })
  }

  function mergeTotals(body: MigrationBatchBody) {
    setTotals(current => {
      const base = current || emptyTotals()
      const perCategory = { ...base.perCategory }
      for (const [folder, value] of Object.entries(body.perCategory || {})) {
        const old = perCategory[folder] || { migrated: 0, skipped: 0, failed: 0, savedBytes: 0 }
        perCategory[folder] = {
          migrated: old.migrated + value.migrated,
          skipped: old.skipped + value.skipped,
          failed: old.failed + value.failed,
          savedBytes: old.savedBytes + (value.savedBytes || 0),
        }
      }
      const invalidFailures = (body.invalidPaths || []).map(path => ({
        path,
        error: 'File này không chuyển được qua kiểm kê.',
      }))
      return {
        migrated: base.migrated + body.migrated,
        skipped: base.skipped + body.skipped,
        failed: base.failed + body.failed + invalidFailures.length,
        failures: [...base.failures, ...body.failures, ...invalidFailures].slice(0, 100),
        savedBytes: base.savedBytes + (body.savedBytes || 0),
        compressionNotes: [...base.compressionNotes, ...(body.compressionNotes || [])].slice(0, 100),
        warnings: [...base.warnings, ...(body.warnings || [])].slice(0, 20),
        perCategory,
      }
    })
  }

  /**
   * Gửi một đợt chuyển; mất kết nối (Failed to fetch), chờ quá lâu hoặc
   * máy chủ báo lỗi tạm thời thì tự thử lại cùng đợt với thời gian chờ
   * tăng dần. Chạy lại cùng đợt an toàn vì ảnh đã chuyển có bản đồ đối
   * chiếu và bị bỏ qua. Hết lượt thử lại mới tạm dừng chờ bấm chuyển tiếp.
   */
  async function postMigrationBatch(body: Record<string, unknown>): Promise<MigrationBatchBody> {
    let lastError = 'Đợt chuyển chưa hoàn tất.'
    for (let attempt = 0; ; attempt++) {
      try {
        const response = await fetch('/api/admin/media-inventory/migrate', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
          cache: 'no-store',
          signal: AbortSignal.timeout(45000),
        })
        const parsed = await response.json().catch(() => null) as MigrationBatchBody | null
        if (response.ok && parsed) {
          setMigrationNote('')
          return parsed
        }
        lastError = parsed?.error || 'Đợt chuyển chưa hoàn tất.'
        // Lỗi cấu hình/quyền thì thử lại cũng không được, dừng ngay.
        if (response.status === 400 || response.status === 401 || response.status === 403) {
          throw new Error(lastError)
        }
      } catch (error) {
        if (error instanceof Error && error.message === lastError && lastError !== 'Đợt chuyển chưa hoàn tất.') throw error
        lastError = error instanceof Error && error.name === 'TimeoutError'
          ? 'Đợt chuyển chờ quá lâu nên đã dừng chờ.'
          : 'Mất kết nối tới máy chủ (Failed to fetch).'
      }
      const delay = migrationRetryDelayMs(attempt + 1)
      if (delay === null || stopRef.current) throw new Error(lastError)
      setMigrationNote(`${lastError} Tự thử lại sau ${Math.round(delay / 1000)} giây (lần ${attempt + 1}/${MIGRATION_MAX_RETRIES}), ảnh đã chuyển sẽ được bỏ qua…`)
      await sleep(delay)
      if (stopRef.current) throw new Error(lastError)
    }
  }

  async function runMigration(fresh: RunState | null) {
    setConfirming(null)
    if (fresh) {
      runRef.current = fresh
      setTotals(emptyTotals())
      setRemaining(fresh.mode === 'selected' ? fresh.queue.length : null)
      setMigrationDone(false)
    }
    const run = runRef.current
    if (!run) return
    setMigrating(true)
    setMigrationError('')
    setMigrationNote('')
    setCanResume(false)
    stopRef.current = false
    try {
      for (;;) {
        if (stopRef.current) {
          setCanResume(true)
          setMigrationError('Đã dừng giữa chừng. Bấm “Chuyển tiếp” để chạy tiếp từ chỗ đang dở, ảnh đã chuyển sẽ được bỏ qua.')
          return
        }
        const body = run.mode === 'selected'
          ? await postMigrationBatch({ paths: run.queue.slice(0, 20) })
          : await postMigrationBatch({ folders: run.folders, cursor: run.cursor })
        mergeTotals(body)
        if (run.mode === 'selected') {
          const donePaths = new Set([...(body.processedPaths || []), ...(body.invalidPaths || [])])
          if (!donePaths.size && run.queue.length) {
            throw new Error('Đợt chuyển không tiến lên được.')
          }
          run.queue = run.queue.filter(path => !donePaths.has(path))
          setRemaining(run.queue.length)
          if (!run.queue.length) break
        } else {
          run.cursor = body.nextCursor
          setRemaining(body.remaining)
          if (body.done || !run.cursor) break
        }
      }
      setMigrationDone(true)
      const finishedMode = run.mode
      runRef.current = null
      setCanResume(false)
      if (finishedMode === 'selected') setPicked(new Set())
      void scan(true)
    } catch (error) {
      setCanResume(true)
      setMigrationError(
        (error instanceof Error ? `${error.message} ` : 'Đợt chuyển chưa hoàn tất. ')
        + 'Đã tạm dừng để không tốn máy chủ thử lại vô hạn. Bấm “Chuyển tiếp” để chạy tiếp từ chỗ đang dở, ảnh đã chuyển sẽ được bỏ qua.',
      )
    } finally {
      setMigrating(false)
      setMigrationNote('')
    }
  }

  async function runDelete() {
    setConfirming(null)
    const queue = [...picked]
    if (!queue.length) return
    setDeleting(true)
    setDeleteError('')
    setDeleteResults([])
    const all: DeleteResult[] = []
    try {
      for (let index = 0; index < queue.length; index += 20) {
        const chunk = queue.slice(index, index + 20)
        const response = await fetch('/api/admin/media-inventory/delete', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ paths: chunk, confirm: 'DELETE' }),
          cache: 'no-store',
          signal: AbortSignal.timeout(90000),
        })
        const body = await response.json().catch(() => null) as { error?: string; results?: DeleteResult[] } | null
        if (!response.ok || !body?.results) throw new Error(body?.error || 'Chưa xóa được các ảnh đã chọn.')
        all.push(...body.results)
        setDeleteResults([...all])
      }
      const deletedPaths = new Set(all.filter(result => result.status === 'deleted').map(result => result.path))
      setPicked(current => new Set([...current].filter(path => !deletedPaths.has(path))))
      void scan(true)
    } catch (error) {
      setDeleteError(
        (error instanceof Error ? `${error.message} ` : 'Chưa xóa được các ảnh đã chọn. ')
        + 'Quét lại để xem ảnh nào còn, rồi chọn xóa tiếp nếu cần.',
      )
      void scan(true)
    } finally {
      setDeleting(false)
    }
  }

  function renderFilePanel(row: InventoryRow) {
    const folderFiles = (data?.files || []).filter(file => file.folder === row.folder)
    const filtered = filterInventoryFiles(folderFiles, { query: fileQuery, filter: fileFilter, sort: fileSort })
    const page = paginateInventoryFiles(filtered, filePage, PAGE_SIZE)
    const pagePaths = page.items.map(file => file.path)
    const unusedPagePaths = page.items.filter(file => file.referenced === false).map(file => file.path)
    const filterCounts: Record<FileFilter, number> = {
      all: folderFiles.length,
      used: folderFiles.filter(file => file.referenced === true).length,
      unused: folderFiles.filter(file => file.referenced === false).length,
      migrated: folderFiles.filter(file => file.migrated).length,
      unmigrated: folderFiles.filter(file => !file.migrated).length,
    }
    return <div className="mt-3 rounded-lg border border-slate-200 bg-slate-50 p-3">
      <div className="flex flex-wrap items-center gap-2">
        {(Object.keys(FILE_FILTER_LABELS) as FileFilter[]).map(filter => (
          <button
            key={filter}
            disabled={busy}
            aria-pressed={fileFilter === filter}
            className={smallButton + (fileFilter === filter ? ' border-emerald-700 bg-emerald-50 font-semibold text-emerald-900' : '')}
            onClick={() => { setFileFilter(filter); setFilePage(1) }}
          >
            {FILE_FILTER_LABELS[filter]} ({count(filterCounts[filter])})
          </button>
        ))}
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <label className="flex min-h-11 flex-1 items-center gap-2 text-sm">
          <span className="sr-only">Tìm theo tên ảnh</span>
          <input
            type="search"
            value={fileQuery}
            disabled={busy}
            placeholder="Tìm theo tên ảnh…"
            className="min-h-11 w-full min-w-40 rounded-lg border border-slate-300 bg-white px-3 text-sm"
            onChange={event => { setFileQuery(event.target.value); setFilePage(1) }}
          />
        </label>
        <label className="flex min-h-11 items-center gap-2 text-sm">
          Sắp xếp
          <select
            value={fileSort}
            disabled={busy}
            className="min-h-11 rounded-lg border border-slate-300 bg-white px-2 text-sm"
            onChange={event => { setFileSort(event.target.value as FileSort); setFilePage(1) }}
          >
            <option value="size">Dung lượng lớn nhất</option>
            <option value="newest">Mới nhất</option>
            <option value="name">Tên A–Z</option>
          </select>
        </label>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <button disabled={busy || !unusedPagePaths.length} className={smallButton} onClick={() => pickMany(unusedPagePaths, true)}>
          Chọn ảnh chưa thấy dùng ở trang này ({count(unusedPagePaths.length)})
        </button>
        <button disabled={busy || !pagePaths.length} className={smallButton} onClick={() => pickMany(pagePaths, true)}>
          Chọn cả trang này
        </button>
        <button disabled={busy || !pagePaths.length} className={smallButton} onClick={() => pickMany(pagePaths, false)}>
          Bỏ chọn trang này
        </button>
        <span className="text-sm text-slate-600">
          {count(page.total)} ảnh khớp bộ lọc · trang {count(page.page)}/{count(page.pageCount)}
        </span>
      </div>

      {page.items.length === 0
        ? <p className="mt-3 text-sm text-slate-500">Không có ảnh nào khớp bộ lọc này.</p>
        : <ul className="mt-3 divide-y divide-slate-200 rounded-lg border border-slate-200 bg-white">
            {page.items.map(file => (
              <li key={file.path} className="flex min-w-0 items-start gap-3 p-2 sm:items-center">
                <input
                  type="checkbox"
                  className="mt-2 h-5 w-5 shrink-0 sm:mt-0"
                  checked={picked.has(file.path)}
                  disabled={busy}
                  onChange={() => togglePicked(file.path)}
                  aria-label={`Chọn ảnh ${file.filename}`}
                />
                {/* Ảnh thu nhỏ lấy thẳng địa chỉ công khai trên Supabase. */}
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={file.url}
                  alt=""
                  loading="lazy"
                  className="h-14 w-14 shrink-0 rounded border border-slate-200 bg-slate-100 object-cover"
                  onError={event => { event.currentTarget.style.visibility = 'hidden' }}
                />
                <div className="min-w-0 flex-1">
                  <p className="break-all text-sm font-medium">{file.filename}</p>
                  <p className="break-all text-xs text-slate-500">{file.path}</p>
                  <p className="mt-0.5 text-xs text-slate-600">
                    {formatBytes(file.size)} · sửa/tạo {fileDate(file.modifiedAt)}
                  </p>
                  <p className="mt-1 flex flex-wrap gap-1 text-xs">
                    {file.referenced === true && (
                      <span className="rounded-full border border-emerald-300 bg-emerald-50 px-2 py-0.5 font-semibold text-emerald-800">
                        Đang dùng{file.referenceSources.length ? `: ${file.referenceSources.map(source => sourceNames[source] || source).join(', ')}` : ''}
                      </span>
                    )}
                    {file.referenced === false && (
                      <span className="rounded-full border border-amber-300 bg-amber-50 px-2 py-0.5 font-semibold text-amber-800">Chưa thấy dùng</span>
                    )}
                    {file.referenced === null && (
                      <span className="rounded-full border border-slate-300 bg-slate-100 px-2 py-0.5 font-semibold text-slate-700">Chưa đối chiếu đủ</span>
                    )}
                    {file.migrated
                      ? <span className="rounded-full border border-sky-300 bg-sky-50 px-2 py-0.5 font-semibold text-sky-800">
                          Đã chuyển sang kho chung{file.compressed ? ` · đã nén${file.savedBytes > 0 ? `, tiết kiệm ${formatBytes(file.savedBytes)}` : ''}` : file.compressed === false ? ' · giữ nguyên bản' : ''}
                        </span>
                      : <span className="rounded-full border border-slate-300 bg-white px-2 py-0.5 text-slate-600">Chưa chuyển</span>}
                  </p>
                </div>
              </li>
            ))}
          </ul>}

      <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
        <button disabled={busy || page.page <= 1} className={smallButton} onClick={() => setFilePage(page.page - 1)}>
          Trang trước
        </button>
        <span className="text-sm text-slate-600">Trang {count(page.page)}/{count(page.pageCount)}</span>
        <button disabled={busy || page.page >= page.pageCount} className={smallButton} onClick={() => setFilePage(page.page + 1)}>
          Trang sau
        </button>
      </div>
      <p className="mt-2 text-xs leading-5 text-slate-500">
        “Chưa thấy dùng” nghĩa là chưa tìm thấy địa chỉ ảnh trong dữ liệu chính, chưa chắc là ảnh thừa (có thể dùng trong mã nguồn, website ngoài hoặc file HTML/ZIP). Khi xóa, máy chủ kiểm tra lại từng ảnh trước khi xóa.
      </p>
    </div>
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
          Ảnh và file còn trong kho Supabase <span className="break-all font-mono text-xs">uploads</span>, gom theo loại. Tick loại muốn chuyển, hoặc mở “Xem từng ảnh” để tick chọn từng ảnh rồi chuyển riêng hay xóa ảnh thừa; bản gốc trên Supabase vẫn giữ nguyên khi chuyển. Chỉ Admin xem và thao tác được.
        </p>
      </div>
      <button disabled={loading || busy} className={primaryButton + ' shrink-0'} onClick={() => void scan(Boolean(data))}>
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
        <p className="mt-1 text-sm text-slate-600">
          Tiến độ chuyển kho: <strong>{count(data.migration.mappedFiles)} ảnh</strong> đã có bản trong kho chung
          {data.migration.originalsDeleted > 0 && <> · {count(data.migration.originalsDeleted)} bản gốc trên Supabase đã xóa</>}.
          Tải lại trang vẫn thấy tiến độ này vì đọc từ bản đồ đối chiếu trên máy chủ.
        </p>
        {data.detailTruncated && <p role="alert" className="mt-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm">
          Danh sách từng ảnh quá dài nên mới hiện một phần; số liệu theo loại vẫn đủ. Chuyển theo loại vẫn chạy hết.
        </p>}
        {data.storageTruncated && <div role="alert" className="mt-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm">
          <p className="font-semibold">Số liệu chưa đầy đủ:</p>
          {data.truncatedReasons.map(reason => <p key={reason}>{reason}</p>)}
        </div>}
        {data.uncheckedSources.length > 0 && <p role="alert" className="mt-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm">
          Chưa đối chiếu được nơi đang dùng trong: {data.uncheckedSources.map(source => sourceNames[source] || source).join(', ')}. Số file “chưa thấy dùng” có thể cao hơn thực tế.
        </p>}
      </section>

      {picked.size > 0 && <section aria-label="Ảnh đã tick chọn" className="rounded-xl border border-emerald-300 bg-emerald-50 p-4">
        <p className="text-sm">
          Đã tick chọn <strong>{count(picked.size)} ảnh</strong> · <strong>{formatBytes(pickedSize)}</strong>
          {' '}· đang dùng {count(pickedUsed)} · chưa thấy dùng {count(pickedUnused)} · đã chuyển {count(pickedMigrated)}
        </p>
        <div className="mt-2 flex flex-wrap gap-2">
          <button disabled={busy || !destinationReady} className={primaryButton} onClick={() => setConfirming('selected')}>
            Chuyển ảnh đã chọn sang kho chung
          </button>
          <button disabled={busy} className={dangerButton} onClick={() => setConfirming('delete')}>
            Xóa ảnh đã chọn khỏi Supabase
          </button>
          <button disabled={busy} className={button} onClick={() => setPicked(new Set())}>
            Bỏ chọn tất cả
          </button>
        </div>
        {!destinationReady && <p className="mt-2 text-sm text-amber-800">Chưa nối kho chung nên chưa chuyển được; xóa ảnh thừa vẫn dùng được.</p>}
      </section>}

      <section aria-label="Kiểm kê theo loại" className="divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white">
        {data.rows.map(row => {
          const migratable = isMigratableFolder(row.folder)
          const lockReason = MIGRATION_LOCK_REASONS[row.folder]
            || (row.kind === 'system' ? 'Ảnh/file hệ thống, giữ Supabase.' : '')
          const categoryTotals = totals?.perCategory[row.folder]
          const expanded = expandedFolder === row.folder
          return <article key={row.folder} className="min-w-0 p-3 sm:p-4">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              {migratable
                ? <label className="flex min-h-11 cursor-pointer items-center gap-2">
                    <input
                      type="checkbox"
                      className="h-5 w-5 shrink-0"
                      checked={selectedFolders.has(row.folder)}
                      disabled={busy}
                      onChange={() => toggleFolder(row.folder)}
                      aria-label={`Chọn chuyển ${row.label}`}
                    />
                    <h2 className="text-base font-bold">{row.label}</h2>
                  </label>
                : <h2 className="flex min-h-11 items-center text-base font-bold">{row.label}</h2>}
              <span className="break-all font-mono text-xs text-slate-500">{row.folder}/</span>
              <span className={'rounded-full border px-2 py-0.5 text-xs font-semibold ' + kindStyles[row.kind]}>{INVENTORY_KIND_LABELS[row.kind]}</span>
              {!migratable && <span className="rounded-full border border-slate-300 bg-slate-50 px-2 py-0.5 text-xs text-slate-600">Không chuyển</span>}
              {migratable && (
                <button
                  disabled={busy}
                  aria-expanded={expanded}
                  className={smallButton + ' ml-auto'}
                  onClick={() => {
                    setExpandedFolder(expanded ? null : row.folder)
                    setFilePage(1)
                    setFileQuery('')
                    setFileFilter('all')
                  }}
                >
                  {expanded ? 'Thu gọn danh sách ảnh' : 'Xem từng ảnh'}
                </button>
              )}
            </div>
            <p className="mt-1 text-sm">
              <strong>{count(row.fileCount)} file</strong> · <strong>{formatBytes(row.totalSize)}</strong>
              {row.referencedCount !== null && <> · đang dùng {count(row.referencedCount)} ({formatBytes(row.referencedSize || 0)}) · chưa thấy dùng {count(row.orphanCount || 0)} ({formatBytes(row.orphanSize || 0)})</>}
              {migratable && <> · đã chuyển {count(row.migratedCount)} · chưa chuyển {count(row.unmigratedCount)}</>}
            </p>
            <p className="mt-0.5 text-xs text-slate-500">Cũ nhất {fileDate(row.oldest)} · mới nhất {fileDate(row.newest)} · {row.note}</p>
            {!migratable && lockReason && <p className="mt-0.5 text-xs text-slate-500">{lockReason}</p>}
            {categoryTotals && <p className="mt-1 text-sm text-emerald-800">
              Đã xử lý loại này: chuyển {count(categoryTotals.migrated)} · bỏ qua {count(categoryTotals.skipped)} · lỗi {count(categoryTotals.failed)}
              {categoryTotals.savedBytes > 0 && <> · nén tiết kiệm {formatBytes(categoryTotals.savedBytes)}</>}
            </p>}
            {row.samples.length > 0 && !expanded && <p className="mt-1 break-all text-xs leading-5 text-slate-500">Ví dụ: {row.samples.join(' · ')}</p>}
            {migratable && expanded && renderFilePanel(row)}
          </article>
        })}
        {!data.rows.length && <p className="p-6 text-center text-sm text-slate-500">Kho uploads chưa có file nào.</p>}
      </section>

      <section aria-label="Chuyển sang kho chung" className="rounded-xl border border-slate-200 bg-white p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm">
            {selectedRows.length
              ? <>Đã chọn <strong>{selectedRows.map(row => row.label).join(', ')}</strong>: {count(selectedFiles)} file · {formatBytes(selectedSize)}</>
              : 'Tick chọn loại ảnh muốn chuyển ở bảng trên, hoặc mở “Xem từng ảnh” để chọn từng ảnh.'}
          </p>
          <div className="flex flex-wrap gap-2">
            {migrating && <button className={button} onClick={() => { stopRef.current = true }}>Dừng</button>}
            {canResume && !migrating
              ? <button disabled={!destinationReady} className={primaryButton} onClick={() => void runMigration(null)}>
                  Chuyển tiếp
                </button>
              : <button
                  disabled={!selectedRows.length || busy || !destinationReady}
                  className={primaryButton}
                  onClick={() => setConfirming('category')}
                >
                  {migrating ? 'Đang chuyển…' : 'Chuyển sang kho chung'}
                </button>}
          </div>
        </div>
        {!destinationReady && <p className="mt-2 text-sm text-amber-800">Chưa nối kho chung nên nút chuyển đang khóa. Nối kho xong, quét lại để mở nút.</p>}
        <p className="mt-2 text-xs leading-5 text-slate-500">
          Chuyển theo đợt rất nhỏ (tối đa 3 ảnh mỗi đợt) để không chạm giới hạn máy chủ. Mất kết nối giữa chừng, trang tự thử lại vài lần rồi tạm dừng; bấm “Chuyển tiếp” là chạy tiếp từ chỗ đang dở, không làm lại từ đầu.
        </p>

        {migrationNote && <p role="status" className="mt-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm">{migrationNote}</p>}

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
            Ảnh đã chuyển hiển thị qua địa chỉ kho chung; bản gốc trên Supabase vẫn giữ nguyên. Danh sách đã quét lại để thấy trạng thái mới. File lỗi (nếu có) vẫn dùng địa chỉ cũ, tick chọn riêng các file đó rồi chuyển lại.
          </p>}
          {totals.warnings.length > 0 && <div className="mt-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs leading-5">
            {[...new Set(totals.warnings)].map(warning => <p key={warning}>{warning}</p>)}
          </div>}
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

      {(deleteResults !== null || deleteError) && <section aria-label="Kết quả xóa ảnh" className="rounded-xl border border-slate-200 bg-white p-4">
        <h2 className="text-base font-bold">Kết quả xóa ảnh khỏi Supabase</h2>
        {deleting && <p role="status" className="mt-1 text-sm text-slate-600">Đang kiểm tra nơi đang dùng rồi xóa từng đợt nhỏ…</p>}
        {deleteError && <p role="alert" className="mt-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm">{deleteError}</p>}
        {deleteResults && deleteResults.length > 0 && <>
          <p className="mt-1 text-sm">
            Đã xóa {count(deleteResults.filter(result => result.status === 'deleted').length)} · bị chặn {count(deleteResults.filter(result => result.status.startsWith('blocked')).length)} · lỗi/không hợp lệ {count(deleteResults.filter(result => result.status === 'error' || result.status === 'invalid').length)}
          </p>
          <ul className="mt-2 max-h-72 space-y-2 overflow-auto text-sm">
            {deleteResults.map(result => (
              <li key={result.path} className={'rounded-lg border p-2 ' + (result.status === 'deleted' ? 'border-emerald-200 bg-emerald-50' : 'border-amber-200 bg-amber-50')}>
                <p className="break-all font-medium">{result.path}</p>
                <p className="text-xs leading-5">{result.message}</p>
                {result.references && result.references.length > 0 && (
                  <ul className="mt-1 space-y-0.5 text-xs leading-5">
                    {result.references.slice(0, 10).map((reference, index) => (
                      <li key={index}>
                        Đang dùng ở: {sourceNames[reference.type] || reference.type}
                        {reference.title ? ` “${reference.title}”` : ''}
                        {` (${scopeNames[reference.scope] || reference.scope})`}
                        {reference.href && <> · <Link href={reference.href} className="text-emerald-800 underline">Mở nơi đang dùng</Link></>}
                      </li>
                    ))}
                    {result.references.length > 10 && <li>Và {count(result.references.length - 10)} nơi khác nữa.</li>}
                  </ul>
                )}
              </li>
            ))}
          </ul>
        </>}
      </section>}

      <p className="text-xs leading-5 text-slate-500">{data.referenceNote}</p>
      <p className="text-xs leading-5 text-slate-500">
        Cách đọc để quyết định chuyển kho: loại ghi “Ứng viên chuyển kho chung” tick chọn và chuyển được ngay, mở “Xem từng ảnh” để chọn từng ảnh; “Chờ Hương quyết” đang khóa vì kho chung chưa có thư mục đích cho các loại đó; ảnh chứng từ thanh toán riêng tư và file hệ thống giữ nguyên trên Supabase, không xóa qua trang này.
      </p>
    </>}

    {confirming === 'category' && <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4" role="dialog" aria-modal="true" aria-label="Xác nhận chuyển ảnh sang kho chung">
      <section className="max-h-[90vh] w-full max-w-lg overflow-auto rounded-xl bg-white p-5">
        <h2 className="text-lg font-bold">Chuyển ảnh sang kho chung?</h2>
        <ul className="mt-3 space-y-1 text-sm">
          {selectedRows.map(row => <li key={row.folder}>{row.label}: {count(row.fileCount)} file · {formatBytes(row.totalSize)} · chưa chuyển {count(row.unmigratedCount)}</li>)}
        </ul>
        <p className="mt-3 text-sm">Tổng cộng <strong>{count(selectedFiles)} file</strong> · <strong>{formatBytes(selectedSize)}</strong>, chuyển tới kho <strong className="break-all">{data?.destination.bucket}</strong> trên Backblaze. Ảnh đã chuyển rồi sẽ được bỏ qua ngay.</p>
        <p className="mt-2 text-sm leading-6 text-slate-600">
          Ảnh jpg/png/webp được nén nhẹ trước khi chuyển (cạnh tối đa 1600px, định dạng WebP), ảnh động GIF giữ nguyên; bản nén không nhỏ hơn bản gốc thì giữ bản gốc. Ảnh đã chuyển trước đó mà chưa nén cũng được nén lại trong lượt này, bản chưa nén thừa trong kho chung sẽ bị xóa. Từng ảnh đưa sang kho chung, kiểm tra đủ dung lượng rồi mới đổi địa chỉ trong dữ liệu. Bản gốc trên Supabase giữ nguyên, không xóa; có bảng đối chiếu địa chỉ cũ–mới nên quay lui được. File nào lỗi sẽ giữ địa chỉ cũ và được liệt kê ở cuối. Chuyển theo đợt rất nhỏ, mất kết nối sẽ tự thử lại rồi tạm dừng chờ bấm chuyển tiếp.
        </p>
        <div className="mt-4 flex flex-wrap justify-end gap-2">
          <button className={button} onClick={() => setConfirming(null)}>Chưa chuyển</button>
          <button className={primaryButton} onClick={() => void runMigration({ mode: 'category', folders: [...selectedFolders], cursor: null, queue: [] })}>Chuyển ngay</button>
        </div>
      </section>
    </div>}

    {confirming === 'selected' && <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4" role="dialog" aria-modal="true" aria-label="Xác nhận chuyển ảnh đã chọn sang kho chung">
      <section className="max-h-[90vh] w-full max-w-lg overflow-auto rounded-xl bg-white p-5">
        <h2 className="text-lg font-bold">Chuyển {count(picked.size)} ảnh đã chọn sang kho chung?</h2>
        <p className="mt-3 text-sm">Tổng cộng <strong>{count(picked.size)} ảnh</strong> · <strong>{formatBytes(pickedSize)}</strong>, chuyển tới kho <strong className="break-all">{data?.destination.bucket}</strong> trên Backblaze. Trong đó {count(pickedMigrated)} ảnh đã chuyển rồi sẽ được bỏ qua (hoặc nén lại nếu chưa nén).</p>
        <ul className="mt-2 max-h-40 space-y-0.5 overflow-auto text-xs leading-5 text-slate-600">
          {pickedFiles.slice(0, 20).map(file => <li key={file.path} className="break-all">{file.path} · {formatBytes(file.size)}</li>)}
          {pickedFiles.length > 20 && <li>Và {count(pickedFiles.length - 20)} ảnh nữa.</li>}
        </ul>
        <p className="mt-2 text-sm leading-6 text-slate-600">
          Ảnh jpg/png/webp được nén nhẹ trước khi chuyển (cạnh tối đa 1600px, định dạng WebP); bản gốc trên Supabase giữ nguyên, không xóa. Chuyển theo đợt rất nhỏ, mất kết nối sẽ tự thử lại rồi tạm dừng chờ bấm chuyển tiếp.
        </p>
        <div className="mt-4 flex flex-wrap justify-end gap-2">
          <button className={button} onClick={() => setConfirming(null)}>Chưa chuyển</button>
          <button className={primaryButton} onClick={() => void runMigration({ mode: 'selected', folders: [], cursor: null, queue: [...picked] })}>Chuyển ngay</button>
        </div>
      </section>
    </div>}

    {confirming === 'delete' && <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4" role="dialog" aria-modal="true" aria-label="Xác nhận xóa ảnh đã chọn khỏi Supabase">
      <section className="max-h-[90vh] w-full max-w-lg overflow-auto rounded-xl bg-white p-5">
        <h2 className="text-lg font-bold">Xóa hẳn {count(picked.size)} ảnh đã chọn khỏi Supabase?</h2>
        <p className="mt-3 text-sm">Tổng cộng <strong>{count(picked.size)} ảnh</strong> · <strong>{formatBytes(pickedSize)}</strong>. Xóa là mất hẳn bản gốc trên Supabase, không khôi phục được.</p>
        <ul className="mt-2 max-h-40 space-y-0.5 overflow-auto text-xs leading-5 text-slate-600">
          {pickedFiles.slice(0, 20).map(file => (
            <li key={file.path} className="break-all">
              {file.path} · {formatBytes(file.size)}
              {file.referenced === true ? ' · đang dùng' : file.referenced === false ? ' · chưa thấy dùng' : ' · chưa đối chiếu đủ'}
              {file.migrated ? ' · đã chuyển sang kho chung' : ''}
            </li>
          ))}
          {pickedFiles.length > 20 && <li>Và {count(pickedFiles.length - 20)} ảnh nữa.</li>}
        </ul>
        <p className="mt-2 text-sm leading-6 text-slate-600">
          Trước khi xóa, máy chủ kiểm tra lại từng ảnh: ảnh còn nơi đang dùng địa chỉ cũ sẽ bị chặn và báo dùng ở đâu, ảnh chưa kiểm tra đủ cũng bị chặn, chỉ ảnh sạch mới bị xóa. Ảnh đã chuyển sang kho chung mà xóa bản gốc thì bản trong kho chung vẫn dùng bình thường, nhưng quay lui về địa chỉ cũ không còn được nữa. Ảnh chứng từ thanh toán và file hệ thống không xóa qua trang này.
        </p>
        <div className="mt-4 flex flex-wrap justify-end gap-2">
          <button className={button} onClick={() => setConfirming(null)}>Chưa xóa</button>
          <button className={dangerButton} onClick={() => void runDelete()}>Xóa vĩnh viễn</button>
        </div>
      </section>
    </div>}
  </main>
}
