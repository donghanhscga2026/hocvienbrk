import { NextRequest, NextResponse } from 'next/server'
import prisma from '@/lib/prisma'
import { canManageCourse, getCourseAuthContext } from '@/lib/course/permissions'
import { isAssignmentImagesOwnerCourse } from '@/lib/assignment-images/server'
import {
    autoLessonSettingsKey,
    autoLessonStatus,
    ensureAutoLessonForCourse,
    invalidateAutoLessonCache,
    readAutoLessonSettings,
} from '@/lib/auto-lesson/server'
import { validateAutoLessonSettings } from '@/lib/auto-lesson/shared'

/**
 * Cài đặt tự tạo bài giảng mỗi ngày ở màn hình quản trị. Chỉ hiện với khóa
 * của chủ sở hữu cấu hình trong env ASSIGNMENT_IMAGES_OWNER_EMAIL (dùng
 * chung phạm vi với tính năng up ảnh nộp bài); khóa của giảng viên khác
 * nhận visible=false. Mở tab Bài giảng cũng là một lượt kiểm tra lười:
 * đã tới giờ tạo bài mà bài chưa có thì tạo ngay tại đây.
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
    if (!(await isAssignmentImagesOwnerCourse(courseId))) {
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
        // Kiểm tra lười: tới giờ tạo bài rồi thì tạo ngay khi giảng viên mở
        // tab Bài giảng, không phải chờ cron.
        await ensureAutoLessonForCourse(courseId).catch(error => {
            console.error('[auto-lesson] lazy ensure error:', error)
        })
        const settings = await readAutoLessonSettings(courseId)
        const status = await autoLessonStatus(courseId, settings)
        return NextResponse.json({ visible: true, settings, status })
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
        const validated = validateAutoLessonSettings(body?.settings)
        if (!validated.ok) {
            return NextResponse.json({ error: validated.error }, { status: 400 })
        }
        const key = autoLessonSettingsKey(courseId)
        await prisma.systemConfig.upsert({
            where: { key },
            create: { key, value: validated.settings as any },
            update: { value: validated.settings as any },
        })
        // Cài đặt vừa lưu phải áp ngay, không chờ cache 60 giây hết hạn.
        invalidateAutoLessonCache(courseId)
        // Vừa bật lịch mà đã tới giờ tạo thì tạo luôn bài đến hạn.
        await ensureAutoLessonForCourse(courseId).catch(error => {
            console.error('[auto-lesson] lazy ensure error:', error)
        })
        const status = await autoLessonStatus(courseId, validated.settings)
        return NextResponse.json({ success: true, settings: validated.settings, status })
    } catch (error: any) {
        return NextResponse.json({ error: error.message }, { status: 500 })
    }
}
