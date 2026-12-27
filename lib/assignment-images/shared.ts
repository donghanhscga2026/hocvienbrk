/**
 * Up ảnh nộp bài — logic thuần dùng chung cho client và server.
 *
 * Phạm vi đã chốt với Hương (26/12/2026): chỉ khóa học của chủ sở hữu cấu
 * hình trong env ASSIGNMENT_IMAGES_OWNER_EMAIL, học viên chỉ thấy mục up ảnh
 * trên giautoandien.io.vn. Ảnh lưu ở kho Backblaze B2 riêng tư bên ngoài,
 * web chỉ giữ khóa (key) của ảnh trong LessonProgress.assignment.images.
 */

export type AssignmentImageMode = 'off' | 'optional' | 'required'
export type AssignmentImageVisibility = 'class' | 'private'

export interface AssignmentImage {
    key: string
    visibility: AssignmentImageVisibility
    uploadedAt: string
    /** Dung lượng sau nén (byte), để ước tính dung lượng kho của giảng viên. */
    sizeBytes?: number
    /** Kho chứa ảnh: 'env' (chủ sở hữu) hoặc 'teacher:<id>'. */
    storageId?: string
}

export const ASSIGNMENT_IMAGE_MAX_COUNT = 5
export const ASSIGNMENT_IMAGE_MAX_BYTES = 2 * 1024 * 1024
export const ASSIGNMENT_IMAGE_HOSTS = ['giautoandien.io.vn', 'www.giautoandien.io.vn']
export const ASSIGNMENT_IMAGE_CONTENT_TYPES: Record<string, string> = {
    'image/webp': 'webp',
    'image/jpeg': 'jpg',
    'image/png': 'png',
}

export function isAssignmentImageMode(value: unknown): value is AssignmentImageMode {
    return value === 'off' || value === 'optional' || value === 'required'
}

/** Đọc mode từ giá trị SystemConfig ({ mode }) — giá trị lạ coi như chưa đặt. */
export function parseStoredMode(value: unknown): AssignmentImageMode | null {
    if (value != null && typeof value === 'object') {
        const mode = (value as { mode?: unknown }).mode
        if (isAssignmentImageMode(mode)) return mode
    }
    return null
}

/** Mode hiệu lực: bài học ghi đè khóa học, không đặt ở đâu thì tắt. */
export function resolveEffectiveMode(
    courseMode: AssignmentImageMode | null,
    lessonMode: AssignmentImageMode | null,
): AssignmentImageMode {
    return lessonMode ?? courseMode ?? 'off'
}

/** Danh sách email chủ sở hữu từ env, cách nhau bởi dấu phẩy. */
export function parseOwnerEmails(raw: string | null | undefined): string[] {
    if (!raw) return []
    return raw
        .split(',')
        .map(email => email.trim().toLowerCase())
        .filter(email => email.length > 0)
}

export function isOwnerTeacherEmail(
    teacherEmail: string | null | undefined,
    ownerEmails: string[],
): boolean {
    if (!teacherEmail || ownerEmails.length === 0) return false
    return ownerEmails.includes(teacherEmail.trim().toLowerCase())
}

export function isAssignmentImageHost(hostname: string | null | undefined): boolean {
    if (!hostname) return false
    const host = hostname.trim().toLowerCase().replace(/:\d+$/, '').replace(/\.$/, '')
    return ASSIGNMENT_IMAGE_HOSTS.includes(host)
}

const UUID_PATTERN = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'

/** Khóa ảnh: assignments/<courseId>/<lessonId>/<userId>/<uuid>.<ext> */
export function buildAssignmentImageKey(params: {
    courseId: number
    lessonId: string
    userId: number
    uuid: string
    extension: string
}): string {
    return `assignments/${params.courseId}/${params.lessonId}/${params.userId}/${params.uuid}.${params.extension}`
}

export interface ParsedAssignmentImageKey {
    courseId: number
    lessonId: string
    userId: number
}

export function parseAssignmentImageKey(key: unknown): ParsedAssignmentImageKey | null {
    if (typeof key !== 'string') return null
    const match = new RegExp(
        `^assignments/(\\d+)/([^/]+)/(\\d+)/${UUID_PATTERN}\\.(webp|jpg|png)$`,
    ).exec(key)
    if (!match) return null
    return {
        courseId: Number(match[1]),
        lessonId: match[2],
        userId: Number(match[3]),
    }
}

/** Khóa có thuộc đúng học viên/khóa/bài đang nộp hay không. */
export function isKeyForSubmission(
    key: unknown,
    expected: { courseId: number; lessonId: string; userId: number },
): boolean {
    const parsed = parseAssignmentImageKey(key)
    return (
        parsed != null &&
        parsed.courseId === expected.courseId &&
        parsed.lessonId === expected.lessonId &&
        parsed.userId === expected.userId
    )
}

/** Đọc danh sách ảnh đã lưu trong assignment JSON, bỏ qua phần tử không hợp lệ. */
export function parseStoredImages(assignment: unknown): AssignmentImage[] {
    if (assignment == null || typeof assignment !== 'object') return []
    const images = (assignment as { images?: unknown }).images
    if (!Array.isArray(images)) return []
    const result: AssignmentImage[] = []
    for (const item of images) {
        if (item == null || typeof item !== 'object') continue
        const { key, visibility, uploadedAt, sizeBytes, storageId } = item as Record<string, unknown>
        if (typeof key !== 'string' || parseAssignmentImageKey(key) == null) continue
        result.push({
            key,
            visibility: visibility === 'private' ? 'private' : 'class',
            uploadedAt: typeof uploadedAt === 'string' ? uploadedAt : '',
            ...(typeof sizeBytes === 'number' && Number.isFinite(sizeBytes) && sizeBytes > 0
                ? { sizeBytes: Math.floor(sizeBytes) }
                : {}),
            ...(typeof storageId === 'string' && /^(env|teacher:\d+)$/.test(storageId)
                ? { storageId }
                : {}),
        })
    }
    return result
}

export interface SubmittedImageInput {
    key: string
    visibility: AssignmentImageVisibility
    sizeBytes?: number
    storageId?: string
}

export type ValidateSubmittedImagesResult =
    | { ok: true; images: SubmittedImageInput[] }
    | { ok: false; message: string }

/**
 * Kiểm tra danh sách ảnh client gửi khi nộp bài. Server không tin client:
 * số lượng, khóa thuộc đúng người/khóa/bài, mức hiển thị hợp lệ và yêu cầu
 * bắt buộc có ảnh đều kiểm tra lại tại đây.
 */
export function validateSubmittedImages(params: {
    input: unknown
    mode: AssignmentImageMode
    courseId: number
    lessonId: string
    userId: number
}): ValidateSubmittedImagesResult {
    const { input, mode, courseId, lessonId, userId } = params
    if (input == null) {
        if (mode === 'required') {
            return { ok: false, message: 'Bài này bắt buộc nộp kèm ít nhất 1 ảnh minh chứng.' }
        }
        return { ok: true, images: [] }
    }
    if (!Array.isArray(input)) {
        return { ok: false, message: 'Danh sách ảnh nộp không hợp lệ.' }
    }
    if (input.length > ASSIGNMENT_IMAGE_MAX_COUNT) {
        return {
            ok: false,
            message: `Mỗi bài nộp tối đa ${ASSIGNMENT_IMAGE_MAX_COUNT} ảnh.`,
        }
    }
    const images: SubmittedImageInput[] = []
    const seen = new Set<string>()
    for (const item of input) {
        if (item == null || typeof item !== 'object') {
            return { ok: false, message: 'Danh sách ảnh nộp không hợp lệ.' }
        }
        const { key, visibility, sizeBytes, storageId } = item as Record<string, unknown>
        if (typeof key !== 'string' || !isKeyForSubmission(key, { courseId, lessonId, userId })) {
            return { ok: false, message: 'Ảnh nộp không thuộc bài học này.' }
        }
        if (visibility !== 'class' && visibility !== 'private') {
            return { ok: false, message: 'Mức hiển thị của ảnh không hợp lệ.' }
        }
        if (seen.has(key)) continue
        seen.add(key)
        images.push({
            key,
            visibility,
            ...(typeof sizeBytes === 'number' &&
            Number.isFinite(sizeBytes) &&
            sizeBytes > 0 &&
            sizeBytes <= ASSIGNMENT_IMAGE_MAX_BYTES
                ? { sizeBytes: Math.floor(sizeBytes) }
                : {}),
            ...(typeof storageId === 'string' && /^(env|teacher:\d+)$/.test(storageId)
                ? { storageId }
                : {}),
        })
    }
    if (mode === 'required' && images.length === 0) {
        return { ok: false, message: 'Bài này bắt buộc nộp kèm ít nhất 1 ảnh minh chứng.' }
    }
    return { ok: true, images }
}

/**
 * Gắn uploadedAt cho danh sách ảnh khi lưu: ảnh cũ giữ nguyên thời điểm up,
 * ảnh mới lấy thời điểm hiện tại do server cấp.
 */
export function stampSubmittedImages(
    images: SubmittedImageInput[],
    previous: AssignmentImage[],
    nowIso: string,
): AssignmentImage[] {
    const previousByKey = new Map(previous.map(image => [image.key, image]))
    return images.map(image => {
        const previous = previousByKey.get(image.key)
        const sizeBytes = previous?.sizeBytes ?? image.sizeBytes
        const storageId = previous?.storageId ?? image.storageId
        return {
            key: image.key,
            visibility: image.visibility,
            uploadedAt: previous?.uploadedAt || nowIso,
            ...(sizeBytes != null ? { sizeBytes } : {}),
            ...(storageId != null ? { storageId } : {}),
        }
    })
}

/** Khóa ảnh có trước đây nhưng lần nộp này đã gỡ — cần xóa file thật khỏi kho. */
export function removedImageKeys(
    previous: AssignmentImage[],
    next: SubmittedImageInput[],
): string[] {
    const nextKeys = new Set(next.map(image => image.key))
    return previous.map(image => image.key).filter(key => !nextKeys.has(key))
}

export interface ImageViewerContext {
    viewerId: number
    isAdmin: boolean
    isCourseTeacher: boolean
    isSubmitter: boolean
    hasActiveEnrollment: boolean
    onAssignmentImageHost: boolean
}

/**
 * Quyền xem một ảnh bài nộp:
 * - Riêng tư: chỉ học viên đã nộp, giảng viên phụ trách khóa, quản trị viên.
 * - Cả lớp: thêm bạn học đang học khóa (ghi danh còn hiệu lực) và chỉ khi
 *   truy cập qua giautoandien.io.vn. Người ngoài khóa không xem được.
 */
export function canViewAssignmentImage(
    visibility: AssignmentImageVisibility,
    viewer: ImageViewerContext,
): boolean {
    if (viewer.isAdmin || viewer.isCourseTeacher || viewer.isSubmitter) return true
    if (visibility === 'private') return false
    return viewer.hasActiveEnrollment && viewer.onAssignmentImageHost
}
