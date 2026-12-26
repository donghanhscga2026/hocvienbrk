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

const MODE_OPTIONS: { value: AssignmentImageMode; label: string; hint: string }[] = [
    { value: 'off', label: 'Tắt', hint: 'Học viên không thấy mục up ảnh' },
    { value: 'optional', label: 'Có mục up ảnh, không bắt buộc', hint: 'Học viên nộp kèm ảnh nếu muốn' },
    { value: 'required', label: 'Bắt buộc nộp ảnh', hint: 'Phải có ít nhất 1 ảnh mới nộp được bài' },
]

function ModeLabel(mode: AssignmentImageMode): string {
    return MODE_OPTIONS.find(option => option.value === mode)?.label || mode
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

function StorageNote({ storageConfigured }: { storageConfigured: boolean }) {
    if (!storageConfigured) {
        return (
            <p className="text-xs font-semibold text-red-500">
                Chưa cấu hình kho lưu trữ ảnh nên học viên chưa thấy mục up ảnh.
                Cài đặt vẫn lưu được và sẽ có hiệu lực khi kho được cấu hình.
            </p>
        )
    }
    return (
        <p className="text-xs text-gray-500">
            Học viên chỉ thấy mục up ảnh khi học trên giautoandien.io.vn.
            Mỗi bài nộp tối đa 5 ảnh, ảnh không tính điểm.
        </p>
    )
}

export function AssignmentImagesCourseSetting({ courseId }: { courseId: number }) {
    const [loading, setLoading] = useState(true)
    const [visible, setVisible] = useState(false)
    const [storageConfigured, setStorageConfigured] = useState(false)
    const [mode, setMode] = useState<AssignmentImageMode>('off')
    const [saving, setSaving] = useState(false)
    const [error, setError] = useState('')

    useEffect(() => {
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
        }
    }

    return (
        <section className="rounded-2xl border border-brk-outline bg-white p-5">
            <h2 className="flex items-center gap-2 text-base font-bold text-gray-900">
                <ImagePlus className="h-5 w-5 text-indigo-500" /> Ảnh minh chứng khi nộp bài
                {saving && <Loader2 className="h-4 w-4 animate-spin text-gray-400" />}
            </h2>
            <p className="mt-1 text-sm text-gray-500">
                Cài đặt chung cho cả khóa. Từng bài học có thể đặt riêng trong hộp sửa bài,
                cài đặt của bài thắng cài đặt của khóa.
            </p>
            <div className="mt-3 flex flex-col gap-2">
                {MODE_OPTIONS.map(option => (
                    <label
                        key={option.value}
                        className={`flex cursor-pointer items-start gap-3 rounded-xl border px-4 py-3 ${mode === option.value ? 'border-indigo-300 bg-indigo-50' : 'border-gray-200 hover:bg-gray-50'}`}
                    >
                        <input
                            type="radio"
                            name={`assignment-images-course-${courseId}`}
                            checked={mode === option.value}
                            onChange={() => handleChange(option.value)}
                            disabled={saving}
                            className="mt-0.5 h-4 w-4 accent-indigo-600"
                        />
                        <span>
                            <span className="block text-sm font-bold text-gray-800">{option.label}</span>
                            <span className="block text-xs text-gray-500">{option.hint}</span>
                        </span>
                    </label>
                ))}
            </div>
            <div className="mt-3">
                <StorageNote storageConfigured={storageConfigured} />
                {error && <p className="mt-1 text-xs font-bold text-red-500">{error}</p>}
            </div>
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

    return (
        <div className="space-y-1.5 rounded-2xl border border-indigo-200 bg-indigo-50 px-4 py-3">
            <label className="flex items-center gap-2 text-sm font-black text-indigo-700">
                <ImagePlus className="h-4 w-4" /> Ảnh minh chứng khi nộp bài
                {saving && <Loader2 className="h-3.5 w-3.5 animate-spin text-indigo-400" />}
            </label>
            <select
                value={lessonMode ?? 'inherit'}
                onChange={e => handleChange(e.target.value)}
                disabled={saving}
                className="w-full rounded-xl border border-indigo-200 bg-white px-3 py-2.5 text-sm font-bold text-gray-800 outline-none"
                aria-label="Cài đặt ảnh minh chứng cho bài học này"
            >
                <option value="inherit">Theo khóa học (đang là: {ModeLabel(courseMode)})</option>
                <option value="off">Tắt</option>
                <option value="optional">Có mục up ảnh, không bắt buộc</option>
                <option value="required">Bắt buộc nộp ảnh</option>
            </select>
            <p className="text-[11px] text-indigo-500">
                Thay đổi lưu ngay khi chọn. Học viên chỉ thấy mục up ảnh trên giautoandien.io.vn.
            </p>
            {!storageConfigured && (
                <p className="text-[11px] font-semibold text-red-500">
                    Chưa cấu hình kho lưu trữ ảnh nên học viên chưa thấy mục up ảnh.
                </p>
            )}
            {error && <p className="text-[11px] font-bold text-red-500">{error}</p>}
        </div>
    )
}
