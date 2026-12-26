import { NextRequest, NextResponse } from 'next/server'
import prisma from '@/lib/prisma'
import { canManageCourse, getCourseAuthContext } from '@/lib/course/permissions'

/**
 * Đếm số bài học viên đã nộp vào một bài học, để hộp xác nhận xóa bài học
 * cảnh báo rõ khi bài đã có người nộp (xóa là mất cả bài nộp của học viên).
 */
export async function GET(request: NextRequest) {
    try {
        const lessonId = request.nextUrl.searchParams.get('lessonId')
        if (!lessonId) {
            return NextResponse.json({ error: 'Thiếu mã bài học' }, { status: 400 })
        }
        const ctx = await getCourseAuthContext()
        if (!ctx) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
        const lesson = await prisma.lesson.findUnique({
            where: { id: lessonId },
            select: { course: { select: { teacherId: true } } },
        })
        if (!lesson) {
            return NextResponse.json({ error: 'Không tìm thấy bài học' }, { status: 404 })
        }
        if (!canManageCourse(ctx, lesson.course.teacherId)) {
            return NextResponse.json(
                { error: 'Bạn không có quyền thao tác khóa học này' },
                { status: 403 },
            )
        }
        const submissions = await prisma.lessonProgress.count({
            where: { lessonId, submittedAt: { not: null } },
        })
        return NextResponse.json({ submissions })
    } catch (error: any) {
        return NextResponse.json({ error: error.message }, { status: 500 })
    }
}
