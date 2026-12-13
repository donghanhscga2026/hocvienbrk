import { createHmac, timingSafeEqual } from 'node:crypto'

/**
 * Care Engine GĐ4 — luật thuần của kênh Zalo qua Care Bridge.
 *
 * Kiến trúc: website KHÔNG nhúng zca-js. Một tiến trình phụ riêng (Care
 * Bridge, chạy trên máy Windows của chủ hệ thống, giữ phiên nick Zalo
 * phụ) trao đổi với website qua API ký HMAC-SHA256:
 *   chữ ký = HMAC(secret, "<timestamp-ms>.<raw-body>")
 * gửi kèm header x-care-timestamp + x-care-signature, cửa sổ hiệu lực
 * 5 phút chống phát lại. File này chỉ chứa hàm thuần (không chạm DB)
 * để test độc lập bằng scripts/test-care-bridge.cjs; phần đọc/ghi DB
 * nằm ở lib/care/bridge-store.ts.
 */

export const CARE_BRIDGE_DAILY_LIMIT = 200
export const CARE_BRIDGE_SIGNATURE_WINDOW_MS = 5 * 60 * 1000
/**
 * Nhịp tim quá 11 phút không thấy = coi như bridge đang ngoại tuyến.
 * (Giai đoạn D 11/12/2026: heartbeat giãn 60s -> 300s để cắt lượt gọi
 * máy-tự-gọi, cửa sổ online nới tương ứng = 2 chu kỳ nhịp + biên.
 * Gói M 13/12/2026: heartbeat gộp vào claim thích ứng 90→150→240 giây,
 * mốc online cập nhật tối đa mỗi 200 giây ở khâu claim — tuổi nhịp tim
 * đỉnh ~270 giây khi rảnh, vẫn xa dưới cửa sổ 11 phút nên giữ nguyên
 * ngưỡng, không báo ngoại tuyến oan và không chậm cảnh báo thật.)
 */
export const CARE_BRIDGE_ONLINE_WITHIN_MS = 11 * 60 * 1000

/**
 * Gói M 13/12/2026 — claim kiêm heartbeat: chỉ ghi mốc online khi mốc
 * cũ đã quá 200 giây (hoặc chưa có/không đọc được), tránh thêm 1 lượt
 * ghi DB vào mọi claim ở nhịp nhanh 90 giây. Claim ở nhịp chậm nhất
 * 240 giây luôn ghi, nên tuổi nhịp tim không vượt ~270 giây.
 */
export const CARE_BRIDGE_CLAIM_HEARTBEAT_MIN_GAP_MS = 200_000

export function shouldRecordClaimHeartbeat(lastHeartbeatAt: string | null, now: Date): boolean {
  if (!lastHeartbeatAt) return true
  const at = new Date(lastHeartbeatAt).getTime()
  if (!Number.isFinite(at)) return true
  return now.getTime() - at >= CARE_BRIDGE_CLAIM_HEARTBEAT_MIN_GAP_MS
}

export type ZaloCommandStatus = 'QUEUED' | 'IN_FLIGHT' | 'SENT' | 'FAILED' | 'HELD' | 'CANCELLED'

export const ZALO_COMMAND_STATUSES: ZaloCommandStatus[] = ['QUEUED', 'IN_FLIGHT', 'SENT', 'FAILED', 'HELD', 'CANCELLED']

/** Sinh chữ ký HMAC-SHA256 cho 1 yêu cầu bridge (dùng ở cả 2 phía khi test). */
export function careBridgeSignature(secret: string, timestamp: string, rawBody: string): string {
  return createHmac('sha256', secret).update(`${timestamp}.${rawBody}`).digest('hex')
}

export type BridgeAuthFailure = 'missing' | 'expired' | 'mismatch'
export type BridgeAuthResult = { ok: true } | { ok: false; reason: BridgeAuthFailure }

/**
 * Xác thực chữ ký bridge: thiếu header → 'missing'; timestamp ngoài cửa
 * sổ 5 phút (quá khứ hoặc tương lai) → 'expired'; chữ ký sai → 'mismatch'.
 * So sánh bằng timingSafeEqual để tránh rò rỉ qua thời gian phản hồi.
 */
export function verifyCareBridgeSignature(input: {
  secret: string
  timestamp: string | null
  signature: string | null
  rawBody: string
  nowMs: number
}): BridgeAuthResult {
  const { secret, timestamp, signature, rawBody, nowMs } = input
  if (!timestamp || !signature) return { ok: false, reason: 'missing' }
  const ts = Number(timestamp)
  if (!Number.isInteger(ts) || ts <= 0) return { ok: false, reason: 'missing' }
  if (Math.abs(nowMs - ts) > CARE_BRIDGE_SIGNATURE_WINDOW_MS) return { ok: false, reason: 'expired' }
  const expected = careBridgeSignature(secret, timestamp, rawBody)
  const expectedBuf = Buffer.from(expected, 'utf8')
  const givenBuf = Buffer.from(signature, 'utf8')
  if (expectedBuf.length !== givenBuf.length) return { ok: false, reason: 'mismatch' }
  return timingSafeEqual(expectedBuf, givenBuf) ? { ok: true } : { ok: false, reason: 'mismatch' }
}

/**
 * Khóa chống trùng của 1 lệnh gửi Zalo: duy nhất theo luật/học viên/khóa/
 * ngày Việt Nam — cùng ngày chỉ sinh 1 lệnh cho 1 tín hiệu. Lệnh thử lại
 * sau khi FAILED dùng attempt > 1 để có khóa mới (hậu tố ":try<n>").
 */
export function buildZaloIdempotencyKey(input: {
  ruleId: string | null
  userId: number
  courseId: number | null
  vnDate: string
  attempt?: number
}): string {
  const base = `care-zalo:${input.ruleId || 'manual'}:${input.userId}:${input.courseId ?? 0}:${input.vnDate}`
  const attempt = input.attempt && input.attempt > 1 ? Math.floor(input.attempt) : 1
  return attempt > 1 ? `${base}:try${attempt}` : base
}

/**
 * Luật chuyển trạng thái lệnh gửi Zalo:
 * - QUEUED → IN_FLIGHT (bridge nhận việc) / HELD (bật tắt khẩn cấp) / CANCELLED
 * - HELD → QUEUED (tắt công tắc khẩn cấp) / CANCELLED
 * - IN_FLIGHT → SENT / FAILED (bridge báo kết quả) / QUEUED (trả lại hàng đợi) / CANCELLED
 * - SENT, FAILED, CANCELLED là trạng thái cuối — không chuyển đi đâu nữa.
 */
const COMMAND_TRANSITIONS: Record<ZaloCommandStatus, ZaloCommandStatus[]> = {
  QUEUED: ['IN_FLIGHT', 'HELD', 'CANCELLED'],
  HELD: ['QUEUED', 'CANCELLED'],
  IN_FLIGHT: ['SENT', 'FAILED', 'QUEUED', 'CANCELLED'],
  SENT: [],
  FAILED: [],
  CANCELLED: [],
}

export function canTransitionCommand(from: ZaloCommandStatus, to: ZaloCommandStatus): boolean {
  return (COMMAND_TRANSITIONS[from] ?? []).includes(to)
}

export type ClaimHoldReason = 'kill-switch' | 'daily-cap'
export interface ClaimDecision {
  held: boolean
  reason: ClaimHoldReason | null
  /** Số lệnh tối đa bridge được lấy ở lượt này. */
  allowed: number
}

/**
 * Quyết định 1 lượt bridge đến lấy lệnh: công tắc tắt khẩn cấp đang bật
 * → giữ toàn bộ; số lệnh đã gửi/đang gửi hôm nay chạm trần ngày → giữ;
 * còn lại được lấy tối đa min(limit yêu cầu, phần trần còn lại).
 */
export function decideClaim(input: {
  killSwitch: boolean
  sentOrInFlightToday: number
  requestedLimit: number
  dailyLimit?: number
}): ClaimDecision {
  if (input.killSwitch) return { held: true, reason: 'kill-switch', allowed: 0 }
  const limit = input.dailyLimit && input.dailyLimit > 0 ? Math.floor(input.dailyLimit) : CARE_BRIDGE_DAILY_LIMIT
  const remaining = limit - Math.max(0, Math.floor(input.sentOrInFlightToday))
  if (remaining <= 0) return { held: true, reason: 'daily-cap', allowed: 0 }
  const requested = Number.isFinite(input.requestedLimit) ? Math.max(1, Math.floor(input.requestedLimit)) : 1
  return { held: false, reason: null, allowed: Math.min(requested, remaining) }
}

/**
 * Khung giờ yên lặng của kênh Zalo theo giờ Việt Nam: 22:00 → 06:00.
 * Từ nâng cấp 01/12/2026 cổng giờ yên lặng đặt ở phía WEBSITE (hàm này
 * dùng trong claimCommands): trong khung giờ này website chỉ nhả các
 * lệnh thuộc diện ngoại lệ (xem isQuietHoursExceptionKey), bridge hỏi
 * lệnh liên tục và nghe theo cổng — bridge không tự chặn theo giờ nữa.
 */
export function isBridgeQuietHours(now: Date): boolean {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Ho_Chi_Minh', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(now)
  const hour = Number(parts.find((p) => p.type === 'hour')?.value || 0)
  const minute = Number(parts.find((p) => p.type === 'minute')?.value || 0)
  const total = hour * 60 + minute
  return total >= 22 * 60 || total < 6 * 60
}

const QUIET_EXCEPTION_SUFFIXES = ['-day_close_ok', '-day_close_missing', '-group_daily_summary']

/**
 * Lệnh được xả trong giờ yên lặng, nhận diện qua khóa chống trùng
 * "class97-..." do phía điều phối lớp sinh. Hai diện ngoại lệ:
 * 1. Lệnh kết quả lớp 97 (lệnh của giảng viên 01/12/2026): chốt ngày
 *    day_close_ok/day_close_missing và tin tổng kết nhóm
 *    group_daily_summary (khóa kết thúc bằng các hậu tố này).
 * 2. Lệnh TRẢ LỜI học viên (thầy duyệt 02/12/2026 — tầng trả lời tự
 *    động 24/24): học viên nhắn trước, trợ lý hồi âm thì gửi ngay kể
 *    cả trong giờ yên lặng; khóa chứa đoạn "-reply_" (ví dụ
 *    "class97-<id>-<ngày>-reply_inbound<số>" / "-reply_group<số>").
 * Mọi lệnh khác (kể cả lệnh nhắc chủ động của lớp 97) vẫn bị giữ
 * tới 06:00.
 */
export function isQuietHoursExceptionKey(idempotencyKey: string): boolean {
  if (!idempotencyKey.startsWith('class97-')) return false
  if (idempotencyKey.includes('-reply_')) return true
  return QUIET_EXCEPTION_SUFFIXES.some((suffix) => idempotencyKey.endsWith(suffix))
}

/**
 * Ánh xạ nhóm Zalo mà bridge theo dõi tin nhắn → khóa học phụ trách
 * (bridge 1.2.0, 01/12/2026): bridge chỉ đẩy tin nhóm của các nhóm nó
 * được cấu hình theo dõi (CARE_WATCH_GROUP_IDS); website dùng bảng này
 * để gắn courseId cho tin nhóm khi lưu. Nhóm chưa có trong bảng vẫn
 * được lưu với courseId trống.
 */
export const CARE_BRIDGE_GROUP_COURSES: Record<string, number> = {
  '6861368392075230672': 97, // Nhóm lớp 1000 video nhân hiệu - ứng dụng AI - MFC
}

export function courseIdForBridgeGroup(groupId: string): number | null {
  return CARE_BRIDGE_GROUP_COURSES[groupId] ?? null
}

/** Bridge còn "trực tuyến" nếu nhịp tim gần nhất trong khoảng cho phép. */
export function isBridgeOnline(lastHeartbeatAt: Date | string | null, now: Date, withinMs = CARE_BRIDGE_ONLINE_WITHIN_MS): boolean {
  if (!lastHeartbeatAt) return false
  const at = lastHeartbeatAt instanceof Date ? lastHeartbeatAt.getTime() : new Date(lastHeartbeatAt).getTime()
  if (!Number.isFinite(at)) return false
  return now.getTime() - at <= withinMs && at <= now.getTime() + 60_000
}
