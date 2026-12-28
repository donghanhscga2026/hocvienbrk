import { NextRequest, NextResponse } from 'next/server'
import { auth } from '@/auth'
import prisma from '@/lib/prisma'
import {
    assignmentImagesOwnerEmails,
    readTeacherStorage,
    teacherStorageConfigKey,
    writeTeacherStorage,
} from '@/lib/assignment-storage/server'
import { isOwnerTeacherEmail } from '@/lib/assignment-images/shared'
import {
    lessonTimelineTeacherConfigKey,
    parseLessonTimelineTeacherRecord,
    writeLessonTimelineTeacher,
} from '@/lib/lesson-timeline/server'
import {
    emptyTeacherStorageRecord,
    formatBytes,
    isStorageConnected,
    parseTeacherStorageRecord,
} from '@/lib/assignment-storage/shared'

/**
 * Phía quản trị của tính năng kho ảnh giảng viên: bật/tắt tính năng cho
 * từng giảng viên và xem trạng thái kết nối (không bao giờ hiện mã khóa).
 * Quản trị tắt tính năng thì học viên không up thêm được, ảnh đã nộp vẫn
 * xem được. Ngắt hẳn kết nối khi còn ảnh cũng chỉ quản trị làm được.
 */

async function requireAdmin() {
    const session = await auth()
    if (session?.user?.id == null || session.user.role !== 'ADMIN') return null
    return { userId: Number(session.user.id) }
}

export async function GET() {
    try {
        const admin = await requireAdmin()
        if (!admin) {
            return NextResponse.json({ error: 'Chỉ quản trị viên mới xem được mục này.' }, { status: 403 })
        }
        // Quản trị cũng có thể đứng lớp dạy khóa nên nằm trong danh sách
        // mở tính năng như giảng viên.
        const teachers = await prisma.user.findMany({
            where: { role: { in: ['ADMIN', 'TEACHER', 'INSTRUCTOR'] } },
            select: { id: true, name: true, email: true, role: true },
            orderBy: { name: 'asc' },
            take: 500,
        })
        const ownerEmails = assignmentImagesOwnerEmails()
        const rows = await prisma.systemConfig.findMany({
            where: {
                key: {
                    in: teachers.flatMap(teacher => [
                        teacherStorageConfigKey(teacher.id),
                        lessonTimelineTeacherConfigKey(teacher.id),
                    ]),
                },
            },
            select: { key: true, value: true },
        })
        const byKey = new Map(rows.map(row => [row.key, parseTeacherStorageRecord(row.value)]))
        const timelineByKey = new Map(
            rows.map(row => [row.key, parseLessonTimelineTeacherRecord(row.value)]),
        )
        return NextResponse.json({
            teachers: teachers.map(teacher => {
                const record = byKey.get(teacherStorageConfigKey(teacher.id))
                    ?? emptyTeacherStorageRecord()
                return {
                    id: teacher.id,
                    name: teacher.name,
                    email: teacher.email,
                    role: teacher.role,
                    // Chủ sở hữu env dùng kho hệ thống cấu hình sẵn, không
                    // cần bật công tắc hay nối kho riêng.
                    envOwner: isOwnerTeacherEmail(teacher.email, ownerEmails),
                    enabledByAdmin: record.enabledByAdmin,
                    timelineEnabled:
                        timelineByKey.get(lessonTimelineTeacherConfigKey(teacher.id))
                            ?.enabledByAdmin ?? false,
                    connected: isStorageConnected(record),
                    bucket: record.bucket ?? null,
                    region: record.region ?? null,
                    imageCount: record.imageCount,
                    totalSizeLabel: formatBytes(record.totalBytes),
                }
            }),
        })
    } catch (error: any) {
        console.error('[ASSIGNMENT-STORAGE] Lỗi đọc danh sách giảng viên:', error)
        return NextResponse.json({ error: 'Không đọc được danh sách giảng viên.' }, { status: 500 })
    }
}

export async function POST(request: NextRequest) {
    try {
        const admin = await requireAdmin()
        if (!admin) {
            return NextResponse.json({ error: 'Chỉ quản trị viên mới thao tác được mục này.' }, { status: 403 })
        }
        const body = await request.json().catch(() => null)

        // Bật/tắt hàng loạt cho nhóm giảng viên/admin được quản trị chọn
        // một lượt (feature: 'storage' | 'timeline' | 'both'). Người mới
        // vào sau vẫn phải duyệt tay từng người. Không đụng tài khoản chủ
        // sở hữu env; tắt kho ảnh chỉ thu quyền như tắt lẻ, cấu hình kho
        // đã nối giữ nguyên.
        if (body?.action === 'bulk') {
            if (typeof body?.enabled !== 'boolean') {
                return NextResponse.json({ error: 'Thiếu trạng thái bật/tắt.' }, { status: 400 })
            }
            const feature = body?.feature
            if (feature !== 'storage' && feature !== 'timeline' && feature !== 'both') {
                return NextResponse.json({ error: 'Tính năng không hợp lệ.' }, { status: 400 })
            }
            const teacherIds: number[] = Array.isArray(body?.teacherIds)
                ? [...new Set((body.teacherIds as unknown[]).map(id => Number(id)))]
                    .filter(id => Number.isSafeInteger(id) && id > 0)
                    .slice(0, 500)
                : []
            if (teacherIds.length === 0) {
                return NextResponse.json({ error: 'Chưa chọn giảng viên nào.' }, { status: 400 })
            }
            const ownerEmails = assignmentImagesOwnerEmails()
            const teachers = (await prisma.user.findMany({
                where: {
                    id: { in: teacherIds },
                    role: { in: ['ADMIN', 'TEACHER', 'INSTRUCTOR'] },
                },
                select: { id: true, email: true },
                take: 500,
            })).filter(teacher => !isOwnerTeacherEmail(teacher.email, ownerEmails))
            const rows = await prisma.systemConfig.findMany({
                where: {
                    key: {
                        in: teachers.flatMap(teacher => [
                            teacherStorageConfigKey(teacher.id),
                            lessonTimelineTeacherConfigKey(teacher.id),
                        ]),
                    },
                },
                select: { key: true, value: true },
            })
            const byKey = new Map(rows.map(row => [row.key, row.value]))
            let changedStorage = 0
            let changedTimeline = 0
            for (const teacher of teachers) {
                if (feature === 'storage' || feature === 'both') {
                    const record = parseTeacherStorageRecord(
                        byKey.get(teacherStorageConfigKey(teacher.id)),
                    )
                    if (record.enabledByAdmin !== body.enabled) {
                        await writeTeacherStorage(teacher.id, {
                            ...record,
                            enabledByAdmin: body.enabled,
                        })
                        changedStorage++
                    }
                }
                if (feature === 'timeline' || feature === 'both') {
                    const timeline = parseLessonTimelineTeacherRecord(
                        byKey.get(lessonTimelineTeacherConfigKey(teacher.id)),
                    )
                    if (timeline.enabledByAdmin !== body.enabled) {
                        await writeLessonTimelineTeacher(teacher.id, {
                            enabledByAdmin: body.enabled,
                        })
                        changedTimeline++
                    }
                }
            }
            return NextResponse.json({
                success: true,
                enabled: body.enabled,
                feature,
                total: teachers.length,
                changedStorage,
                changedTimeline,
            })
        }

        const teacherId = Number(body?.teacherId)
        if (!Number.isSafeInteger(teacherId) || teacherId <= 0) {
            return NextResponse.json({ error: 'Giảng viên không hợp lệ.' }, { status: 400 })
        }
        const teacher = await prisma.user.findUnique({
            where: { id: teacherId },
            select: { role: true, email: true },
        })
        if (!teacher || (teacher.role !== 'ADMIN' && teacher.role !== 'TEACHER' && teacher.role !== 'INSTRUCTOR')) {
            return NextResponse.json({ error: 'Không tìm thấy giảng viên này.' }, { status: 404 })
        }
        if (isOwnerTeacherEmail(teacher.email, assignmentImagesOwnerEmails())) {
            return NextResponse.json(
                { error: 'Tài khoản này đã cấu hình sẵn kho hệ thống, không cần bật tính năng.' },
                { status: 400 },
            )
        }
        const record = await readTeacherStorage(teacherId)

        if (body?.action === 'disconnect') {
            // Ngắt hẳn kể cả khi còn ảnh: ảnh đã nộp sẽ không xem lại được.
            await writeTeacherStorage(teacherId, {
                enabledByAdmin: record.enabledByAdmin,
                imageCount: record.imageCount,
                totalBytes: record.totalBytes,
            })
            return NextResponse.json({ success: true })
        }

        if (typeof body?.enabled !== 'boolean') {
            return NextResponse.json({ error: 'Thiếu trạng thái bật/tắt.' }, { status: 400 })
        }
        // Công tắc thứ hai: lịch buổi học (khung lịch, tự tạo bài, bài tập
        // mặc định, soạn trước) cho khóa của giảng viên này.
        if (body?.action === 'timeline') {
            await writeLessonTimelineTeacher(teacherId, { enabledByAdmin: body.enabled })
            return NextResponse.json({ success: true, timelineEnabled: body.enabled })
        }
        await writeTeacherStorage(teacherId, { ...record, enabledByAdmin: body.enabled })
        return NextResponse.json({ success: true, enabledByAdmin: body.enabled })
    } catch (error: any) {
        console.error('[ASSIGNMENT-STORAGE] Lỗi cập nhật tính năng kho ảnh:', error)
        return NextResponse.json({ error: 'Không cập nhật được, vui lòng thử lại.' }, { status: 500 })
    }
}
