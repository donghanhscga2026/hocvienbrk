import { NextResponse } from "next/server"
import { withCronLogging } from "@/lib/cron-logger"
import { scanMissingCommissions } from "@/lib/affiliate/missing-commissions"

/**
 * Quét tuần affiliate: logic nằm ở lib/affiliate/missing-commissions.ts
 * dùng chung với runner GitHub Actions. Route chỉ giữ xác thực
 * CRON_SECRET (Bearer) và hình dạng response như trước.
 */
async function handler(request: Request) {
  try {
    const authHeader = request.headers.get("authorization")
    if (authHeader !== `Bearer ${process.env.CRON_SECRET?.trim()}`) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    }

    return NextResponse.json(await scanMissingCommissions())
  } catch (error) {
    console.error("[AffiliateWeeklyCheck] error:", error)
    return NextResponse.json({ error: "Internal error" }, { status: 500 })
  }
}

export const POST = withCronLogging("affiliate-missing-commissions", handler)
