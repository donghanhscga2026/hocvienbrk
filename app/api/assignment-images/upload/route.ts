import { randomUUID } from 'node:crypto'
import { NextRequest, NextResponse } from 'next/server'
import { auth } from '@/auth'
import prisma from '@/lib/prisma'
import { putB2Object } from '@/lib/assignment-images/b2'
import {
    assignmentImagesActiveForStudent,
    effectiveImageMode,
} from '@/lib/assignment-images/server'
import { resolveCourseStorage } from '@/lib/assignment-storage/server'
import {
    ASSIGNMENT_IMAGE_CONTENT_TYPES,
    ASSIGNMENT_IMAGE_MAX_BYTES,
    buildAssignmentImageKey,
} from '@/lib/assignment-images/shared'

/**
 * Học viên tải một ảnh bài nộp lên kho Backblaze B2 riêng tư. Ảnh đã được
 * nén trên máy học viên trước khi gửi; máy chủ kiểm tra lại đăng nhập, ghi
 * danh còn hiệu lực, bài học thuộc khóa, tính năng đang mở cho khóa này
 * trên giautoandien và giới hạn loại/dung lượng file trước khi lưu.
 * Trả về khóa (key) của ảnh để form gắn vào bài nộp khi bấm nộp.
 */
export async function POST(request: NextRequest) {
    try {
        const session = await auth()
        if (session?.user?.id == null) {
            return NextResponse.json({ error: 'Vui lòng đăng nhập để tiếp tục.' }, { status: 401 })
        }
        const userId = Number(session.user.id)
        if (!Number.isSafeInteger(userId) || userId <= 0) {
            return NextResponse.json({ error: 'Phiên đăng nhập không hợp lệ.' }, { status: 401 })
        }

        const formData = await request.formData()
        const file = formData.get('file') as File | null
        const courseId = Number(formData.get('courseId'))
        const lessonId = String(formData.get('lessonId') || '')
        if (!file || !Number.isSafeInteger(courseId) || courseId <= 0 || !lessonId) {
            return NextResponse.json({ error: 'Thiếu thông tin ảnh nộp.' }, { status: 400 })
        }

        // Kho chứa ảnh theo giảng viên phụ trách khóa: kho env của chủ sở
        // hữu hoặc kho riêng của giảng viên đã được quản trị bật tính năng.
        const storage = await resolveCourseStorage(courseId)
        if (!storage) {
            return NextResponse.json({ error: 'Chưa cấu hình kho lưu trữ ảnh.' }, { status: 503 })
        }
        const config = storage.config

        const extension = ASSIGNMENT_IMAGE_CONTENT_TYPES[file.type]
        if (!extension) {
            return NextResponse.json(
                { error: 'Chỉ chấp nhận ảnh jpg, png hoặc webp.' },
                { status: 400 },
            )
        }
        if (file.size === 0 || file.size > ASSIGNMENT_IMAGE_MAX_BYTES) {
            return NextResponse.json(
                { error: 'Ảnh quá lớn, vui lòng chọn ảnh nhỏ hơn 2MB.' },
                { status: 400 },
            )
        }

        if (!(await assignmentImagesActiveForStudent(courseId))) {
            return NextResponse.json(
                { error: 'Khóa học này chưa mở mục up ảnh nộp bài.' },
                { status: 403 },
            )
        }

        const [lesson, enrollment, mode] = await Promise.all([
            prisma.lesson.findUnique({
                where: { id: lessonId },
                select: { courseId: true },
            }),
            prisma.enrollment.findUnique({
                where: { userId_courseId: { userId, courseId } },
                select: { status: true },
            }),
            effectiveImageMode({ courseId, lessonId }),
        ])
        if (!lesson || lesson.courseId !== courseId) {
            return NextResponse.json({ error: 'Bài học không thuộc khóa học này.' }, { status: 400 })
        }
        if (enrollment?.status !== 'ACTIVE') {
            return NextResponse.json(
                { error: 'Bạn chưa được kích hoạt học khóa này.' },
                { status: 403 },
            )
        }
        if (mode === 'off') {
            return NextResponse.json(
                { error: 'Bài học này chưa mở mục up ảnh nộp bài.' },
                { status: 403 },
            )
        }

        const key = buildAssignmentImageKey({
            courseId,
            lessonId,
            userId,
            uuid: randomUUID(),
            extension,
        })
        const body = Buffer.from(await file.arrayBuffer())
        await putB2Object({ config, key, body, contentType: file.type })

        return NextResponse.json({ key, sizeBytes: file.size, storageId: storage.storageId })
    } catch (error: any) {
        console.error('[ASSIGNMENT-IMAGES] Lỗi tải ảnh nộp bài:', error)
        return NextResponse.json(
            { error: 'Không tải được ảnh, vui lòng thử lại.' },
            { status: 500 },
        )
    }
}
