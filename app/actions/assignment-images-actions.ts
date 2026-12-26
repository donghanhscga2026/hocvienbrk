'use server'

import prisma from '@/lib/prisma'
import { canManageCourse, getCourseAuthContext } from '@/lib/course/permissions'
import {
    assignmentImagesStorageConfigured,
    courseModeConfigKey,
    isAssignmentImagesOwnerCourse,
    lessonModeConfigKey,
    readCourseImageMode,
    readLessonImageMode,
} from '@/lib/assignment-images/server'
import {
    isAssignmentImageMode,
    resolveEffectiveMode,
    type AssignmentImageMode,
} from '@/lib/assignment-images/shared'

/**
 * Cài đặt up ảnh nộp bài ở màn hình quản trị. Chỉ hiện với khóa của chủ sở
 * hữu cấu hình trong env; khóa của giảng viên khác không thấy mục này.
 * Cài đặt xem/sửa được trên mọi tên miền quản trị, nhưng học viên chỉ thấy
 * mục up ảnh trên giautoandien.io.vn.
 */

export interface AssignmentImagesCourseSetting {
    visible: boolean
    storageConfigured: boolean
    mode: AssignmentImageMode
}

export interface AssignmentImagesLessonSetting {
    visible: boolean
    storageConfigured: boolean
    /** null = theo cài đặt của khóa học. */
    lessonMode: AssignmentImageMode | null
    courseMode: AssignmentImageMode
    effectiveMode: AssignmentImageMode
}

async function requireManageOwnerCourse(courseId: number) {
    const ctx = await getCourseAuthContext()
    if (!ctx) return { error: 'Unauthorized' as const }
    const course = await prisma.course.findUnique({
        where: { id: courseId },
        select: { teacherId: true },
    })
    if (!course) return { error: 'Không tìm thấy khóa học' as const }
    if (!canManageCourse(ctx, course.teacherId)) {
        return { error: 'Bạn không có quyền thao tác khóa học này' as const }
    }
    if (!(await isAssignmentImagesOwnerCourse(courseId))) {
        return { error: 'not-owner' as const }
    }
    return { error: null }
}

export async function getAssignmentImagesCourseSettingAction(
    courseId: number,
): Promise<{ success: true; setting: AssignmentImagesCourseSetting } | { success: false; error: string }> {
    try {
        if (!Number.isSafeInteger(courseId) || courseId <= 0) {
            return { success: false, error: 'Khóa học không hợp lệ' }
        }
        const access = await requireManageOwnerCourse(courseId)
        if (access.error === 'not-owner') {
            return {
                success: true,
                setting: {
                    visible: false,
                    storageConfigured: assignmentImagesStorageConfigured(),
                    mode: 'off',
                },
            }
        }
        if (access.error) return { success: false, error: access.error }
        return {
            success: true,
            setting: {
                visible: true,
                storageConfigured: assignmentImagesStorageConfigured(),
                mode: (await readCourseImageMode(courseId)) ?? 'off',
            },
        }
    } catch (error: any) {
        return { success: false, error: error.message }
    }
}

export async function setAssignmentImagesCourseModeAction(
    courseId: number,
    mode: AssignmentImageMode,
): Promise<{ success: true } | { success: false; error: string }> {
    try {
        if (!Number.isSafeInteger(courseId) || courseId <= 0 || !isAssignmentImageMode(mode)) {
            return { success: false, error: 'Cài đặt không hợp lệ' }
        }
        const access = await requireManageOwnerCourse(courseId)
        if (access.error) return { success: false, error: access.error }
        const key = courseModeConfigKey(courseId)
        await prisma.systemConfig.upsert({
            where: { key },
            create: { key, value: { mode } },
            update: { value: { mode } },
        })
        return { success: true }
    } catch (error: any) {
        return { success: false, error: error.message }
    }
}

export async function getAssignmentImagesLessonSettingAction(
    lessonId: string,
): Promise<{ success: true; setting: AssignmentImagesLessonSetting } | { success: false; error: string }> {
    try {
        const lesson = await prisma.lesson.findUnique({
            where: { id: lessonId },
            select: { courseId: true },
        })
        if (!lesson) return { success: false, error: 'Không tìm thấy bài học' }
        const access = await requireManageOwnerCourse(lesson.courseId)
        if (access.error === 'not-owner') {
            return {
                success: true,
                setting: {
                    visible: false,
                    storageConfigured: assignmentImagesStorageConfigured(),
                    lessonMode: null,
                    courseMode: 'off',
                    effectiveMode: 'off',
                },
            }
        }
        if (access.error) return { success: false, error: access.error }
        const [courseMode, lessonMode] = await Promise.all([
            readCourseImageMode(lesson.courseId),
            readLessonImageMode(lessonId),
        ])
        return {
            success: true,
            setting: {
                visible: true,
                storageConfigured: assignmentImagesStorageConfigured(),
                lessonMode,
                courseMode: courseMode ?? 'off',
                effectiveMode: resolveEffectiveMode(courseMode, lessonMode),
            },
        }
    } catch (error: any) {
        return { success: false, error: error.message }
    }
}

/** mode null = bỏ cài đặt riêng của bài, quay về theo khóa học. */
export async function setAssignmentImagesLessonModeAction(
    lessonId: string,
    mode: AssignmentImageMode | null,
): Promise<{ success: true } | { success: false; error: string }> {
    try {
        if (mode != null && !isAssignmentImageMode(mode)) {
            return { success: false, error: 'Cài đặt không hợp lệ' }
        }
        const lesson = await prisma.lesson.findUnique({
            where: { id: lessonId },
            select: { courseId: true },
        })
        if (!lesson) return { success: false, error: 'Không tìm thấy bài học' }
        const access = await requireManageOwnerCourse(lesson.courseId)
        if (access.error) return { success: false, error: access.error }
        const key = lessonModeConfigKey(lessonId)
        if (mode == null) {
            await prisma.systemConfig.deleteMany({ where: { key } })
        } else {
            await prisma.systemConfig.upsert({
                where: { key },
                create: { key, value: { mode } },
                update: { value: { mode } },
            })
        }
        return { success: true }
    } catch (error: any) {
        return { success: false, error: error.message }
    }
}
