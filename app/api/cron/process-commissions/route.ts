import { NextResponse } from "next/server"
import prisma from "@/lib/prisma"
import { CommissionStatus } from "@prisma/client"
import { processPendingCommissions } from "@/lib/affiliate/process-commissions"

// [OPTIMIZE] Xử lý tuần tự từng khoản hoa hồng đang chờ — có thể vượt giới
// hạn thời gian mặc định khi số khoản tồn đọng lớn.
export const maxDuration = 300

export async function POST(request: Request) {
    try {
        const authHeader = request.headers.get('Authorization')
        const cronSecret = process.env.CRON_SECRET

        if (!cronSecret || authHeader !== `Bearer ${cronSecret}`) {
            return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
        }

        // Logic + claim nguyên tử nằm ở lib dùng chung với runner Actions.
        const { processed, skipped, total, errors } = await processPendingCommissions()

        console.log(`[Cron] Processed ${processed}/${total} commissions (skipped ${skipped})`)

        return NextResponse.json({
            message: total === 0 ? 'No commissions to process' : 'Commissions processed',
            processed,
            skipped,
            total,
            errors: errors.length > 0 ? errors : undefined
        })

    } catch (error) {
        console.error('[Cron] Process commissions error:', error)
        return NextResponse.json({
            error: 'Internal server error'
        }, { status: 500 })
    }
}

// GET để kiểm tra status (Affiliate v2 — GĐ5: yêu cầu CRON_SECRET như bản POST)
export async function GET(request: Request) {
    try {
        const authHeader = request.headers.get('Authorization')
        const cronSecret = process.env.CRON_SECRET
        if (!cronSecret || authHeader !== `Bearer ${cronSecret}`) {
            return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
        }

        const now = new Date()
        
        const stats = await prisma.affiliateCommission.groupBy({
            by: ['status'],
            _count: true,
            _sum: { netAmount: true }
        })

        const pendingCount = stats.find(s => s.status === CommissionStatus.PENDING)?._count || 0
        const pendingAmount = stats.find(s => s.status === CommissionStatus.PENDING)?._sum.netAmount || 0
        const availableCount = stats.find(s => s.status === CommissionStatus.AVAILABLE)?._count || 0
        const availableAmount = stats.find(s => s.status === CommissionStatus.AVAILABLE)?._sum.netAmount || 0

        const readyToProcess = await prisma.affiliateCommission.count({
            where: {
                status: CommissionStatus.PENDING,
                availableAt: { lte: now }
            }
        })

        return NextResponse.json({
            stats: {
                pending: { count: pendingCount, amount: pendingAmount },
                available: { count: availableCount, amount: availableAmount },
                readyToProcess
            }
        })

    } catch (error) {
        console.error('[Cron] Stats error:', error)
        return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
    }
}
