import { NextResponse } from 'next/server'
import { withCronLogging } from '@/lib/cron-logger'
import { runScanBounces } from '@/lib/email/scan-bounces'
import { isAuthorizedRequest } from '@/lib/request-auth'

export const runtime = "nodejs"

async function handler(req: Request) {
  const authResult = isAuthorizedRequest(req as Request & { nextUrl?: { searchParams: URLSearchParams } }, { secretEnv: 'CRON_SECRET' })
  if (!authResult.isAuthorized) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  try {
    return NextResponse.json(await runScanBounces(3))
  } catch (error: any) {
    console.error('[ScanBounces] Cron error:', error)
    return NextResponse.json({ success: false, error: error.message }, { status: 500 })
  }
}

export const GET = withCronLogging('scan-bounces', handler)
