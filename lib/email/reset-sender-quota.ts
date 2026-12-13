import prisma from '@/lib/prisma'

/**
 * Reset quota gửi email hằng ngày của mọi sender (sentToday về 0).
 * Logic dùng chung cho route HTTP /api/cron/reset-sender-quota và runner
 * GitHub Actions (scripts/cron-actions/run.ts) — nhóm b chuyển cron sang
 * Actions để giảm CPU Vercel. Idempotent: chạy lại trong ngày chỉ đặt lại
 * sentToday = 0 và cập nhật lastResetAt.
 */
export async function resetSenderQuota(now = new Date()) {
  const result = await prisma.emailSender.updateMany({
    data: {
      sentToday: 0,
      lastResetAt: now,
    },
  })
  return { success: true, message: 'Đã reset quota gửi email.', reset: result.count }
}
