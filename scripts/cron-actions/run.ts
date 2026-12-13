/**
 * Chạy 4 cron nhịp 15 phút thẳng trên GitHub Actions, nối DB bằng
 * DATABASE_URL, thay cho đường HTTP qua Vercel (gói triệt để CPU Vercel
 * 11/12/2026). Logic dùng chung nguyên vẹn với các route
 * app/api/cron/{crm-automation,gmail-watch,process-email-campaigns,web-push}
 * — chỉ bỏ lớp xác thực HTTP (Actions giữ secret trong env) và ghi
 * CronRun với triggeredBy='GITHUB_ACTIONS' để phân biệt nguồn chạy.
 *
 * Chống chạy trùng với đường HTTP dự phòng: khóa sẵn có của từng job
 * (advisory lock CRM, gmail_scan_lock, email_campaign_queue_lock,
 * SKIP LOCKED + lease của web-push) đều nằm ở tầng DB nên áp dụng cho
 * cả hai đường.
 *
 * Cách chạy: npx ts-node --transpile-only -r tsconfig-paths/register \
 *   --compiler-options '{"module":"CommonJS"}' scripts/cron-actions/run.ts <job>
 * job ∈ crm-automation | gmail-watch | process-email-campaigns | web-push
 *       | db-backup (gói M 13/12/2026, chỉ chạy tay qua workflow_dispatch:
 *         sao lưu JSON toàn bảng lên Supabase Storage như đường cũ
 *         /api/admin/backup, không còn chạy trong request Vercel;
 *         đường cũ vẫn giữ nguyên cho admin bấm tay)
 */
import { google } from 'googleapis'
import prisma from '@/lib/prisma'
import { acquireCronLock, releaseCronLock } from '@/lib/cron-logger'
import { syncStudents } from '@/lib/crm/students'
import { runAutomation } from '@/lib/crm/phase-three'
import { processPaymentEmails } from '@/lib/auto-verify'
import { runCampaignQueueUntilBudget } from '@/lib/email-campaign-runner'
import { processWebPush } from '@/lib/web-push-worker'

type JobName = 'crm-automation' | 'gmail-watch' | 'process-email-campaigns' | 'web-push' | 'db-backup'

async function runCrmAutomation() {
  const students = await syncStudents(prisma, { id: -1, role: 'ADMIN', name: 'CRM tự động' }, true)
  return { ...await runAutomation(prisma, true), students }
}

async function runGmailWatch() {
  const requiredEnv = ['GMAIL_CLIENT_ID', 'GMAIL_CLIENT_SECRET', 'GMAIL_REFRESH_TOKEN', 'GCP_PROJECT_ID']
  const missingEnv = requiredEnv.filter(key => !process.env[key])
  if (missingEnv.length > 0) throw new Error(`Thiếu biến môi trường: ${missingEnv.join(', ')}`)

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

const JOBS: Record<JobName, () => Promise<unknown>> = {
  'crm-automation': runCrmAutomation,
  'gmail-watch': runGmailWatch,
  'process-email-campaigns': runProcessEmailCampaigns,
  'web-push': runWebPush,
  'db-backup': runDbBackup,
}

async function main() {
  const jobName = process.argv[2] as JobName
  const job = JOBS[jobName]
  if (!job) {
    console.error(`Job không hợp lệ: ${jobName}. Chọn một trong: ${Object.keys(JOBS).join(', ')}`)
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
    const result = await job()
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
