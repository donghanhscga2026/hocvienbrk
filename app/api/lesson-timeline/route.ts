import { NextRequest, NextResponse } from 'next/server'
import prisma from '@/lib/prisma'
import { canManageCourse, getCourseAuthContext } from '@/lib/course/permissions'
import { isLessonTimelineEnabledForCourse } from '@/lib/lesson-timeline/server'
import { lessonModeConfigKey, readCourseImageMode } from '@/lib/assignment-images/server'
import { parseStoredMode } from '@/lib/assignment-images/shared'
import { courseImageStorageStatus } from '@/lib/assignment-storage/server'
import {
    autoLessonStatus,
    ensureAutoLessonForCourse,
    readAutoLessonMarkers,
    readAutoLessonSettings,
} from '@/lib/auto-lesson/server'
import { vietnamNowParts } from '@/lib/auto-lesson/shared'
import { readPreparedSettings } from '@/lib/assignment-prepared/server'
import {
    courseAssignmentDefaultOverview,
    lessonAssignmentDefaultKey,
    readCourseAssignmentDefault,
} from '@/lib/assignment-default/server'
import { parseLessonAssignmentDefault } from '@/lib/assignment-default/shared'

/**
 * Dữ liệu tổng hợp cho khung dòng thời gian buổi học trong tab Bài giảng:
 * cài đặt tự tạo bài, dấu mốc bài đã tạo, bài soạn trước, bài tập mặc
 * định, chế độ up ảnh và thông tin các bài giảng đã tạo. Chỉ khóa của
 * chủ sở hữu env mới thấy khung này; khóa khác nhận visible=false và
 * giao diện giữ nguyên như trước. Mở tab cũng là lượt kiểm tra lười tạo
 * bài đến hạn giống route cài đặt tự tạo bài.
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

        await ensureAutoLessonForCourse(courseId).catch(error => {
            console.error('[lesson-timeline] lazy ensure error:', error)
        })

        const [auto, markers, prepared, courseDefault, overview, imageMode, storage, lessons] =
            await Promise.all([
                readAutoLessonSettings(courseId),
                readAutoLessonMarkers(courseId),
                readPreparedSettings(courseId),
                readCourseAssignmentDefault(courseId),
                courseAssignmentDefaultOverview(courseId),
                readCourseImageMode(courseId),
                courseImageStorageStatus(courseId),
                prisma.lesson.findMany({
                    where: { courseId },
                    select: { id: true, title: true, order: true, videoUrl: true, content: true },
                    orderBy: { order: 'asc' },
                }),
            ])
        const status = await autoLessonStatus(courseId, auto)

        const markerLessonIds = markers.map(marker => marker.lessonId)
        const assignmentRows = markerLessonIds.length
            ? await prisma.systemConfig.findMany({
                where: {
                    key: {
                        in: [
                            ...markerLessonIds.map(lessonAssignmentDefaultKey),
                            ...markerLessonIds.map(lessonModeConfigKey),
                        ],
                    },
                },
                select: { key: true, value: true },
            })
            : []
        const lessonAssignmentContents: Record<string, string> = {}
        const lessonImageModes: Record<string, string> = {}
        for (const row of assignmentRows) {
            if (row.key.startsWith('assignment-images:lesson:')) {
                const mode = parseStoredMode(row.value)
                if (mode) {
                    lessonImageModes[row.key.slice('assignment-images:lesson:'.length)] = mode
                }
                continue
            }
            const setting = parseLessonAssignmentDefault(row.value)
            if (setting.mode === 'custom') {
                lessonAssignmentContents[row.key.slice('assignment-default:lesson:'.length)] =
                    setting.content
            }
        }

        const vn = vietnamNowParts(new Date())
        return NextResponse.json({
            visible: true,
            today: vn.date,
            nowTime: vn.time,
            auto,
            status,
            markers,
            prepared,
            courseDefault,
            defaultOverview: {
                totalLessons: overview.totalLessons,
                applyingLessons: overview.applyingLessons,
            },
            lessonAssignmentModes: overview.lessonModes,
            lessonAssignmentContents,
            lessonImageModes,
            imageMode: imageMode ?? 'off',
            // Mục up ảnh chỉ hiện khi giảng viên cũng được bật kho ảnh;
            // bật riêng lịch buổi học thì khung không có mục ảnh.
            imageVisible: storage.visible,
            storageConfigured: storage.storageConfigured,
            lessons,
        })
    } catch (error: any) {
        return NextResponse.json({ error: error.message }, { status: 500 })
    }
}

/**
 * Sửa bài giảng đã tạo ngay trong khung dòng thời gian: tiêu đề, video,
 * nội dung bài giảng. Bài tập riêng và chế độ up ảnh của bài đi qua các
 * route cài đặt sẵn có để giữ nguyên kiểm tra và phạm vi.
 */
export async function POST(request: NextRequest) {
    try {
        const body = await request.json().catch(() => null)
        const lessonId = typeof body?.lessonId === 'string' ? body.lessonId : ''
        if (!lessonId) {
            return NextResponse.json({ error: 'Thiếu bài học' }, { status: 400 })
        }
        const lesson = await prisma.lesson.findUnique({
            where: { id: lessonId },
            select: { courseId: true },
        })
        if (!lesson) {
            return NextResponse.json({ error: 'Không tìm thấy bài học' }, { status: 404 })
        }
        const access = await requireManageOwnerCourse(lesson.courseId)
        if (access.error) {
            return NextResponse.json(
                {
                    error: access.error === 'not-owner'
                        ? 'Tính năng chỉ dành cho khóa của chủ sở hữu.'
                        : access.error,
                },
                { status: access.status },
            )
        }
        const title = typeof body?.title === 'string' ? body.title.trim() : ''
        if (!title || title.length > 200) {
            return NextResponse.json(
                { error: 'Tiêu đề bài giảng không hợp lệ.' },
                { status: 400 },
            )
        }
        const videoUrl = typeof body?.videoUrl === 'string' ? body.videoUrl.trim() : ''
        if (videoUrl.length > 500 || (videoUrl && !/^https?:\/\//i.test(videoUrl))) {
            return NextResponse.json(
                { error: 'Link video phải bắt đầu bằng http:// hoặc https://.' },
                { status: 400 },
            )
        }
        const content = typeof body?.content === 'string' ? body.content.trim() : ''
        if (content.length > 20000) {
            return NextResponse.json(
                { error: 'Nội dung bài giảng tối đa 20000 ký tự.' },
                { status: 400 },
            )
        }
        const updated = await prisma.lesson.update({
            where: { id: lessonId },
            data: {
                title,
                videoUrl: videoUrl || null,
                content: content || null,
            },
            select: { id: true, title: true, order: true, videoUrl: true, content: true },
        })
        return NextResponse.json({ success: true, lesson: updated })
    } catch (error: any) {
        return NextResponse.json({ error: error.message }, { status: 500 })
    }
}
