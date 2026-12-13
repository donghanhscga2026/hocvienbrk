import { NextResponse } from 'next/server'
import { withCronLogging } from '@/lib/cron-logger'
import { runMbtcaCron } from '@/lib/brk/mbtca-cron'

export const maxDuration = 300

async function handler(request: Request) {
  const authHeader = request.headers.get('Authorization')
  if (authHeader !== `Bearer ${process.env.CRON_SECRET?.trim()}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  try {
    // Khóa lượt + Telegram báo lỗi nằm ở lib dùng chung với runner Actions.
    return NextResponse.json(await runMbtcaCron())
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    return NextResponse.json({ success: false, error: message }, { status: 500 })
  }
}

export const GET = withCronLogging('mbtca-orchestrator', handler)
