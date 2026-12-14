import { z } from 'zod'
import { authorizeBridgeRequest, bridgeJson, parseBridgeBody } from '@/lib/care/bridge-http'
import { receiveGroupInbound } from '@/lib/care/bridge-store'
import { CARE_ZALO_DIRECT_ENABLED, careZaloDirectLockedResponse } from '@/lib/care/zalo-direct'
export const dynamic = 'force-dynamic'

const bodySchema = z.object({
  groupId: z.string().min(1).max(100),
  groupName: z.string().max(200).nullable().optional(),
  zaloMsgId: z.string().min(1).max(200),
  senderZaloId: z.string().min(1).max(100),
  senderName: z.string().max(200).nullable().optional(),
  text: z.string().min(1).max(4000),
  mentionsNick: z.boolean().optional(),
}).strict()

/**
 * Care Bridge 1.2.0 đẩy tin nhắn trong nhóm Zalo được theo dõi (ký HMAC):
 * chống trùng theo zaloMsgId, khớp học viên theo lịch sử lệnh đã gửi,
 * chỉ lưu để trợ lý đọc và xử lý theo kịch bản lớp — không tạo CrmRequest.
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
    const result = await receiveGroupInbound({
      groupId: parsed.data.groupId,
      groupName: parsed.data.groupName ?? null,
      zaloMsgId: parsed.data.zaloMsgId,
      senderZaloId: parsed.data.senderZaloId,
      senderName: parsed.data.senderName ?? null,
      text: parsed.data.text,
      mentionsNick: parsed.data.mentionsNick ?? false,
    })
    return bridgeJson(result, result.duplicated ? 200 : 201)
  } catch (error) {
    console.error('[care-bridge group-inbound]', error instanceof Error ? error.name : 'Unknown error')
    return bridgeJson({ error: 'Không tiếp nhận được tin nhóm lúc này.' }, 500)
  }
}
