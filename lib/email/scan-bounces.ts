import { processBounceEmails } from '@/lib/email-campaign-runner'

/**
 * Quét email bounce 3 ngày gần nhất. Wrapper dùng chung cho route HTTP
 * /api/cron/scan-bounces và runner GitHub Actions — nhóm b chuyển cron
 * sang Actions. Hình dạng kết quả giữ nguyên response của route cũ.
 */
export async function runScanBounces(scanDays = 3) {
  const stats = await processBounceEmails(scanDays)
  return {
    success: true,
    scanned: stats.scanned,
    hardBounced: stats.hardBounced,
    softBounced: stats.softBounced,
    fakeEmails: stats.fakeEmails,
    errors: stats.errors,
    senderDetails: stats.senderDetails?.map((s: any) => ({
      email: s.email,
      scanned: s.scanned,
      hardBounced: s.hardBounced,
      softBounced: s.softBounced,
      error: s.error,
    })),
  }
}
