import { NextResponse } from 'next/server'
import { withCronLogging } from '@/lib/cron-logger'
import { runBrkGraceCron } from '@/lib/brk/grace-cron'

export const maxDuration = 300

async function handler(request: Request) {
  const authHeader = request.headers.get('Authorization')
  if (authHeader !== `Bearer ${process.env.CRON_SECRET?.trim()}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  try {
    // Khóa lượt + ngân sách xử lý + Telegram nằm ở lib dùng chung với
    // runner Actions; lib tự gửi Telegram báo lỗi rồi ném lại.
    return NextResponse.json(await runBrkGraceCron())
  } catch {
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

export const GET = withCronLogging('brk-grace-processing', handler)
