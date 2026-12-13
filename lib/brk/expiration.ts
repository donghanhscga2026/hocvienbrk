import prisma from '@/lib/prisma'

/**
 * Đánh dấu EXPIRED cho các hệ BRK đang ACTIVE đã quá expiresAt, kèm báo
 * Telegram cho admin. Logic dùng chung cho route HTTP
 * /api/cron/brk-expiration và runner GitHub Actions — nhóm b chuyển cron
 * sang Actions. Hành vi giữ nguyên bản route cũ: thành công thì gửi
 * Telegram tổng kết; lỗi thì gửi Telegram báo lỗi rồi ném lại để caller
 * (route trả 500 / runner ghi CronRun FAILURE) xử lý tiếp.
 */
export async function runBrkExpiration(now = new Date()) {
  try {
    const expired = await prisma.system.updateMany({
      where: {
        status: 'ACTIVE',
        expiresAt: { lte: now },
      },
      data: { status: 'EXPIRED' },
    })

    const { sendTelegramAdmin } = await import('@/lib/notifications')
    await sendTelegramAdmin(
      `✅ <b>[CRON] BRK Expiration</b>\n` +
      `📊 Hết hạn: ${expired.count} thành viên`
    )

    return { success: true, expired: expired.count }
  } catch (error) {
    console.error('BRK expiration error:', error)
    try {
      const { sendTelegramAdmin } = await import('@/lib/notifications')
      const errMsg = error instanceof Error ? error.message : String(error)
      await sendTelegramAdmin(`❌ <b>[CRON] BRK Expiration FAILED</b>\n⚠️ ${errMsg}`)
    } catch (notifyErr) {
      console.error('❌ brk-expiration: Failed to send Telegram error notification:', notifyErr)
    }
    throw error
  }
}
