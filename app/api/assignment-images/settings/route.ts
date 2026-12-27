import { NextRequest, NextResponse } from 'next/server'
import prisma from '@/lib/prisma'
import { canManageCourse, getCourseAuthContext } from '@/lib/course/permissions'
import {
    courseModeConfigKey,
    lessonModeConfigKey,
    readCourseImageMode,
    readLessonImageMode,
} from '@/lib/assignment-images/server'
import { courseImageStorageStatus } from '@/lib/assignment-storage/server'
import {
    isAssignmentImageMode,
    resolveEffectiveMode,
    type AssignmentImageMode,
} from '@/lib/assignment-images/shared'

/**
 * Cài đặt up ảnh nộp bài ở màn hình quản trị. Hiện với khóa của chủ sở hữu
 * env và khóa của giảng viên đã được quản trị bật tính năng kho ảnh; khóa
 * còn lại nhận visible=false. Cài đặt xem/sửa được trên mọi tên miền quản
 * trị, nhưng học viên chỉ thấy mục up ảnh trên giautoandien.io.vn.
 */

async function requireManageOwnerCourse(courseId: number) {
    const ctx = await getCourseAuthContext()
    if (!ctx) return { error: 'Unauthorized' as const, status: 401, storage: null }
    const course = await prisma.course.findUnique({
        where: { id: courseId },
        select: { teacherId: true },
    })
    if (!course) return { error: 'Không tìm thấy khóa học' as const, status: 404, storage: null }
    if (!canManageCourse(ctx, course.teacherId)) {
        return { error: 'Bạn không có quyền thao tác khóa học này' as const, status: 403, storage: null }
    }
    const storage = await courseImageStorageStatus(courseId)
    if (!storage.visible) {
        return { error: 'not-owner' as const, status: 403, storage }
    }
    return { error: null, status: 200, storage }
}

async function courseIdForLesson(lessonId: string): Promise<number | null> {
    const lesson = await prisma.lesson.findUnique({
        where: { id: lessonId },
        select: { courseId: true },
    })
    return lesson?.courseId ?? null
}

export async function GET(request: NextRequest) {
    try {
        const courseIdParam = request.nextUrl.searchParams.get('courseId')
        const lessonId = request.nextUrl.searchParams.get('lessonId')

        if (lessonId) {
            const courseId = await courseIdForLesson(lessonId)
            if (courseId == null) {
                return NextResponse.json({ error: 'Không tìm thấy bài học' }, { status: 404 })
            }
            const access = await requireManageOwnerCourse(courseId)
            if (access.error === 'not-owner') {
                return NextResponse.json({
                    visible: false,
                    storageConfigured: false,
                    lessonMode: null,
                    courseMode: 'off',
                    effectiveMode: 'off',
                })
            }
            if (access.error) {
                return NextResponse.json({ error: access.error }, { status: access.status })
            }
            const [courseMode, lessonMode] = await Promise.all([
                readCourseImageMode(courseId),
                readLessonImageMode(lessonId),
            ])
            return NextResponse.json({
                visible: true,
                storageConfigured: access.storage?.storageConfigured ?? false,
                lessonMode,
                courseMode: courseMode ?? 'off',
                effectiveMode: resolveEffectiveMode(courseMode, lessonMode),
            })
        }

        const courseId = Number(courseIdParam)
        if (!Number.isSafeInteger(courseId) || courseId <= 0) {
            return NextResponse.json({ error: 'Khóa học không hợp lệ' }, { status: 400 })
        }
        const access = await requireManageOwnerCourse(courseId)
        if (access.error === 'not-owner') {
            return NextResponse.json({ visible: false, storageConfigured: false, mode: 'off' })
        }
        if (access.error) {
            return NextResponse.json({ error: access.error }, { status: access.status })
        }
        return NextResponse.json({
            visible: true,
            storageConfigured: access.storage?.storageConfigured ?? false,
            mode: (await readCourseImageMode(courseId)) ?? 'off',
        })
    } catch (error: any) {
        return NextResponse.json({ error: error.message }, { status: 500 })
    }
}

export async function POST(request: NextRequest) {
    try {
        const body = await request.json().catch(() => null)
        const mode = body?.mode as AssignmentImageMode | null | undefined
        if (mode !== null && !isAssignmentImageMode(mode)) {
            return NextResponse.json({ error: 'Cài đặt không hợp lệ' }, { status: 400 })
        }

        if (typeof body?.lessonId === 'string' && body.lessonId) {
            const courseId = await courseIdForLesson(body.lessonId)
            if (courseId == null) {
                return NextResponse.json({ error: 'Không tìm thấy bài học' }, { status: 404 })
            }
            const access = await requireManageOwnerCourse(courseId)
            if (access.error) {
                return NextResponse.json({ error: access.error }, { status: access.status })
            }
            const key = lessonModeConfigKey(body.lessonId)
            if (mode == null) {
                await prisma.systemConfig.deleteMany({ where: { key } })
            } else {
                await prisma.systemConfig.upsert({
                    where: { key },
                    create: { key, value: { mode } },
                    update: { value: { mode } },
                })
            }
            return NextResponse.json({ success: true })
        }

        const courseId = Number(body?.courseId)
        if (!Number.isSafeInteger(courseId) || courseId <= 0 || mode == null) {
            return NextResponse.json({ error: 'Cài đặt không hợp lệ' }, { status: 400 })
        }
        const access = await requireManageOwnerCourse(courseId)
        if (access.error) {
            return NextResponse.json({ error: access.error }, { status: access.status })
        }
        const key = courseModeConfigKey(courseId)
        await prisma.systemConfig.upsert({
            where: { key },
            create: { key, value: { mode } },
            update: { value: { mode } },
        })
        return NextResponse.json({ success: true })
    } catch (error: any) {
        return NextResponse.json({ error: error.message }, { status: 500 })
    }
}
