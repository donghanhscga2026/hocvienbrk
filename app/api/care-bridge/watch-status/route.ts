import { NextResponse } from 'next/server'

import prisma from '@/lib/prisma'
import { CARE_ZALO_DIRECT_ENABLED, careZaloDirectLockedResponse } from '@/lib/care/zalo-direct'

export const dynamic = 'force-dynamic'

/**
 * Đầu mối trạng thái siêu nhẹ cho cơ chế dò sự kiện của trợ lý lớp:
 * chỉ trả MÃ MỚI NHẤT (số nguyên) của tin riêng, tin nhóm và thông tin
 * bài học mới nhất của khóa 97 — tuyệt đối không trả nội dung tin,
 * tên người gửi hay bất kỳ dữ liệu cá nhân nào. Nhờ vậy đầu mối này
 * không cần khóa bí mật: bên dò so mã với mốc đã lưu, thấy mã nhích
 * lên là đánh thức trợ lý vào đọc nội dung bằng kênh có kiểm soát.
 */
export async function GET() {
  if (!CARE_ZALO_DIRECT_ENABLED) return careZaloDirectLockedResponse()
  try {
    const [dm, group, lessonCount, latestLesson] = await Promise.all([
      prisma.zaloCareInbound.findFirst({ orderBy: { id: 'desc' }, select: { id: true } }),
      prisma.zaloGroupInbound.findFirst({ orderBy: { id: 'desc' }, select: { id: true } }),
      prisma.lesson.count({ where: { courseId: 97 } }),
      prisma.lesson.findFirst({
        where: { courseId: 97 },
        orderBy: { order: 'desc' },
        select: { order: true, title: true },
      }),
    ])
    return NextResponse.json(
      {
        dm: { latestId: dm?.id ?? 0 },
        group: { latestId: group?.id ?? 0 },
        lesson97: {
          count: lessonCount,
          latestOrder: latestLesson?.order ?? 0,
          latestTitle: latestLesson?.title ?? null,
        },
      },
      { headers: { 'Cache-Control': 'no-store' } },
    )
  } catch (error) {
    console.error('[care-bridge/watch-status] Lỗi đọc trạng thái:', error)
    return NextResponse.json({ error: 'Không đọc được trạng thái.' }, { status: 500 })
  }
}
