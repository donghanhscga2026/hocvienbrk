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
    status: {
        createdCount: number
        nextDate: string | null
        state: 'disabled' | 'paused' | 'not-started' | 'ended' | 'scheduled'
    }
    markers: { date: string; lessonId: string }[]
    prepared: PreparedAssignmentSettings
    courseDefault: { enabled: boolean; content: string }
    defaultOverview: { totalLessons: number; applyingLessons: number }
    lessonAssignmentModes: Record<string, 'custom' | 'none'>
    lessonAssignmentContents: Record<string, string>
    lessonImageModes: Record<string, 'off' | 'optional' | 'required'>
    imageMode: 'off' | 'optional' | 'required'
    imageVisible: boolean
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

const SOURCE_SHORT_LABELS: Record<TimelineSession['assignmentSource'], string> = {
    byDate: 'Bài riêng ngày',
    queue: 'Từ hàng đợi',
    custom: 'Bài riêng',
    default: 'Mặc định',
    none: 'Không bài tập',
}

const IMAGE_LABELS = {
    off: 'Ảnh: tắt',
    optional: 'Ảnh: không bắt buộc',
    required: 'Ảnh: bắt buộc',
} as const

const inputClass =
    'min-h-10 w-full rounded-xl border border-gray-200 bg-white px-3 text-[15px] text-gray-800 outline-none focus:border-indigo-300 disabled:opacity-60'
const labelClass = 'block text-sm font-semibold text-gray-600'
const smallButtonClass =
    'flex min-h-9 items-center gap-1 rounded-full border border-gray-200 bg-gray-50 px-3 text-sm font-medium text-gray-700 transition-colors hover:bg-gray-100 disabled:opacity-60'
const primaryButtonClass =
    'min-h-10 rounded-full bg-indigo-600 px-4 text-sm font-bold text-white transition-colors hover:bg-indigo-700 disabled:opacity-60'
const chipClass =
    'rounded-full border border-gray-200 bg-gray-50 px-2.5 py-1 text-[13px] font-semibold text-gray-600'

export function LessonTimelineFrame({ courseId }: { courseId: number }) {
    const [loading, setLoading] = useState(true)
    const [data, setData] = useState<TimelineData | null>(null)
    const [error, setError] = useState('')
    const [saving, setSaving] = useState(false)
    const [openSetting, setOpenSetting] = useState<'auto' | 'default' | 'images' | null>(null)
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
    const [showQueue, setShowQueue] = useState(false)
    const [showAllSessions, setShowAllSessions] = useState(false)
    // Ba mục cài đặt chung dùng dữ liệu lấy sẵn trong lượt tải khung này
    // và giữ nguyên (ẩn bằng CSS) nên bấm mở/đóng không gọi máy chủ nữa.
    // Chỉ khi bấm Tải lại mới gắn lại thẻ con với dữ liệu mới nhất.
    const [dataVersion, setDataVersion] = useState(0)

    const reload = useCallback(async () => {
        try {
            const response = await fetch(`/api/lesson-timeline?courseId=${courseId}`)
            const json = response.ok ? await response.json().catch(() => null) : null
            setData(json?.visible ? json : null)
            setDataVersion(version => version + 1)
        } catch {
            setData(null)
        } finally {
            setLoading(false)
        }
    }, [courseId])

    useEffect(() => { void reload() }, [reload])

    const queueEditorOpen = addingQueue || editingQueueId !== null
    const modalOpen = editorDate !== null || queueEditorOpen
    useEffect(() => {
        if (!modalOpen) return
        const onKeyDown = (event: KeyboardEvent) => {
            if (event.key !== 'Escape' || saving) return
            setEditorDate(null)
            setAddingQueue(false)
            setEditingQueueId(null)
        }
        document.addEventListener('keydown', onKeyDown)
        const previousOverflow = document.body.style.overflow
        document.body.style.overflow = 'hidden'
        return () => {
            document.removeEventListener('keydown', onKeyDown)
            document.body.style.overflow = previousOverflow
        }
    }, [modalOpen, saving])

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
    const firstQueueEntry = prepared.queue[0] ?? null
    const firstQueueProjection = firstQueueEntry
        ? queueProjectionById.get(firstQueueEntry.id)
        : undefined
    const firstQueueLabel = !firstQueueEntry
        ? 'chưa có bài nào'
        : firstQueueProjection?.date
            ? firstQueueProjection.kind === 'consume'
                ? `bài đầu bị tiêu hao buổi ${shortDate(firstQueueProjection.date)}`
                : `bài đầu dùng buổi ${shortDate(firstQueueProjection.date)}`
            : 'bài đầu chưa tới lượt trong lịch hiện tại'
    const visibleSessions = showAllSessions
        ? projection.sessions
        : projection.sessions.slice(0, 7)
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
            // Đồng bộ ngay từ bản máy chủ vừa lưu, không tải lại khung.
            setData(current => current
                ? { ...current, prepared: json?.settings ?? next }
                : current)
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

    const openEditor = (session: TimelineSession) => {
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
            setEditorImageMode(data.lessonImageModes[session.lessonId] ?? 'inherit')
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
                if (data.imageVisible) {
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
                }
                // Đồng bộ ngay từ kết quả máy chủ vừa lưu, không tải lại khung.
                const lessonId = editorSession.lessonId
                setData(current => {
                    if (!current) return current
                    const lessonAssignmentModes = { ...current.lessonAssignmentModes }
                    const lessonAssignmentContents = { ...current.lessonAssignmentContents }
                    const lessonImageModes = { ...current.lessonImageModes }
                    if (editorAssignmentMode === 'inherit') {
                        delete lessonAssignmentModes[lessonId]
                        delete lessonAssignmentContents[lessonId]
                    } else {
                        lessonAssignmentModes[lessonId] = editorAssignmentMode
                        if (editorAssignmentMode === 'custom') {
                            lessonAssignmentContents[lessonId] = editorDraft.content.trim()
                        } else {
                            delete lessonAssignmentContents[lessonId]
                        }
                    }
                    if (editorImageMode === 'inherit') {
                        delete lessonImageModes[lessonId]
                    } else {
                        lessonImageModes[lessonId] = editorImageMode
                    }
                    return {
                        ...current,
                        lessons: json?.lesson
                            ? current.lessons.map(lesson =>
                                lesson.id === lessonId ? json.lesson : lesson)
                            : current.lessons,
                        lessonAssignmentModes,
                        lessonAssignmentContents,
                        lessonImageModes,
                    }
                })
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
                    rows={2}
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
                    rows={3}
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
        <section className="rounded-2xl border border-brk-outline bg-white px-3.5 py-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="flex items-center gap-2 text-[17px] font-bold text-gray-900">
                    <CalendarRange className="h-5 w-5 text-indigo-500" /> Lịch buổi học sắp tới
                    {saving && <Loader2 className="h-4 w-4 animate-spin text-gray-400" />}
                </h2>
                <button
                    type="button"
                    onClick={() => void reload()}
                    className={smallButtonClass}
                >
                    <RefreshCw className="h-3.5 w-3.5" /> Tải lại
                </button>
            </div>
            <div className="mt-1.5 flex flex-wrap items-center gap-1">
                <span className="text-[13px] font-bold text-gray-500">Cài đặt chung:</span>
                {([
                    { key: 'auto', label: autoChip },
                    {
                        key: 'default',
                        label: `Bài tập mặc định: ${data.courseDefault.enabled ? 'đang bật' : 'đang tắt'}`,
                    },
                    ...(data.imageVisible
                        ? [{ key: 'images' as const, label: IMAGE_LABELS[data.imageMode].replace('Ảnh:', 'Ảnh minh chứng:') }]
                        : []),
                ] as { key: 'auto' | 'default' | 'images'; label: string }[]).map(item => (
                    <button
                        key={item.key}
                        type="button"
                        aria-expanded={openSetting === item.key}
                        onClick={() => {
                            // Chỉ mở/đóng tại trang, không gọi máy chủ: dữ
                            // liệu đã lấy sẵn và nhãn tóm tắt đồng bộ ngay
                            // sau mỗi lần lưu trong từng mục.
                            setOpenSetting(openSetting === item.key ? null : item.key)
                        }}
                        className={`${chipClass} transition-colors hover:bg-indigo-50 ${openSetting === item.key
                            ? 'border-indigo-300 bg-indigo-50 font-bold text-indigo-700'
                            : ''
                            }`}
                    >
                        {item.label} {openSetting === item.key ? '▴' : '▾'}
                    </button>
                ))}
                <span className={chipClass}>
                    Đã tự tạo {data.status.createdCount} buổi
                </span>
            </div>
            {error && !modalOpen && (
                <p className="mt-2 rounded-xl bg-red-50 px-3 py-2 text-[13px] font-medium text-red-700">
                    {error}
                </p>
            )}

            <div className={openSetting !== null ? 'mt-2' : 'hidden'}>
                <div className={openSetting === 'auto' ? '' : 'hidden'}>
                    <AutoLessonCourseSetting
                        key={`auto-${dataVersion}`}
                        courseId={courseId}
                        initial={{ settings: data.auto, status: data.status }}
                        onSaved={(settings, status) => setData(current => current
                            ? { ...current, auto: settings, status }
                            : current)}
                    />
                </div>
                <div className={openSetting === 'default' ? '' : 'hidden'}>
                    <AssignmentDefaultCourseSetting
                        key={`default-${dataVersion}`}
                        courseId={courseId}
                        initial={{
                            enabled: data.courseDefault.enabled,
                            content: data.courseDefault.content,
                            totalLessons: data.defaultOverview.totalLessons,
                            applyingLessons: data.defaultOverview.applyingLessons,
                        }}
                        onSaved={value => setData(current => current
                            ? {
                                ...current,
                                courseDefault: {
                                    enabled: value.enabled,
                                    content: value.content,
                                },
                                defaultOverview: {
                                    totalLessons: value.totalLessons,
                                    applyingLessons: value.applyingLessons,
                                },
                            }
                            : current)}
                    />
                </div>
                <div className={openSetting === 'images' && data.imageVisible ? '' : 'hidden'}>
                    <AssignmentImagesCourseSetting
                        key={`images-${dataVersion}`}
                        courseId={courseId}
                        initial={{
                            mode: data.imageMode,
                            storageConfigured: data.storageConfigured,
                        }}
                        onSaved={mode => setData(current => current
                            ? { ...current, imageMode: mode }
                            : current)}
                    />
                </div>
            </div>

            {/* Hàng đợi soạn trước: một hàng tóm tắt, bấm mở mới xem/sửa chi tiết */}
            <div className="mt-2.5 border-t border-gray-100 pt-2">
                {prepared.queue.length === 0 && !showQueue ? (
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        <h3 className="text-[15px] font-bold text-gray-800">
                            Hàng đợi soạn trước:
                            <span className="ml-1.5 font-medium text-gray-500">chưa có bài</span>
                        </h3>
                        <button
                            type="button"
                            disabled={saving}
                            onClick={() => {
                                setAddingQueue(true)
                                setEditingQueueId(null)
                                setQueueDraft(EMPTY_DRAFT)
                            }}
                            className={`${smallButtonClass} ml-auto`}
                        >
                            <Plus className="h-3.5 w-3.5" /> Thêm bài
                        </button>
                    </div>
                ) : (
                <>
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
                    <h3 className="text-[15px] font-bold text-gray-800">
                        Hàng đợi soạn trước ({prepared.queue.length} bài)
                        <span className="ml-1.5 font-medium text-gray-500">{firstQueueLabel}</span>
                    </h3>
                    <div
                        role="radiogroup"
                        aria-label="Cách xử lý hàng đợi khi có bài gắn theo ngày"
                        className="ml-auto flex shrink-0 gap-0.5 rounded-full border border-gray-200 bg-gray-100 p-0.5"
                    >
                        {([
                            { value: 'consume', label: 'Tiêu hao', title: 'Ngày có bài riêng: vẫn tiêu hao đầu hàng đợi (mặc định)' },
                            { value: 'keep', label: 'Giữ lại', title: 'Ngày có bài riêng: giữ lượt hàng đợi' },
                        ] as { value: PreparedQueueMode; label: string; title: string }[]).map(option => (
                            <button
                                key={option.value}
                                type="button"
                                role="radio"
                                title={option.title}
                                aria-checked={prepared.queueMode === option.value}
                                disabled={saving}
                                onClick={() => persistPrepared({ ...prepared, queueMode: option.value })}
                                className={`min-h-8 rounded-full px-3 text-sm transition-colors disabled:opacity-60 ${prepared.queueMode === option.value
                                    ? 'bg-indigo-600 font-bold text-white shadow-sm'
                                    : 'font-medium text-gray-500 hover:text-gray-800'
                                    }`}
                            >
                                {option.label}
                            </button>
                        ))}
                    </div>
                    <button
                        type="button"
                        disabled={saving}
                        onClick={() => {
                            setAddingQueue(true)
                            setEditingQueueId(null)
                            setQueueDraft(EMPTY_DRAFT)
                        }}
                        className={smallButtonClass}
                    >
                        <Plus className="h-3.5 w-3.5" /> Thêm bài
                    </button>
                    <button
                        type="button"
                        aria-expanded={showQueue}
                        onClick={() => setShowQueue(!showQueue)}
                        className={smallButtonClass}
                    >
                        {showQueue ? 'Thu gọn ▴' : 'Xem hàng đợi ▾'}
                    </button>
                </div>
                {shouldRemindQueueLow(prepared.queue.length) && (
                    <p className="mt-1 text-[13px] font-medium text-amber-700">
                        {prepared.queue.length === 0
                            ? 'Hàng đợi đã hết, các buổi tự tạo sẽ dùng nội dung bài tập mặc định của khóa.'
                            : `Hàng đợi còn ${prepared.queue.length} bài, cô soạn thêm để lộ trình không đứt quãng nhé.`}
                    </p>
                )}
                {showQueue && (
                    <>
                        <p className="mt-1 text-[13px] text-gray-500">
                            {prepared.queueMode === 'consume'
                                ? 'Tiêu hao: ngày có bài gắn riêng vẫn tiêu hao bài đầu hàng đợi (mặc định).'
                                : 'Giữ lại: ngày có bài gắn riêng không lấy lượt của hàng đợi.'}
                        </p>
                        {prepared.queue.length === 0 && (
                            <p className="mt-1 text-[13px] text-gray-500">
                                Chưa có bài nào trong hàng đợi. Bấm Thêm bài để soạn trước.
                            </p>
                        )}
                        <ol className="mt-1.5 space-y-1">
                            {prepared.queue.map((entry, index) => {
                                const projected = queueProjectionById.get(entry.id)
                                const projectionLabel = projected?.date
                                    ? projected.kind === 'consume'
                                        ? `Bị tiêu hao ${shortDate(projected.date)}`
                                        : `Dùng ${shortDate(projected.date)}`
                                    : 'Chưa tới lượt'
                                return (
                                    <li
                                        key={entry.id}
                                        className="flex items-center gap-2 rounded-lg border border-gray-100 bg-gray-50/60 px-2.5 py-1.5"
                                    >
                                        <span className="min-w-0 flex-1 truncate text-[15px] text-gray-700">
                                            <span className="font-semibold text-gray-800">
                                                Bài {index + 1}{entry.title ? `: ${entry.title}` : ''}
                                            </span>
                                            <span className="text-gray-500">
                                                {[entry.videoUrl ? ' · Có video' : '', entry.lessonContent ? ' · Có nội dung bài giảng' : '', entry.content ? ` · ${entry.content}` : ''].join('')}
                                            </span>
                                        </span>
                                        <span className="hidden shrink-0 rounded-full bg-indigo-100 px-2 py-0.5 text-[12.5px] font-bold text-indigo-700 sm:inline-block">
                                            {projectionLabel}
                                        </span>
                                        <span className="flex shrink-0 gap-1">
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
                                                aria-label={`Xóa bài ${index + 1} khỏi hàng đợi`}
                                                disabled={saving}
                                                onClick={() => persistPrepared({
                                                    ...prepared,
                                                    queue: prepared.queue.filter(item => item.id !== entry.id),
                                                })}
                                                className={smallButtonClass}
                                            >
                                                <Trash2 className="h-3.5 w-3.5" />
                                            </button>
                                        </span>
                                    </li>
                                )
                            })}
                        </ol>
                    </>
                )}
                </>
                )}
            </div>

            {/* Dòng thời gian buổi sắp tới: mỗi buổi một hàng gọn, bấm để mở hộp sửa */}
            <div className="mt-2.5 border-t border-gray-100 pt-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-[15px] font-bold text-gray-800">
                        Các buổi sắp tới
                        <span className="ml-1.5 font-medium text-gray-500">
                            hiện {visibleSessions.length}/{projection.sessions.length} buổi
                        </span>
                    </h3>
                    {projection.sessions.length > 7 && (
                        <button
                            type="button"
                            aria-expanded={showAllSessions}
                            onClick={() => setShowAllSessions(!showAllSessions)}
                            className={smallButtonClass}
                        >
                            {showAllSessions
                                ? 'Thu gọn ▴'
                                : `Xem thêm ${projection.sessions.length - 7} buổi ▾`}
                        </button>
                    )}
                </div>
                {!data.auto.enabled && (
                    <p className="mt-1 text-[13px] leading-5 text-gray-500">
                        Lịch tự tạo bài đang tắt nên chỉ hiện buổi đã tạo và ngày đã gắn bài riêng.
                        Bật lịch trong Cài đặt chung để thấy các buổi tự sinh tiếp theo.
                    </p>
                )}
                {data.auto.enabled && data.auto.paused && (
                    <p className="mt-1 text-[13px] leading-5 text-gray-500">
                        Lịch tự tạo bài đang tạm dừng, hàng đợi nằm chờ và không bị tiêu hao.
                    </p>
                )}
                {projection.sessions.length === 0 && (
                    <p className="mt-1 text-[13px] leading-5 text-gray-500">
                        Chưa có buổi nào sắp tới trong lịch hiện tại.
                    </p>
                )}
                <ol className="mt-1.5 space-y-1">
                    {visibleSessions.map(session => (
                        <li key={session.date}>
                            <button
                                type="button"
                                onClick={() => void openEditor(session)}
                                title={`${formatDateLabel(session.date)} · ${session.title} · ${SOURCE_LABELS[session.assignmentSource]}${session.assignmentExcerpt ? ` · ${session.assignmentExcerpt}` : ''}`}
                                className="flex w-full items-center gap-2 rounded-lg border border-gray-100 bg-gray-50/60 px-2.5 py-1.5 text-left transition-colors hover:bg-indigo-50/60"
                            >
                                <span className="w-[112px] shrink-0 text-sm font-bold text-gray-800 sm:w-[126px]">
                                    {formatDateLabel(session.date)}
                                </span>
                                <span className="min-w-0 flex-1 truncate text-[15px] font-semibold text-gray-700">
                                    {session.title}
                                </span>
                                {session.preparedLesson && (
                                    <span className="hidden shrink-0 rounded-full bg-indigo-100 px-2 py-0.5 text-[12.5px] font-bold text-indigo-700 md:inline-block">
                                        Đã soạn
                                    </span>
                                )}
                                <span
                                    title={SOURCE_LABELS[session.assignmentSource]}
                                    className="hidden shrink-0 rounded-full bg-gray-200/70 px-2 py-0.5 text-[12.5px] font-semibold text-gray-600 sm:inline-block"
                                >
                                    {SOURCE_SHORT_LABELS[session.assignmentSource]}
                                </span>
                                {session.consumedQueueEntryId && (
                                    <span
                                        title="Tiêu hao một bài hàng đợi"
                                        className="hidden shrink-0 rounded-full bg-amber-100 px-2 py-0.5 text-[12.5px] font-bold text-amber-800 lg:inline-block"
                                    >
                                        Tiêu hao hàng đợi
                                    </span>
                                )}
                                {session.hasVideo && (
                                    <Video aria-label="Có video" className="h-3.5 w-3.5 shrink-0 text-gray-400" />
                                )}
                                {data.imageVisible && (
                                    <span
                                        title={IMAGE_LABELS[data.imageMode]}
                                        className="hidden shrink-0 items-center gap-1 text-[12.5px] font-medium text-gray-500 lg:flex"
                                    >
                                        <ImageIcon className="h-3.5 w-3.5" />
                                        {IMAGE_LABELS[data.imageMode].replace('Ảnh: ', '')}
                                    </span>
                                )}
                                <span className={`shrink-0 rounded-full px-2 py-0.5 text-[12.5px] font-bold ${session.state === 'created'
                                    ? 'bg-green-100 text-green-800'
                                    : session.state === 'hidden'
                                        ? 'bg-amber-100 text-amber-800'
                                        : 'bg-gray-200 text-gray-600'
                                    }`}>
                                    {session.state === 'created'
                                        ? 'Đã tạo'
                                        : session.state === 'hidden'
                                            ? `Ẩn đến ${data.auto.revealTime}`
                                            : 'Chờ tạo'}
                                </span>
                                <Pencil className="h-3.5 w-3.5 shrink-0 text-gray-400" />
                            </button>
                        </li>
                    ))}
                </ol>
            </div>

            {/* Hộp soạn/sửa một buổi: mở nổi giữa màn hình, không đẩy dài trang */}
            {editorDate && (
                <div
                    className="fixed inset-0 z-[150] flex items-center justify-center bg-black/35 p-3 sm:p-4"
                    onClick={() => { if (!saving) setEditorDate(null) }}
                >
                    <div
                        role="dialog"
                        aria-modal="true"
                        aria-label={`${editorSession?.lessonId ? 'Sửa buổi' : 'Soạn trước buổi'} ${formatDateLabel(editorDate)}`}
                        className="flex max-h-[92dvh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl"
                        onClick={event => event.stopPropagation()}
                    >
                        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-gray-100 px-4 py-3">
                            <h3 className="text-base font-bold text-gray-800">
                                {editorSession?.lessonId ? 'Sửa buổi' : 'Soạn trước buổi'}{' '}
                                {formatDateLabel(editorDate)}
                                {editorLesson && (
                                    <span className="ml-2 text-[13px] font-medium text-gray-400">
                                        Bài giảng #{editorLesson.order} trong danh sách bên dưới
                                    </span>
                                )}
                            </h3>
                            <button
                                type="button"
                                aria-label="Đóng hộp soạn buổi"
                                disabled={saving}
                                onClick={() => setEditorDate(null)}
                                className={smallButtonClass}
                            >
                                <X className="h-3.5 w-3.5" /> Đóng
                            </button>
                        </div>
                        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
                            {error && (
                                <p className="mb-2 rounded-xl bg-red-50 px-3 py-2 text-[13px] font-medium text-red-700">
                                    {error}
                                </p>
                            )}
                            {!editorSession?.lessonId && (
                                <p className="mb-2 text-[13px] leading-5 text-gray-500">
                                    Điền mục nào cũng được, để trống mục nào hệ thống tự lo mục đó:
                                    tiêu đề tự sinh theo ngày, bài tập lấy từ hàng đợi hoặc mặc định.
                                    Lưu ở đây là gắn bài riêng cho đúng ngày này.
                                    {' '}<span className="font-semibold text-gray-600">{IMAGE_LABELS[data.imageMode]} theo cài đặt khóa.</span>
                                </p>
                            )}
                            {entryFields(
                                editorDraft,
                                setEditorDraft,
                                'timeline-editor',
                                editorSession?.lessonId
                                    ? 'Nội dung bài tập riêng của buổi'
                                    : 'Nội dung bài tập (không bắt buộc)',
                            )}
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
                                    {data.imageVisible && (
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
                                    )}
                                </div>
                            )}
                            {showStudentPreview && (
                                <div className="mt-3 rounded-xl border border-gray-200 bg-gray-50/60 p-3">
                                    <p className="text-sm font-bold text-gray-800">
                                        {editorDraft.title.trim() || editorSession?.title || 'Buổi học'}
                                    </p>
                                    {editorDraft.videoUrl.trim() && (
                                        <p className="mt-1 break-all text-[13px] text-indigo-600">
                                            Video: {editorDraft.videoUrl.trim()}
                                        </p>
                                    )}
                                    {editorDraft.lessonContent.trim() && (
                                        <p className="mt-2 whitespace-pre-wrap text-sm leading-6 text-gray-700">
                                            {editorDraft.lessonContent.trim()}
                                        </p>
                                    )}
                                    <p className="mt-3 text-[13px] font-bold text-gray-500">
                                        Bài tập hôm nay
                                    </p>
                                    <p className="mt-1 whitespace-pre-wrap text-sm leading-6 text-gray-700">
                                        {editorDraft.content.trim()
                                            || (data.courseDefault.enabled
                                                ? data.courseDefault.content
                                                : 'Buổi này không hiện khối bài tập.')}
                                    </p>
                                    <p className="mt-2 text-[13px] text-gray-500">
                                        {IMAGE_LABELS[editorSession?.lessonId && editorImageMode !== 'inherit'
                                            ? editorImageMode
                                            : data.imageMode]}
                                        {editorSession?.state === 'hidden'
                                            ? ` · Học viên thấy từ ${data.auto.revealTime} ngày ${shortDate(editorDate)}`
                                            : ''}
                                    </p>
                                </div>
                            )}
                        </div>
                        <div className="flex shrink-0 flex-wrap gap-2 border-t border-gray-100 px-4 py-3">
                            <button type="button" disabled={saving} onClick={() => void saveEditor()} className={primaryButtonClass}>
                                {saving && <Loader2 className="mr-1 inline h-3.5 w-3.5 animate-spin" />}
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
                            <button
                                type="button"
                                disabled={saving}
                                onClick={() => setEditorDate(null)}
                                className={`${smallButtonClass} ml-auto`}
                            >
                                Hủy
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* Hộp thêm/sửa một bài hàng đợi: cũng mở nổi giữa màn hình */}
            {queueEditorOpen && (
                <div
                    className="fixed inset-0 z-[150] flex items-center justify-center bg-black/35 p-3 sm:p-4"
                    onClick={() => {
                        if (saving) return
                        setAddingQueue(false)
                        setEditingQueueId(null)
                    }}
                >
                    <div
                        role="dialog"
                        aria-modal="true"
                        aria-label={editingQueueId ? 'Sửa bài trong hàng đợi' : 'Thêm bài vào hàng đợi'}
                        className="flex max-h-[92dvh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl"
                        onClick={event => event.stopPropagation()}
                    >
                        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-gray-100 px-4 py-3">
                            <h3 className="text-base font-bold text-gray-800">
                                {editingQueueId ? 'Sửa bài trong hàng đợi' : 'Thêm bài vào hàng đợi'}
                            </h3>
                            <button
                                type="button"
                                aria-label="Đóng hộp soạn bài hàng đợi"
                                disabled={saving}
                                onClick={() => {
                                    setAddingQueue(false)
                                    setEditingQueueId(null)
                                }}
                                className={smallButtonClass}
                            >
                                <X className="h-3.5 w-3.5" /> Đóng
                            </button>
                        </div>
                        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
                            {error && (
                                <p className="mb-2 rounded-xl bg-red-50 px-3 py-2 text-[13px] font-medium text-red-700">
                                    {error}
                                </p>
                            )}
                            {entryFields(queueDraft, setQueueDraft, 'timeline-queue-editor', 'Nội dung bài tập (không bắt buộc)')}
                        </div>
                        <div className="flex shrink-0 flex-wrap gap-2 border-t border-gray-100 px-4 py-3">
                            <button type="button" disabled={saving} onClick={() => void saveQueueEntry()} className={primaryButtonClass}>
                                {saving && <Loader2 className="mr-1 inline h-3.5 w-3.5 animate-spin" />}
                                Lưu bài soạn trước
                            </button>
                            <button
                                type="button"
                                disabled={saving}
                                onClick={() => {
                                    setAddingQueue(false)
                                    setEditingQueueId(null)
                                }}
                                className={`${smallButtonClass} ml-auto`}
                            >
                                Hủy
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </section>
    )
}
