import 'server-only'
import prisma from '@/lib/prisma'
import { isOwnerTeacherEmail } from '@/lib/assignment-images/shared'
import { assignmentImagesOwnerEmails } from '@/lib/assignment-storage/server'
import {
    lessonTimelineTeacherConfigKey,
    parseLessonTimelineTeacherRecord,
    type LessonTimelineTeacherRecord,
} from './shared'

export {
    lessonTimelineTeacherConfigKey,
    parseLessonTimelineTeacherRecord,
    type LessonTimelineTeacherRecord,
}

/**
 * Phạm vi tính năng lịch buổi học (khung lịch, tự tạo bài, bài tập mặc
 * định, soạn trước): khóa của chủ sở hữu trong env
 * ASSIGNMENT_IMAGES_OWNER_EMAIL luôn được dùng; giảng viên/admin khác chỉ
 * dùng khi quản trị bật công tắc "Lịch buổi học" cho tài khoản đó trong
 * trang Kho ảnh nộp bài. Cờ lưu trong SystemConfig theo giảng viên phụ
 * trách khóa — quản trị mở khóa của giảng viên nào thì theo cờ của giảng
 * viên đó. Tắt cờ thì khung và cài đặt ẩn đi, tự tạo bài dừng, dữ liệu đã
 * soạn và bài đã tạo giữ nguyên; bật lại dùng tiếp như cũ.
 */

export async function readLessonTimelineTeacher(
    teacherId: number,
): Promise<LessonTimelineTeacherRecord> {
    const row = await prisma.systemConfig.findUnique({
        where: { key: lessonTimelineTeacherConfigKey(teacherId) },
        select: { value: true },
    })
    return parseLessonTimelineTeacherRecord(row?.value)
}

export async function writeLessonTimelineTeacher(
    teacherId: number,
    record: LessonTimelineTeacherRecord,
): Promise<void> {
    const key = lessonTimelineTeacherConfigKey(teacherId)
    const value = { ...record }
    await prisma.systemConfig.upsert({
        where: { key },
        create: { key, value },
        update: { value },
    })
}

/** Tài khoản này có được dùng tính năng lịch buổi học hay không. */
export async function isLessonTimelineEnabledForTeacher(params: {
    teacherId: number | null | undefined
    email: string | null | undefined
}): Promise<boolean> {
    if (isOwnerTeacherEmail(params.email, assignmentImagesOwnerEmails())) return true
    if (params.teacherId == null) return false
    const record = await readLessonTimelineTeacher(params.teacherId)
    return record.enabledByAdmin
}

/** Khóa này có thuộc phạm vi lịch buổi học theo giảng viên phụ trách hay không. */
export async function isLessonTimelineEnabledForCourse(courseId: number): Promise<boolean> {
    const course = await prisma.course.findUnique({
        where: { id: courseId },
        select: { teacherId: true, teacher: { select: { email: true } } },
    })
    if (!course) return false
    return isLessonTimelineEnabledForTeacher({
        teacherId: course.teacherId,
        email: course.teacher?.email,
    })
}
