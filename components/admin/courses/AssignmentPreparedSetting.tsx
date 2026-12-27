'use client'

import { useEffect, useState } from 'react'
import { ArrowDown, ArrowUp, Loader2, NotebookPen, Pencil, Plus, Trash2 } from 'lucide-react'
import { ASSIGNMENT_DEFAULT_MAX_LENGTH } from '@/lib/assignment-default/shared'
import {
    PREPARED_DEFAULT_SETTINGS,
    PREPARED_TITLE_MAX_LENGTH,
    shouldRemindQueueLow,
    type PreparedAssignmentSettings,
    type PreparedQueueMode,
} from '@/lib/assignment-prepared/shared'

/**
 * Soạn bài tập trước cho các buổi tự tạo: hàng đợi theo buổi và bài gắn
 * theo ngày cụ thể. Chỉ hiện với khóa của chủ sở hữu được bật tính năng;
 * khóa của giảng viên khác không thấy mục này. Đọc/ghi qua
 * /api/assignment-prepared/settings. Bài soạn trước chỉ bị tiêu hao khi
 * hệ thống tự tạo bài giảng; hết bài soạn trước thì buổi đó dùng nội
 * dung bài tập mặc định của khóa.
 */

interface EntryDraft {
    title: string
    content: string
}

function formatDateLabel(date: string): string {
    const [year, month, day] = date.split('-')
    return `${day}/${month}/${year}`
}

function excerpt(content: string): string {
    const firstLine = content.split('\n').find(line => line.trim())?.trim() || ''
    return firstLine.length > 90 ? `${firstLine.slice(0, 90)}…` : firstLine
}

export function AssignmentPreparedCourseSetting({ courseId }: { courseId: number }) {
    const [loading, setLoading] = useState(true)
    const [visible, setVisible] = useState(false)
    const [settings, setSettings] = useState<PreparedAssignmentSettings>({
        ...PREPARED_DEFAULT_SETTINGS,
    })
    const [expanded, setExpanded] = useState(false)
    const [saving, setSaving] = useState(false)
    const [savedTick, setSavedTick] = useState(false)
    const [error, setError] = useState('')
    const [editingQueueId, setEditingQueueId] = useState<string | null>(null)
    const [queueDraft, setQueueDraft] = useState<EntryDraft>({ title: '', content: '' })
    const [addingQueue, setAddingQueue] = useState(false)
    const [editingDate, setEditingDate] = useState<string | null>(null)
    const [dateDraft, setDateDraft] = useState<EntryDraft & { date: string }>({
        date: '',
        title: '',
        content: '',
    })
    const [addingDate, setAddingDate] = useState(false)

    useEffect(() => {
        let cancelled = false
        fetch(`/api/assignment-prepared/settings?courseId=${courseId}`)
            .then(response => (response.ok ? response.json() : null))
            .catch(() => null)
            .then(data => {
                if (cancelled) return
                if (data?.visible) {
                    setVisible(true)
                    setSettings(data.settings)
                }
                setLoading(false)
            })
        return () => { cancelled = true }
    }, [courseId])

    if (loading || !visible) return null

    const persist = async (next: PreparedAssignmentSettings): Promise<boolean> => {
        setSaving(true)
        setError('')
        setSavedTick(false)
        try {
            const response = await fetch('/api/assignment-prepared/settings', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ courseId, settings: next }),
            })
            const data = await response.json().catch(() => null)
            if (!response.ok) {
                setError(data?.error || 'Không lưu được, vui lòng thử lại.')
                return false
            }
            setSettings(data.settings)
            setSavedTick(true)
            return true
        } catch {
            setError('Không lưu được, vui lòng thử lại.')
            return false
        } finally {
            setSaving(false)
        }
    }

    const queueLow = shouldRemindQueueLow(settings.queue.length)
    const byDateDates = Object.keys(settings.byDate).sort()

    const statusLine = settings.queue.length === 0 && byDateDates.length === 0
        ? 'Chưa soạn trước bài nào, các buổi tự tạo dùng nội dung bài tập mặc định của khóa.'
        : `Hàng đợi còn ${settings.queue.length} bài, ${byDateDates.length} bài gắn theo ngày. Bài gắn theo ngày được dùng trước, rồi tới hàng đợi, hết thì dùng mặc định.`

    const moveQueue = async (index: number, direction: -1 | 1) => {
        const target = index + direction
        if (target < 0 || target >= settings.queue.length) return
        const queue = [...settings.queue]
        const [item] = queue.splice(index, 1)
        queue.splice(target, 0, item)
        await persist({ ...settings, queue })
    }

    const saveQueueEntry = async () => {
        if (!queueDraft.content.trim()) {
            setError('Hãy nhập nội dung bài tập soạn trước.')
            return
        }
        const entry = { title: queueDraft.title.trim(), content: queueDraft.content.trim() }
        const queue = editingQueueId
            ? settings.queue.map(item => item.id === editingQueueId ? { ...item, ...entry } : item)
            : [...settings.queue, { id: `q-${Date.now()}`, ...entry }]
        if (await persist({ ...settings, queue })) {
            setEditingQueueId(null)
            setAddingQueue(false)
            setQueueDraft({ title: '', content: '' })
        }
    }

    const saveDateEntry = async () => {
        if (!dateDraft.date) {
            setError('Hãy chọn ngày cho bài tập này.')
            return
        }
        if (!dateDraft.content.trim()) {
            setError('Hãy nhập nội dung bài tập soạn trước.')
            return
        }
        if (dateDraft.date !== editingDate && settings.byDate[dateDraft.date]) {
            setError(`Ngày ${formatDateLabel(dateDraft.date)} đã có bài gắn riêng, hãy sửa bài đó.`)
            return
        }
        const byDate = { ...settings.byDate }
        if (editingDate && editingDate !== dateDraft.date) delete byDate[editingDate]
        byDate[dateDraft.date] = {
            title: dateDraft.title.trim(),
            content: dateDraft.content.trim(),
        }
        if (await persist({ ...settings, byDate })) {
            setEditingDate(null)
            setAddingDate(false)
            setDateDraft({ date: '', title: '', content: '' })
        }
    }

    const inputClass =
        'min-h-9 rounded-xl border border-gray-200 bg-white px-3 text-sm text-gray-800 outline-none focus:border-indigo-300 disabled:opacity-60'
    const labelClass = 'block text-xs font-semibold text-gray-600'
    const smallButtonClass =
        'flex min-h-8 items-center gap-1 rounded-full border border-gray-200 bg-gray-50 px-2.5 text-xs font-medium text-gray-700 transition-colors hover:bg-gray-100 disabled:opacity-60'
    const primaryButtonClass =
        'min-h-9 rounded-full bg-indigo-600 px-4 text-[13px] font-bold text-white transition-colors hover:bg-indigo-700 disabled:opacity-60'

    const entryForm = (
        draft: EntryDraft,
        setDraft: (draft: EntryDraft) => void,
        onSave: () => void,
        onCancel: () => void,
        idPrefix: string,
    ) => (
        <div className="mt-2 space-y-2 rounded-xl border border-indigo-100 bg-indigo-50/50 p-3">
            <div>
                <label className={labelClass} htmlFor={`${idPrefix}-title`}>
                    Tiêu đề bài giảng (không bắt buộc)
                </label>
                <input
                    id={`${idPrefix}-title`}
                    type="text"
                    value={draft.title}
                    maxLength={PREPARED_TITLE_MAX_LENGTH}
                    disabled={saving}
                    placeholder="Để trống thì hệ thống tự sinh theo mẫu tiêu đề của lịch"
                    onChange={event => setDraft({ ...draft, title: event.target.value })}
                    className={`${inputClass} mt-1 w-full`}
                />
            </div>
            <div>
                <label className={labelClass} htmlFor={`${idPrefix}-content`}>
                    Nội dung bài tập
                </label>
                <textarea
                    id={`${idPrefix}-content`}
                    value={draft.content}
                    maxLength={ASSIGNMENT_DEFAULT_MAX_LENGTH}
                    disabled={saving}
                    rows={4}
                    onChange={event => setDraft({ ...draft, content: event.target.value })}
                    className={`${inputClass} mt-1 w-full py-2 leading-5`}
                />
            </div>
            <div className="flex flex-wrap gap-2">
                <button type="button" disabled={saving} onClick={onSave} className={primaryButtonClass}>
                    Lưu bài soạn trước
                </button>
                <button type="button" disabled={saving} onClick={onCancel} className={smallButtonClass}>
                    Hủy
                </button>
            </div>
        </div>
    )

    return (
        <section className="rounded-2xl border border-brk-outline bg-white px-4 py-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="flex items-center gap-2 text-[15px] font-bold text-gray-900">
                    <NotebookPen className="h-5 w-5 text-indigo-500" /> Soạn bài tập trước
                    {saving && <Loader2 className="h-4 w-4 animate-spin text-gray-400" />}
                    {queueLow && settings.queue.length > 0 && (
                        <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-bold text-amber-800">
                            Hàng đợi sắp hết
                        </span>
                    )}
                </h2>
                <button
                    type="button"
                    aria-expanded={expanded}
                    onClick={() => setExpanded(!expanded)}
                    className="min-h-9 rounded-full border border-gray-200 bg-gray-50 px-3.5 text-[13px] font-medium text-gray-700 transition-colors hover:bg-gray-100"
                >
                    {expanded ? 'Thu gọn ▴' : 'Soạn trước ▾'}
                </button>
            </div>
            {!expanded && (
                <p className="mt-1.5 text-xs leading-5 text-gray-500">
                    {statusLine}
                    {queueLow && settings.queue.length > 0 && (
                        <span className="ml-1 font-semibold text-amber-700">
                            Hàng đợi còn {settings.queue.length} bài, cô soạn thêm nhé.
                        </span>
                    )}
                    {savedTick && (
                        <span className="ml-1 font-semibold text-green-600">Đã lưu</span>
                    )}
                </p>
            )}
            {expanded && (
                <>
                    <p className="mt-1.5 text-xs leading-5 text-gray-500">
                        Soạn sẵn bài tập cho các buổi tự tạo: theo hàng đợi buổi 1, 2, 3... và/hoặc
                        gắn cho một ngày cụ thể. Thứ tự dùng: bài gắn theo ngày trước, rồi hàng đợi,
                        hết bài soạn trước thì dùng nội dung mặc định của khóa. Bài đã dùng trở thành
                        nội dung riêng của buổi đó. Tính năng chỉ dành cho khóa của chủ sở hữu.
                    </p>
                    {error && (
                        <p className="mt-2 rounded-xl bg-red-50 px-3 py-2 text-xs font-medium text-red-700">
                            {error}
                        </p>
                    )}

                    <div className="mt-3">
                        <p className={labelClass}>
                            Ngày có bài gắn riêng chen vào, hàng đợi xử lý sao?
                        </p>
                        <div
                            role="radiogroup"
                            aria-label="Cách xử lý hàng đợi khi có bài gắn theo ngày"
                            className="mt-1.5 flex flex-wrap gap-0.5 rounded-full border border-gray-200 bg-gray-100 p-0.5"
                        >
                            {([
                                { value: 'consume', label: 'Vẫn tiêu hao, bỏ qua bài đầu hàng đợi (mặc định)' },
                                { value: 'keep', label: 'Giữ lượt, bài đầu hàng đợi chờ buổi hôm sau' },
                            ] as { value: PreparedQueueMode; label: string }[]).map(option => (
                                <button
                                    key={option.value}
                                    type="button"
                                    role="radio"
                                    aria-checked={settings.queueMode === option.value}
                                    disabled={saving}
                                    onClick={() => persist({ ...settings, queueMode: option.value })}
                                    className={`min-h-9 rounded-full px-3.5 text-[13px] transition-colors disabled:opacity-60 ${settings.queueMode === option.value
                                        ? 'bg-indigo-600 font-bold text-white shadow-sm'
                                        : 'font-medium text-gray-500 hover:text-gray-800'
                                        }`}
                                >
                                    {option.label}
                                </button>
                            ))}
                        </div>
                    </div>

                    <div className="mt-4">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                            <h3 className="text-sm font-bold text-gray-800">
                                Hàng đợi theo buổi ({settings.queue.length} bài)
                            </h3>
                            {!addingQueue && !editingQueueId && (
                                <button
                                    type="button"
                                    disabled={saving}
                                    onClick={() => {
                                        setAddingQueue(true)
                                        setQueueDraft({ title: '', content: '' })
                                    }}
                                    className={smallButtonClass}
                                >
                                    <Plus className="h-3.5 w-3.5" /> Thêm bài vào hàng đợi
                                </button>
                            )}
                        </div>
                        {queueLow && (
                            <p className="mt-1.5 rounded-xl bg-amber-50 px-3 py-2 text-xs font-medium text-amber-800">
                                {settings.queue.length === 0
                                    ? 'Hàng đợi đã hết, các buổi tự tạo sẽ dùng nội dung bài tập mặc định của khóa.'
                                    : `Hàng đợi còn ${settings.queue.length} bài, cô soạn thêm để lộ trình không đứt quãng nhé.`}
                            </p>
                        )}
                        {settings.queue.length === 0 && !addingQueue && (
                            <p className="mt-1.5 text-xs leading-5 text-gray-500">
                                Chưa có bài nào trong hàng đợi.
                            </p>
                        )}
                        <ol className="mt-2 space-y-2">
                            {settings.queue.map((entry, index) => (
                                <li
                                    key={entry.id}
                                    className="rounded-xl border border-gray-100 bg-gray-50/60 px-3 py-2"
                                >
                                    <div className="flex flex-wrap items-start justify-between gap-2">
                                        <div className="min-w-0">
                                            <p className="text-[13px] font-semibold text-gray-800">
                                                Bài {index + 1}
                                                {entry.title ? `: ${entry.title}` : ''}
                                            </p>
                                            <p className="mt-0.5 truncate text-xs text-gray-500">
                                                {excerpt(entry.content)}
                                            </p>
                                        </div>
                                        <div className="flex shrink-0 gap-1">
                                            <button
                                                type="button"
                                                aria-label={`Đưa bài ${index + 1} lên trước`}
                                                disabled={saving || index === 0}
                                                onClick={() => moveQueue(index, -1)}
                                                className={smallButtonClass}
                                            >
                                                <ArrowUp className="h-3.5 w-3.5" />
                                            </button>
                                            <button
                                                type="button"
                                                aria-label={`Đưa bài ${index + 1} xuống sau`}
                                                disabled={saving || index === settings.queue.length - 1}
                                                onClick={() => moveQueue(index, 1)}
                                                className={smallButtonClass}
                                            >
                                                <ArrowDown className="h-3.5 w-3.5" />
                                            </button>
                                            <button
                                                type="button"
                                                disabled={saving}
                                                onClick={() => {
                                                    setEditingQueueId(entry.id)
                                                    setAddingQueue(false)
                                                    setQueueDraft({ title: entry.title, content: entry.content })
                                                }}
                                                className={smallButtonClass}
                                            >
                                                <Pencil className="h-3.5 w-3.5" /> Sửa
                                            </button>
                                            <button
                                                type="button"
                                                disabled={saving}
                                                onClick={() => persist({
                                                    ...settings,
                                                    queue: settings.queue.filter(item => item.id !== entry.id),
                                                })}
                                                className={smallButtonClass}
                                            >
                                                <Trash2 className="h-3.5 w-3.5" /> Xóa
                                            </button>
                                        </div>
                                    </div>
                                    {editingQueueId === entry.id && entryForm(
                                        queueDraft,
                                        setQueueDraft,
                                        saveQueueEntry,
                                        () => setEditingQueueId(null),
                                        `prepared-queue-${entry.id}`,
                                    )}
                                </li>
                            ))}
                        </ol>
                        {addingQueue && entryForm(
                            queueDraft,
                            setQueueDraft,
                            saveQueueEntry,
                            () => setAddingQueue(false),
                            'prepared-queue-new',
                        )}
                    </div>

                    <div className="mt-4">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                            <h3 className="text-sm font-bold text-gray-800">
                                Bài gắn theo ngày cụ thể ({byDateDates.length} bài)
                            </h3>
                            {!addingDate && !editingDate && (
                                <button
                                    type="button"
                                    disabled={saving}
                                    onClick={() => {
                                        setAddingDate(true)
                                        setDateDraft({ date: '', title: '', content: '' })
                                    }}
                                    className={smallButtonClass}
                                >
                                    <Plus className="h-3.5 w-3.5" /> Gắn bài cho một ngày
                                </button>
                            )}
                        </div>
                        {byDateDates.length === 0 && !addingDate && (
                            <p className="mt-1.5 text-xs leading-5 text-gray-500">
                                Chưa gắn bài cho ngày nào.
                            </p>
                        )}
                        <ul className="mt-2 space-y-2">
                            {byDateDates.map(date => {
                                const entry = settings.byDate[date]
                                return (
                                    <li
                                        key={date}
                                        className="rounded-xl border border-gray-100 bg-gray-50/60 px-3 py-2"
                                    >
                                        <div className="flex flex-wrap items-start justify-between gap-2">
                                            <div className="min-w-0">
                                                <p className="text-[13px] font-semibold text-gray-800">
                                                    Ngày {formatDateLabel(date)}
                                                    {entry.title ? `: ${entry.title}` : ''}
                                                </p>
                                                <p className="mt-0.5 truncate text-xs text-gray-500">
                                                    {excerpt(entry.content)}
                                                </p>
                                            </div>
                                            <div className="flex shrink-0 gap-1">
                                                <button
                                                    type="button"
                                                    disabled={saving}
                                                    onClick={() => {
                                                        setEditingDate(date)
                                                        setAddingDate(false)
                                                        setDateDraft({ date, title: entry.title, content: entry.content })
                                                    }}
                                                    className={smallButtonClass}
                                                >
                                                    <Pencil className="h-3.5 w-3.5" /> Sửa
                                                </button>
                                                <button
                                                    type="button"
                                                    disabled={saving}
                                                    onClick={() => {
                                                        const byDate = { ...settings.byDate }
                                                        delete byDate[date]
                                                        persist({ ...settings, byDate })
                                                    }}
                                                    className={smallButtonClass}
                                                >
                                                    <Trash2 className="h-3.5 w-3.5" /> Xóa
                                                </button>
                                            </div>
                                        </div>
                                        {editingDate === date && (
                                            <>
                                                <div className="mt-2">
                                                    <label className={labelClass} htmlFor={`prepared-date-${date}`}>
                                                        Ngày áp dụng
                                                    </label>
                                                    <input
                                                        id={`prepared-date-${date}`}
                                                        type="date"
                                                        value={dateDraft.date}
                                                        disabled={saving}
                                                        onChange={event => setDateDraft({ ...dateDraft, date: event.target.value })}
                                                        className={`${inputClass} mt-1`}
                                                    />
                                                </div>
                                                {entryForm(
                                                    dateDraft,
                                                    draft => setDateDraft({ ...dateDraft, ...draft }),
                                                    saveDateEntry,
                                                    () => setEditingDate(null),
                                                    `prepared-date-entry-${date}`,
                                                )}
                                            </>
                                        )}
                                    </li>
                                )
                            })}
                        </ul>
                        {addingDate && (
                            <>
                                <div className="mt-2">
                                    <label className={labelClass} htmlFor="prepared-date-new">
                                        Ngày áp dụng
                                    </label>
                                    <input
                                        id="prepared-date-new"
                                        type="date"
                                        value={dateDraft.date}
                                        disabled={saving}
                                        onChange={event => setDateDraft({ ...dateDraft, date: event.target.value })}
                                        className={`${inputClass} mt-1`}
                                    />
                                </div>
                                {entryForm(
                                    dateDraft,
                                    draft => setDateDraft({ ...dateDraft, ...draft }),
                                    saveDateEntry,
                                    () => setAddingDate(false),
                                    'prepared-date-entry-new',
                                )}
                            </>
                        )}
                    </div>
                    {savedTick && (
                        <p className="mt-3 text-xs font-semibold text-green-600">Đã lưu</p>
                    )}
                </>
            )}
        </section>
    )
}
