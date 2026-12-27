import { NextRequest, NextResponse } from 'next/server'
import { auth } from '@/auth'
import prisma from '@/lib/prisma'
import { presignB2GetUrl } from '@/lib/assignment-images/b2'
import { isOnAssignmentImageHost } from '@/lib/assignment-images/server'
import { resolveCourseStorage } from '@/lib/assignment-storage/server'
import {
    canViewAssignmentImage,
    parseAssignmentImageKey,
    parseStoredImages,
} from '@/lib/assignment-images/shared'

/**
 * Xem một ảnh bài nộp. Kho Backblaze để riêng tư nên không có link gốc nào
 * lộ ra ngoài: đường dẫn này kiểm tra quyền xem theo mức hiển thị học viên
 * đã chọn (cả lớp / riêng tư) rồi mới chuyển hướng sang link đã ký hết hạn
 * sau 1 giờ.
 */
export async function GET(request: NextRequest) {
    try {
        const session = await auth()
        if (session?.user?.id == null) {
            return NextResponse.json({ error: 'Vui lòng đăng nhập để tiếp tục.' }, { status: 401 })
        }
        const viewerId = Number(session.user.id)
        if (!Number.isSafeInteger(viewerId) || viewerId <= 0) {
            return NextResponse.json({ error: 'Phiên đăng nhập không hợp lệ.' }, { status: 401 })
        }

        const key = request.nextUrl.searchParams.get('key') || ''
        const parsed = parseAssignmentImageKey(key)
        if (!parsed) {
            return NextResponse.json({ error: 'Ảnh không hợp lệ.' }, { status: 400 })
        }
        const { courseId, lessonId, userId: submitterId } = parsed

        // Kho theo giảng viên phụ trách khóa; quản trị tắt tính năng vẫn
        // xem được ảnh đã nộp (forView), chỉ ngắt hẳn kết nối mới mất ảnh.
        const storage = await resolveCourseStorage(courseId, { forView: true })
        if (!storage) {
            return NextResponse.json({ error: 'Chưa cấu hình kho lưu trữ ảnh.' }, { status: 503 })
        }
        const config = storage.config

        const [course, submitterEnrollment, viewerEnrollment, onHost] = await Promise.all([
            prisma.course.findUnique({
                where: { id: courseId },
                select: { teacherId: true },
            }),
            prisma.enrollment.findUnique({
                where: { userId_courseId: { userId: submitterId, courseId } },
                select: { id: true },
            }),
            prisma.enrollment.findUnique({
                where: { userId_courseId: { userId: viewerId, courseId } },
                select: { status: true },
            }),
            isOnAssignmentImageHost(),
        ])
        if (!course || !submitterEnrollment) {
            return NextResponse.json({ error: 'Không tìm thấy ảnh.' }, { status: 404 })
        }

        // Ảnh chỉ xem được khi thật sự nằm trong bài nộp đã lưu — khóa đoán
        // mò hoặc ảnh đã bị gỡ khỏi bài nộp đều không mở được.
        const progress = await prisma.lessonProgress.findUnique({
            where: {
                enrollmentId_lessonId: {
                    enrollmentId: submitterEnrollment.id,
                    lessonId,
                },
            },
            select: { assignment: true, status: true },
        })
        const image =
            progress && progress.status !== 'RESET'
                ? parseStoredImages(progress.assignment).find(item => item.key === key)
                : undefined
        if (!image) {
            return NextResponse.json({ error: 'Không tìm thấy ảnh.' }, { status: 404 })
        }

        const allowed = canViewAssignmentImage(image.visibility, {
            viewerId,
            isAdmin: session.user.role === 'ADMIN',
            isCourseTeacher: course.teacherId === viewerId,
            isSubmitter: submitterId === viewerId,
            hasActiveEnrollment: viewerEnrollment?.status === 'ACTIVE',
            onAssignmentImageHost: onHost,
        })
        if (!allowed) {
            return NextResponse.json(
                { error: 'Bạn không có quyền xem ảnh này.' },
                { status: 403 },
            )
        }

        const url = presignB2GetUrl({ config, key, expiresSeconds: 3600 })
        const response = NextResponse.redirect(url, 302)
        // [Tối ưu Vercel gói 4, 27/12/2026] Cho trình duyệt của chính
        // người xem cache chuyển hướng 5 phút (private, không qua CDN
        // dùng chung): xem lại cùng ảnh trong phiên không còn gọi lại
        // function + 5 truy vấn kiểm quyền. Link đã ký sống 1 giờ nên
        // bản cache 5 phút luôn còn hạn; quyền xem vẫn kiểm ở lượt đầu
        // và mỗi lượt sau khi cache hết hạn.
        response.headers.set('Cache-Control', 'private, max-age=300')
        return response
    } catch (error: any) {
        console.error('[ASSIGNMENT-IMAGES] Lỗi xem ảnh nộp bài:', error)
        return NextResponse.json({ error: 'Không mở được ảnh, vui lòng thử lại.' }, { status: 500 })
    }
}
