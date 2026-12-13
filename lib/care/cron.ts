import { runCareReminders } from './runner'
import { processDueFollowUps } from './followup-runner'

/**
 * Lượt cron Care Engine: quét 6 luật chăm sóc và xử lý hẹn giờ theo dõi
 * đã tới hạn trong cùng một lượt. Wrapper dùng chung cho route HTTP
 * /api/cron/care-reminders và runner GitHub Actions — nhóm b chuyển cron
 * sang Actions.
 *
 * Mặc định dry-run (chỉ đếm số sẽ gửi, không gửi thật): route HTTP chỉ
 * chạy thật khi có ?execute=1, runner chỉ chạy thật khi không truyền
 * --dry-run. Dispatch thử trên Actions phải dry-run trước vì lượt thật
 * gửi nhắc cho học viên.
 */
export async function runCareCron(now = new Date(), options: { dryRun?: boolean } = {}) {
  const dryRun = options.dryRun !== false
  const result = await runCareReminders(now, { dryRun })
  const followUps = await processDueFollowUps(now, { dryRun })
  return { success: true, ...result, followUps }
}
