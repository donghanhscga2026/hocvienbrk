'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import {
    ArrowDown,
    ArrowUp,
    CalendarRange,
    Eye,
    Image as ImageIcon,
    Loader2,
    Pencil,
    Plus,
    RefreshCw,
    Trash2,
    Video,
    X,
} from 'lucide-react'
import { AssignmentImagesCourseSetting } from './AssignmentImagesSetting'
import { AssignmentDefaultCourseSetting } from './AssignmentDefaultSetting'
import { AutoLessonCourseSetting } from './AutoLessonSetting'
import { ASSIGNMENT_DEFAULT_MAX_LENGTH } from '@/lib/assignment-default/shared'
import {
    PREPARED_LESSON_CONTENT_MAX_LENGTH,
    PREPARED_TITLE_MAX_LENGTH,
    PREPARED_VIDEO_URL_MAX_LENGTH,
    shouldRemindQueueLow,
    type PreparedAssignmentSettings,
    type PreparedQueueMode,
} from '@/lib/assignment-prepared/shared'
import type { AutoLessonSettings } from '@/lib/auto-lesson/shared'
import {
    projectTimeline,
    type TimelineSession,
} from '@/lib/lesson-timeline/shared'

/**
 * Khung gom dòng thời gian trong tab Bài giảng (chỉ khóa chủ sở hữu):
 * hàng cài đặt chung, hàng đợi soạn trước ngay phía trên và danh sách
 * buổi sắp tới theo ngày. Bấm vào một buổi để soạn trước cả bài giảng
 * (tiêu đề, video, nội dung, bài tập — ô nào để trống cũng được) hoặc
 * sửa bài đã tạo. Khóa không thuộc chủ sở hữu giữ nguyên giao diện cũ:
 * chỉ thẻ up ảnh nếu giảng viên được bật kho ảnh.
 */

interface TimelineData {
    visible: boolean
    today: string
    nowTime: string
    auto: AutoLessonSettings
    status: { createdCount: number; nextDate: string | null; state: string }
    markers: { date: string; lessonId: string }[]
    prepared: PreparedAssignmentSettings
    courseDefault: { enabled: boolean; content: string }
    lessonAssignmentModes: Record<string, 'custom' | 'none'>
    lessonAssignmentContents: Record<string, string>
    imageMode: 'off' | 'optional' | 'required'
    storageConfigured: boolean
    lessons: {
        id: string
        title: string
        order: number
        videoUrl: string | null
        content: string | null
    }[]
}

interface EntryDraft {
    title: string
    videoUrl: string
    lessonContent: string
    content: string
}

const EMPTY_DRAFT: EntryDraft = { title: '', videoUrl: '', lessonContent: '', content: '' }
const WEEKDAY_LABELS = ['Chủ nhật', 'Thứ 2', 'Thứ 3', 'Thứ 4', 'Thứ 5', 'Thứ 6', 'Thứ 7']

function formatDateLabel(date: string): string {
    const [year, month, day] = date.split('-').map(Number)
    const weekday = WEEKDAY_LABELS[new Date(Date.UTC(year, month - 1, day, 12)).getUTCDay()]
    return `${weekday} ${String(day).padStart(2, '0')}/${String(month).padStart(2, '0')}`
}

function shortDate(date: string): string {
    const [, month, day] = date.split('-')
    return `${day}/${month}`
}

const SOURCE_LABELS: Record<TimelineSession['assignmentSource'], string> = {
    byDate: 'Bài tập soạn riêng cho ngày này',
    queue: 'Bài tập từ hàng đợi',
    custom: 'Bài tập riêng của buổi',
    default: 'Bài tập mặc định của khóa',
    none: 'Không có bài tập',
}

const IMAGE_LABELS = {
    off: 'Ảnh: tắt',
    optional: 'Ảnh: không bắt buộc',
    required: 'Ảnh: bắt buộc',
} as const

const inputClass =
    'min-h-9 w-full rounded-xl border border-gray-200 bg-white px-3 text-sm text-gray-800 outline-none focus:border-indigo-300 disabled:opacity-60'
const labelClass = 'block text-xs font-semibold text-gray-600'
const smallButtonClass =
    'flex min-h-8 items-center gap-1 rounded-full border border-gray-200 bg-gray-50 px-2.5 text-xs font-medium text-gray-700 transition-colors hover:bg-gray-100 disabled:opacity-60'
const primaryButtonClass =
    'min-h-9 rounded-full bg-indigo-600 px-4 text-[13px] font-bold text-white transition-colors hover:bg-indigo-700 disabled:opacity-60'
const chipClass =
    'rounded-full border border-gray-200 bg-gray-50 px-2.5 py-1 text-[11px] font-semibold text-gray-600'

export function LessonTimelineFrame({ courseId }: { courseId: number }) {
    const [loading, setLoading] = useState(true)
    const [data, setData] = useState<TimelineData | null>(null)
    const [error, setError] = useState('')
    const [saving, setSaving] = useState(false)
    const [showSettings, setShowSettings] = useState(false)
    const [editingQueueId, setEditingQueueId] = useState<string | null>(null)
    const [addingQueue, setAddingQueue] = useState(false)
    const [queueDraft, setQueueDraft] = useState<EntryDraft>(EMPTY_DRAFT)
    const [editorDate, setEditorDate] = useState<string | null>(null)
    const [editorDraft, setEditorDraft] = useState<EntryDraft>(EMPTY_DRAFT)
    const [editorAssignmentMode, setEditorAssignmentMode] =
        useState<'inherit' | 'custom' | 'none'>('inherit')
    const [editorImageMode, setEditorImageMode] =
        useState<'inherit' | 'off' | 'optional' | 'required'>('inherit')
    const [showStudentPreview, setShowStudentPreview] = useState(false)

    const reload = useCallback(async () => {
        try {
            const response = await fetch(`/api/lesson-timeline?courseId=${courseId}`)
            const json = response.ok ? await response.json().catch(() => null) : null
            setData(json?.visible ? json : null)
        } catch {
            setData(null)
        } finally {
            setLoading(false)
        }
    }, [courseId])

    useEffect(() => { void reload() }, [reload])

    const projection = useMemo(() => {
        if (!data) return null
        const lessonsById: Record<string, { title: string; videoUrl: string | null; content: string | null }> = {}
        for (const lesson of data.lessons) lessonsById[lesson.id] = lesson
        return projectTimeline({
            auto: data.auto,
            prepared: data.prepared,
            markers: data.markers,
            lessonsById,
            lessonAssignmentModes: data.lessonAssignmentModes,
            lessonAssignmentContents: data.lessonAssignmentContents,
            defaultEnabled: data.courseDefault.enabled,
            defaultContent: data.courseDefault.content,
            today: data.today,
            nowTime: data.nowTime,
            horizon: 14,
        })
    }, [data])

    if (loading) return null
    if (!data || !projection) {
        // Khóa không thuộc chủ sở hữu: giữ nguyên thẻ up ảnh như trước
        // (hiện khi giảng viên được bật kho ảnh, còn lại tự ẩn).
        return <AssignmentImagesCourseSetting courseId={courseId} />
    }

    const prepared = data.prepared
    const queueProjectionById = new Map(
        projection.queueProjection.map(item => [item.entryId, item]),
    )
    const editorSession = editorDate
        ? projection.sessions.find(session => session.date === editorDate) ?? null
        : null
    const editorLesson = editorSession?.lessonId
        ? data.lessons.find(lesson => lesson.id === editorSession.lessonId) ?? null
        : null

    const persistPrepared = async (next: PreparedAssignmentSettings): Promise<boolean> => {
        setSaving(true)
        setError('')
        try {
            const response = await fetch('/api/assignment-prepared/settings', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ courseId, settings: next }),
            })
            const json = await response.json().catch(() => null)
            if (!response.ok) {
                setError(json?.error || 'Không lưu được, vui lòng thử lại.')
                return false
            }
            await reload()
            return true
        } catch {
            setError('Không lưu được, vui lòng thử lại.')
            return false
        } finally {
            setSaving(false)
        }
    }

    const draftValid = (draft: EntryDraft): boolean => {
        if (!draft.title.trim() && !draft.videoUrl.trim()
            && !draft.lessonContent.trim() && !draft.content.trim()) {
            setError('Hãy nhập ít nhất một mục: tiêu đề, video, nội dung bài giảng hoặc bài tập.')
            return false
        }
        return true
    }

    const saveQueueEntry = async () => {
        if (!draftValid(queueDraft)) return
        const entry = {
            title: queueDraft.title.trim(),
            videoUrl: queueDraft.videoUrl.trim(),
            lessonContent: queueDraft.lessonContent.trim(),
            content: queueDraft.content.trim(),
        }
        const queue = editingQueueId
            ? prepared.queue.map(item => item.id === editingQueueId ? { ...item, ...entry } : item)
            : [...prepared.queue, { id: `q-${Date.now()}`, ...entry }]
        if (await persistPrepared({ ...prepared, queue })) {
            setEditingQueueId(null)
            setAddingQueue(false)
            setQueueDraft(EMPTY_DRAFT)
        }
    }

    const moveQueue = async (index: number, direction: -1 | 1) => {
        const target = index + direction
        if (target < 0 || target >= prepared.queue.length) return
        const queue = [...prepared.queue]
        const [item] = queue.splice(index, 1)
        queue.splice(target, 0, item)
        await persistPrepared({ ...prepared, queue })
    }

    const openEditor = async (session: TimelineSession) => {
        setError('')
        setShowStudentPreview(false)
        setEditorDate(session.date)
        if (session.lessonId) {
            const lesson = data.lessons.find(item => item.id === session.lessonId)
            const mode = data.lessonAssignmentModes[session.lessonId]
            setEditorAssignmentMode(mode ?? 'inherit')
            setEditorDraft({
                title: lesson?.title || session.title,
                videoUrl: lesson?.videoUrl || '',
                lessonContent: lesson?.content || '',
                content: mode === 'custom'
                    ? data.lessonAssignmentContents[session.lessonId] || ''
                    : '',
            })
            setEditorImageMode('inherit')
            try {
                const response = await fetch(
                    `/api/assignment-images/settings?lessonId=${session.lessonId}`,
                )
                const json = response.ok ? await response.json().catch(() => null) : null
                if (json?.lessonMode) setEditorImageMode(json.lessonMode)
            } catch { /* giữ theo khóa */ }
        } else {
            const entry = prepared.byDate[session.date]
            setEditorDraft(entry
                ? {
                    title: entry.title,
                    videoUrl: entry.videoUrl || '',
                    lessonContent: entry.lessonContent || '',
                    content: entry.content,
                }
                : EMPTY_DRAFT)
        }
    }

    const saveEditor = async () => {
        if (!editorDate) return
        setSaving(true)
        setError('')
        try {
            if (editorSession?.lessonId) {
                const response = await fetch('/api/lesson-timeline', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        lessonId: editorSession.lessonId,
                        title: editorDraft.title.trim(),
                        videoUrl: editorDraft.videoUrl.trim(),
                        content: editorDraft.lessonContent.trim(),
                    }),
                })
                const json = await response.json().catch(() => null)
                if (!response.ok) throw new Error(json?.error || 'Không lưu được bài giảng.')
                const assignmentResponse = await fetch('/api/assignment-default/settings', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        lessonId: editorSession.lessonId,
                        mode: editorAssignmentMode,
                        content: editorDraft.content.trim(),
                    }),
                })
                const assignmentJson = await assignmentResponse.json().catch(() => null)
                if (!assignmentResponse.ok) {
                    throw new Error(assignmentJson?.error || 'Không lưu được bài tập của buổi.')
                }
                const imageResponse = await fetch('/api/assignment-images/settings', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        lessonId: editorSession.lessonId,
                        mode: editorImageMode === 'inherit' ? null : editorImageMode,
                    }),
                })
                if (!imageResponse.ok) {
                    const imageJson = await imageResponse.json().catch(() => null)
                    throw new Error(imageJson?.error || 'Không lưu được chế độ up ảnh của buổi.')
                }
                await reload()
                setEditorDate(null)
            } else {
                if (!draftValid(editorDraft)) return
                const byDate = {
                    ...prepared.byDate,
                    [editorDate]: {
                        title: editorDraft.title.trim(),
                        videoUrl: editorDraft.videoUrl.trim(),
                        lessonContent: editorDraft.lessonContent.trim(),
                        content: editorDraft.content.trim(),
                    },
                }
                if (await persistPrepared({ ...prepared, byDate })) {
                    setEditorDate(null)
                }
            }
        } catch (saveError: any) {
            setError(saveError?.message || 'Không lưu được, vui lòng thử lại.')
        } finally {
            setSaving(false)
        }
    }

    const entryFields = (
        draft: EntryDraft,
        setDraft: (draft: EntryDraft) => void,
        idPrefix: string,
        assignmentLabel: string,
    ) => (
        <div className="space-y-2">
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
                    className={`${inputClass} mt-1`}
                />
            </div>
            <div>
                <label className={labelClass} htmlFor={`${idPrefix}-video`}>
                    Link video bài giảng (không bắt buộc)
                </label>
                <input
                    id={`${idPrefix}-video`}
                    type="url"
                    value={draft.videoUrl}
                    maxLength={PREPARED_VIDEO_URL_MAX_LENGTH}
                    disabled={saving}
                    placeholder="https://www.youtube.com/watch?v=..."
                    onChange={event => setDraft({ ...draft, videoUrl: event.target.value })}
                    className={`${inputClass} mt-1`}
                />
            </div>
            <div>
                <label className={labelClass} htmlFor={`${idPrefix}-lesson-content`}>
                    Nội dung bài giảng (không bắt buộc)
                </label>
                <textarea
                    id={`${idPrefix}-lesson-content`}
                    value={draft.lessonContent}
                    maxLength={PREPARED_LESSON_CONTENT_MAX_LENGTH}
                    disabled={saving}
                    rows={3}
                    onChange={event => setDraft({ ...draft, lessonContent: event.target.value })}
                    className={`${inputClass} mt-1 py-2 leading-5`}
                />
            </div>
            <div>
                <label className={labelClass} htmlFor={`${idPrefix}-content`}>
                    {assignmentLabel}
                </label>
                <textarea
                    id={`${idPrefix}-content`}
                    value={draft.content}
                    maxLength={ASSIGNMENT_DEFAULT_MAX_LENGTH}
                    disabled={saving}
                    rows={4}
                    placeholder="Để trống thì buổi này dùng nội dung bài tập mặc định của khóa"
                    onChange={event => setDraft({ ...draft, content: event.target.value })}
                    className={`${inputClass} mt-1 py-2 leading-5`}
                />
            </div>
        </div>
    )

    const autoChip = !data.auto.enabled
        ? 'Tự tạo bài: đang tắt'
        : data.auto.paused
            ? 'Tự tạo bài: tạm dừng'
            : `Tự tạo bài: ${data.auto.createTime} → hiện ${data.auto.revealTime}`

    return (
        <section className="rounded-2xl border border-brk-outline bg-white px-4 py-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="flex items-center gap-2 text-[15px] font-bold text-gray-900">
                    <CalendarRange className="h-5 w-5 text-indigo-500" /> Lịch buổi học sắp tới
                    {saving && <Loader2 className="h-4 w-4 animate-spin text-gray-400" />}
                </h2>
                <div className="flex flex-wrap gap-1.5">
                    <button
                        type="button"
                        onClick={() => void reload()}
                        className={smallButtonClass}
                    >
                        <RefreshCw className="h-3.5 w-3.5" /> Tải lại
                    </button>
                    <button
                        type="button"
                        aria-expanded={showSettings}
                        onClick={() => {
                            setShowSettings(!showSettings)
                            if (showSettings) void reload()
                        }}
                        className={smallButtonClass}
                    >
                        {showSettings ? 'Thu gọn cài đặt chung ▴' : 'Cài đặt chung ▾'}
                    </button>
                </div>
            </div>
            <div className="mt-2 flex flex-wrap gap-1.5">
                <span className={chipClass}>{autoChip}</span>
                <span className={chipClass}>
                    Bài tập mặc định: {data.courseDefault.enabled ? 'đang bật' : 'đang tắt'}
                </span>
                <span className={chipClass}>{IMAGE_LABELS[data.imageMode]}</span>
                <span className={chipClass}>Hàng đợi còn {prepared.queue.length} bài</span>
                <span className={chipClass}>
                    Đã tự tạo {data.status.createdCount} buổi
                </span>
            </div>
            {error && (
                <p className="mt-2 rounded-xl bg-red-50 px-3 py-2 text-xs font-medium text-red-700">
                    {error}
                </p>
            )}

            {showSettings && (
                <div className="mt-3 space-y-3">
                    <AutoLessonCourseSetting courseId={courseId} />
                    <AssignmentDefaultCourseSetting courseId={courseId} />
                    <AssignmentImagesCourseSetting courseId={courseId} />
                </div>
            )}

            {/* Hàng đợi soạn trước, ngay phía trên dòng thời gian */}
            <div className="mt-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-sm font-bold text-gray-800">
                        Hàng đợi soạn trước ({prepared.queue.length} bài)
                    </h3>
                    {!addingQueue && !editingQueueId && (
                        <button
                            type="button"
                            disabled={saving}
                            onClick={() => {
                                setAddingQueue(true)
                                setQueueDraft(EMPTY_DRAFT)
                            }}
                            className={smallButtonClass}
                        >
                            <Plus className="h-3.5 w-3.5" /> Thêm bài vào hàng đợi
                        </button>
                    )}
                </div>
                <div
                    role="radiogroup"
                    aria-label="Cách xử lý hàng đợi khi có bài gắn theo ngày"
                    className="mt-1.5 flex flex-wrap gap-0.5 rounded-full border border-gray-200 bg-gray-100 p-0.5"
                >
                    {([
                        { value: 'consume', label: 'Ngày có bài riêng: vẫn tiêu hao đầu hàng đợi (mặc định)' },
                        { value: 'keep', label: 'Ngày có bài riêng: giữ lượt hàng đợi' },
                    ] as { value: PreparedQueueMode; label: string }[]).map(option => (
                        <button
                            key={option.value}
                            type="button"
                            role="radio"
                            aria-checked={prepared.queueMode === option.value}
                            disabled={saving}
                            onClick={() => persistPrepared({ ...prepared, queueMode: option.value })}
                            className={`min-h-9 rounded-full px-3.5 text-[13px] transition-colors disabled:opacity-60 ${prepared.queueMode === option.value
                                ? 'bg-indigo-600 font-bold text-white shadow-sm'
                                : 'font-medium text-gray-500 hover:text-gray-800'
                                }`}
                        >
                            {option.label}
                        </button>
                    ))}
                </div>
                {shouldRemindQueueLow(prepared.queue.length) && (
                    <p className="mt-1.5 rounded-xl bg-amber-50 px-3 py-2 text-xs font-medium text-amber-800">
                        {prepared.queue.length === 0
                            ? 'Hàng đợi đã hết, các buổi tự tạo sẽ dùng nội dung bài tập mặc định của khóa.'
                            : `Hàng đợi còn ${prepared.queue.length} bài, cô soạn thêm để lộ trình không đứt quãng nhé.`}
                    </p>
                )}
                <ol className="mt-2 space-y-2">
                    {prepared.queue.map((entry, index) => {
                        const projected = queueProjectionById.get(entry.id)
                        const projectionLabel = projected?.date
                            ? projected.kind === 'consume'
                                ? `Bị tiêu hao buổi ${shortDate(projected.date)}`
                                : `Dùng buổi ${shortDate(projected.date)}`
                            : 'Chưa tới lượt trong lịch hiện tại'
                        return (
                            <li
                                key={entry.id}
                                className="rounded-xl border border-gray-100 bg-gray-50/60 px-3 py-2"
                            >
                                <div className="flex flex-wrap items-start justify-between gap-2">
                                    <div className="min-w-0">
                                        <p className="text-[13px] font-semibold text-gray-800">
                                            Bài {index + 1}
                                            {entry.title ? `: ${entry.title}` : ''}
                                            <span className="ml-2 rounded-full bg-indigo-100 px-2 py-0.5 text-[11px] font-bold text-indigo-700">
                                                {projectionLabel}
                                            </span>
                                        </p>
                                        <p className="mt-0.5 truncate text-xs text-gray-500">
                                            {[entry.videoUrl ? 'Có video' : '', entry.lessonContent ? 'Có nội dung bài giảng' : '', entry.content].filter(Boolean).join(' · ')}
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
                                            disabled={saving || index === prepared.queue.length - 1}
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
                                                setQueueDraft({
                                                    title: entry.title,
                                                    videoUrl: entry.videoUrl || '',
                                                    lessonContent: entry.lessonContent || '',
                                                    content: entry.content,
                                                })
                                            }}
                                            className={smallButtonClass}
                                        >
                                            <Pencil className="h-3.5 w-3.5" /> Sửa
                                        </button>
                                        <button
                                            type="button"
                                            disabled={saving}
                                            onClick={() => persistPrepared({
                                                ...prepared,
                                                queue: prepared.queue.filter(item => item.id !== entry.id),
                                            })}
                                            className={smallButtonClass}
                                        >
                                            <Trash2 className="h-3.5 w-3.5" /> Xóa
                                        </button>
                                    </div>
                                </div>
                                {editingQueueId === entry.id && (
                                    <div className="mt-2 rounded-xl border border-indigo-100 bg-indigo-50/50 p-3">
                                        {entryFields(queueDraft, setQueueDraft, `timeline-queue-${entry.id}`, 'Nội dung bài tập (không bắt buộc)')}
                                        <div className="mt-2 flex flex-wrap gap-2">
                                            <button type="button" disabled={saving} onClick={saveQueueEntry} className={primaryButtonClass}>
                                                Lưu bài soạn trước
                                            </button>
                                            <button type="button" disabled={saving} onClick={() => setEditingQueueId(null)} className={smallButtonClass}>
                                                Hủy
                                            </button>
                                        </div>
                                    </div>
                                )}
                            </li>
                        )
                    })}
                </ol>
                {addingQueue && (
                    <div className="mt-2 rounded-xl border border-indigo-100 bg-indigo-50/50 p-3">
                        {entryFields(queueDraft, setQueueDraft, 'timeline-queue-new', 'Nội dung bài tập (không bắt buộc)')}
                        <div className="mt-2 flex flex-wrap gap-2">
                            <button type="button" disabled={saving} onClick={saveQueueEntry} className={primaryButtonClass}>
                                Lưu bài soạn trước
                            </button>
                            <button type="button" disabled={saving} onClick={() => setAddingQueue(false)} className={smallButtonClass}>
                                Hủy
                            </button>
                        </div>
                    </div>
                )}
            </div>

            {/* Dòng thời gian buổi sắp tới */}
            <div className="mt-4">
                <h3 className="text-sm font-bold text-gray-800">
                    Các buổi sắp tới
                </h3>
                {!data.auto.enabled && (
                    <p className="mt-1.5 text-xs leading-5 text-gray-500">
                        Lịch tự tạo bài đang tắt nên chỉ hiện buổi đã tạo và ngày đã gắn bài riêng.
                        Bật lịch trong Cài đặt chung để thấy các buổi tự sinh tiếp theo.
                    </p>
                )}
                {data.auto.enabled && data.auto.paused && (
                    <p className="mt-1.5 text-xs leading-5 text-gray-500">
                        Lịch tự tạo bài đang tạm dừng, hàng đợi nằm chờ và không bị tiêu hao.
                    </p>
                )}
                {projection.sessions.length === 0 && (
                    <p className="mt-1.5 text-xs leading-5 text-gray-500">
                        Chưa có buổi nào sắp tới trong lịch hiện tại.
                    </p>
                )}
                <ol className="mt-2 space-y-2">
                    {projection.sessions.map(session => (
                        <li key={session.date}>
                            <button
                                type="button"
                                onClick={() => void openEditor(session)}
                                className="w-full rounded-xl border border-gray-100 bg-gray-50/60 px-3 py-2 text-left transition-colors hover:bg-indigo-50/60"
                            >
                                <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                                    <span className="text-[13px] font-bold text-gray-800">
                                        {formatDateLabel(session.date)}
                                    </span>
                                    <span className="min-w-0 truncate text-[13px] font-semibold text-gray-700">
                                        {session.title}
                                    </span>
                                    <span className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${session.state === 'created'
                                        ? 'bg-green-100 text-green-800'
                                        : session.state === 'hidden'
                                            ? 'bg-amber-100 text-amber-800'
                                            : 'bg-gray-200 text-gray-600'
                                        }`}>
                                        {session.state === 'created'
                                            ? 'Đã tạo, học viên đã thấy'
                                            : session.state === 'hidden'
                                                ? `Đã tạo, ẩn đến ${data.auto.revealTime}`
                                                : 'Chờ tạo'}
                                    </span>
                                    {session.preparedLesson && (
                                        <span className="rounded-full bg-indigo-100 px-2 py-0.5 text-[11px] font-bold text-indigo-700">
                                            Đã soạn bài giảng
                                        </span>
                                    )}
                                </span>
                                <span className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-gray-500">
                                    <span>{SOURCE_LABELS[session.assignmentSource]}</span>
                                    {session.hasVideo && (
                                        <span className="flex items-center gap-1">
                                            <Video className="h-3.5 w-3.5" /> Có video
                                        </span>
                                    )}
                                    <span className="flex items-center gap-1">
                                        <ImageIcon className="h-3.5 w-3.5" /> {IMAGE_LABELS[data.imageMode]}
                                    </span>
                                    {session.consumedQueueEntryId && (
                                        <span className="font-semibold text-amber-700">
                                            Tiêu hao một bài hàng đợi
                                        </span>
                                    )}
                                </span>
                                {session.assignmentExcerpt && (
                                    <span className="mt-0.5 block truncate text-xs text-gray-400">
                                        {session.assignmentExcerpt}
                                    </span>
                                )}
                            </button>
                        </li>
                    ))}
                </ol>
            </div>

            {/* Hộp soạn/sửa một buổi */}
            {editorDate && (
                <div className="mt-4 rounded-2xl border border-indigo-200 bg-indigo-50/40 p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                        <h3 className="text-sm font-bold text-gray-800">
                            {editorSession?.lessonId ? 'Sửa buổi' : 'Soạn trước buổi'}{' '}
                            {formatDateLabel(editorDate)}
                        </h3>
                        <button
                            type="button"
                            aria-label="Đóng hộp soạn buổi"
                            onClick={() => setEditorDate(null)}
                            className={smallButtonClass}
                        >
                            <X className="h-3.5 w-3.5" /> Đóng
                        </button>
                    </div>
                    {!editorSession?.lessonId && (
                        <p className="mt-1 text-xs leading-5 text-gray-500">
                            Điền mục nào cũng được, để trống mục nào hệ thống tự lo mục đó:
                            tiêu đề tự sinh theo ngày, bài tập lấy từ hàng đợi hoặc mặc định.
                            Lưu ở đây là gắn bài riêng cho đúng ngày này.
                        </p>
                    )}
                    <div className="mt-2">
                        {entryFields(
                            editorDraft,
                            setEditorDraft,
                            'timeline-editor',
                            editorSession?.lessonId
                                ? 'Nội dung bài tập riêng của buổi'
                                : 'Nội dung bài tập (không bắt buộc)',
                        )}
                    </div>
                    {editorSession?.lessonId && (
                        <div className="mt-3 grid gap-3 sm:grid-cols-2">
                            <div>
                                <label className={labelClass} htmlFor="timeline-editor-assignment-mode">
                                    Bài tập của buổi này
                                </label>
                                <select
                                    id="timeline-editor-assignment-mode"
                                    value={editorAssignmentMode}
                                    disabled={saving}
                                    onChange={event => setEditorAssignmentMode(
                                        event.target.value as 'inherit' | 'custom' | 'none',
                                    )}
                                    className={`${inputClass} mt-1`}
                                >
                                    <option value="inherit">Theo mặc định của khóa</option>
                                    <option value="custom">Riêng buổi này (nội dung ở trên)</option>
                                    <option value="none">Không giao bài tập</option>
                                </select>
                            </div>
                            <div>
                                <label className={labelClass} htmlFor="timeline-editor-image-mode">
                                    Up ảnh nộp bài của buổi này
                                </label>
                                <select
                                    id="timeline-editor-image-mode"
                                    value={editorImageMode}
                                    disabled={saving}
                                    onChange={event => setEditorImageMode(
                                        event.target.value as 'inherit' | 'off' | 'optional' | 'required',
                                    )}
                                    className={`${inputClass} mt-1`}
                                >
                                    <option value="inherit">Theo khóa học</option>
                                    <option value="off">Tắt</option>
                                    <option value="optional">Không bắt buộc</option>
                                    <option value="required">Bắt buộc nộp ảnh</option>
                                </select>
                            </div>
                        </div>
                    )}
                    <div className="mt-3 flex flex-wrap gap-2">
                        <button type="button" disabled={saving} onClick={() => void saveEditor()} className={primaryButtonClass}>
                            {editorSession?.lessonId ? 'Lưu buổi này' : 'Lưu bài soạn cho ngày này'}
                        </button>
                        {!editorSession?.lessonId && prepared.byDate[editorDate] && (
                            <button
                                type="button"
                                disabled={saving}
                                onClick={async () => {
                                    const byDate = { ...prepared.byDate }
                                    delete byDate[editorDate]
                                    if (await persistPrepared({ ...prepared, byDate })) {
                                        setEditorDate(null)
                                    }
                                }}
                                className={smallButtonClass}
                            >
                                <Trash2 className="h-3.5 w-3.5" /> Xóa bài gắn riêng ngày này
                            </button>
                        )}
                        <button
                            type="button"
                            onClick={() => setShowStudentPreview(!showStudentPreview)}
                            className={smallButtonClass}
                        >
                            <Eye className="h-3.5 w-3.5" />
                            {showStudentPreview ? 'Ẩn xem thử' : 'Xem thử như học viên'}
                        </button>
                    </div>
                    {showStudentPreview && (
                        <div className="mt-3 rounded-xl border border-gray-200 bg-white p-3">
                            <p className="text-sm font-bold text-gray-800">
                                {editorDraft.title.trim() || editorSession?.title || 'Buổi học'}
                            </p>
                            {editorDraft.videoUrl.trim() && (
                                <p className="mt-1 break-all text-xs text-indigo-600">
                                    Video: {editorDraft.videoUrl.trim()}
                                </p>
                            )}
                            {editorDraft.lessonContent.trim() && (
                                <p className="mt-2 whitespace-pre-wrap text-sm leading-6 text-gray-700">
                                    {editorDraft.lessonContent.trim()}
                                </p>
                            )}
                            <p className="mt-3 text-xs font-bold text-gray-500">
                                Bài tập hôm nay
                            </p>
                            <p className="mt-1 whitespace-pre-wrap text-sm leading-6 text-gray-700">
                                {editorDraft.content.trim()
                                    || (data.courseDefault.enabled
                                        ? data.courseDefault.content
                                        : 'Buổi này không hiện khối bài tập.')}
                            </p>
                            <p className="mt-2 text-xs text-gray-500">
                                {IMAGE_LABELS[editorSession?.lessonId && editorImageMode !== 'inherit'
                                    ? editorImageMode
                                    : data.imageMode]}
                                {editorSession?.state === 'hidden'
                                    ? ` · Học viên thấy từ ${data.auto.revealTime} ngày ${shortDate(editorDate)}`
                                    : ''}
                            </p>
                        </div>
                    )}
                    {editorLesson && (
                        <p className="mt-2 text-xs text-gray-400">
                            Bài giảng thứ tự #{editorLesson.order} trong danh sách bài giảng bên dưới.
                        </p>
                    )}
                </div>
            )}
        </section>
    )
}
