import { acquireCronLock, releaseCronLock } from '@/lib/cron-logger'
import { runMbtcaOrchestrator } from './mbtca-orchestrator-service'

const LOCK_KEY = 'mbtca_orchestrator_lock'
// Lớn hơn maxDuration của route HTTP — tránh 2 nguồn kích hoạt cron
// (GitHub Actions + dịch vụ cron ngoài chạy song song để dự phòng) cùng
// xử lý 1 cycle một lúc, từng gây lỗi "Unique constraint failed" trên
// mbtcaWorkflowRun.upsert().
const LOCK_STALE_MS = 290_000

/**
 * Lượt cron MB TCA orchestrator dùng chung cho route HTTP
 * /api/cron/mbtca-orchestrator và runner GitHub Actions — nhóm d chuyển
 * cron giờ sang Actions. Giữ nguyên khóa + Telegram báo lỗi của route cũ:
 * không lấy được khóa trả skipped; lỗi thì gửi Telegram rồi ném lại để
 * caller (route trả 500 / runner ghi CronRun FAILURE) xử lý tiếp.
 */
export async function runMbtcaCron(now = new Date()) {
  const gotLock = await acquireCronLock(LOCK_KEY, LOCK_STALE_MS)
  if (!gotLock) {
    return { success: true, skipped: true, reason: 'Đang có lượt chạy khác xử lý, bỏ qua để tránh xung đột.' }
  }

  try {
    const result = await runMbtcaOrchestrator(now)
    return { success: true, ...result }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    console.error('MB TCA orchestrator failed:', error)
    try {
      const { sendTelegramAdmin } = await import('@/lib/notifications')
      await sendTelegramAdmin(`❌ <b>[CRON] MB TCA FAILED</b>\n⚠️ ${message}`)
    } catch (notifyErr) {
      console.error('❌ mbtca-orchestrator: Failed to send Telegram error notification:', notifyErr)
    }
    throw error
  } finally {
    await releaseCronLock(LOCK_KEY)
  }
}
