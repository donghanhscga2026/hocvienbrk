import { NextResponse } from "next/server"
import { runAffiliateLeaderboard } from "@/lib/affiliate/leaderboard"

/**
 * Cron vinh danh Affiliate: logic + khóa lượt nằm ở
 * lib/affiliate/leaderboard.ts dùng chung với runner GitHub Actions.
 * Route chỉ giữ xác thực CRON_SECRET (Bearer) và response như trước
 * (thêm trường hợp skipped khi đang có lượt khác chạy).
 */
async function handleCron(request: Request) {
  try {
    const authHeader = request.headers.get('Authorization')
    const cronSecret = process.env.CRON_SECRET
    if (!cronSecret || authHeader !== `Bearer ${cronSecret}`) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    return NextResponse.json(await runAffiliateLeaderboard())
  } catch (error) {
    console.error('[AffiliateLeaderboard] Error:', error)
    return NextResponse.json({ error: 'Internal error' }, { status: 500 })
  }
}

// Vercel Cron gọi bằng GET; bộ lập lịch ngoài có thể gọi POST — cả hai dùng chung một xử lý.
export const GET = handleCron
export const POST = handleCron
