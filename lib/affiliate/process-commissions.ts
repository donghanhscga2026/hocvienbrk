import prisma from "@/lib/prisma"
import { CommissionStatus } from "@prisma/client"

/**
 * Nhả hoa hồng PENDING đã tới hạn sang AVAILABLE và cộng ví affiliate.
 * Logic dùng chung cho route HTTP /api/cron/process-commissions và runner
 * GitHub Actions (scripts/cron-actions/run.ts) — gói M tối ưu CPU Vercel.
 *
 * Claim nguyên tử (13/12/2026): hai đường chạy song song (cron-jobs.yml +
 * affiliate-daily.yml cùng gọi 01:20 UTC, sắp thêm đường Actions) trước đây
 * cùng đọc một bản ghi PENDING rồi cùng cộng ví. Nay mỗi bản ghi được
 * "giành" bằng updateMany có điều kiện status=PENDING ngay trong
 * transaction: chỉ runner nào đổi được trạng thái (count=1) mới cộng ví,
 * runner còn lại thấy count=0 và bỏ qua. Ngữ nghĩa tiền giữ nguyên.
 */
export async function processPendingCommissions(now = new Date()) {
  const pendingCommissions = await prisma.affiliateCommission.findMany({
    where: {
      status: CommissionStatus.PENDING,
      availableAt: { lte: now },
    },
  })

  let processed = 0
  let skipped = 0
  const errors: string[] = []

  for (const commission of pendingCommissions) {
    try {
      const claimed = await prisma.$transaction(async (tx) => {
        // Giành bản ghi: chỉ một runner chuyển được PENDING -> AVAILABLE.
        const claim = await tx.affiliateCommission.updateMany({
          where: { id: commission.id, status: CommissionStatus.PENDING },
          data: { status: CommissionStatus.AVAILABLE },
        })
        if (claim.count === 0) return false

        // Cập nhật wallet: chuyển từ pendingBalance -> balance
        const wallet = await tx.affiliateWallet.findUnique({
          where: { userId: commission.affiliateId },
        })

        if (wallet) {
          await tx.affiliateWallet.update({
            where: { userId: commission.affiliateId },
            data: {
              balance: { increment: commission.netAmount },
              pendingBalance: {
                decrement: Math.min(commission.netAmount, wallet.pendingBalance),
              },
              totalEarned: { increment: commission.netAmount },
            },
          })

          // Ghi transaction log
          await tx.affiliateTransaction.create({
            data: {
              walletId: wallet.id,
              amount: commission.netAmount,
              type: 'COMMISSION',
              description: (commission as { kind?: string }).kind === 'GRATITUDE'
                ? `Hoa hồng tri ân đơn #${commission.conversionId}`
                : `Hoa hồng trực tiếp đơn #${commission.conversionId}`,
              refId: String(commission.id),
              balanceBefore: wallet.balance,
              balanceAfter: wallet.balance + commission.netAmount,
            },
          })
        }
        return true
      })

      if (claimed) processed++
      else skipped++
    } catch (error) {
      errors.push(`Commission #${commission.id}: ${String(error)}`)
    }
  }

  return { processed, skipped, total: pendingCommissions.length, errors }
}
