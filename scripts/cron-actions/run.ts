/**
 * Chạy cron thẳng trên GitHub Actions, nối DB bằng DATABASE_URL, thay cho
 * đường HTTP qua Vercel (gói triệt để CPU Vercel 11/12/2026). Logic dùng
 * chung nguyên vẹn với các route app/api/cron/* — chỉ bỏ lớp xác thực HTTP
 * (Actions giữ secret trong env) và ghi CronRun với
 * triggeredBy='GITHUB_ACTIONS' để phân biệt nguồn chạy.
 *
 * PR-0 hạ tầng (nhóm a): registry lazy — mỗi job tự import() lib của mình
 * khi được gọi. Trước đây mọi lib được import tĩnh ở đầu file nên một job
 * kéo theo module chỉ chạy được trong Next (server-only/next/*) sẽ làm sập
 * toàn bộ runner kể cả khi chạy job khác. Chỉ prisma được import tĩnh vì
 * main() cần nó để ghi CronRun cho mọi job.
 *
 * Chống chạy trùng với đường HTTP dự phòng: khóa sẵn có của từng job đều
 * nằm ở tầng DB nên áp dụng cho cả hai đường (advisory lock CRM,
 * gmail_scan_lock, email_campaign_queue_lock, SKIP LOCKED + lease của
 * web-push; nhóm academy idempotent theo dedupeKey/upsert/eventKey).
 *
 * Cách chạy: npx ts-node --transpile-only -r tsconfig-paths/register \
 *   --compiler-options '{"module":"CommonJS"}' scripts/cron-actions/run.ts <job> [--dry-run]
 * job: crm-automation | gmail-watch | process-email-campaigns | web-push
 *      | db-backup (chỉ chạy tay qua workflow_dispatch)
 *      | sales-ledger | social-sync | race-sync | badge-awards
 *      | baseline-reminders (nhóm a academy)
 * (TS_NODE_PROJECT=tsconfig.cron.json đặt ở workflow.)
 */
import prisma from '@/lib/prisma'

type JobOptions = { dryRun: boolean }
type JobFn = (options: JobOptions) => Promise<unknown>

async function runCrmAutomation() {
  const [{ syncStudents }, { runAutomation }] = await Promise.all([
    import('@/lib/crm/students'),
    import('@/lib/crm/phase-three'),
  ])
  const students = await syncStudents(prisma, { id: -1, role: 'ADMIN', name: 'CRM tự động' }, true)
  return { ...await runAutomation(prisma, true), students }
}

async function runGmailWatch() {
  const requiredEnv = ['GMAIL_CLIENT_ID', 'GMAIL_CLIENT_SECRET', 'GMAIL_REFRESH_TOKEN', 'GCP_PROJECT_ID']
  const missingEnv = requiredEnv.filter(key => !process.env[key])
  if (missingEnv.length > 0) throw new Error(`Thiếu biến môi trường: ${missingEnv.join(', ')}`)

  const [{ google }, { processPaymentEmails }] = await Promise.all([
    import('googleapis'),
    import('@/lib/auto-verify'),
  ])
  const oAuth2Client = new google.auth.OAuth2(
    process.env.GMAIL_CLIENT_ID,
    process.env.GMAIL_CLIENT_SECRET,
    'http://localhost'
  )
  oAuth2Client.setCredentials({ refresh_token: process.env.GMAIL_REFRESH_TOKEN })
  const gmail = google.gmail({ version: 'v1', auth: oAuth2Client })

  const watchResponse = await gmail.users.watch({
    userId: 'me',
    requestBody: {
      topicName: `projects/${process.env.GCP_PROJECT_ID}/topics/gmail-notifications`,
      labelIds: ['INBOX'],
    },
  })
  const scanResult = await processPaymentEmails()
  return { success: true, watch: watchResponse.data, scan: scanResult }
}

async function runProcessEmailCampaigns() {
  const [{ acquireCronLock, releaseCronLock }, { runCampaignQueueUntilBudget }] = await Promise.all([
    import('@/lib/cron-logger'),
    import('@/lib/email-campaign-runner'),
  ])
  const LOCK_KEY = 'email_campaign_queue_lock'
  const LOCK_STALE_MS = 280_000
  const gotLock = await acquireCronLock(LOCK_KEY, LOCK_STALE_MS)
  if (!gotLock) {
    return { success: true, skipped: true, reason: 'Đang có lượt chạy khác xử lý, bỏ qua để tránh gửi trùng.' }
  }
  try {
    const startedAt = Date.now()
    const budgetMs = 260_000
    const runningCampaigns = await prisma.emailCampaign.findMany({
      where: { status: 'RUNNING' },
      select: { id: true, title: true },
    })
    const results: { campaignId: number; title: string; finished: boolean; batchesRun: number }[] = []
    for (const campaign of runningCampaigns) {
      const remaining = budgetMs - (Date.now() - startedAt)
      if (remaining <= 5_000) break
      const outcome = await runCampaignQueueUntilBudget(campaign.id, remaining)
      results.push({
        campaignId: campaign.id,
        title: campaign.title,
        finished: outcome.finished,
        batchesRun: outcome.batchesRun,
      })
    }
    return { success: true, processed: results.length, campaigns: results }
  } finally {
    await releaseCronLock(LOCK_KEY)
  }
}

async function runWebPush() {
  const { processWebPush } = await import('@/lib/web-push-worker')
  return processWebPush({ execute: true })
}

async function runDbBackup() {
  // Đích lưu giữ nguyên như đường cũ: Supabase Storage bucket 'uploads',
  // tiền tố backups/ (lib/backup-service.ts). Thiếu cấu hình Supabase
  // thì backup-service sẽ rơi về ghi ổ đĩa local — trên runner Actions
  // đĩa là tạm, bản sao lưu sẽ mất mà vẫn báo thành công, nên chặn
  // ngay tại đây và nêu đúng tên secret còn thiếu.
  // lib/supabase.ts chỉ đọc NEXT_PUBLIC_SUPABASE_URL /
  // NEXT_PUBLIC_SUPABASE_ANON_KEY nên kiểm tra đúng 2 tên này.
  const requiredEnv = ['NEXT_PUBLIC_SUPABASE_URL', 'NEXT_PUBLIC_SUPABASE_ANON_KEY']
  const missingEnv = requiredEnv.filter(key => !process.env[key])
  if (missingEnv.length > 0) {
    throw new Error(`Thiếu secret GitHub Actions cho sao lưu DB: ${missingEnv.join(', ')} — chưa sao lưu, không ghi đĩa tạm của runner.`)
  }
  // Import động sau khi kiểm tra env: lib/supabase.ts tạo client ngay
  // lúc import và sẽ ném lỗi nếu thiếu URL/key, làm hỏng cả các job khác.
  const { createBackup } = await import('@/lib/backup-service')
  const result = await createBackup('json')
  if (!result.success) {
    throw new Error(result.error || 'Sao lưu DB thất bại không rõ lý do.')
  }
  return result
}

// Nhóm a: academy hằng ngày (trước đây HTTP qua cron-jobs.yml + vercel.json).
// Lịch HTTP chưa gỡ trong nhánh này — chỉ gỡ sau khi dispatch thử từng job
// trên Actions cho CronRun SUCCESS (vòng sau).

async function runSalesLedger() {
  const { syncSalesLedger } = await import('@/lib/sales-ledger/sync')
  return { success: true, ...await syncSalesLedger() }
}

async function runSocialSync() {
  // Cần YOUTUBE_API_KEY trong env Actions (secret cấp ở vòng sau).
  const { syncAllConnectedAccounts } = await import('@/lib/social/youtube-sync')
  return { success: true, ...await syncAllConnectedAccounts() }
}

async function runRaceSync() {
  const { syncActiveRaces } = await import('@/lib/race/points-sync')
  return { success: true, races: await syncActiveRaces() }
}

async function runBadgeAwards() {
  const { awardBadgesForAllUsers } = await import('@/lib/badges/engine')
  return { success: true, ...await awardBadgesForAllUsers() }
}

async function runBaselineReminders() {
  const { runBaselineReminders: run } = await import('@/lib/baseline/reminder-runner')
  return { success: true, ...await run() }
}



// Nhóm b: mỗi job tự import() lib của mình (lazy) để lib kéo theo module
// chỉ chạy trong Next không làm sập các job khác của runner.
async function runResetSenderQuota() {
  const { resetSenderQuota } = await import('@/lib/email/reset-sender-quota')
  return resetSenderQuota()
}

async function runBrkExpiration() {
  const { runBrkExpiration: run } = await import('@/lib/brk/expiration')
  return run()
}

async function runScanBounces() {
  const { runScanBounces: run } = await import('@/lib/email/scan-bounces')
  const bounces = await run(3)
  // [Tối ưu Vercel gói 4, 27/12/2026] Gộp auto-lessons vào lượt hằng ngày
  // này (05:00 UTC = 12:00 giờ Việt Nam): connector GitHub không có quyền
  // sửa file workflow nên không thêm lịch 14:00 UTC riêng được. Bài tự
  // tạo idempotent theo dấu mốc ngày, kiểm tra lười ở trang học vẫn tạo
  // đúng giờ giảng viên cấu hình; lỗi auto-lessons không làm hỏng lượt
  // quét bounce.
  let autoLessons: unknown
  try {
    autoLessons = await runAutoLessons()
  } catch (error) {
    autoLessons = { error: error instanceof Error ? error.message : String(error) }
  }
  return { ...bounces, autoLessons }
}

async function runCareReminders(options: { dryRun: boolean }) {
  // Dispatch thử phải truyền --dry-run trước: lượt thật gửi nhắc cho học viên.
  const { runCareCron } = await import('@/lib/care/cron')
  return runCareCron(new Date(), { dryRun: options.dryRun })
}

async function runAffiliateMissingCommissions() {
  const { scanMissingCommissions } = await import('@/lib/affiliate/missing-commissions')
  return scanMissingCommissions()
}



// Nhóm c: mỗi job tự import() lib của mình (lazy). process-commissions đã
// có claim nguyên tử từng bản ghi từ PR #408 nên hai đường chạy song song
// không cộng ví trùng; affiliate-leaderboard có khóa lượt trong lib.
async function runProcessCommissions() {
  const { processPendingCommissions } = await import('@/lib/affiliate/process-commissions')
  const { processed, skipped, total, errors } = await processPendingCommissions()
  return {
    success: true,
    message: total === 0 ? 'No commissions to process' : 'Commissions processed',
    processed,
    skipped,
    total,
    errors: errors.length > 0 ? errors : undefined,
  }
}

async function runAffiliateLeaderboard() {
  const { runAffiliateLeaderboard: run } = await import('@/lib/affiliate/leaderboard')
  return run()
}



// Nhóm d: mỗi job tự import() lib của mình (lazy). Cả hai đều có khóa lượt
// ở tầng DB dùng chung với đường HTTP nên chạy song song không trùng.
async function runMbtcaOrchestrator() {
  const { runMbtcaCron } = await import('@/lib/brk/mbtca-cron')
  return runMbtcaCron()
}

async function runBookingReminders() {
  const { runBookingCron } = await import('@/lib/booking/cron')
  return { success: true, ...await runBookingCron() }
}





// Nhóm e: import() lazy — activation-service mang 'use server' và kéo
// nhiều lib BRK; chỉ nạp khi job này được gọi để không ảnh hưởng job khác.
// Khóa lượt brk_grace_processing_lock nằm trong lib dùng chung với route.
async function runBrkGraceProcessing() {
  const { runBrkGraceCron } = await import('@/lib/brk/grace-cron')
  return runBrkGraceCron()
}

// [Tối ưu Vercel gói 4, 27/12/2026] Tự tạo bài giảng mỗi ngày chuyển từ
// Vercel Cron (vercel.json, 14:00 UTC) sang Actions đúng chuẩn nhà.
// ensureAllAutoLessons idempotent theo dấu mốc từng ngày và kiểm tra lười
// ở trang học vẫn là đường dự phòng nếu lịch Actions bị bỏ qua/trì hoãn.
// Nhận diện khóa chủ sở hữu qua ASSIGNMENT_IMAGES_OWNER_EMAIL; workflow
// hiện tại chưa truyền secret này (connector không sửa được file
// workflow) nên khi env trống, tự suy email giảng viên từ chính các khóa
// đã có cài đặt auto-lesson trong DB — cài đặt chỉ chủ sở hữu mới tạo
// được qua route cài đặt, nên danh sách suy ra đúng phạm vi cần chạy.
async function runAutoLessons() {
  if (!process.env.ASSIGNMENT_IMAGES_OWNER_EMAIL?.trim()) {
    const rows = await prisma.systemConfig.findMany({
      where: { key: { startsWith: 'auto-lesson:course:' } },
      select: { key: true },
    })
    const courseIds = rows
      .map(row => Number(row.key.slice('auto-lesson:course:'.length)))
      .filter(id => Number.isSafeInteger(id) && id > 0)
    if (courseIds.length > 0) {
      const courses = await prisma.course.findMany({
        where: { id: { in: courseIds } },
        select: { teacher: { select: { email: true } } },
      })
      const emails = [...new Set(courses.map(c => c.teacher?.email).filter(Boolean))]
      if (emails.length > 0) {
        process.env.ASSIGNMENT_IMAGES_OWNER_EMAIL = emails.join(',')
      }
    }
  }
  const { ensureAllAutoLessons } = await import('@/lib/auto-lesson/server')
  return ensureAllAutoLessons()
}



const JOBS: Record<string, JobFn> = {
  'crm-automation': runCrmAutomation,
  'gmail-watch': runGmailWatch,
  'process-email-campaigns': runProcessEmailCampaigns,
  'web-push': runWebPush,
  'db-backup': runDbBackup,
  'sales-ledger': runSalesLedger,
  'social-sync': runSocialSync,
  'race-sync': runRaceSync,
  'badge-awards': runBadgeAwards,
  'baseline-reminders': runBaselineReminders,
  'reset-sender-quota': runResetSenderQuota,
  'brk-expiration': runBrkExpiration,
  'scan-bounces': runScanBounces,
  'care-reminders': runCareReminders,
  'affiliate-missing-commissions': runAffiliateMissingCommissions,
  'process-commissions': runProcessCommissions,
  'affiliate-leaderboard': runAffiliateLeaderboard,
  'mbtca-orchestrator': runMbtcaOrchestrator,
  'booking-reminders': runBookingReminders,
  'brk-grace-processing': runBrkGraceProcessing,
  'auto-lessons': runAutoLessons,
}

async function main() {
  const jobName = process.argv[2]
}

async function main() {
  const jobName = process.argv[2]
}

async function main() {
  const jobName = process.argv[2]
}

async function main() {
  const jobName = process.argv[2]
  const dryRun = process.argv.includes('--dry-run')
  const job = JOBS[jobName]
  if (!job) {
    console.error(`Job không hợp lệ: ${jobName}. Chọn một trong: ${Object.keys(JOBS).join(', ')}`)
    process.exit(2)
  }
  if (dryRun && jobName !== 'care-reminders') {
    // Tránh hiểu nhầm chạy thử trong khi job khác vẫn chạy thật.
    console.error('--dry-run chỉ áp dụng cho care-reminders; job này không có chế độ chạy thử.')
    process.exit(2)
  }
  if (!process.env.DATABASE_URL) {
    console.error('Thiếu DATABASE_URL — chưa cấp secret cho GitHub Actions.')
    process.exit(2)
  }

  const run = await prisma.cronRun.create({
    data: { jobName, status: 'RUNNING', triggeredBy: 'GITHUB_ACTIONS' },
  })
  const startTime = Date.now()
  try {
    const result = await job({ dryRun })
    const durationMs = Date.now() - startTime
    await prisma.cronRun.update({
      where: { id: run.id },
      data: {
        status: 'SUCCESS',
        details: JSON.parse(JSON.stringify(result ?? null)),
        durationMs,
        endedAt: new Date(),
      },
    })
    console.log(`[cron-actions] ${jobName} thành công trong ${durationMs}ms`)
    console.log(JSON.stringify(result))
  } catch (error) {
    const durationMs = Date.now() - startTime
    const errMsg = error instanceof Error ? error.message : String(error)
    await prisma.cronRun.update({
      where: { id: run.id },
      data: { status: 'FAILURE', error: errMsg, durationMs, endedAt: new Date() },
    }).catch(() => { })
    console.error(`[cron-actions] ${jobName} thất bại: ${errMsg}`)
    process.exitCode = 1
  } finally {
    await prisma.$disconnect()
  }
}

main()
