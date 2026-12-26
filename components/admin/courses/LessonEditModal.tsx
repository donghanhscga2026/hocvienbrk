'use client'

import { useState } from 'react'
import { Loader2, X, Save, Trash2, Upload } from 'lucide-react'
import { LessonPartsEditor } from './LessonPartsEditor'
import { AssignmentImagesLessonSetting } from './AssignmentImagesSetting'
import { parseLessonToParts, serializeLessonParts, type LessonPartDraft } from '@/lib/course/lesson-parts'

export function LessonEditModal({ lesson, onClose, onSave, onDelete, presentation = 'modal' }: {
    lesson: any,
    presentation?: 'modal' | 'drawer',
    onClose: () => void,
    onSave: (data: any) => Promise<void>,
    onDelete?: (id: string) => Promise<void>
}) {
    const [title, setTitle] = useState(lesson.title || '')
    const [order, setOrder] = useState(lesson.order || 0)
    const initialParts = parseLessonToParts(lesson)
    const [parts, setParts] = useState<LessonPartDraft[]>(initialParts.parts)
    const [extraDescription, setExtraDescription] = useState(initialParts.extraDescription)
    const [imageUrl, setImageUrl] = useState(lesson.imageUrl || '')
    const [uploadingImage, setUploadingImage] = useState(false)
    const [isDailyChallenge, setIsDailyChallenge] = useState(lesson.isDailyChallenge || false)
    const [saving, setSaving] = useState(false)
    const [deleting, setDeleting] = useState(false)
    const [error, setError] = useState('')

    const handleImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0]
        e.target.value = ''
        if (!file) return

        setUploadingImage(true)
        try {
            const formData = new FormData()
            formData.append('file', file)
            const res = await fetch('/api/upload/lesson', { method: 'POST', body: formData })
            const data = await res.json()
            if (data.url) {
                setImageUrl(data.url)
            }
        } finally {
            setUploadingImage(false)
        }
    }

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault()

        const result = serializeLessonParts(parts, extraDescription)
        if (!result.ok) {
            setError(result.error)
            return
        }
        setError('')

        setSaving(true)
        try {
        await onSave({ id: lesson.id, title, videoUrl: result.videoUrl, order, type: result.type, content: result.content, imageUrl: imageUrl || null, isDailyChallenge })
        onClose()
        } catch (error) { setError(error instanceof Error ? error.message : 'Không lưu được bài học. Hãy thử lại.') }
        finally { setSaving(false) }
    }

    const handleDelete = async () => {
        if (!onDelete) return
        // Xác nhận xóa (kèm cảnh báo số bài đã nộp) nằm ở handleDeleteLesson
        // phía trang quản trị, tránh hỏi hai lần.
        setDeleting(true)
        await onDelete(lesson.id)
        setDeleting(false)
        onClose()
    }

    return (
        <div className={`fixed inset-0 z-[150] flex bg-black/35 ${presentation === 'drawer' ? 'justify-end' : 'items-center justify-center p-4'}`} onClick={onClose}>
            <div role="dialog" aria-modal="true" aria-label="Sửa bài giảng" className={`flex w-full flex-col overflow-hidden bg-white shadow-2xl ${presentation === 'drawer' ? 'h-full max-w-[520px]' : 'max-h-[90vh] max-w-md rounded-2xl'}`} onClick={e => e.stopPropagation()}>
                <div className="flex shrink-0 items-center justify-between border-b border-brk-outline bg-brk-background p-5 text-brk-primary">
                    <h3 className="font-black text-sm uppercase tracking-widest">Sửa bài học #{lesson.order}</h3>
                    <button aria-label="Đóng bài giảng" onClick={onClose} className="p-2 hover:bg-white/10 rounded-full"><X className="w-5 h-5 text-brk-primary" /></button>
                </div>
                <form onSubmit={handleSubmit} className="p-6 space-y-5 overflow-y-auto">
                    <div className="space-y-1.5">
                        <label className="text-[10px] font-black uppercase text-gray-400 ml-1">Tiêu đề bài học</label>
                        <input type="text" value={title} onChange={(e) => setTitle(e.target.value)} className="w-full bg-gray-50 border border-gray-100 rounded-2xl px-4 py-3 text-sm font-bold outline-none" required />
                    </div>

                    <LessonPartsEditor
                        parts={parts}
                        onChange={setParts}
                        extraDescription={extraDescription}
                        onExtraDescriptionChange={setExtraDescription}
                    />

                    <div className="space-y-1.5">
                        <label className="text-[10px] font-black uppercase text-gray-400 ml-1">Hình ảnh đính kèm</label>
                        <div className="flex flex-wrap gap-2">
                            <input
                                type="text"
                                value={imageUrl}
                                onChange={(e) => setImageUrl(e.target.value)}
                                className="min-w-0 flex-1 basis-48 bg-gray-50 border border-gray-100 rounded-2xl px-4 py-3 text-sm font-bold outline-none"
                                placeholder="https://... hoặc /uploads/lessons/..."
                            />
                            <label className="flex items-center gap-2 px-4 py-3 bg-blue-50 text-blue-600 rounded-2xl cursor-pointer hover:bg-blue-100 transition-all text-sm font-bold whitespace-nowrap">
                                <Upload className="w-4 h-4" />
                                {uploadingImage ? 'Đang tải...' : 'Upload'}
                                <input
                                    type="file"
                                    accept="image/jpeg,image/png,image/webp,image/gif"
                                    onChange={handleImageUpload}
                                    className="hidden"
                                    disabled={uploadingImage}
                                />
                            </label>
                        </div>
                        {imageUrl && (
                            <div className="mt-2 bg-gray-50 rounded-2xl p-4 flex flex-col items-center gap-2">
                                <img src={imageUrl} alt="Preview" className="max-w-full max-h-64 object-contain rounded-xl" />
                                <button type="button" onClick={() => setImageUrl('')} className="text-[11px] font-bold text-red-500 hover:text-red-600">Xóa ảnh</button>
                            </div>
                        )}
                    </div>

                    <div className="space-y-1.5">
                        <label className="text-[10px] font-black uppercase text-gray-400 ml-1">Thứ tự hiển thị</label>
                        <input type="number" value={order} onChange={(e) => setOrder(parseInt(e.target.value))} className="w-full bg-gray-50 border border-gray-100 rounded-2xl px-4 py-3 text-sm font-bold outline-none" required />
                    </div>
                    <label className="flex items-center gap-3 cursor-pointer bg-orange-50 rounded-2xl px-4 py-3 border border-orange-200">
                        <input type="checkbox" checked={isDailyChallenge} onChange={(e) => setIsDailyChallenge(e.target.checked)} className="w-5 h-5 rounded accent-orange-500" />
                        <div>
                            <span className="text-sm font-black text-orange-700">📝 Bài tập bắt buộc</span>
                            <p className="text-[10px] text-orange-500/70">Thành viên phải ghi nhận (làm bài tập) trước khi chuyển sang bài khác</p>
                        </div>
                    </label>

                    <AssignmentImagesLessonSetting lessonId={lesson.id} />

                    {error && <p className="text-xs text-red-500 font-bold">{error}</p>}

                    <div className="flex gap-2">
                        {onDelete && (
                            <button type="button" onClick={handleDelete} disabled={deleting || saving} className="flex-1 bg-red-50 text-red-600 py-4 rounded-2xl font-black uppercase tracking-widest flex items-center justify-center gap-2 hover:bg-red-100 transition-all">
                                {deleting ? <Loader2 className="w-5 h-5 animate-spin" /> : <Trash2 className="w-5 h-5" />}
                                Xóa
                            </button>
                        )}
                        <button type="submit" disabled={saving || deleting} className="flex-[2] bg-black text-yellow-400 py-4 rounded-2xl font-black uppercase tracking-widest flex items-center justify-center gap-2">
                            {saving ? <Loader2 className="w-5 h-5 animate-spin" /> : <Save className="w-5 h-5" />}
                            Cập nhật
                        </button>
                    </div>
                </form>
            </div>
        </div>
    )
}
