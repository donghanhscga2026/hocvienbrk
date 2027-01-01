'use client'

import { useCallback, useEffect, useRef, useState } from 'react'

type Summary = { prefix: string; label: string; count: number; sizeBytes: number }
type Item = {
    key: string
    filename: string
    prefix: string
    sizeBytes: number
    lastModified: string | null
    url: string
}
type Listing = {
    configured: boolean
    message?: string
    bucket?: string
    truncated?: boolean
    summary?: Summary[]
    totalAll?: number
    total?: number
    nextOffset?: number | null
    items?: Item[]
}

const buttonBase =
    'inline-flex min-h-11 items-center justify-center rounded-lg border px-3 text-sm disabled:opacity-50'
const button = buttonBase + ' border-slate-300 bg-white text-slate-800'
const activeButton = buttonBase + ' border-teal-600 bg-teal-50 font-semibold text-teal-800'
const dangerButton = buttonBase + ' border-red-700 bg-red-700 font-semibold text-white'
const deleteButton =
    'shrink-0 rounded-lg border border-red-300 bg-white px-2 py-2 text-xs font-medium text-red-700 disabled:opacity-50'

type DeleteResult = {
    key: string
    status: 'deleted' | 'blocked-used' | 'blocked-unchecked' | 'invalid' | 'error'
    message: string
    references?: { type: string; id: string; title?: string; href?: string }[]
}

type UsageReference = { type: string; id: string; title?: string; href?: string }
type UsageInfo = {
    status: 'used' | 'unused' | 'unknown'
    references: UsageReference[]
}
type UsageFilter = 'all' | 'used' | 'unused'

const PAGE_SIZE = 30

function formatBytes(bytes: number): string {
    if (bytes < 1024) return `${bytes} B`
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`
    if (bytes < 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`
    return `${(bytes / 1024 / 1024 / 1024).toFixed(2)} GB`
}

function fileDate(value: string | null): string {
    return value && Number.isFinite(Date.parse(value))
        ? new Date(value).toLocaleDateString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' })
        : 'chưa rõ ngày'
}

function UsageBadge({ info }: { info?: UsageInfo }) {
    if (!info) {
        return (
            <span className="mt-1 inline-block rounded-full bg-slate-100 px-2 py-0.5 text-xs text-slate-600">
                Đang kiểm tra…
            </span>
        )
    }
    if (info.status === 'unused') {
        return (
            <span className="mt-1 inline-block rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-700">
                Chưa thấy dùng
            </span>
        )
    }
    if (info.status === 'unknown') {
        return (
            <span className="mt-1 inline-block rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-800">
                Chưa kiểm tra được
            </span>
        )
    }
    const shown = info.references.slice(0, 2)
    const rest = info.references.slice(2)
    const renderRef = (ref: UsageReference, index: number) => (
        <span key={`${ref.type}-${ref.id}-${index}`}>
            {index > 0 ? '; ' : ''}
            {ref.href ? (
                <a className="underline" href={ref.href}>
                    {ref.type}
                    {ref.title ? `: ${ref.title}` : ''}
                </a>
            ) : (
                <>
                    {ref.type}
                    {ref.title ? `: ${ref.title}` : ''}
                </>
            )}
        </span>
    )
    return (
        <span className="mt-1 block">
            <span className="inline-block rounded-full bg-teal-100 px-2 py-0.5 text-xs font-medium text-teal-800">
                Đang dùng
            </span>
            <span className="mt-0.5 block text-xs leading-5 text-slate-600">
                {shown.map(renderRef)}
                {rest.length > 0 && (
                    <details className="inline">
                        <summary className="inline cursor-pointer underline">
                            {' '}
                            và {rest.length} nơi nữa
                        </summary>
                        <span className="block">{rest.map(renderRef)}</span>
                    </details>
                )}
            </span>
        </span>
    )
}

/**
 * Màn hình xem kho ảnh chung, chỉ quản trị. Xóa được từng ảnh hoặc chọn
 * nhiều ảnh một lượt; máy chủ kiểm tra nơi đang dùng trước khi xóa,
 * ảnh đang dùng sẽ bị chặn. Không có tải lên hay di chuyển ảnh.
 */
export default function PublicMediaViewer() {
    const [data, setData] = useState<Listing | null>(null)
    const [items, setItems] = useState<Item[]>([])
    const [type, setType] = useState('')
    const [search, setSearch] = useState('')
    const [loading, setLoading] = useState(false)
    const [message, setMessage] = useState('')
    const [copied, setCopied] = useState('')
    const [selected, setSelected] = useState<string[]>([])
    const [confirming, setConfirming] = useState<Item[]>([])
    const [deleting, setDeleting] = useState(false)
    const [deleteResults, setDeleteResults] = useState<DeleteResult[]>([])
    const [usage, setUsage] = useState<Record<string, UsageInfo>>({})
    const [usageLoading, setUsageLoading] = useState(false)
    const [usageFilter, setUsageFilter] = useState<UsageFilter>('all')
    const [previewKey, setPreviewKey] = useState('')
    const [page, setPage] = useState(1)
    const [usageTick, setUsageTick] = useState(0)
    const requestId = useRef(0)
    const usageRequested = useRef<Set<string>>(new Set())

    // Đọc danh sách ảnh khớp loại/tìm kiếm một lượt (chỉ thông tin file,
    // không tải ảnh), rồi phân trang ngay trên trang này. Chuyển trang và
    // đổi bộ lọc không gọi lại máy chủ.
    const load = useCallback(
        async () => {
            const id = ++requestId.current
            setLoading(true)
            setMessage('')
            try {
                const params = new URLSearchParams()
                if (type) params.set('type', type)
                if (search.trim()) params.set('search', search.trim())
                params.set('limit', '10000')
                const response = await fetch(`/api/public-media/list?${params}`, {
                    cache: 'no-store',
                    signal: AbortSignal.timeout(60000),
                })
                const body = (await response.json().catch(() => null)) as Listing | null
                if (!response.ok || !body) {
                    throw new Error(
                        (body as { error?: string } | null)?.error ||
                            'Không đọc được kho ảnh chung, thử lại sau.',
                    )
                }
                if (id !== requestId.current) return
                setData(body)
                setItems(body.items ?? [])
            } catch (error) {
                if (id === requestId.current) {
                    setMessage(
                        error instanceof Error
                            ? error.message
                            : 'Không đọc được kho ảnh chung, thử lại sau.',
                    )
                }
            } finally {
                if (id === requestId.current) setLoading(false)
            }
        },
        [type, search],
    )

    useEffect(() => {
        const timer = setTimeout(() => void load(), 300)
        return () => clearTimeout(timer)
    }, [load])

    const filteredItems =
        usageFilter === 'all'
            ? items
            : items.filter(item => usage[item.key]?.status === usageFilter)
    const totalPages = Math.max(1, Math.ceil(filteredItems.length / PAGE_SIZE))
    const currentPage = Math.min(page, totalPages)
    const pageItems = filteredItems.slice(
        (currentPage - 1) * PAGE_SIZE,
        currentPage * PAGE_SIZE,
    )
    const pageKeys = pageItems.map(item => item.key).join('\n')

    // Chỉ quét nhãn đang dùng cho ảnh của trang đang xem mà chưa từng kiểm
    // tra trong phiên này. Kết quả giữ trong bộ nhớ trang: chuyển trang hay
    // đổi bộ lọc qua lại không kiểm tra lại từ đầu.
    useEffect(() => {
        const pending = pageItems
            .map(item => item.key)
            .filter(key => !usageRequested.current.has(key))
        if (!pending.length) return
        for (const key of pending) usageRequested.current.add(key)
        let cancelled = false
        setUsageLoading(true)
        void (async () => {
            try {
                for (let index = 0; index < pending.length; index += 60) {
                    const chunk = pending.slice(index, index + 60)
                    const response = await fetch('/api/public-media/usage', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ keys: chunk }),
                        signal: AbortSignal.timeout(90000),
                    })
                    const body = (await response.json().catch(() => null)) as {
                        results?: { key: string; status: UsageInfo['status']; references: UsageReference[] }[]
                    } | null
                    if (cancelled) return
                    if (!response.ok || !body?.results) throw new Error('usage')
                    setUsage(previous => {
                        const next = { ...previous }
                        for (const result of body.results ?? []) {
                            next[result.key] = {
                                status: result.status,
                                references: result.references ?? [],
                            }
                        }
                        return next
                    })
                }
            } catch {
                if (!cancelled) {
                    // Quét lỗi thì gắn "chưa kiểm tra được", không gắn chưa dùng.
                    setUsage(previous => {
                        const next = { ...previous }
                        for (const key of pending) {
                            if (!next[key]) next[key] = { status: 'unknown', references: [] }
                        }
                        return next
                    })
                }
            } finally {
                if (!cancelled) setUsageLoading(false)
            }
        })()
        return () => {
            cancelled = true
        }
        // pageKeys đổi khi chuyển trang/lọc; ảnh đã kiểm tra bị loại khỏi
        // pending nên không gọi lại máy chủ.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [pageKeys, usageTick])

    async function copyUrl(item: Item) {
        const absolute = `${window.location.origin}${item.url}`
        try {
            await navigator.clipboard.writeText(absolute)
            setCopied(item.key)
            setTimeout(() => setCopied(''), 2000)
        } catch {
            setMessage(`Địa chỉ ảnh: ${absolute}`)
        }
    }

    function toggleSelected(key: string) {
        setSelected(previous =>
            previous.includes(key)
                ? previous.filter(value => value !== key)
                : previous.length >= 20
                  ? previous
                  : [...previous, key],
        )
    }

    async function runDelete() {
        const targets = confirming
        if (!targets.length || deleting) return
        setDeleting(true)
        setMessage('')
        try {
            const response = await fetch('/api/public-media/delete', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ keys: targets.map(item => item.key) }),
                signal: AbortSignal.timeout(90000),
            })
            const body = (await response.json().catch(() => null)) as {
                results?: DeleteResult[]
                error?: string
            } | null
            if (!response.ok || !body?.results) {
                throw new Error(body?.error || 'Không xóa được ảnh, thử lại sau.')
            }
            setDeleteResults(body.results)
            const deletedKeys = new Set(
                body.results
                    .filter(result => result.status === 'deleted')
                    .map(result => result.key),
            )
            setSelected(previous => previous.filter(key => !deletedKeys.has(key)))
            setConfirming([])
            if (deletedKeys.size) void load()
        } catch (error) {
            setMessage(
                error instanceof Error ? error.message : 'Không xóa được ảnh, thử lại sau.',
            )
        } finally {
            setDeleting(false)
        }
    }

    const summary = data?.summary ?? []
    const totalSize = summary.reduce((sum, row) => sum + row.sizeBytes, 0)
    const usedCount = items.filter(item => usage[item.key]?.status === 'used').length
    const unusedItems = items.filter(item => usage[item.key]?.status === 'unused')
    const unknownCount = items.filter(
        item => usage[item.key]?.status === 'unknown',
    ).length
    const checkedCount = items.filter(item => usage[item.key]).length

    function recheckUsage() {
        // Xóa kết quả đã nhớ của trang đang xem để kiểm tra lại từ máy chủ.
        for (const item of pageItems) usageRequested.current.delete(item.key)
        setUsage(previous => {
            const next = { ...previous }
            for (const item of pageItems) delete next[item.key]
            return next
        })
        setUsageTick(tick => tick + 1)
    }

    function selectUnused() {
        setSelected(previous => {
            const next = [...previous]
            for (const item of unusedItems) {
                if (next.length >= 20) break
                if (!next.includes(item.key)) next.push(item.key)
            }
            return next
        })
    }

    const allVisibleSelected =
        pageItems.length > 0 &&
        pageItems.every(item => selected.includes(item.key))

    function toggleSelectAllVisible() {
        if (allVisibleSelected) {
            const visibleKeys = new Set(pageItems.map(item => item.key))
            setSelected(previous => previous.filter(key => !visibleKeys.has(key)))
            return
        }
        // Trần xóa một lượt là 20 ảnh: chọn tất cả đang hiện nhưng dừng ở
        // trần này, xóa xong chọn tiếp lượt sau.
        setSelected(previous => {
            const next = [...previous]
            for (const item of pageItems) {
                if (next.length >= 20) break
                if (!next.includes(item.key)) next.push(item.key)
            }
            return next
        })
    }

    const previewIndex = pageItems.findIndex(item => item.key === previewKey)
    const previewItem = previewIndex >= 0 ? pageItems[previewIndex] : null

    useEffect(() => {
        if (!previewItem) return
        function onKey(event: KeyboardEvent) {
            if (event.key === 'Escape') setPreviewKey('')
            if (event.key === 'ArrowLeft' && previewIndex > 0) {
                setPreviewKey(pageItems[previewIndex - 1].key)
            }
            if (
                event.key === 'ArrowRight' &&
                previewIndex < pageItems.length - 1
            ) {
                setPreviewKey(pageItems[previewIndex + 1].key)
            }
        }
        window.addEventListener('keydown', onKey)
        return () => window.removeEventListener('keydown', onKey)
    }, [previewItem, previewIndex, pageItems])

    return (
        <div className="mx-auto w-full max-w-6xl p-4 text-slate-800">
            <h1 className="text-xl font-semibold">Kho ảnh chung</h1>
            <p className="mt-1 text-sm text-slate-600">
                Ảnh bìa khóa học, ảnh đại diện, ảnh bài giảng và ảnh bình luận đang
                nằm trong kho chung. Chỉ quản trị thấy được; mỗi ảnh có nhãn
                đang dùng hay chưa thấy dùng, xóa ảnh vẫn kiểm tra lại nơi
                đang dùng trước, ảnh đang dùng không xóa được.
            </p>

            {data && !data.configured && (
                <div className="mt-4 rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900">
                    {data.message || 'Chưa nối kho ảnh chung.'}
                </div>
            )}
            {message && (
                <div className="mt-4 rounded-lg border border-red-300 bg-red-50 p-4 text-sm text-red-800">
                    {message}
                </div>
            )}

            {data?.configured && (
                <>
                    <div className="mt-4 flex flex-wrap gap-2">
                        <button
                            type="button"
                            onClick={() => { setType(''); setPage(1) }}
                            className={type === '' ? activeButton : button}
                        >
                            Tất cả ({(data.totalAll ?? 0).toLocaleString('vi-VN')} ảnh,{' '}
                            {formatBytes(totalSize)})
                        </button>
                        {summary.map(row => (
                            <button
                                key={row.prefix}
                                type="button"
                                onClick={() => { setType(row.prefix); setPage(1) }}
                                className={type === row.prefix ? activeButton : button}
                            >
                                {row.label} ({row.count.toLocaleString('vi-VN')},{' '}
                                {formatBytes(row.sizeBytes)})
                            </button>
                        ))}
                    </div>

                    <div className="mt-3 flex flex-wrap items-center gap-2">
                        <input
                            value={search}
                            onChange={event => { setSearch(event.target.value); setPage(1) }}
                            placeholder="Tìm theo tên file ảnh"
                            className="min-h-11 w-full max-w-sm rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-800"
                        />
                        <button
                            type="button"
                            onClick={() => void load()}
                            disabled={loading}
                            className={button}
                        >
                            {loading ? 'Đang đọc kho…' : 'Đọc lại kho'}
                        </button>
                        <span className="text-sm text-slate-600">
                            Kho: {data.bucket}
                            {data.truncated
                                ? ' · kho còn nhiều ảnh hơn một lượt xem, danh sách dưới đây chưa đủ hết'
                                : ''}
                        </span>
                    </div>

                    <div className="mt-3 flex flex-wrap items-center gap-2">
                        <button
                            type="button"
                            onClick={() => { setUsageFilter('all'); setPage(1) }}
                            className={usageFilter === 'all' ? activeButton : button}
                        >
                            Tất cả ({items.length})
                        </button>
                        <button
                            type="button"
                            onClick={() => { setUsageFilter('used'); setPage(1) }}
                            className={usageFilter === 'used' ? activeButton : button}
                        >
                            Đang dùng ({usedCount} trong {checkedCount} đã kiểm tra)
                        </button>
                        <button
                            type="button"
                            onClick={() => { setUsageFilter('unused'); setPage(1) }}
                            className={usageFilter === 'unused' ? activeButton : button}
                        >
                            Chưa thấy dùng ({unusedItems.length} trong {checkedCount} đã kiểm tra)
                        </button>
                        <button
                            type="button"
                            disabled={!unusedItems.length || deleting}
                            onClick={selectUnused}
                            className={button}
                        >
                            Chọn ảnh chưa thấy dùng (tối đa 20)
                        </button>
                        <button
                            type="button"
                            disabled={!pageItems.length || deleting}
                            onClick={toggleSelectAllVisible}
                            className={button}
                        >
                            {allVisibleSelected
                                ? 'Bỏ chọn tất cả trang này'
                                : `Chọn tất cả trang này (${Math.min(pageItems.length, 20)}/${pageItems.length}, tối đa 20)`}
                        </button>
                        <button
                            type="button"
                            disabled={!pageItems.length || usageLoading}
                            onClick={recheckUsage}
                            className={button}
                        >
                            Kiểm tra lại trang này
                        </button>
                        <span className="text-sm text-slate-600">
                            {usageLoading
                                ? 'Đang kiểm tra nơi đang dùng…'
                                : unknownCount
                                  ? `${unknownCount} ảnh chưa kiểm tra được`
                                  : ''}
                        </span>
                    </div>

                    {selected.length > 0 && (
                        <div className="mt-3 flex flex-wrap items-center gap-2 rounded-lg border border-slate-200 bg-white p-3 text-sm">
                            <span>Đã chọn {selected.length} ảnh (tối đa 20 ảnh một lượt).</span>
                            <button
                                type="button"
                                disabled={deleting}
                                onClick={() =>
                                    setConfirming(
                                        items.filter(item => selected.includes(item.key)),
                                    )
                                }
                                className={dangerButton}
                            >
                                Xóa ảnh đã chọn
                            </button>
                            <button
                                type="button"
                                disabled={deleting}
                                onClick={() => setSelected([])}
                                className={button}
                            >
                                Bỏ chọn
                            </button>
                        </div>
                    )}

                    {deleteResults.length > 0 && (
                        <div className="mt-3 rounded-lg border border-slate-200 bg-white p-3 text-sm">
                            <p className="font-medium">Kết quả xóa</p>
                            <ul className="mt-2 space-y-2">
                                {deleteResults.map(result => (
                                    <li key={result.key}>
                                        <span className="break-all font-medium">{result.key}</span>
                                        {' — '}
                                        {result.message}
                                        {result.references?.length ? (
                                            <span className="block text-xs text-slate-600">
                                                Đang dùng ở:{' '}
                                                {result.references.map((ref, index) => (
                                                    <span key={`${ref.type}-${ref.id}-${index}`}>
                                                        {index > 0 ? '; ' : ''}
                                                        {ref.href ? (
                                                            <a className="underline" href={ref.href}>
                                                                {ref.type}
                                                                {ref.title ? `: ${ref.title}` : ''}
                                                            </a>
                                                        ) : (
                                                            <>
                                                                {ref.type}
                                                                {ref.title ? `: ${ref.title}` : ''}
                                                            </>
                                                        )}
                                                    </span>
                                                ))}
                                            </span>
                                        ) : null}
                                    </li>
                                ))}
                            </ul>
                        </div>
                    )}

                    {pageItems.length === 0 && !loading ? (
                        <p className="mt-6 text-sm text-slate-600">
                            Chưa có ảnh nào khớp lựa chọn này.
                        </p>
                    ) : (
                        <ul className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
                            {pageItems.map(item => (
                                <li
                                    key={item.key}
                                    className="flex items-center gap-3 rounded-lg border border-slate-200 bg-white p-2"
                                >
                                    <input
                                        type="checkbox"
                                        aria-label={`Chọn ảnh ${item.filename}`}
                                        checked={selected.includes(item.key)}
                                        disabled={
                                            deleting ||
                                            (!selected.includes(item.key) && selected.length >= 20)
                                        }
                                        onChange={() => toggleSelected(item.key)}
                                        className="h-5 w-5 shrink-0"
                                    />
                                    <button
                                        type="button"
                                        aria-label={`Xem lớn ảnh ${item.filename}`}
                                        onClick={() => setPreviewKey(item.key)}
                                        className="shrink-0 rounded-md"
                                    >
                                        {/* Ảnh xem trước lấy qua route phát ảnh của web. */}
                                        {/* eslint-disable-next-line @next/next/no-img-element */}
                                        <img
                                            src={item.url}
                                            alt={item.filename}
                                            loading="lazy"
                                            className="h-14 w-14 rounded-md object-cover"
                                        />
                                    </button>
                                    <div className="min-w-0 flex-1">
                                        <p className="truncate text-sm font-medium" title={item.key}>
                                            {item.filename}
                                        </p>
                                        <p className="text-xs text-slate-500">
                                            {formatBytes(item.sizeBytes)} · {fileDate(item.lastModified)}
                                        </p>
                                        <UsageBadge info={usage[item.key]} />
                                    </div>
                                    <button
                                        type="button"
                                        onClick={() => void copyUrl(item)}
                                        className="shrink-0 rounded-lg border border-slate-300 bg-white px-2 py-2 text-xs"
                                    >
                                        {copied === item.key ? 'Đã chép' : 'Chép địa chỉ'}
                                    </button>
                                    <button
                                        type="button"
                                        disabled={deleting}
                                        onClick={() => setConfirming([item])}
                                        className={deleteButton}
                                    >
                                        Xóa
                                    </button>
                                </li>
                            ))}
                        </ul>
                    )}

                    {filteredItems.length > 0 && (
                        <nav
                            aria-label="Phân trang kho ảnh chung"
                            className="mt-4 flex flex-wrap items-center gap-2"
                        >
                            <button
                                type="button"
                                disabled={currentPage <= 1}
                                onClick={() => setPage(currentPage - 1)}
                                className={button}
                            >
                                Trang trước
                            </button>
                            {Array.from({ length: totalPages }, (_, index) => index + 1)
                                .filter(
                                    pageNumber =>
                                        pageNumber === 1 ||
                                        pageNumber === totalPages ||
                                        Math.abs(pageNumber - currentPage) <= 2,
                                )
                                .map((pageNumber, index, shown) => (
                                    <span key={pageNumber} className="flex items-center gap-2">
                                        {index > 0 && shown[index - 1] < pageNumber - 1 && (
                                            <span className="text-sm text-slate-500">…</span>
                                        )}
                                        <button
                                            type="button"
                                            aria-current={
                                                pageNumber === currentPage ? 'page' : undefined
                                            }
                                            onClick={() => setPage(pageNumber)}
                                            className={
                                                pageNumber === currentPage
                                                    ? activeButton
                                                    : button
                                            }
                                        >
                                            {pageNumber}
                                        </button>
                                    </span>
                                ))}
                            <button
                                type="button"
                                disabled={currentPage >= totalPages}
                                onClick={() => setPage(currentPage + 1)}
                                className={button}
                            >
                                Trang sau
                            </button>
                            <span className="text-sm text-slate-600">
                                Trang {currentPage}/{totalPages} ·{' '}
                                {filteredItems.length.toLocaleString('vi-VN')} ảnh
                                {usageFilter !== 'all'
                                    ? ' trong số đã kiểm tra'
                                    : ''}
                            </span>
                        </nav>
                    )}
                </>
            )}

            {previewItem && (
                <div
                    className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-3"
                    onClick={() => setPreviewKey('')}
                >
                    <div
                        className="max-h-[94vh] w-full max-w-3xl overflow-y-auto rounded-xl bg-white p-4 text-slate-800"
                        onClick={event => event.stopPropagation()}
                    >
                        <div className="flex items-start justify-between gap-3">
                            <div className="min-w-0">
                                <p className="break-all text-sm font-semibold">
                                    {previewItem.filename}
                                </p>
                                <p className="text-xs text-slate-500">
                                    {formatBytes(previewItem.sizeBytes)} ·{' '}
                                    {fileDate(previewItem.lastModified)} · ảnh{' '}
                                    {previewIndex + 1}/{pageItems.length}
                                </p>
                                <UsageBadge info={usage[previewItem.key]} />
                            </div>
                            <button
                                type="button"
                                aria-label="Đóng xem ảnh lớn"
                                onClick={() => setPreviewKey('')}
                                className={button}
                            >
                                Đóng
                            </button>
                        </div>
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                            src={previewItem.url}
                            alt={previewItem.filename}
                            className="mx-auto mt-3 max-h-[62vh] w-auto max-w-full rounded-lg object-contain"
                        />
                        <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
                            <div className="flex gap-2">
                                <button
                                    type="button"
                                    disabled={previewIndex <= 0}
                                    onClick={() =>
                                        setPreviewKey(pageItems[previewIndex - 1].key)
                                    }
                                    className={button}
                                >
                                    Ảnh trước
                                </button>
                                <button
                                    type="button"
                                    disabled={previewIndex >= pageItems.length - 1}
                                    onClick={() =>
                                        setPreviewKey(pageItems[previewIndex + 1].key)
                                    }
                                    className={button}
                                >
                                    Ảnh sau
                                </button>
                            </div>
                            <div className="flex gap-2">
                                <button
                                    type="button"
                                    onClick={() => void copyUrl(previewItem)}
                                    className={button}
                                >
                                    {copied === previewItem.key
                                        ? 'Đã chép'
                                        : 'Chép địa chỉ'}
                                </button>
                                <button
                                    type="button"
                                    disabled={deleting}
                                    onClick={() => {
                                        setPreviewKey('')
                                        setConfirming([previewItem])
                                    }}
                                    className={dangerButton}
                                >
                                    Xóa ảnh này
                                </button>
                            </div>
                        </div>
                    </div>
                </div>
            )}

            {confirming.length > 0 && (
                <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
                    <div className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-xl bg-white p-5 text-slate-800">
                        <h2 className="text-lg font-semibold">Xóa ảnh khỏi kho chung?</h2>
                        <p className="mt-2 text-sm leading-6">
                            Sắp xóa {confirming.length} ảnh:{' '}
                            {confirming.map(item => item.filename).join(', ')}. Xóa là
                            mất hẳn file trong kho, không khôi phục được. Trước khi xóa,
                            web kiểm tra nơi đang dùng; ảnh đang được khóa học, avatar,
                            bài giảng hay bình luận dùng sẽ bị chặn và báo rõ dùng ở đâu.
                        </p>
                        <div className="mt-4 flex flex-wrap justify-end gap-2">
                            <button
                                type="button"
                                disabled={deleting}
                                onClick={() => setConfirming([])}
                                className={button}
                            >
                                Không xóa
                            </button>
                            <button
                                type="button"
                                disabled={deleting}
                                onClick={() => void runDelete()}
                                className={dangerButton}
                            >
                                {deleting ? 'Đang kiểm tra và xóa…' : 'Xóa hẳn'}
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {!data && loading && (
                <p className="mt-6 text-sm text-slate-600">Đang đọc kho ảnh chung…</p>
            )}
        </div>
    )
}
