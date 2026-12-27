'use client'

import { useEffect, useState } from 'react'
import { ClipboardList, Loader2, X } from 'lucide-react'
import {
    ASSIGNMENT_DEFAULT_MAX_LENGTH,
    shouldAskAssignmentDefaultSaveScope,
    type AssignmentDefaultSaveScope,
    type LessonAssignmentMode,
} from '@/lib/assignment-default/shared'

/**
 * Cài đặt nội dung bài tập mặc định. Chỉ hiện với khóa của chủ sở hữu được
 * bật tính năng; khóa của giảng viên khác không thấy mục này. Đọc/ghi qua
 * /api/assignment-default/settings, không phụ thuộc nút lưu của form
 * khóa/bài học.
 */

interface CourseSetting {
    visible: boolean
    enabled: boolean
    content: string
    totalLessons: number
    applyingLessons: number
    lessonModes: Record<string, 'custom' | 'none'>
}

// Nút Bài tập trên từng dòng bài học dùng chung một lượt đọc cài đặt của
// khóa để biết tính năng có hiện hay không và bài nào đã đặt riêng/tắt.
const courseSettingCache = new Map<number, Promise<CourseSetting | null>>()

function fetchCourseSetting(courseId: number): Promise<CourseSetting | null> {
    let cached = courseSettingCache.get(courseId)
    if (!cached) {
        cached = fetch(`/api/assignment-default/settings?courseId=${courseId}`)
            .then(response => (response.ok ? response.json() : null))
            .catch(() => null)
        courseSettingCache.set(courseId, cached)
    }
    return cached
}

async function saveSetting(
    body: Record<string, unknown>,
): Promise<{ ok: boolean; error?: string; data?: any }> {
    try {
        const response = await fetch('/api/assignment-default/settings', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
        })
        const data = await response.json().catch(() => null)
        if (!response.ok) return { ok: false, error: data?.error }
        return { ok: true, data }
    } catch {
        return { ok: false }
    }
}

function SegmentedControl<T extends string>({
    options,
    value,
    disabled,
    onChange,
    ariaLabel,
}: {
    options: { value: T; label: string }[]
    value: T
    disabled: boolean
    onChange: (value: T) => void
    ariaLabel: string
}) {
    return (
        <div
            role="radiogroup"
            aria-label={ariaLabel}
            className="flex flex-wrap gap-0.5 rounded-full border border-gray-200 bg-gray-100 p-0.5"
        >
            {options.map(option => (
                <button
                    key={option.value}
                    type="button"
                    role="radio"
                    aria-checked={value === option.value}
                    disabled={disabled}
                    onClick={() => onChange(option.value)}
                    className={`min-h-9 rounded-full px-3.5 text-sm transition-colors disabled:opacity-60 ${value === option.value
                        ? 'bg-indigo-600 font-bold text-white shadow-sm'
                        : 'font-medium text-gray-500 hover:text-gray-800'
                        }`}
                >
                    {option.label}
                </button>
            ))}
        </div>
    )
}

export interface AssignmentDefaultInitial {
    enabled: boolean
    content: string
    totalLessons: number
    applyingLessons: number
}

export function AssignmentDefaultCourseSetting({
    courseId,
    initial,
    onSaved,
}: {
    courseId: number
    // Dữ liệu lấy sẵn một lần cùng khung dòng thời gian: có initial thì
    // không tự tải nữa, bấm mở mục là hiện ngay.
    initial?: AssignmentDefaultInitial
    onSaved?: (value: AssignmentDefaultInitial) => void
}) {
    const [loading, setLoading] = useState(!initial)
    const [visible, setVisible] = useState(Boolean(initial))
    const [enabled, setEnabled] = useState(initial?.enabled ?? false)
    const [savedContent, setSavedContent] = useState(initial?.content ?? '')
    const [draft, setDraft] = useState(initial?.content ?? '')
    const [totalLessons, setTotalLessons] = useState(initial?.totalLessons ?? 0)
    const [applyingLessons, setApplyingLessons] = useState(initial?.applyingLessons ?? 0)
    const [saving, setSaving] = useState(false)
    const [savedTick, setSavedTick] = useState(false)
    const [error, setError] = useState('')
    const [expanded, setExpanded] = useState(false)
    const [scopeDialogOpen, setScopeDialogOpen] = useState(false)
    const [saveScope, setSaveScope] = useState<AssignmentDefaultSaveScope>('future')

    useEffect(() => {
        if (initial) return
        let cancelled = false
        fetchCourseSetting(courseId).then(setting => {
            if (cancelled) return
            if (setting) {
                setVisible(!!setting.visible)
                setEnabled(!!setting.enabled)
                setSavedContent(setting.content || '')
                setDraft(setting.content || '')
                setTotalLessons(setting.totalLessons || 0)
                setApplyingLessons(setting.applyingLessons || 0)
            }
            setLoading(false)
        })
        return () => { cancelled = true }
    }, [courseId])

    if (loading || !visible) return null

    const dirty = draft !== savedContent

    const persist = async (
        nextEnabled: boolean,
        nextContent: string,
        scope?: AssignmentDefaultSaveScope,
    ) => {
        setSaving(true)
        setError('')
        setSavedTick(false)
        const res = await saveSetting({
            courseId,
            enabled: nextEnabled,
            content: nextContent,
            ...(scope ? { scope } : {}),
        })
        setSaving(false)
        if (!res.ok) {
            setError(res.error || 'Không lưu được cài đặt, vui lòng thử lại.')
            return false
        }
        setSavedContent(nextContent)
        setSavedTick(true)
        const nextTotal = typeof res.data?.totalLessons === 'number'
            ? res.data.totalLessons : totalLessons
        const nextApplying = typeof res.data?.applyingLessons === 'number'
            ? res.data.applyingLessons : applyingLessons
        setTotalLessons(nextTotal)
        setApplyingLessons(nextApplying)
        onSaved?.({
            enabled: nextEnabled,
            content: nextContent,
            totalLessons: nextTotal,
            applyingLessons: nextApplying,
        })
        // Nút Bài tập trên từng dòng bài học đọc lại trạng thái mới nhất.
        courseSettingCache.delete(courseId)
        return true
    }

    const handleToggle = async () => {
        const next = !enabled
        setEnabled(next)
        const ok = await persist(next, savedContent)
        if (!ok) setEnabled(!next)
    }

    const handleSaveContent = async () => {
        // Sửa nội dung đã có thì hỏi phạm vi áp dụng, tránh đổi bài tập
        // buổi hôm nay giữa chừng khi học viên đã đọc từ sáng.
        if (shouldAskAssignmentDefaultSaveScope(savedContent, draft)) {
            setSaveScope('future')
            setScopeDialogOpen(true)
            return
        }
        const ok = await persist(enabled, draft)
        if (ok) setExpanded(false)
    }

    const handleConfirmScope = async () => {
        const ok = await persist(enabled, draft, saveScope)
        if (ok) {
            setScopeDialogOpen(false)
            setExpanded(false)
        }
    }

    const excerpt = savedContent.trim().replace(/\s+/g, ' ')

    return (
        <section className="rounded-2xl border border-brk-outline bg-white px-4 py-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="flex items-center gap-2 text-base font-bold text-gray-900">
                    <ClipboardList className="h-5 w-5 text-indigo-500" /> Nội dung bài tập mặc định
                    {saving && <Loader2 className="h-4 w-4 animate-spin text-gray-400" />}
                </h2>
                <div className="flex items-center gap-2">
                    <button
                        type="button"
                        aria-expanded={expanded}
                        onClick={() => setExpanded(!expanded)}
                        className="min-h-9 rounded-full border border-gray-200 bg-gray-50 px-3.5 text-sm font-medium text-gray-700 transition-colors hover:bg-gray-100"
                    >
                        {expanded ? 'Thu gọn ▴' : 'Soạn nội dung ▾'}
                    </button>
                    <button
                        type="button"
                        role="switch"
                        aria-checked={enabled}
                        aria-label="Bật nội dung bài tập mặc định cho cả khóa"
                        disabled={saving}
                        onClick={handleToggle}
                        className={`relative h-7 w-12 shrink-0 rounded-full transition-colors disabled:opacity-60 ${enabled ? 'bg-indigo-600' : 'bg-gray-300'}`}
                    >
                        <span
                            className={`absolute top-0.5 h-6 w-6 rounded-full bg-white shadow transition-all ${enabled ? 'left-[22px]' : 'left-0.5'}`}
                        />
                    </button>
                </div>
            </div>
            {!expanded && (
                <p className="mt-1.5 truncate text-sm leading-5 text-gray-500">
                    {enabled
                        ? `Đang bật, áp dụng cho ${applyingLessons}/${totalLessons} bài học.`
                        : 'Đang tắt, học viên chưa thấy nội dung bài tập mặc định.'}
                    {excerpt && <> Nội dung: “{excerpt.length > 90 ? `${excerpt.slice(0, 90)}…` : excerpt}”</>}
                    {savedTick && !dirty && (
                        <span className="ml-1 font-semibold text-green-600">Đã lưu</span>
                    )}
                </p>
            )}
            {expanded && (
                <>
            <p className="mt-1.5 text-sm leading-5 text-gray-500">
                Viết nội dung giao bài một lần cho cả khóa, học viên thấy phía trên form nộp bài ở mọi buổi.
                Buổi nào khác thì bấm nút Bài tập trên dòng buổi đó để chỉnh riêng.
                Học viên chỉ thấy nội dung này khi học trên giautoandien.io.vn.
            </p>
            <textarea
                value={draft}
                onChange={event => { setDraft(event.target.value); setSavedTick(false) }}
                disabled={saving}
                rows={4}
                maxLength={ASSIGNMENT_DEFAULT_MAX_LENGTH}
                placeholder="Ví dụ: Sau buổi học, hãy quay video ngắn chia sẻ điều bạn nhận ra, thấy điều đó trong chính mình ra sao và sẽ thử điều gì hôm nay."
                aria-label="Nội dung bài tập mặc định của khóa"
                className="mt-2 w-full resize-y rounded-xl border border-gray-200 bg-white px-3 py-2.5 text-[15px] leading-6 text-gray-800 outline-none focus:border-indigo-300 disabled:opacity-60"
            />
            <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                <p className="text-sm text-gray-500">
                    {enabled
                        ? `Đang áp dụng cho ${applyingLessons}/${totalLessons} bài học.`
                        : 'Đang tắt, học viên chưa thấy nội dung bài tập mặc định.'}
                    {' '}{draft.length}/{ASSIGNMENT_DEFAULT_MAX_LENGTH} ký tự.
                </p>
                <div className="flex items-center gap-2">
                    {savedTick && !dirty && (
                        <span className="text-sm font-semibold text-green-600">Đã lưu</span>
                    )}
                    <button
                        type="button"
                        disabled={saving || !dirty}
                        onClick={handleSaveContent}
                        className="min-h-9 rounded-full bg-indigo-600 px-4 text-sm font-bold text-white transition-colors hover:bg-indigo-700 disabled:opacity-50"
                    >
                        Lưu nội dung
                    </button>
                </div>
            </div>
                </>
            )}
            {error && <p className="mt-1 text-sm font-bold text-red-500">{error}</p>}
            {scopeDialogOpen && (
                <div
                    className="fixed inset-0 z-[100] flex items-end justify-center bg-black/50 p-0 sm:items-center sm:p-4"
                    onClick={() => !saving && setScopeDialogOpen(false)}
                >
                    <div
                        role="dialog"
                        aria-modal="true"
                        aria-label="Lưu nội dung bài tập mặc định"
                        className="max-h-[92dvh] w-full max-w-lg overflow-y-auto rounded-t-2xl bg-white p-4 shadow-xl sm:rounded-2xl"
                        onClick={event => event.stopPropagation()}
                    >
                        <div className="flex items-start justify-between gap-3">
                            <h3 className="text-base font-bold text-gray-900">
                                Lưu nội dung bài tập mặc định
                            </h3>
                            <button
                                type="button"
                                aria-label="Đóng"
                                disabled={saving}
                                onClick={() => setScopeDialogOpen(false)}
                                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-gray-100 text-gray-600 disabled:opacity-60"
                            >
                                <X className="h-4 w-4" />
                            </button>
                        </div>
                        <p className="mt-1 text-sm text-gray-600">
                            Nội dung mới áp dụng thế nào?
                        </p>
                        <div role="radiogroup" aria-label="Phạm vi áp dụng nội dung mới" className="mt-3 space-y-2">
                            <label className={`flex cursor-pointer items-start gap-2.5 rounded-xl border p-3 ${saveScope === 'future' ? 'border-indigo-300 bg-indigo-50' : 'border-gray-200'}`}>
                                <input
                                    type="radio"
                                    name="assignment-default-save-scope"
                                    checked={saveScope === 'future'}
                                    disabled={saving}
                                    onChange={() => setSaveScope('future')}
                                    className="mt-1 accent-indigo-600"
                                />
                                <span>
                                    <span className="block text-sm font-bold text-gray-900">
                                        Từ buổi sau mới đổi
                                    </span>
                                    <span className="mt-0.5 block text-sm leading-5 text-gray-600">
                                        Buổi hôm nay và các buổi đã tạo giữ nội dung cũ.
                                        Buổi tạo tiếp theo dùng nội dung mới.
                                    </span>
                                </span>
                            </label>
                            <label className={`flex cursor-pointer items-start gap-2.5 rounded-xl border p-3 ${saveScope === 'now' ? 'border-indigo-300 bg-indigo-50' : 'border-gray-200'}`}>
                                <input
                                    type="radio"
                                    name="assignment-default-save-scope"
                                    checked={saveScope === 'now'}
                                    disabled={saving}
                                    onChange={() => setSaveScope('now')}
                                    className="mt-1 accent-indigo-600"
                                />
                                <span>
                                    <span className="block text-sm font-bold text-gray-900">
                                        Đổi luôn cả buổi hôm nay
                                    </span>
                                    <span className="mt-0.5 block text-sm leading-5 text-gray-600">
                                        Mọi buổi đang theo mặc định, kể cả hôm nay, hiện nội dung mới ngay.
                                        Bài đã nộp không bị ảnh hưởng.
                                    </span>
                                </span>
                            </label>
                        </div>
                        {error && <p className="mt-2 text-sm font-bold text-red-500">{error}</p>}
                        <div className="mt-4 flex justify-end gap-2">
                            <button
                                type="button"
                                disabled={saving}
                                onClick={() => setScopeDialogOpen(false)}
                                className="min-h-10 rounded-full bg-gray-100 px-4 text-sm font-semibold text-gray-700 disabled:opacity-60"
                            >
                                Hủy
                            </button>
                            <button
                                type="button"
                                disabled={saving}
                                onClick={handleConfirmScope}
                                className="flex min-h-10 items-center gap-2 rounded-full bg-indigo-600 px-4 text-sm font-bold text-white hover:bg-indigo-700 disabled:opacity-60"
                            >
                                {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                                Lưu nội dung
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </section>
    )
}

const LESSON_MODE_OPTIONS: { value: LessonAssignmentMode; label: string }[] = [
    { value: 'inherit', label: 'Theo mặc định khóa' },
    { value: 'custom', label: 'Riêng bài này' },
    { value: 'none', label: 'Không giao bài tập' },
]

export function AssignmentDefaultLessonButton({
    courseId,
    lessonId,
    lessonTitle,
}: {
    courseId: number
    lessonId: string
    lessonTitle: string
}) {
    const [visible, setVisible] = useState(false)
    const [overrideMode, setOverrideMode] = useState<'custom' | 'none' | null>(null)
    const [open, setOpen] = useState(false)
    const [dialogLoading, setDialogLoading] = useState(false)
    const [mode, setMode] = useState<LessonAssignmentMode>('inherit')
    const [content, setContent] = useState('')
    const [courseEnabled, setCourseEnabled] = useState(false)
    const [courseContent, setCourseContent] = useState('')
    const [frozenFromDefault, setFrozenFromDefault] = useState(false)
    const [saving, setSaving] = useState(false)
    const [error, setError] = useState('')

    useEffect(() => {
        let cancelled = false
        fetchCourseSetting(courseId).then(setting => {
            if (cancelled || !setting) return
            setVisible(!!setting.visible)
            setOverrideMode(setting.lessonModes?.[lessonId] ?? null)
        })
        return () => { cancelled = true }
    }, [courseId, lessonId])

    if (!visible) return null

    const openDialog = async () => {
        setOpen(true)
        setDialogLoading(true)
        setError('')
        try {
            const response = await fetch(
                `/api/assignment-default/settings?lessonId=${encodeURIComponent(lessonId)}`,
            )
            const setting = response.ok ? await response.json() : null
            if (setting) {
                setMode(setting.mode || 'inherit')
                setFrozenFromDefault(!!setting.frozenFromDefault)
                setCourseEnabled(!!setting.courseEnabled)
                setCourseContent(setting.courseContent || '')
                // Bài chưa đặt riêng thì chép sẵn nội dung mặc định để sửa
                // thêm, không phải gõ lại từ đầu.
                setContent(setting.content || setting.courseContent || '')
            }
        } catch {
            setError('Không tải được cài đặt, vui lòng thử lại.')
        }
        setDialogLoading(false)
    }

    const handleSave = async () => {
        setSaving(true)
        setError('')
        const res = await saveSetting({ lessonId, mode, content })
        setSaving(false)
        if (!res.ok) {
            setError(res.error || 'Không lưu được cài đặt, vui lòng thử lại.')
            return
        }
        setOverrideMode(mode === 'inherit' ? null : mode)
        courseSettingCache.delete(courseId)
        setOpen(false)
    }

    return (
        <>
            <button
                type="button"
                onClick={openDialog}
                className="flex min-h-11 items-center gap-2 rounded-xl bg-orange-50 px-3 text-sm font-semibold text-orange-700"
            >
                <ClipboardList className="h-4 w-4" /> Bài tập
                {overrideMode === 'custom' && (
                    <span className="rounded-full bg-orange-100 px-1.5 py-0.5 text-[12px] font-bold">riêng</span>
                )}
                {overrideMode === 'none' && (
                    <span className="rounded-full bg-gray-100 px-1.5 py-0.5 text-[12px] font-bold text-gray-500">tắt</span>
                )}
            </button>
            {open && (
                <div
                    className="fixed inset-0 z-[100] flex items-end justify-center bg-black/50 p-0 sm:items-center sm:p-4"
                    onClick={() => !saving && setOpen(false)}
                >
                    <div
                        role="dialog"
                        aria-modal="true"
                        aria-label={`Bài tập cho buổi ${lessonTitle}`}
                        className="max-h-[92dvh] w-full max-w-lg overflow-y-auto rounded-t-2xl bg-white p-4 shadow-xl sm:rounded-2xl"
                        onClick={event => event.stopPropagation()}
                    >
                        <div className="flex items-start justify-between gap-3">
                            <h3 className="text-base font-bold text-gray-900">
                                Bài tập — {lessonTitle}
                            </h3>
                            <button
                                type="button"
                                aria-label="Đóng"
                                disabled={saving}
                                onClick={() => setOpen(false)}
                                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-gray-100 text-gray-600 disabled:opacity-60"
                            >
                                <X className="h-4 w-4" />
                            </button>
                        </div>
                        {dialogLoading ? (
                            <p className="flex items-center gap-2 py-6 text-sm text-gray-500">
                                <Loader2 className="h-4 w-4 animate-spin" /> Đang tải cài đặt…
                            </p>
                        ) : (
                            <>
                                <div className="mt-3">
                                    <SegmentedControl
                                        options={LESSON_MODE_OPTIONS}
                                        value={mode}
                                        disabled={saving}
                                        onChange={setMode}
                                        ariaLabel="Cách giao bài tập cho bài học này"
                                    />
                                </div>
                                {mode === 'inherit' && (
                                    <p className="mt-3 text-sm leading-6 text-gray-600">
                                        {courseEnabled && courseContent.trim()
                                            ? 'Buổi này dùng nội dung bài tập mặc định của khóa. Khi nội dung chung thay đổi, giảng viên chọn áp dụng ngay hay từ buổi sau lúc lưu.'
                                            : 'Khóa chưa bật nội dung bài tập mặc định, nên buổi này học viên chưa thấy khối bài tập.'}
                                    </p>
                                )}
                                {mode === 'custom' && (
                                    <>
                                        <textarea
                                            value={content}
                                            onChange={event => setContent(event.target.value)}
                                            disabled={saving}
                                            rows={6}
                                            maxLength={ASSIGNMENT_DEFAULT_MAX_LENGTH}
                                            placeholder="Nhập nội dung bài tập riêng cho buổi này."
                                            aria-label="Nội dung bài tập riêng cho bài học này"
                                            className="mt-3 w-full resize-y rounded-xl border border-gray-200 bg-white px-3 py-2.5 text-sm leading-6 text-gray-800 outline-none focus:border-indigo-300 disabled:opacity-60"
                                        />
                                        <p className="mt-1 text-sm text-gray-500">
                                            {frozenFromDefault
                                                ? 'Buổi này đang giữ nội dung mặc định cũ từ lần sửa nội dung chung trước. Sửa và lưu ở đây sẽ thành nội dung riêng của buổi này.'
                                                : 'Ô soạn đã chép sẵn nội dung mặc định của khóa để sửa thêm. Nội dung riêng giữ nguyên kể cả khi nội dung chung thay đổi.'}
                                            {' '}{content.length}/{ASSIGNMENT_DEFAULT_MAX_LENGTH} ký tự.
                                        </p>
                                    </>
                                )}
                                {mode === 'none' && (
                                    <p className="mt-3 text-sm leading-6 text-gray-600">
                                        Buổi này không hiện khối bài tập cho học viên, kể cả khi khóa đang bật nội dung mặc định.
                                    </p>
                                )}
                                {error && <p className="mt-2 text-sm font-bold text-red-500">{error}</p>}
                                <div className="mt-4 flex justify-end gap-2">
                                    <button
                                        type="button"
                                        disabled={saving}
                                        onClick={() => setOpen(false)}
                                        className="min-h-10 rounded-full bg-gray-100 px-4 text-sm font-semibold text-gray-700 disabled:opacity-60"
                                    >
                                        Hủy
                                    </button>
                                    <button
                                        type="button"
                                        disabled={saving}
                                        onClick={handleSave}
                                        className="flex min-h-10 items-center gap-2 rounded-full bg-indigo-600 px-4 text-sm font-bold text-white hover:bg-indigo-700 disabled:opacity-60"
                                    >
                                        {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                                        Lưu bài tập
                                    </button>
                                </div>
                            </>
                        )}
                    </div>
                </div>
            )}
        </>
    )
}
