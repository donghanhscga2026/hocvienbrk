import { unstable_cache } from 'next/cache'
import prisma from '@/lib/prisma'

/**
 * Dữ liệu vinh danh công khai dùng chung cho trang /vinh-danh và
 * GET /api/affiliate/leaderboard.
 *
 * [Tối ưu Vercel gói S] Snapshot vinh danh chỉ được cron tính lại mỗi ngày
 * (kỳ hiện tại) hoặc đã chốt (kỳ trước), nên giữ ở Data Cache 300 giây thay
 * vì 2–3 truy vấn DB ở mỗi lượt xem. Chỉ lấy đúng trường hiển thị công khai;
 * tên/ảnh của cộng tác viên ẩn tên vẫn bị che ở tầng hiển thị như trước
 * (showOnLeaderboard). Đánh đổi: snapshot mới hoặc lựa chọn ẩn tên vừa đổi
 * hiện ra chậm nhất sau ~5 phút.
 */
export interface LeaderboardEntry {
  id: number
  userId: number
  rank: number
  gmv: number
  commissionEarned: number
  orderCount: number
  user: { id: number; name: string | null; image: string | null; showOnLeaderboard: boolean }
}

export interface LeaderboardBadge {
  userId: number
  id: number
  name: string
  description: string | null
  icon: string | null
}

/** Các kỳ có dữ liệu vinh danh, mới nhất trước (tối đa 12 kỳ). */
export const getLeaderboardPeriods = unstable_cache(
  async (): Promise<string[]> => {
    const rows = await prisma.leaderboardSnapshot.groupBy({
      by: ['period'],
      orderBy: { period: 'desc' },
      take: 12,
    })
    return rows.map((r) => r.period)
  },
  ['affiliate-leaderboard-periods-v1'],
  { revalidate: 300, tags: ['affiliate-leaderboard'] },
)

/** Snapshot + huy hiệu của một kỳ, xếp theo hạng (tối đa 100 dòng). */
export const getLeaderboardSnapshot = unstable_cache(
  async (period: string): Promise<{ entries: LeaderboardEntry[]; badges: LeaderboardBadge[] }> => {
    const snapshots = await prisma.leaderboardSnapshot.findMany({
      where: { period },
      select: {
        id: true,
        userId: true,
        rank: true,
        gmv: true,
        commissionEarned: true,
        orderCount: true,
        user: { select: { id: true, name: true, image: true, showOnLeaderboard: true } },
      },
      orderBy: { rank: 'asc' },
      take: 100,
    })
    const userIds = snapshots.map((s) => s.userId)
    const userBadges = userIds.length
      ? await prisma.userBadge.findMany({
          where: { userId: { in: userIds }, period },
          select: {
            userId: true,
            badge: { select: { id: true, name: true, description: true, icon: true } },
          },
        })
      : []
    return {
      entries: snapshots,
      badges: userBadges.map((ub) => ({ userId: ub.userId, ...ub.badge })),
    }
  },
  ['affiliate-leaderboard-snapshot-v1'],
  { revalidate: 300, tags: ['affiliate-leaderboard'] },
)
