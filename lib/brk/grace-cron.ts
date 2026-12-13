import { acquireCronLock, releaseCronLock } from '@/lib/cron-logger'
import { processGracePeriodExpirations } from './activation-service'

const LOCK_KEY = 'brk_grace_processing_lock'
// Lớn hơn ngân sách xử lý 260 giây bên dưới để khóa treo chỉ mở lại khi
// lượt cũ chắc chắn đã chết.
const LOCK_STALE_MS = 360_000
// Chừa dư so với maxDuration 300 giây của route HTTP để dừng gọn trước khi
// Vercel cắt ngang — xem comment trong processGracePeriodExpirations
// (activation-service.ts). Runner Actions giữ cùng ngân sách để hành vi
// hai đường giống nhau; phần còn lại lượt sau xử lý tiếp.
const GRACE_PROCESSING_BUDGET_MS = 260_000

/**
 * Lượt cron xử lý hết hạn grace BRK dùng chung cho route HTTP
 * /api/cron/brk-grace-processing và runner GitHub Actions — nhóm e chuyển
 * cron sang Actions. Giữ nguyên Telegram tổng kết/báo lỗi của route cũ:
 * không lấy được khóa trả skipped; lỗi thì gửi Telegram rồi ném lại để
 * caller (route trả 500 / runner ghi CronRun FAILURE) xử lý tiếp.
 *
 * Còn nợ (ghi rõ, chưa làm trong nhánh này): claim nguyên tử từng thành
 * viên bằng pg_advisory_xact_lock(hashtext('grace:'||autoId)) trong cùng
 * transaction kiểm tra + hoàn phí. processGracePeriodExpirations hiện xử
 * lý mỗi thành viên bằng nhiều lệnh ghi rời (hoàn phí, timeline, hoa hồng
 * tuyến trên qua prisma toàn cục, không phải một transaction duy nhất)
 * nên bọc claim đúng nghĩa phải tái cấu trúc hàm đó hoặc thêm unique
 * index chống hoàn trùng — việc của migration/PR riêng. Khóa lượt ở đây
 * chặn hai lượt chạy song song trong giai đoạn chuyển đổi, nhưng
 * acquireCronLock không nguyên tử tuyệt đối (đọc-rồi-ghi SystemConfig)
 * nên chưa thay thế được claim từng thành viên.
 */
export async function runBrkGraceCron(now = new Date()) {
  const gotLock = await acquireCronLock(LOCK_KEY, LOCK_STALE_MS)
  if (!gotLock) {
    return { success: true, skipped: true, reason: 'Đang có lượt chạy khác xử lý, bỏ qua để tránh hoàn phí trùng.' }
  }

  try {
    const result = await processGracePeriodExpirations(now, undefined, undefined, GRACE_PROCESSING_BUDGET_MS)

    const { sendTelegramAdmin } = await import('@/lib/notifications')
    const details = result as Record<string, unknown>
    await sendTelegramAdmin(
      `✅ <b>[CRON] BRK Grace Processing</b>\n` +
      `📊 Kết quả: ${JSON.stringify(details)}`
    )

    return { success: true, ...result }
  } catch (error) {
    console.error('BRK grace processing error:', error)
    try {
      const { sendTelegramAdmin } = await import('@/lib/notifications')
      const errMsg = error instanceof Error ? error.message : String(error)
      await sendTelegramAdmin(`❌ <b>[CRON] BRK Grace Processing FAILED</b>\n⚠️ ${errMsg}`)
    } catch (notifyErr) {
      console.error('❌ brk-grace-processing: Failed to send Telegram error notification:', notifyErr)
    }
    throw error
  } finally {
    await releaseCronLock(LOCK_KEY)
  }
}
