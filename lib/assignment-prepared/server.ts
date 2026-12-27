import 'server-only'
import prisma from '@/lib/prisma'
import { lessonAssignmentDefaultKey } from '@/lib/assignment-default/server'
import {
    parsePreparedSettings,
    type PickedPreparedEntry,
    type PreparedAssignmentSettings,
} from './shared'

/**
 * Phần phía máy chủ của soạn bài tập trước: cài đặt lưu trong
 * SystemConfig (không cần thêm bảng hay cột dữ liệu). Chỉ đường tự tạo
 * bài giảng mới tiêu hao bài soạn trước; tạo bài tay hay lịch tạm dừng
 * không đụng vào hàng đợi.
 */

export function preparedAssignmentKey(courseId: number): string {
    return `assignment-prepared:course:${courseId}`
}

export async function readPreparedSettings(
    courseId: number,
): Promise<PreparedAssignmentSettings> {
    const row = await prisma.systemConfig.findUnique({
        where: { key: preparedAssignmentKey(courseId) },
        select: { value: true },
    })
    return parsePreparedSettings(row?.value)
}

export async function writePreparedSettings(
    courseId: number,
    settings: PreparedAssignmentSettings,
): Promise<void> {
    const key = preparedAssignmentKey(courseId)
    const value = JSON.parse(JSON.stringify({
        queue: settings.queue,
        byDate: settings.byDate,
        queueMode: settings.queueMode,
    }))
    await prisma.systemConfig.upsert({
        where: { key },
        create: { key, value },
        update: { value },
    })
}

/**
 * Gắn bài soạn trước đã chọn thành nội dung riêng của bài giảng vừa tự
 * tạo và ghi lại hàng đợi sau tiêu hao. Chỉ gọi sau khi bài giảng và dấu
 * mốc ngày đã tạo thành công: lượt tạo song song thua dấu mốc sẽ không
 * tới đây nên một bài soạn trước không bị tiêu hao hai lần cho cùng ngày.
 * Lỗi ở bước này không làm hỏng bài giảng đã tạo; bài soạn trước còn
 * nguyên trong hàng đợi để buổi sau dùng, lỗi được ghi log để kiểm tra.
 */
export async function applyPickedPreparedEntry(params: {
    courseId: number
    lessonId: string
    picked: PickedPreparedEntry
    nextSettings: PreparedAssignmentSettings
}): Promise<void> {
    try {
        // Bài soạn trước chỉ có tiêu đề/video/nội dung bài giảng mà không
        // có bài tập thì buổi đó dùng bài tập mặc định của khóa như thường,
        // không ghi nội dung riêng rỗng.
        if (params.picked.content.trim()) {
            const key = lessonAssignmentDefaultKey(params.lessonId)
            await prisma.systemConfig.upsert({
                where: { key },
                create: { key, value: { mode: 'custom', content: params.picked.content } },
                update: { value: { mode: 'custom', content: params.picked.content } },
            })
        }
        await writePreparedSettings(params.courseId, params.nextSettings)
    } catch (error) {
        console.error(
            `[assignment-prepared] course ${params.courseId} lesson ${params.lessonId} error:`,
            error,
        )
    }
}
