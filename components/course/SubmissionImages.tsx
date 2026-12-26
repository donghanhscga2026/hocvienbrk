'use client'

import { Lock } from 'lucide-react'
import type { AssignmentImage } from '@/lib/assignment-images/shared'

/**
 * Lưới ảnh minh chứng trong bài nộp — dùng ở nhật ký khóa học và hồ sơ học
 * viên. Ảnh lấy qua /api/assignment-images/view (máy chủ kiểm tra quyền rồi
 * mới cấp link xem có hạn), bấm vào ảnh mở bản đầy đủ ở tab mới. Ảnh riêng
 * tư có nhãn để giảng viên phân biệt.
 */
export default function SubmissionImages({ images }: { images: AssignmentImage[] }) {
    if (images.length === 0) return null
    return (
        <div className="flex flex-wrap gap-2">
            {images.map(image => {
                const src = `/api/assignment-images/view?key=${encodeURIComponent(image.key)}`
                return (
                    <a
                        key={image.key}
                        href={src}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="relative block h-20 w-20 shrink-0 overflow-hidden rounded-lg border border-gray-200 bg-gray-50"
                        title={image.visibility === 'private' ? 'Ảnh riêng tư — bấm để xem đầy đủ' : 'Bấm để xem ảnh đầy đủ'}
                    >
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={src} alt="Ảnh minh chứng bài nộp" className="h-full w-full object-cover" loading="lazy" />
                        {image.visibility === 'private' && (
                            <span className="absolute bottom-1 left-1 flex items-center gap-0.5 rounded bg-black/70 px-1.5 py-0.5 text-[9px] font-bold text-white">
                                <Lock className="h-2.5 w-2.5" /> Riêng tư
                            </span>
                        )}
                    </a>
                )
            })}
        </div>
    )
}
