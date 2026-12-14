import { z } from 'zod'
import { authorizeBridgeRequest, bridgeJson, parseBridgeBody } from '@/lib/care/bridge-http'
import { reportCommand, reportGroupPost } from '@/lib/care/bridge-store'
import { CARE_ZALO_DIRECT_ENABLED, careZaloDirectLockedResponse } from '@/lib/care/zalo-direct'
export const dynamic = 'force-dynamic'

const bodySchema = z.object({
  commandId: z.number().int().positive().optional(),
  groupPostId: z.number().int().positive().optional(),
  ok: z.boolean(),
  error: z.string().max(500).nullable().optional(),
  zaloUserId: z.string().max(100).nullable().optional(),
  zaloMsgId: z.string().max(100).nullable().optional(),
}).strict().refine(
  (v) => (v.commandId == null) !== (v.groupPostId == null),
  { message: 'Phải có đúng một trong hai: commandId hoặc groupPostId.' },
)

/**
 * Care Bridge báo kết quả 1 lệnh (ký HMAC): IN_FLIGHT → SENT hoặc
 * FAILED. Lệnh gửi riêng kèm zaloUserId của người nhận (nếu bridge
 * biết) để website khớp hội thoại đến sau này về đúng học viên; lệnh
 * đăng nhóm kèm zaloMsgId của bài đã đăng.
 */
export async function POST(request: Request) {
  if (!CARE_ZALO_DIRECT_ENABLED) return careZaloDirectLockedResponse()
  const auth = await authorizeBridgeRequest(request)
  if (!auth.ok) return auth.response
  const raw = parseBridgeBody(auth.rawBody)
  if (!raw) return bridgeJson({ error: 'Nội dung JSON không hợp lệ.' }, 400)
  const parsed = bodySchema.safeParse(raw)
  if (!parsed.success) return bridgeJson({ error: parsed.error.issues[0]?.message || 'Dữ liệu không hợp lệ.' }, 400)
  try {
    if (parsed.data.groupPostId != null) {
      const result = await reportGroupPost({
        groupPostId: parsed.data.groupPostId,
        ok: parsed.data.ok,
        error: parsed.data.error ?? null,
        zaloMsgId: parsed.data.zaloMsgId ?? null,
      })
      return bridgeJson(result, result.applied ? 200 : 409)
    }
    const result = await reportCommand({
      commandId: parsed.data.commandId as number,
      ok: parsed.data.ok,
      error: parsed.data.error ?? null,
      zaloUserId: parsed.data.zaloUserId ?? null,
    })
    return bridgeJson(result, result.applied ? 200 : 409)
  } catch (error) {
    console.error('[care-bridge report]', error instanceof Error ? error.name : 'Unknown error')
    return bridgeJson({ error: 'Không ghi nhận được kết quả lúc này.' }, 500)
  }
}
