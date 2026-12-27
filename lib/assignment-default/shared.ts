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
    /**
     * Bài đang giữ nội dung mặc định cũ do giảng viên chọn "từ buổi sau
     * mới đổi" khi sửa nội dung chung. Khác bài chỉnh riêng bằng tay: lần
     * lưu sau chọn "đổi luôn cả buổi hôm nay" thì bài này quay về theo
     * mặc định và nhận nội dung mới.
     */
    frozenFromDefault: boolean
}

/**
 * Phạm vi áp dụng khi sửa nội dung mặc định của khóa: 'future' giữ nội
 * dung cũ cho các buổi đã tạo, chỉ buổi tạo sau mới dùng nội dung mới;
 * 'now' đổi luôn mọi buổi đang theo mặc định kể cả buổi hôm nay.
 */
export type AssignmentDefaultSaveScope = 'future' | 'now'

export function isAssignmentDefaultSaveScope(
    value: unknown,
): value is AssignmentDefaultSaveScope {
    return value === 'future' || value === 'now'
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
    if (!value || typeof value !== 'object') {
        return { mode: 'inherit', content: '', frozenFromDefault: false }
    }
    const record = value as Record<string, unknown>
    if (!isLessonAssignmentMode(record.mode)) {
        return { mode: 'inherit', content: '', frozenFromDefault: false }
    }
    return {
        mode: record.mode,
        content: typeof record.content === 'string' ? record.content : '',
        frozenFromDefault: record.mode === 'custom' && record.frozenFromDefault === true,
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

/** Nội dung mặc định có thật sự đổi không, bỏ qua khoảng trắng hai đầu. */
export function assignmentDefaultContentChanged(
    oldContent: string,
    newContent: string,
): boolean {
    return normalizeAssignmentContent(oldContent) !== normalizeAssignmentContent(newContent)
}

/**
 * Có cần hỏi phạm vi áp dụng khi lưu không: chỉ khi nội dung thật sự đổi
 * và đã có nội dung cũ học viên đang thấy. Lần soạn đầu tiên lưu thẳng.
 */
export function shouldAskAssignmentDefaultSaveScope(
    oldContent: string,
    newContent: string,
): boolean {
    return (
        normalizeAssignmentContent(oldContent) != null &&
        assignmentDefaultContentChanged(oldContent, newContent)
    )
}

export interface LessonAssignmentFreezeState {
    id: string
    mode: LessonAssignmentMode
    frozenFromDefault: boolean
}

/**
 * Kế hoạch đóng băng/mở đóng băng khi lưu nội dung mặc định mới.
 *
 * 'future': các buổi đã tạo đang theo mặc định được đóng băng thành nội
 * dung riêng mang nội dung cũ, để buổi hôm nay không đổi giữa chừng. Buổi
 * tự tạo chưa tới giờ hiện bài (hiddenLessonIds) không đóng băng vì học
 * viên chưa thấy, buổi đó nhận nội dung mới. Bài chỉnh riêng/tắt bằng tay
 * và bài đã đóng băng từ lần trước giữ nguyên.
 *
 * 'now': các buổi đang đóng băng quay về theo mặc định để nhận nội dung
 * mới cùng mọi buổi theo mặc định khác; bài chỉnh riêng bằng tay giữ
 * nguyên.
 *
 * Nội dung cũ chưa bật hoặc rỗng thì học viên chưa thấy gì để giữ, không
 * đóng băng (đóng băng thành nội dung riêng sẽ làm nội dung tự hiện dù
 * khóa đang tắt).
 */
export function planAssignmentDefaultSave(params: {
    scope: AssignmentDefaultSaveScope
    oldCourse: CourseAssignmentDefault
    newContent: string
    lessons: LessonAssignmentFreezeState[]
    hiddenLessonIds: ReadonlySet<string>
}): { freezeLessonIds: string[]; unfreezeLessonIds: string[] } {
    const empty = { freezeLessonIds: [], unfreezeLessonIds: [] }
    if (!assignmentDefaultContentChanged(params.oldCourse.content, params.newContent)) {
        return empty
    }
    if (params.scope === 'now') {
        return {
            freezeLessonIds: [],
            unfreezeLessonIds: params.lessons
                .filter(lesson => lesson.frozenFromDefault)
                .map(lesson => lesson.id),
        }
    }
    if (!params.oldCourse.enabled || !normalizeAssignmentContent(params.oldCourse.content)) {
        return empty
    }
    return {
        freezeLessonIds: params.lessons
            .filter(
                lesson =>
                    lesson.mode === 'inherit' && !params.hiddenLessonIds.has(lesson.id),
            )
            .map(lesson => lesson.id),
        unfreezeLessonIds: [],
    }
}
