/**
 * Kho ảnh công khai chung toàn web (ảnh bìa khóa học, avatar, ảnh bài
 * giảng, ảnh bình luận) trên Backblaze B2 riêng tư, web đứng ra phát ảnh
 * qua /api/media/<key>. Logic thuần, không đọc env, để test được.
 *
 * Ảnh nộp bài không đi qua đây (kho riêng từng giảng viên), ảnh chứng từ
 * thanh toán cũng không (riêng tư tài chính, giữ kho hiện tại).
 */

/** Thư mục cũ trong Supabase Storage -> thư mục trong kho chung. */
export const PUBLIC_MEDIA_SUBDIR_PREFIX: Record<string, string> = {
    courses: 'course-covers',
    avatars: 'avatars',
    lessons: 'lessons',
    comments: 'comments',
}

export const PUBLIC_MEDIA_PREFIXES = Object.values(PUBLIC_MEDIA_SUBDIR_PREFIX)

const FILENAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]*\.(jpg|jpeg|png|webp|gif)$/i

export function isPublicMediaSubDir(subDir: string): boolean {
    return Object.prototype.hasOwnProperty.call(PUBLIC_MEDIA_SUBDIR_PREFIX, subDir)
}

/** Khóa lưu trữ cho một ảnh công khai, hoặc null nếu loại ảnh không thuộc kho chung. */
export function buildPublicMediaKey(subDir: string, filename: string): string | null {
    const prefix = PUBLIC_MEDIA_SUBDIR_PREFIX[subDir]
    if (!prefix) return null
    if (!FILENAME_PATTERN.test(filename)) return null
    return `${prefix}/${filename}`
}

/**
 * Kiểm tra khóa lấy từ địa chỉ /api/media/... trước khi đọc kho: chỉ đúng
 * một thư mục công khai và một tên file ảnh, không đường dẫn lồng, không
 * "..", không ký tự lạ.
 */
export function parsePublicMediaKey(key: string): string | null {
    if (!key || key.includes('\\') || key.includes('..')) return null
    const parts = key.split('/')
    if (parts.length !== 2) return null
    const [prefix, filename] = parts
    if (!PUBLIC_MEDIA_PREFIXES.includes(prefix)) return null
    if (!FILENAME_PATTERN.test(filename)) return null
    return `${prefix}/${filename}`
}

/** Địa chỉ web lưu vào dữ liệu cho một khóa trong kho chung. */
export function publicMediaUrl(key: string): string {
    return `/api/media/${key}`
}

/** Lấy khóa từ địa chỉ ảnh đã lưu, chỉ khi đúng ảnh của kho chung. */
export function parsePublicMediaUrl(url: string | null | undefined): string | null {
    if (!url) return null
    const trimmed = url.trim()
    const marker = '/api/media/'
    let path = trimmed
    if (/^https?:\/\//i.test(trimmed)) {
        try {
            path = new URL(trimmed).pathname
        } catch {
            return null
        }
    }
    if (!path.startsWith(marker)) return null
    let key: string
    try {
        key = decodeURIComponent(path.slice(marker.length))
    } catch {
        return null
    }
    return parsePublicMediaKey(key)
}

export function contentTypeForPublicMediaKey(key: string): string {
    const ext = key.split('.').pop()?.toLowerCase()
    switch (ext) {
        case 'jpg':
        case 'jpeg':
            return 'image/jpeg'
        case 'png':
            return 'image/png'
        case 'webp':
            return 'image/webp'
        case 'gif':
            return 'image/gif'
        default:
            return 'application/octet-stream'
    }
}
