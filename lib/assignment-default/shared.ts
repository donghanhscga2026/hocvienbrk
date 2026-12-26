/**
 * Nội dung bài tập mặc định xuyên suốt khóa học: giảng viên viết nội dung
 * giao bài một lần ở tầng khóa, học viên thấy nội dung đó phía trên form
 * nộp bài ở mọi bài học. Bài nào khác thì giảng viên chỉnh riêng cho bài
 * đó, hoặc tắt giao bài tập. Phạm vi khóa chặt giống tính năng up ảnh nộp
 * bài: chỉ khóa của chủ sở hữu trong env ASSIGNMENT_IMAGES_OWNER_EMAIL và
 * học viên chỉ thấy trên giautoandien.io.vn.
 *
 * File này chứa logic thuần dùng chung cho máy chủ, giao diện và test.
 */

export const ASSIGNMENT_DEFAULT_MAX_LENGTH = 5000

/** Cách một bài học lấy nội dung bài tập. */
export type LessonAssignmentMode = 'inherit' | 'custom' | 'none'

export interface CourseAssignmentDefault {
    enabled: boolean
    content: string
}

export interface LessonAssignmentDefault {
    mode: LessonAssignmentMode
    content: string
}

export function isLessonAssignmentMode(value: unknown): value is LessonAssignmentMode {
    return value === 'inherit' || value === 'custom' || value === 'none'
}

/** Chuẩn hóa nội dung: cắt khoảng trắng hai đầu, rỗng thì coi như không có. */
export function normalizeAssignmentContent(raw: unknown): string | null {
    if (typeof raw !== 'string') return null
    const content = raw.trim()
    return content ? content : null
}

/**
 * Kiểm tra nội dung giảng viên nhập trước khi lưu. Nội dung là văn bản
 * thuần, hiển thị giữ nguyên dấu xuống dòng, không bao giờ chèn HTML thô.
 */
export function validateAssignmentContent(
    raw: unknown,
): { ok: true; content: string } | { ok: false; error: string } {
    if (typeof raw !== 'string') {
        return { ok: false, error: 'Nội dung bài tập không hợp lệ.' }
    }
    const content = raw.trim()
    if (content.length > ASSIGNMENT_DEFAULT_MAX_LENGTH) {
        return {
            ok: false,
            error: `Nội dung bài tập tối đa ${ASSIGNMENT_DEFAULT_MAX_LENGTH} ký tự.`,
        }
    }
    return { ok: true, content }
}

/** Đọc cài đặt tầng khóa đã lưu trong SystemConfig; dữ liệu hỏng coi như tắt. */
export function parseCourseAssignmentDefault(value: unknown): CourseAssignmentDefault {
    if (!value || typeof value !== 'object') return { enabled: false, content: '' }
    const record = value as Record<string, unknown>
    return {
        enabled: record.enabled === true,
        content: typeof record.content === 'string' ? record.content : '',
    }
}

/**
 * Đọc cài đặt tầng bài đã lưu trong SystemConfig. Không có bản ghi hoặc dữ
 * liệu hỏng thì coi như theo mặc định của khóa.
 */
export function parseLessonAssignmentDefault(value: unknown): LessonAssignmentDefault {
    if (!value || typeof value !== 'object') return { mode: 'inherit', content: '' }
    const record = value as Record<string, unknown>
    if (!isLessonAssignmentMode(record.mode)) return { mode: 'inherit', content: '' }
    return {
        mode: record.mode,
        content: typeof record.content === 'string' ? record.content : '',
    }
}

/**
 * Nội dung bài tập hiệu lực của một bài học, chưa xét chủ sở hữu/tên miền.
 * Bài chỉnh riêng thắng mặc định của khóa; bài tắt giao bài tập hoặc nội
 * dung rỗng thì học viên không thấy khối bài tập.
 */
export function resolveEffectiveAssignmentContent(
    course: CourseAssignmentDefault,
    lesson: LessonAssignmentDefault,
): string | null {
    if (lesson.mode === 'none') return null
    if (lesson.mode === 'custom') return normalizeAssignmentContent(lesson.content)
    if (!course.enabled) return null
    return normalizeAssignmentContent(course.content)
}

/**
 * Đếm số bài đang theo mặc định của khóa, dựa trên danh sách chế độ ghi đè
 * của các bài đã đặt riêng/tắt. Bài không có ghi đè là đang theo mặc định.
 */
export function countLessonsApplyingDefault(
    totalLessons: number,
    overrideModes: LessonAssignmentMode[],
): number {
    const overridden = overrideModes.filter(mode => mode !== 'inherit').length
    return Math.max(0, totalLessons - overridden)
}
