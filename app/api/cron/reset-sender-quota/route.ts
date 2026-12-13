import { NextResponse } from "next/server"
import { withCronLogging } from '@/lib/cron-logger'
import { resetSenderQuota } from '@/lib/email/reset-sender-quota'
import { isAuthorizedRequest } from '@/lib/request-auth'

async function handler(req: Request) {
  const authResult = isAuthorizedRequest(req as Request & { nextUrl?: { searchParams: URLSearchParams } }, { secretEnv: 'CRON_SECRET' })
  if (!authResult.isAuthorized) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  try {
    const { success, message } = await resetSenderQuota()
    return NextResponse.json({ success, message })
  } catch (error: any) {
    return NextResponse.json({ success: false, error: error.message }, { status: 500 })
  }
}

export const GET = withCronLogging('reset-sender-quota', handler)
