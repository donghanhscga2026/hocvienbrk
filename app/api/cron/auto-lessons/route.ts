import { NextResponse } from 'next/server'
import { ensureAllAutoLessons } from '@/lib/auto-lesson/server'

/**
 * Cron tự tạo bài giảng mỗi ngày cho các khóa của chủ sở hữu đã bật lịch.
 * Chạy 14:00 UTC = 21:00 giờ Việt Nam (giờ tạo mặc định) làm lưới đỡ;
 * giờ tạo giảng viên tự chỉnh khác đi vẫn chạy nhờ kiểm tra lười khi mở
 * trang quản trị/trang học. Bảo vệ bằng CRON_SECRET (Bearer). Idempotent
 * theo dấu mốc từng ngày nên gọi lặp không tạo trùng.
 */
async function handleCron(request: Request) {
    try {
        const authHeader = request.headers.get('Authorization')
        const cronSecret = process.env.CRON_SECRET
        if (!cronSecret || authHeader !== `Bearer ${cronSecret}`) {
            return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
        }
        const result = await ensureAllAutoLessons()
        return NextResponse.json({ success: true, ...result })
    } catch (error) {
        console.error('[CRON auto-lessons] Error:', error)
        return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
    }
}

// Vercel Cron gọi bằng GET; bộ lập lịch ngoài có thể gọi POST — cả hai dùng chung một xử lý.
export const GET = handleCron
export const POST = handleCron
