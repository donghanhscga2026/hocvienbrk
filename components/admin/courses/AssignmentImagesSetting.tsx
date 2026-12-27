'use client'

import { useEffect, useState } from 'react'
import { ImagePlus, Loader2 } from 'lucide-react'
import type { AssignmentImageMode } from '@/lib/assignment-images/shared'

/**
 * Cài đặt mục up ảnh nộp bài. Chỉ hiện với khóa của chủ sở hữu được bật tính
 * năng; khóa của giảng viên khác không thấy mục này. Thay đổi lưu ngay khi
 * chọn qua /api/assignment-images/settings, không phụ thuộc nút lưu của
 * form khóa/bài học.
 */

const MODE_OPTIONS: { value: AssignmentImageMode; label: string; shortLabel: string; hint: string }[] = [
    { value: 'off', label: 'Tắt', shortLabel: 'Tắt', hint: 'Học viên không thấy mục up ảnh' },
    { value: 'optional', label: 'Có mục up ảnh, không bắt buộc', shortLabel: 'Không bắt buộc', hint: 'Học viên nộp kèm ảnh nếu muốn' },
    { value: 'required', label: 'Bắt buộc nộp ảnh', shortLabel: 'Bắt buộc', hint: 'Phải có ít nhất 1 ảnh mới nộp được bài' },
]

function ModeLabel(mode: AssignmentImageMode): string {
    return MODE_OPTIONS.find(option => option.value === mode)?.label || mode
}

function ModeHint(mode: AssignmentImageMode): string {
    return MODE_OPTIONS.find(option => option.value === mode)?.hint || ''
}

async function fetchSetting(query: string): Promise<any | null> {
    try {
        const response = await fetch(`/api/assignment-images/settings?${query}`)
        if (!response.ok) return null
        return await response.json()
    } catch {
        return null
    }
}

async function saveSetting(body: Record<string, unknown>): Promise<{ ok: boolean; error?: string }> {
    try {
        const response = await fetch('/api/assignment-images/settings', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
        })
        const data = await response.json().catch(() => null)
        if (!response.ok) return { ok: false, error: data?.error }
        return { ok: true }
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

export function AssignmentImagesCourseSetting({
    courseId,
    initial,
    onSaved,
}: {
    courseId: number
    // Dữ liệu lấy sẵn một lần cùng khung dòng thời gian: có initial thì
    // không tự tải nữa, bấm mở mục là hiện ngay.
    initial?: { mode: AssignmentImageMode; storageConfigured: boolean }
    onSaved?: (mode: AssignmentImageMode) => void
}) {
    const [loading, setLoading] = useState(!initial)
    const [visible, setVisible] = useState(Boolean(initial))
    const [storageConfigured, setStorageConfigured] = useState(
        initial?.storageConfigured ?? false,
    )
    const [mode, setMode] = useState<AssignmentImageMode>(initial?.mode ?? 'off')
    const [saving, setSaving] = useState(false)
    const [error, setError] = useState('')

    useEffect(() => {
        if (initial) return
        let cancelled = false
        fetchSetting(`courseId=${courseId}`).then(setting => {
            if (cancelled) return
            if (setting) {
                setVisible(!!setting.visible)
                setStorageConfigured(!!setting.storageConfigured)
                if (setting.mode) setMode(setting.mode)
            }
            setLoading(false)
        })
        return () => { cancelled = true }
    }, [courseId])

    if (loading || !visible) return null

    const handleChange = async (next: AssignmentImageMode) => {
        const previous = mode
        setMode(next)
        setSaving(true)
        setError('')
        const res = await saveSetting({ courseId, mode: next })
        setSaving(false)
        if (!res.ok) {
            setMode(previous)
            setError(res.error || 'Không lưu được cài đặt, vui lòng thử lại.')
        } else {
            onSaved?.(next)
        }
    }

    return (
        <section className="rounded-2xl border border-brk-outline bg-white px-4 py-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="flex items-center gap-2 text-base font-bold text-gray-900">
                    <ImagePlus className="h-5 w-5 text-indigo-500" /> Ảnh minh chứng khi nộp bài
                    {saving && <Loader2 className="h-4 w-4 animate-spin text-gray-400" />}
                </h2>
                <SegmentedControl
                    options={MODE_OPTIONS.map(option => ({ value: option.value, label: option.shortLabel }))}
                    value={mode}
                    disabled={saving}
                    onChange={handleChange}
                    ariaLabel="Cài đặt ảnh minh chứng cho cả khóa"
                />
            </div>
            <p className="mt-1.5 text-sm leading-5 text-gray-500">
                {ModeHint(mode)}. Từng bài đặt riêng trong hộp sửa bài, cài đặt của bài thắng cài đặt của khóa.
                Học viên chỉ thấy mục up ảnh khi học trên giautoandien.io.vn, mỗi bài nộp tối đa 5 ảnh, ảnh không tính điểm.
            </p>
            {!storageConfigured && (
                <p className="mt-1 text-sm font-semibold text-red-500">
                    Chưa cấu hình kho lưu trữ ảnh nên học viên chưa thấy mục up ảnh.
                    Cài đặt vẫn lưu được và sẽ có hiệu lực khi kho được cấu hình.{' '}
                    <a href="/tools/assignment-storage" className="underline">
                        Cấu hình kho ảnh của bạn
                    </a>
                </p>
            )}
            {error && <p className="mt-1 text-sm font-bold text-red-500">{error}</p>}
        </section>
    )
}

export function AssignmentImagesLessonSetting({ lessonId }: { lessonId: string }) {
    const [loading, setLoading] = useState(true)
    const [visible, setVisible] = useState(false)
    const [storageConfigured, setStorageConfigured] = useState(false)
    const [lessonMode, setLessonMode] = useState<AssignmentImageMode | null>(null)
    const [courseMode, setCourseMode] = useState<AssignmentImageMode>('off')
    const [saving, setSaving] = useState(false)
    const [error, setError] = useState('')

    useEffect(() => {
        let cancelled = false
        fetchSetting(`lessonId=${encodeURIComponent(lessonId)}`).then(setting => {
            if (cancelled) return
            if (setting) {
                setVisible(!!setting.visible)
                setStorageConfigured(!!setting.storageConfigured)
                setLessonMode(setting.lessonMode ?? null)
                if (setting.courseMode) setCourseMode(setting.courseMode)
            }
            setLoading(false)
        })
        return () => { cancelled = true }
    }, [lessonId])

    if (loading || !visible) return null

    const handleChange = async (value: string) => {
        const next = value === 'inherit' ? null : (value as AssignmentImageMode)
        const previous = lessonMode
        setLessonMode(next)
        setSaving(true)
        setError('')
        const res = await saveSetting({ lessonId, mode: next })
        setSaving(false)
        if (!res.ok) {
            setLessonMode(previous)
            setError(res.error || 'Không lưu được cài đặt, vui lòng thử lại.')
        }
    }

    const effectiveMode = lessonMode ?? courseMode

    return (
        <div className="rounded-2xl border border-indigo-200 bg-indigo-50 px-4 py-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="flex items-center gap-2 text-sm font-black text-indigo-700">
                    <ImagePlus className="h-4 w-4" /> Ảnh minh chứng khi nộp bài
                    {saving && <Loader2 className="h-3.5 w-3.5 animate-spin text-indigo-400" />}
                </label>
                <SegmentedControl
                    options={[
                        { value: 'inherit', label: 'Theo khóa học' },
                        ...MODE_OPTIONS.map(option => ({ value: option.value as string, label: option.shortLabel })),
                    ]}
                    value={lessonMode ?? 'inherit'}
                    disabled={saving}
                    onChange={handleChange}
                    ariaLabel="Cài đặt ảnh minh chứng cho bài học này"
                />
            </div>
            <p className="mt-1.5 text-[12.5px] leading-4 text-indigo-500">
                {lessonMode == null
                    ? `Đang theo khóa học: ${ModeLabel(courseMode).toLowerCase()}. `
                    : `${ModeHint(effectiveMode)}. `}
                Thay đổi lưu ngay khi chọn. Học viên chỉ thấy mục up ảnh trên giautoandien.io.vn.
            </p>
            {!storageConfigured && (
                <p className="mt-1 text-[12.5px] font-semibold text-red-500">
                    Chưa cấu hình kho lưu trữ ảnh nên học viên chưa thấy mục up ảnh.
                </p>
            )}
            {error && <p className="mt-1 text-[12.5px] font-bold text-red-500">{error}</p>}
        </div>
    )
}
