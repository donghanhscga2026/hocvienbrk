'use client'

import { useEffect, useState } from 'react'
import { CalendarClock, Loader2 } from 'lucide-react'
import {
    AUTO_LESSON_DEFAULT_SETTINGS,
    type AutoLessonEndMode,
    type AutoLessonSettings,
} from '@/lib/auto-lesson/shared'

/**
 * Cài đặt tự tạo bài giảng mỗi ngày. Chỉ hiện với khóa của chủ sở hữu được
 * bật tính năng; khóa của giảng viên khác không thấy mục này. Đọc/ghi qua
 * /api/auto-lesson/settings. Thay đổi cài đặt áp dụng từ bài tạo tiếp
 * theo, bài đã tạo giữ nguyên.
 */

interface AutoLessonStatus {
    createdCount: number
    nextDate: string | null
    state: 'disabled' | 'paused' | 'not-started' | 'ended' | 'scheduled'
}

const WEEKDAY_LABELS = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7']

function formatDateLabel(date: string): string {
    const [year, month, day] = date.split('-')
    return `${day}/${month}/${year}`
}

function statusLine(settings: AutoLessonSettings, status: AutoLessonStatus | null): string {
    if (!settings.enabled) {
        return 'Đang tắt, hệ thống không tự tạo bài giảng.'
    }
    if (settings.paused) {
        return `Đang tạm dừng, đã tự tạo ${status?.createdCount ?? 0} buổi. Bật lại thì tính tiếp từ ngày bật lại, không tạo bù ngày đã nghỉ.`
    }
    if (status?.state === 'ended') {
        return `Lịch đã kết thúc sau ${status.createdCount} buổi tự tạo.`
    }
    if (status?.nextDate) {
        const when = settings.createTime >= '12:00'
            ? `tạo lúc ${settings.createTime} tối hôm trước`
            : `tạo lúc ${settings.createTime} sáng cùng ngày`
        return `Bài tiếp theo: buổi ${formatDateLabel(status.nextDate)} (${when}, học viên thấy từ ${settings.revealTime}). Đã tự tạo ${status.createdCount} buổi.`
    }
    return `Đang bật, đã tự tạo ${status?.createdCount ?? 0} buổi.`
}

export function AutoLessonCourseSetting({
    courseId,
    initial,
    onSaved,
}: {
    courseId: number
    // Dữ liệu lấy sẵn một lần cùng khung dòng thời gian: có initial thì
    // không tự tải nữa, bấm mở mục là hiện ngay.
    initial?: { settings: AutoLessonSettings; status: AutoLessonStatus }
    onSaved?: (settings: AutoLessonSettings, status: AutoLessonStatus) => void
}) {
    const [loading, setLoading] = useState(!initial)
    const [visible, setVisible] = useState(Boolean(initial))
    const [settings, setSettings] = useState<AutoLessonSettings>(
        initial?.settings ?? { ...AUTO_LESSON_DEFAULT_SETTINGS },
    )
    const [status, setStatus] = useState<AutoLessonStatus | null>(initial?.status ?? null)
    const [expanded, setExpanded] = useState(false)
    const [saving, setSaving] = useState(false)
    const [savedTick, setSavedTick] = useState(false)
    const [error, setError] = useState('')

    useEffect(() => {
        if (initial) return
        let cancelled = false
        fetch(`/api/auto-lesson/settings?courseId=${courseId}`)
            .then(response => (response.ok ? response.json() : null))
            .catch(() => null)
            .then(data => {
                if (cancelled) return
                if (data?.visible) {
                    setVisible(true)
                    setSettings(data.settings)
                    setStatus(data.status)
                }
                setLoading(false)
            })
        return () => { cancelled = true }
    }, [courseId])

    if (loading || !visible) return null

    const persist = async (next: AutoLessonSettings): Promise<boolean> => {
        setSaving(true)
        setError('')
        setSavedTick(false)
        try {
            const response = await fetch('/api/auto-lesson/settings', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ courseId, settings: next }),
            })
            const data = await response.json().catch(() => null)
            if (!response.ok) {
                setError(data?.error || 'Không lưu được cài đặt, vui lòng thử lại.')
                return false
            }
            setSettings(data.settings)
            setStatus(data.status)
            onSaved?.(data.settings, data.status)
            setSavedTick(true)
            return true
        } catch {
            setError('Không lưu được cài đặt, vui lòng thử lại.')
            return false
        } finally {
            setSaving(false)
        }
    }

    const handleToggle = async () => {
        const next = { ...settings, enabled: !settings.enabled }
        setSettings(next)
        if (!settings.enabled && !next.startDate) {
            // Bật lần đầu chưa có ngày bắt đầu: mở phần cài đặt để chọn ngày
            // trước khi lưu, tránh lỗi khó hiểu.
            setExpanded(true)
            return
        }
        const ok = await persist(next)
        if (!ok) setSettings(settings)
    }

    const handlePauseToggle = async () => {
        const next = { ...settings, paused: !settings.paused }
        setSettings(next)
        const ok = await persist(next)
        if (!ok) setSettings(settings)
    }

    const update = (patch: Partial<AutoLessonSettings>) => {
        setSettings(current => ({ ...current, ...patch }))
        setSavedTick(false)
    }

    const toggleWeekday = (day: number) => {
        const weekdays = settings.weekdays.includes(day)
            ? settings.weekdays.filter(item => item !== day)
            : [...settings.weekdays, day].sort((a, b) => a - b)
        update({ weekdays })
    }

    const inputClass =
        'min-h-10 rounded-xl border border-gray-200 bg-white px-3 text-[15px] text-gray-800 outline-none focus:border-indigo-300 disabled:opacity-60'
    const labelClass = 'block text-sm font-semibold text-gray-600'

    return (
        <section className="rounded-2xl border border-brk-outline bg-white px-4 py-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="flex items-center gap-2 text-base font-bold text-gray-900">
                    <CalendarClock className="h-5 w-5 text-indigo-500" /> Tự tạo bài giảng mỗi ngày
                    {saving && <Loader2 className="h-4 w-4 animate-spin text-gray-400" />}
                </h2>
                <div className="flex items-center gap-2">
                    <button
                        type="button"
                        aria-expanded={expanded}
                        onClick={() => setExpanded(!expanded)}
                        className="min-h-9 rounded-full border border-gray-200 bg-gray-50 px-3.5 text-sm font-medium text-gray-700 transition-colors hover:bg-gray-100"
                    >
                        {expanded ? 'Thu gọn ▴' : 'Cài đặt lịch ▾'}
                    </button>
                    <button
                        type="button"
                        role="switch"
                        aria-checked={settings.enabled}
                        aria-label="Bật tự tạo bài giảng mỗi ngày cho khóa này"
                        disabled={saving}
                        onClick={handleToggle}
                        className={`relative h-7 w-12 shrink-0 rounded-full transition-colors disabled:opacity-60 ${settings.enabled ? 'bg-indigo-600' : 'bg-gray-300'}`}
                    >
                        <span
                            className={`absolute top-0.5 h-6 w-6 rounded-full bg-white shadow transition-all ${settings.enabled ? 'left-[22px]' : 'left-0.5'}`}
                        />
                    </button>
                </div>
            </div>
            {!expanded && (
                <p className="mt-1.5 text-sm leading-5 text-gray-500">
                    {statusLine(settings, status)}
                    {savedTick && (
                        <span className="ml-1 font-semibold text-green-600">Đã lưu</span>
                    )}
                </p>
            )}
            {expanded && (
                <>
                    <p className="mt-1.5 text-sm leading-5 text-gray-500">
                        Hệ thống tự tạo một bài giảng cho mỗi ngày học, gắn sẵn nội dung bài tập
                        mặc định và mục up ảnh theo cài đặt của khóa. Bài ẩn với học viên đến giờ
                        hiện bài mới mở. Thay đổi cài đặt áp dụng từ bài tạo tiếp theo, bài đã tạo
                        giữ nguyên. Tính năng chỉ dành cho khóa của chủ sở hữu.
                    </p>
                    <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
                        <div>
                            <label className={labelClass} htmlFor={`auto-lesson-create-${courseId}`}>
                                Giờ tạo bài
                            </label>
                            <input
                                id={`auto-lesson-create-${courseId}`}
                                type="time"
                                value={settings.createTime}
                                disabled={saving}
                                onChange={event => update({ createTime: event.target.value })}
                                className={`${inputClass} mt-1 w-full`}
                            />
                            <p className="mt-1 text-[12.5px] leading-4 text-gray-400">
                                Buổi tối là tạo bài cho ngày mai, buổi sáng là tạo bài cho chính hôm đó.
                            </p>
                        </div>
                        <div>
                            <label className={labelClass} htmlFor={`auto-lesson-reveal-${courseId}`}>
                                Giờ học viên thấy bài
                            </label>
                            <input
                                id={`auto-lesson-reveal-${courseId}`}
                                type="time"
                                value={settings.revealTime}
                                disabled={saving}
                                onChange={event => update({ revealTime: event.target.value })}
                                className={`${inputClass} mt-1 w-full`}
                            />
                        </div>
                        <div>
                            <label className={labelClass} htmlFor={`auto-lesson-start-${courseId}`}>
                                Ngày bắt đầu
                            </label>
                            <input
                                id={`auto-lesson-start-${courseId}`}
                                type="date"
                                value={settings.startDate}
                                disabled={saving}
                                onChange={event => update({ startDate: event.target.value })}
                                className={`${inputClass} mt-1 w-full`}
                            />
                        </div>
                        <div>
                            <label className={labelClass} htmlFor={`auto-lesson-title-${courseId}`}>
                                Mẫu tiêu đề
                            </label>
                            <input
                                id={`auto-lesson-title-${courseId}`}
                                type="text"
                                value={settings.titleTemplate}
                                disabled={saving}
                                maxLength={120}
                                onChange={event => update({ titleTemplate: event.target.value })}
                                className={`${inputClass} mt-1 w-full`}
                            />
                            <p className="mt-1 text-[12.5px] leading-4 text-gray-400">
                                {'{dd/MM}'} ngày/tháng, {'{yyyy}'} năm. Sửa tiêu đề từng bài sau thoải mái.
                            </p>
                        </div>
                    </div>
                    <div className="mt-3 flex flex-wrap items-end gap-3">
                        <div>
                            <span className={labelClass}>Lịch kết thúc theo</span>
                            <div
                                role="radiogroup"
                                aria-label="Cách kết thúc lịch tự tạo bài"
                                className="mt-1 flex gap-0.5 rounded-full border border-gray-200 bg-gray-100 p-0.5"
                            >
                                {([
                                    { value: 'count', label: 'Tổng số buổi' },
                                    { value: 'date', label: 'Ngày kết thúc' },
                                ] as { value: AutoLessonEndMode; label: string }[]).map(option => (
                                    <button
                                        key={option.value}
                                        type="button"
                                        role="radio"
                                        aria-checked={settings.endMode === option.value}
                                        disabled={saving}
                                        onClick={() => update({ endMode: option.value })}
                                        className={`min-h-9 rounded-full px-3.5 text-sm transition-colors disabled:opacity-60 ${settings.endMode === option.value
                                            ? 'bg-indigo-600 font-bold text-white shadow-sm'
                                            : 'font-medium text-gray-500 hover:text-gray-800'
                                            }`}
                                    >
                                        {option.label}
                                    </button>
                                ))}
                            </div>
                        </div>
                        {settings.endMode === 'count' ? (
                            <div>
                                <label className={labelClass} htmlFor={`auto-lesson-total-${courseId}`}>
                                    Tổng số buổi tự tạo
                                </label>
                                <input
                                    id={`auto-lesson-total-${courseId}`}
                                    type="number"
                                    min={1}
                                    max={1000}
                                    value={settings.totalSessions ?? ''}
                                    disabled={saving}
                                    onChange={event => update({
                                        totalSessions: event.target.value
                                            ? Number(event.target.value)
                                            : null,
                                    })}
                                    className={`${inputClass} mt-1 w-28`}
                                />
                            </div>
                        ) : (
                            <div>
                                <label className={labelClass} htmlFor={`auto-lesson-end-${courseId}`}>
                                    Ngày kết thúc
                                </label>
                                <input
                                    id={`auto-lesson-end-${courseId}`}
                                    type="date"
                                    value={settings.endDate ?? ''}
                                    disabled={saving}
                                    onChange={event => update({
                                        endDate: event.target.value || null,
                                    })}
                                    className={`${inputClass} mt-1`}
                                />
                            </div>
                        )}
                        <div>
                            <span className={labelClass}>Ngày học trong tuần</span>
                            <div className="mt-1 flex gap-1">
                                {WEEKDAY_LABELS.map((label, day) => (
                                    <button
                                        key={label}
                                        type="button"
                                        aria-pressed={settings.weekdays.includes(day)}
                                        disabled={saving}
                                        onClick={() => toggleWeekday(day)}
                                        className={`min-h-9 min-w-9 rounded-full px-2 text-sm transition-colors disabled:opacity-60 ${settings.weekdays.includes(day)
                                            ? 'bg-indigo-600 font-bold text-white'
                                            : 'bg-gray-100 font-medium text-gray-500 hover:text-gray-800'
                                            }`}
                                    >
                                        {label}
                                    </button>
                                ))}
                            </div>
                        </div>
                    </div>
                    <label className="mt-3 flex cursor-pointer items-start gap-2">
                        <input
                            type="checkbox"
                            checked={settings.requireAssignment}
                            disabled={saving}
                            onChange={event => update({ requireAssignment: event.target.checked })}
                            className="mt-0.5 h-4 w-4 shrink-0 accent-indigo-600 disabled:opacity-60"
                        />
                        <span className="text-sm leading-5 text-gray-700">
                            <span className="font-semibold">Bài tập bắt buộc</span>
                            <span className="text-gray-500">
                                {' '}— học viên phải hoàn thành bài tập mới chuyển được bài mới.
                                Mặc định tắt, chỉ áp dụng cho bài tạo từ lần tiếp theo.
                            </span>
                        </span>
                    </label>
                    <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                        <p className="text-sm leading-5 text-gray-500">
                            {statusLine(settings, status)}
                        </p>
                        <div className="flex items-center gap-2">
                            {settings.enabled && (
                                <button
                                    type="button"
                                    disabled={saving}
                                    onClick={handlePauseToggle}
                                    className="min-h-9 rounded-full border border-gray-200 bg-gray-50 px-4 text-sm font-semibold text-gray-700 transition-colors hover:bg-gray-100 disabled:opacity-60"
                                >
                                    {settings.paused ? 'Chạy lại lịch' : 'Tạm dừng lịch'}
                                </button>
                            )}
                            {savedTick && (
                                <span className="text-sm font-semibold text-green-600">Đã lưu</span>
                            )}
                            <button
                                type="button"
                                disabled={saving}
                                onClick={async () => {
                                    if (await persist(settings)) setExpanded(false)
                                }}
                                className="min-h-9 rounded-full bg-indigo-600 px-4 text-sm font-bold text-white transition-colors hover:bg-indigo-700 disabled:opacity-50"
                            >
                                Lưu cài đặt
                            </button>
                        </div>
                    </div>
                </>
            )}
            {error && <p className="mt-1 text-sm font-bold text-red-500">{error}</p>}
        </section>
    )
}
