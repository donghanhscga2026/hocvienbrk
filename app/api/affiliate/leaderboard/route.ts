import { NextRequest, NextResponse } from "next/server"
import { getLeaderboardSnapshot } from "@/lib/affiliate/leaderboard-public"

/**
 * GET /api/affiliate/leaderboard?period=YYYY-MM
 * Bảng vinh danh công khai. Tôn trọng lựa chọn ẩn tên của CTV
 * (user.showOnLeaderboard = false → hiển thị "CTV ẩn danh").
 *
 * [Tối ưu Vercel gói S] Dữ liệu snapshot dùng chung Data Cache 300 giây với
 * trang /vinh-danh, đồng thời cho CDN giữ response 300 giây (khóa theo URL
 * gồm period; response không chứa dữ liệu session/tenant). Đánh đổi: số
 * liệu mới hoặc lựa chọn ẩn tên vừa đổi hiện ra chậm nhất sau ~5 phút.
 */
export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url)
    const period = searchParams.get('period') || latestPeriod()

    const { entries: snapshots, badges: userBadges } = await getLeaderboardSnapshot(period)

    const badgeMap = new Map<number, Array<{ name: string; icon: string | null }>>()
    for (const ub of userBadges) {
      const arr = badgeMap.get(ub.userId) || []
      arr.push({ name: ub.name, icon: ub.icon })
      badgeMap.set(ub.userId, arr)
    }

    return NextResponse.json(
      {
        period,
        entries: snapshots.map(s => ({
          rank: s.rank,
          gmv: Number(s.gmv),
          name: s.user.showOnLeaderboard ? (s.user.name || `CTV #${s.userId}`) : 'CTV ẩn danh',
          badges: badgeMap.get(s.userId) || []
        }))
      },
      { headers: { 'Cache-Control': 'public, max-age=0, s-maxage=300, stale-while-revalidate=600' } },
    )
  } catch (error) {
    console.error('[API] Leaderboard error:', error)
    return NextResponse.json({ error: 'Internal error' }, { status: 500 })
  }
}

function latestPeriod(): string {
  const now = new Date()
  const prev = new Date(now.getFullYear(), now.getMonth() - 1, 1)
  return `${prev.getFullYear()}-${String(prev.getMonth() + 1).padStart(2, '0')}`
}
