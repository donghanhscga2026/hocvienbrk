import { NextRequest, NextResponse } from 'next/server'
import prisma from '@/lib/prisma'
import { canManageCourse, getCourseAuthContext } from '@/lib/course/permissions'
import { isLessonTimelineEnabledForCourse } from '@/lib/lesson-timeline/server'
import {
    courseAssignmentDefaultOverview,
    lessonAssignmentDefaultKey,
    readCourseAssignmentDefault,
    readLessonAssignmentDefault,
    saveCourseAssignmentDefault,
} from '@/lib/assignment-default/server'
import {
    isAssignmentDefaultSaveScope,
    isLessonAssignmentMode,
    normalizeAssignmentContent,
    validateAssignmentContent,
} from '@/lib/assignment-default/shared'

/**
 * Cài đặt nội dung bài tập mặc định ở màn hình quản trị. Chỉ hiện với khóa
 * của chủ sở hữu cấu hình trong env ASSIGNMENT_IMAGES_OWNER_EMAIL (dùng
 * chung phạm vi với tính năng up ảnh nộp bài); khóa của giảng viên khác
 * nhận visible=false. Cài đặt xem/sửa được trên mọi tên miền quản trị,
 * nhưng học viên chỉ thấy nội dung bài tập trên giautoandien.io.vn.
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
                    mode: 'inherit',
                    content: '',
                    courseEnabled: false,
                    courseContent: '',
                })
            }
            if (access.error) {
                return NextResponse.json({ error: access.error }, { status: access.status })
            }
            const [course, lesson] = await Promise.all([
                readCourseAssignmentDefault(courseId),
                readLessonAssignmentDefault(lessonId),
            ])
            return NextResponse.json({
                visible: true,
                mode: lesson.mode,
                content: lesson.content,
                frozenFromDefault: lesson.frozenFromDefault,
                courseEnabled: course.enabled,
                courseContent: course.content,
            })
        }

        const courseId = Number(courseIdParam)
        if (!Number.isSafeInteger(courseId) || courseId <= 0) {
            return NextResponse.json({ error: 'Khóa học không hợp lệ' }, { status: 400 })
        }
        const access = await requireManageOwnerCourse(courseId)
        if (access.error === 'not-owner') {
            return NextResponse.json({
                visible: false,
                enabled: false,
                content: '',
                totalLessons: 0,
                applyingLessons: 0,
                lessonModes: {},
            })
        }
        if (access.error) {
            return NextResponse.json({ error: access.error }, { status: access.status })
        }
        const [course, overview] = await Promise.all([
            readCourseAssignmentDefault(courseId),
            courseAssignmentDefaultOverview(courseId),
        ])
        return NextResponse.json({
            visible: true,
            enabled: course.enabled,
            content: course.content,
            totalLessons: overview.totalLessons,
            applyingLessons: overview.applyingLessons,
            lessonModes: overview.lessonModes,
        })
    } catch (error: any) {
        return NextResponse.json({ error: error.message }, { status: 500 })
    }
}

export async function POST(request: NextRequest) {
    try {
        const body = await request.json().catch(() => null)

        if (typeof body?.lessonId === 'string' && body.lessonId) {
            if (!isLessonAssignmentMode(body?.mode)) {
                return NextResponse.json({ error: 'Cài đặt không hợp lệ' }, { status: 400 })
            }
            const courseId = await courseIdForLesson(body.lessonId)
            if (courseId == null) {
                return NextResponse.json({ error: 'Không tìm thấy bài học' }, { status: 404 })
            }
            const access = await requireManageOwnerCourse(courseId)
            if (access.error) {
                return NextResponse.json({ error: access.error }, { status: access.status })
            }
            const key = lessonAssignmentDefaultKey(body.lessonId)
            if (body.mode === 'inherit') {
                // Không có bản ghi nghĩa là theo mặc định của khóa.
                await prisma.systemConfig.deleteMany({ where: { key } })
                return NextResponse.json({ success: true })
            }
            if (body.mode === 'none') {
                await prisma.systemConfig.upsert({
                    where: { key },
                    create: { key, value: { mode: 'none', content: '' } },
                    update: { value: { mode: 'none', content: '' } },
                })
                return NextResponse.json({ success: true })
            }
            const validated = validateAssignmentContent(body?.content)
            if (!validated.ok) {
                return NextResponse.json({ error: validated.error }, { status: 400 })
            }
            if (!normalizeAssignmentContent(validated.content)) {
                return NextResponse.json(
                    { error: 'Hãy nhập nội dung bài tập riêng cho bài này, hoặc chọn theo mặc định của khóa.' },
                    { status: 400 },
                )
            }
            await prisma.systemConfig.upsert({
                where: { key },
                create: { key, value: { mode: 'custom', content: validated.content } },
                update: { value: { mode: 'custom', content: validated.content } },
            })
            return NextResponse.json({ success: true })
        }

        const courseId = Number(body?.courseId)
        if (!Number.isSafeInteger(courseId) || courseId <= 0 || typeof body?.enabled !== 'boolean') {
            return NextResponse.json({ error: 'Cài đặt không hợp lệ' }, { status: 400 })
        }
        const validated = validateAssignmentContent(body?.content ?? '')
        if (!validated.ok) {
            return NextResponse.json({ error: validated.error }, { status: 400 })
        }
        if (body?.scope != null && !isAssignmentDefaultSaveScope(body.scope)) {
            return NextResponse.json({ error: 'Cài đặt không hợp lệ' }, { status: 400 })
        }
        const access = await requireManageOwnerCourse(courseId)
        if (access.error) {
            return NextResponse.json({ error: access.error }, { status: access.status })
        }
        // Không gửi phạm vi (bật/tắt công tắc, nội dung không đổi) thì giữ
        // nội dung cũ cho buổi đã tạo; giao diện luôn hỏi khi sửa nội dung.
        const overview = await saveCourseAssignmentDefault({
            courseId,
            enabled: body.enabled,
            content: validated.content,
            scope: isAssignmentDefaultSaveScope(body?.scope) ? body.scope : 'future',
        })
        return NextResponse.json({ success: true, ...overview })
    } catch (error: any) {
        return NextResponse.json({ error: error.message }, { status: 500 })
    }
}
