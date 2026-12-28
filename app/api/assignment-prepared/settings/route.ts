import { NextRequest, NextResponse } from 'next/server'
import prisma from '@/lib/prisma'
import { canManageCourse, getCourseAuthContext } from '@/lib/course/permissions'
import { isLessonTimelineEnabledForCourse } from '@/lib/lesson-timeline/server'
import {
    readPreparedSettings,
    writePreparedSettings,
} from '@/lib/assignment-prepared/server'
import { validatePreparedSettings } from '@/lib/assignment-prepared/shared'

/**
 * Cài đặt soạn bài tập trước ở màn hình quản trị. Chỉ hiện với khóa của
 * chủ sở hữu cấu hình trong env ASSIGNMENT_IMAGES_OWNER_EMAIL (dùng chung
 * phạm vi với tính năng up ảnh nộp bài); khóa của giảng viên khác nhận
 * visible=false. Bài soạn trước chỉ được tiêu hao khi hệ thống tự tạo
 * bài giảng, tạo bài tay không đụng vào hàng đợi.
 */

async function requireManageOwnerCourse(courseId: number) {
    const ctx = await getCourseAuthContext()
    if (!ctx) return { error: 'Unauthorized' as const, status: 401 }
    const course = await prisma.course.findUnique({
        where: { id: courseId },
        select: { teacherId: true },
    })
    if (!course) return { error: 'Không tìm thấy khóa học' as const, status: 404 }
    if (!canManageCourse(ctx, course.teacherId)) {
        return { error: 'Bạn không có quyền thao tác khóa học này' as const, status: 403 }
    }
    if (!(await isLessonTimelineEnabledForCourse(courseId))) {
        return { error: 'not-owner' as const, status: 403 }
    }
    return { error: null, status: 200 }
}

export async function GET(request: NextRequest) {
    try {
        const courseId = Number(request.nextUrl.searchParams.get('courseId'))
        if (!Number.isSafeInteger(courseId) || courseId <= 0) {
            return NextResponse.json({ error: 'Khóa học không hợp lệ' }, { status: 400 })
        }
        const access = await requireManageOwnerCourse(courseId)
        if (access.error === 'not-owner') {
            return NextResponse.json({ visible: false })
        }
        if (access.error) {
            return NextResponse.json({ error: access.error }, { status: access.status })
        }
        const settings = await readPreparedSettings(courseId)
        return NextResponse.json({ visible: true, settings })
    } catch (error: any) {
        return NextResponse.json({ error: error.message }, { status: 500 })
    }
}

export async function POST(request: NextRequest) {
    try {
        const body = await request.json().catch(() => null)
        const courseId = Number(body?.courseId)
        if (!Number.isSafeInteger(courseId) || courseId <= 0) {
            return NextResponse.json({ error: 'Khóa học không hợp lệ' }, { status: 400 })
        }
        const access = await requireManageOwnerCourse(courseId)
        if (access.error) {
            return NextResponse.json(
                { error: access.error === 'not-owner' ? 'Tính năng chỉ dành cho khóa của chủ sở hữu.' : access.error },
                { status: access.status },
            )
        }
        const validated = validatePreparedSettings(body?.settings)
        if (!validated.ok) {
            return NextResponse.json({ error: validated.error }, { status: 400 })
        }
        await writePreparedSettings(courseId, validated.settings)
        return NextResponse.json({ success: true, settings: validated.settings })
    } catch (error: any) {
        return NextResponse.json({ error: error.message }, { status: 500 })
    }
}
