import 'server-only'
import prisma from '@/lib/prisma'
import {
    isAssignmentImagesOwnerCourse,
    isOnAssignmentImageHost,
} from '@/lib/assignment-images/server'
import {
    countLessonsApplyingDefault,
    parseCourseAssignmentDefault,
    parseLessonAssignmentDefault,
    resolveEffectiveAssignmentContent,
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
 * Nội dung bài tập hiệu lực của mọi bài trong khóa để trang học hiện phía
 * trên form nộp bài. Trả về rỗng khi khóa không thuộc chủ sở hữu hoặc học
 * viên không truy cập qua giautoandien — khi đó form giữ nguyên như trước.
 */
export async function studentAssignmentContentsForCourse(params: {
    courseId: number
    lessonIds: string[]
}): Promise<Record<string, string>> {
    if (!(await isOnAssignmentImageHost())) return {}
    if (!(await isAssignmentImagesOwnerCourse(params.courseId))) return {}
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
