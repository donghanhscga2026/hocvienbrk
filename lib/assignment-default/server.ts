import 'server-only'
import prisma from '@/lib/prisma'
import { isOnAssignmentImageHost } from '@/lib/assignment-images/server'
import { isLessonTimelineEnabledForCourse } from '@/lib/lesson-timeline/server'
import {
    isAutoLessonRevealed,
    parseAutoLessonSettings,
} from '@/lib/auto-lesson/shared'
import {
    assignmentDefaultContentChanged,
    countLessonsApplyingDefault,
    normalizeAssignmentContent,
    parseCourseAssignmentDefault,
    parseLessonAssignmentDefault,
    planAssignmentDefaultSave,
    resolveEffectiveAssignmentContent,
    type AssignmentDefaultSaveScope,
    type CourseAssignmentDefault,
    type LessonAssignmentDefault,
    type LessonAssignmentMode,
} from './shared'

/**
 * Phần phía máy chủ của nội dung bài tập mặc định: đọc cài đặt trong
 * SystemConfig (không cần thêm bảng hay cột dữ liệu) và giải nội dung hiệu
 * lực cho học viên. Phạm vi chủ sở hữu/tên miền dùng chung với tính năng up
 * ảnh nộp bài.
 */

export function courseAssignmentDefaultKey(courseId: number): string {
    return `assignment-default:course:${courseId}`
}

export function lessonAssignmentDefaultKey(lessonId: string): string {
    return `assignment-default:lesson:${lessonId}`
}

export async function readCourseAssignmentDefault(
    courseId: number,
): Promise<CourseAssignmentDefault> {
    const row = await prisma.systemConfig.findUnique({
        where: { key: courseAssignmentDefaultKey(courseId) },
        select: { value: true },
    })
    return parseCourseAssignmentDefault(row?.value)
}

export async function readLessonAssignmentDefault(
    lessonId: string,
): Promise<LessonAssignmentDefault> {
    const row = await prisma.systemConfig.findUnique({
        where: { key: lessonAssignmentDefaultKey(lessonId) },
        select: { value: true },
    })
    return parseLessonAssignmentDefault(row?.value)
}

/**
 * Tổng quan cho màn hình quản trị: tổng số bài, số bài đang theo mặc định
 * và chế độ ghi đè của từng bài đã đặt riêng/tắt (để nút Bài tập trên từng
 * dòng bài học hiện nhãn trạng thái).
 */
export async function courseAssignmentDefaultOverview(courseId: number): Promise<{
    totalLessons: number
    applyingLessons: number
    lessonModes: Record<string, Exclude<LessonAssignmentMode, 'inherit'>>
}> {
    const lessons = await prisma.lesson.findMany({
        where: { courseId },
        select: { id: true },
    })
    const rows = lessons.length
        ? await prisma.systemConfig.findMany({
            where: { key: { in: lessons.map(lesson => lessonAssignmentDefaultKey(lesson.id)) } },
            select: { key: true, value: true },
        })
        : []
    const prefix = 'assignment-default:lesson:'
    const lessonModes: Record<string, Exclude<LessonAssignmentMode, 'inherit'>> = {}
    for (const row of rows) {
        const setting = parseLessonAssignmentDefault(row.value)
        if (setting.mode !== 'inherit') {
            lessonModes[row.key.slice(prefix.length)] = setting.mode
        }
    }
    return {
        totalLessons: lessons.length,
        applyingLessons: countLessonsApplyingDefault(
            lessons.length,
            Object.values(lessonModes),
        ),
        lessonModes,
    }
}

/**
 * Các bài tự tạo học viên chưa được thấy (chưa tới giờ hiện bài). Đọc dấu
 * mốc trực tiếp thay vì gọi hiddenAutoLessonIdsForStudent để tránh vòng
 * import máy chủ: auto-lesson/server đã import assignment-prepared/server,
 * file đó lại import file này.
 */
async function hiddenAutoLessonIds(courseId: number, now: Date): Promise<Set<string>> {
    const prefix = `auto-lesson:created:${courseId}:`
    const [markers, settingsRow] = await Promise.all([
        prisma.systemConfig.findMany({
            where: { key: { startsWith: prefix } },
            select: { key: true, value: true },
        }),
        prisma.systemConfig.findUnique({
            where: { key: `auto-lesson:course:${courseId}` },
            select: { value: true },
        }),
    ])
    if (markers.length === 0) return new Set()
    const settings = parseAutoLessonSettings(settingsRow?.value)
    const hidden = new Set<string>()
    for (const row of markers) {
        const value = row.value as { lessonId?: unknown } | null
        if (!value || typeof value.lessonId !== 'string') continue
        const date = row.key.slice(prefix.length)
        if (!isAutoLessonRevealed(date, settings.revealTime, now)) {
            hidden.add(value.lessonId)
        }
    }
    return hidden
}

/**
 * Lưu cài đặt nội dung mặc định tầng khóa kèm phạm vi áp dụng. 'future'
 * đóng băng các buổi đã tạo đang theo mặc định thành nội dung riêng mang
 * nội dung cũ (đánh dấu frozenFromDefault), buổi tự tạo chưa tới giờ hiện
 * bài và buổi tạo sau đó dùng nội dung mới. 'now' mở đóng băng để mọi buổi
 * theo mặc định nhận nội dung mới ngay. Bài đã nộp không bị đụng tới vì
 * nội dung bài tập chỉ là phần hiển thị phía trên form.
 */
export async function saveCourseAssignmentDefault(params: {
    courseId: number
    enabled: boolean
    content: string
    scope: AssignmentDefaultSaveScope
    now?: Date
}): Promise<{ totalLessons: number; applyingLessons: number }> {
    const oldCourse = await readCourseAssignmentDefault(params.courseId)
    const changed = assignmentDefaultContentChanged(oldCourse.content, params.content)
    const lessons = changed
        ? await prisma.lesson.findMany({
            where: { courseId: params.courseId },
            select: { id: true },
        })
        : []
    const rows = lessons.length
        ? await prisma.systemConfig.findMany({
            where: { key: { in: lessons.map(lesson => lessonAssignmentDefaultKey(lesson.id)) } },
            select: { key: true, value: true },
        })
        : []
    const prefix = 'assignment-default:lesson:'
    const overrides = new Map(
        rows.map(row => [row.key.slice(prefix.length), parseLessonAssignmentDefault(row.value)]),
    )
    const hiddenLessonIds =
        changed && params.scope === 'future'
            ? await hiddenAutoLessonIds(params.courseId, params.now ?? new Date())
            : new Set<string>()
    const plan = planAssignmentDefaultSave({
        scope: params.scope,
        oldCourse,
        newContent: params.content,
        lessons: lessons.map(lesson => {
            const override = overrides.get(lesson.id)
            return {
                id: lesson.id,
                mode: override?.mode ?? 'inherit',
                frozenFromDefault: override?.frozenFromDefault ?? false,
            }
        }),
        hiddenLessonIds,
    })
    const oldContent = normalizeAssignmentContent(oldCourse.content) ?? ''
    const key = courseAssignmentDefaultKey(params.courseId)
    await prisma.$transaction([
        prisma.systemConfig.upsert({
            where: { key },
            create: { key, value: { enabled: params.enabled, content: params.content } },
            update: { value: { enabled: params.enabled, content: params.content } },
        }),
        ...plan.freezeLessonIds.map(lessonId =>
            prisma.systemConfig.upsert({
                where: { key: lessonAssignmentDefaultKey(lessonId) },
                create: {
                    key: lessonAssignmentDefaultKey(lessonId),
                    value: { mode: 'custom', content: oldContent, frozenFromDefault: true },
                },
                update: {
                    value: { mode: 'custom', content: oldContent, frozenFromDefault: true },
                },
            }),
        ),
        ...(plan.unfreezeLessonIds.length
            ? [
                prisma.systemConfig.deleteMany({
                    where: {
                        key: { in: plan.unfreezeLessonIds.map(lessonAssignmentDefaultKey) },
                    },
                }),
            ]
            : []),
    ])
    const overview = await courseAssignmentDefaultOverview(params.courseId)
    return { totalLessons: overview.totalLessons, applyingLessons: overview.applyingLessons }
}

/**
 * Nội dung bài tập hiệu lực của mọi bài trong khóa để trang học hiện phía
 * trên form nộp bài. Trả về rỗng khi khóa không thuộc chủ sở hữu hoặc học
 * viên không truy cập qua giautoandien — khi đó form giữ nguyên như trước.
 */
export async function studentAssignmentContentsForCourse(params: {
    courseId: number
    lessonIds: string[]
}): Promise<Record<string, string>> {
    if (!(await isOnAssignmentImageHost())) return {}
    if (!(await isLessonTimelineEnabledForCourse(params.courseId))) return {}
    const keys = [
        courseAssignmentDefaultKey(params.courseId),
        ...params.lessonIds.map(lessonAssignmentDefaultKey),
    ]
    const rows = await prisma.systemConfig.findMany({
        where: { key: { in: keys } },
        select: { key: true, value: true },
    })
    const byKey = new Map(rows.map(row => [row.key, row.value]))
    const course = parseCourseAssignmentDefault(
        byKey.get(courseAssignmentDefaultKey(params.courseId)),
    )
    const contents: Record<string, string> = {}
    for (const lessonId of params.lessonIds) {
        const lesson = parseLessonAssignmentDefault(
            byKey.get(lessonAssignmentDefaultKey(lessonId)),
        )
        const content = resolveEffectiveAssignmentContent(course, lesson)
        if (content) contents[lessonId] = content
    }
    return contents
}
