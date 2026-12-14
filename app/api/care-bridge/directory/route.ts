import { z } from 'zod'
import { authorizeBridgeRequest, bridgeJson, parseBridgeBody } from '@/lib/care/bridge-http'
import { saveBridgeDirectory } from '@/lib/care/bridge-store'
import { CARE_ZALO_DIRECT_ENABLED, careZaloDirectLockedResponse } from '@/lib/care/zalo-direct'
export const dynamic = 'force-dynamic'

const memberSchema = z.object({
  zaloUserId: z.string().min(1).max(100),
  displayName: z.string().max(200).nullable().optional(),
  zaloName: z.string().max(200).nullable().optional(),
}).strict()

const groupSchema = z.object({
  groupId: z.string().min(1).max(100),
  name: z.string().max(300).nullable().optional(),
  totalMember: z.number().int().min(0).max(100000).nullable().optional(),
  members: z.array(memberSchema).max(2000),
}).strict()

const bodySchema = z.object({
  groups: z.array(groupSchema).max(100),
}).strict()

/**
 * Care Bridge đồng bộ danh bạ nhóm Zalo về website (ký HMAC): các nhóm
 * nick phụ đang tham gia + thành viên từng nhóm (Zalo ID + tên hiển
 * thị). Website lưu làm căn cứ khớp học viên với Zalo ID lấy từ nhóm,
 * để sinh lệnh gửi thẳng theo ID cho học viên chưa tra được theo số
 * điện thoại.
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
    const result = await saveBridgeDirectory(parsed.data.groups.map((g) => ({
      groupId: g.groupId,
      name: g.name ?? null,
      totalMember: g.totalMember ?? null,
      members: g.members.map((m) => ({
        zaloUserId: m.zaloUserId,
        displayName: m.displayName ?? null,
        zaloName: m.zaloName ?? null,
      })),
    })))
    return bridgeJson({ saved: true, ...result })
  } catch (error) {
    console.error('[care-bridge directory]', error instanceof Error ? error.name : 'Unknown error')
    return bridgeJson({ error: 'Không lưu được danh bạ nhóm lúc này.' }, 500)
  }
}
