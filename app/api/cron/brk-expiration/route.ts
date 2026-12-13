import { NextResponse } from 'next/server'
import { withCronLogging } from '@/lib/cron-logger'
import { runBrkExpiration } from '@/lib/brk/expiration'
import { isAuthorizedRequest } from '@/lib/request-auth'

async function handler(request: Request) {
  try {
    const authResult = isAuthorizedRequest(request as Request & { nextUrl?: { searchParams: URLSearchParams } }, { secretEnv: 'CRON_SECRET' })
    if (!authResult.isAuthorized) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    // Logic + Telegram nằm ở lib dùng chung với runner Actions; lib tự
    // gửi Telegram báo lỗi rồi ném lại, route chỉ trả 500 như trước.
    const result = await runBrkExpiration()
    return NextResponse.json(result)
  } catch {
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

export const GET = withCronLogging('brk-expiration', handler)
