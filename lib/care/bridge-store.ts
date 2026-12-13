import { createHash } from 'node:crypto'
import type { Prisma } from '@prisma/client'
import prisma from '@/lib/prisma'
import type { CrmActor } from '@/lib/crm/shared'
import { CrmError } from '@/lib/crm/service'
import { careScopeCourseIds } from './queue'
import { vnDateString, vnDayStartUtc } from './rules'
import {
  CARE_BRIDGE_DAILY_LIMIT, buildZaloIdempotencyKey, canTransitionCommand, courseIdForBridgeGroup, decideClaim,
  isBridgeOnline, isBridgeQuietHours, shouldRecordClaimHeartbeat, type ZaloCommandStatus,
} from './bridge'

/**
 * Care Engine GĐ4 — tầng dữ liệu của kênh Zalo (Care Bridge).
 * Trạng thái cầu nối (công tắc tắt khẩn cấp + nhịp tim) lưu trong
 * SystemConfig (model key-value sẵn có) ở khóa duy nhất bên dưới —
 * không cần thêm bảng settings riêng.
 */

export const BRIDGE_STATE_KEY = 'care.zaloBridge.state'

export interface BridgeState {
  killSwitch: boolean
  lastHeartbeatAt: string | null
  bridgeVersion: string | null
  updatedAt: string | null
}

const DEFAULT_STATE: BridgeState = { killSwitch: false, lastHeartbeatAt: null, bridgeVersion: null, updatedAt: null }

export async function getBridgeState(): Promise<BridgeState> {
  const row = await prisma.systemConfig.findUnique({ where: { key: BRIDGE_STATE_KEY } })
  if (!row || typeof row.value !== 'object' || row.value === null) return { ...DEFAULT_STATE }
  const value = row.value as Record<string, unknown>
  return {
    killSwitch: value.killSwitch === true,
    lastHeartbeatAt: typeof value.lastHeartbeatAt === 'string' ? value.lastHeartbeatAt : null,
    bridgeVersion: typeof value.bridgeVersion === 'string' ? value.bridgeVersion : null,
    updatedAt: typeof value.updatedAt === 'string' ? value.updatedAt : null,
  }
}

async function saveBridgeState(patch: Partial<BridgeState>): Promise<BridgeState> {
  const current = await getBridgeState()
  const next: BridgeState = { ...current, ...patch, updatedAt: new Date().toISOString() }
  const value: Record<string, string | boolean | null> = {
    killSwitch: next.killSwitch, lastHeartbeatAt: next.lastHeartbeatAt,
    bridgeVersion: next.bridgeVersion, updatedAt: next.updatedAt,
  }
  await prisma.systemConfig.upsert({
    where: { key: BRIDGE_STATE_KEY },
    create: { key: BRIDGE_STATE_KEY, value },
    update: { value },
  })
  return next
}

/**
 * Bật/tắt công tắc tắt khẩn cấp: bật → mọi lệnh QUEUED chuyển HELD (giữ
 * lại, bridge không lấy được); tắt → HELD quay lại QUEUED. Trả số lệnh
 * đã chuyển để UI báo cáo.
 */
export async function setBridgeKillSwitch(on: boolean): Promise<{ state: BridgeState; moved: number }> {
  const state = await saveBridgeState({ killSwitch: on })
  const moved = await prisma.zaloCareCommand.updateMany({
    where: { status: on ? 'QUEUED' : 'HELD' },
    data: { status: on ? 'HELD' : 'QUEUED' },
  })
  const movedPosts = await prisma.zaloGroupPost.updateMany({
    where: { status: on ? 'QUEUED' : 'HELD' },
    data: { status: on ? 'HELD' : 'QUEUED' },
  })
  return { state, moved: moved.count + movedPosts.count }
}

/** Nhịp tim từ bridge: ghi mốc + phiên bản, giữ nguyên công tắc khẩn cấp. */
export async function recordBridgeHeartbeat(version: string | null): Promise<BridgeState> {
  return saveBridgeState({ lastHeartbeatAt: new Date().toISOString(), bridgeVersion: version })
}

export const BRIDGE_DIRECTORY_KEY = 'care.zaloBridge.directory'

export interface BridgeDirectoryMember {
  zaloUserId: string
  displayName: string | null
  zaloName: string | null
}

export interface BridgeDirectoryGroup {
  groupId: string
  name: string | null
  totalMember: number | null
  members: BridgeDirectoryMember[]
}

export interface BridgeDirectory {
  syncedAt: string | null
  groups: BridgeDirectoryGroup[]
}

const EMPTY_DIRECTORY: BridgeDirectory = { syncedAt: null, groups: [] }

function cleanDirectoryMember(raw: unknown): BridgeDirectoryMember | null {
  if (!raw || typeof raw !== 'object') return null
  const m = raw as Record<string, unknown>
  if (typeof m.zaloUserId !== 'string' || !m.zaloUserId) return null
  return {
    zaloUserId: m.zaloUserId.slice(0, 100),
    displayName: typeof m.displayName === 'string' ? m.displayName.slice(0, 200) : null,
    zaloName: typeof m.zaloName === 'string' ? m.zaloName.slice(0, 200) : null,
  }
}

function cleanDirectoryGroup(raw: unknown): BridgeDirectoryGroup | null {
  if (!raw || typeof raw !== 'object') return null
  const g = raw as Record<string, unknown>
  if (typeof g.groupId !== 'string' || !g.groupId) return null
  const members = Array.isArray(g.members)
    ? g.members.map(cleanDirectoryMember).filter((m): m is BridgeDirectoryMember => m !== null).slice(0, 2000)
    : []
  return {
    groupId: g.groupId.slice(0, 100),
    name: typeof g.name === 'string' ? g.name.slice(0, 300) : null,
    totalMember: typeof g.totalMember === 'number' && Number.isFinite(g.totalMember) ? Math.max(0, Math.floor(g.totalMember)) : null,
    members,
  }
}

/**
 * Danh bạ nhóm Zalo do bridge đồng bộ về (nhóm nick phụ đang tham gia +
 * thành viên từng nhóm): lưu trong SystemConfig như trạng thái bridge.
 * Đây là căn cứ để khớp học viên với Zalo ID lấy từ nhóm — đường gửi
 * thẳng theo ID cho học viên chưa tra được theo số điện thoại.
 */
export async function saveBridgeDirectory(groups: BridgeDirectoryGroup[]): Promise<{ groups: number; members: number }> {
  const clean = groups.map(cleanDirectoryGroup).filter((g): g is BridgeDirectoryGroup => g !== null).slice(0, 100)
  const value = { syncedAt: new Date().toISOString(), groups: clean } as unknown as Prisma.InputJsonValue
  await prisma.systemConfig.upsert({
    where: { key: BRIDGE_DIRECTORY_KEY },
    create: { key: BRIDGE_DIRECTORY_KEY, value },
    update: { value },
  })
  return { groups: clean.length, members: clean.reduce((sum, g) => sum + g.members.length, 0) }
}

export async function getBridgeDirectory(): Promise<BridgeDirectory> {
  const row = await prisma.systemConfig.findUnique({ where: { key: BRIDGE_DIRECTORY_KEY } })
  if (!row || typeof row.value !== 'object' || row.value === null) return { ...EMPTY_DIRECTORY }
  const value = row.value as Record<string, unknown>
  const groups = Array.isArray(value.groups)
    ? value.groups.map(cleanDirectoryGroup).filter((g): g is BridgeDirectoryGroup => g !== null)
    : []
  return { syncedAt: typeof value.syncedAt === 'string' ? value.syncedAt : null, groups }
}

export interface ClaimedCommand {
  id: number
  idempotencyKey: string
  studentId: number
  studentName: string
  phone: string | null
  targetZaloUserId: string | null
  imageUrl: string | null
  courseId: number | null
  ruleId: string | null
  body: string
}

export interface ClaimedGroupPost {
  id: number
  idempotencyKey: string
  groupId: string
  groupName: string | null
  courseId: number | null
  body: string
  imageUrl: string | null
}

export interface ClaimResult {
  held: boolean
  reason: 'kill-switch' | 'daily-cap' | 'quiet-hours' | null
  killSwitch: boolean
  sentToday: number
  dailyLimit: number
  commands: ClaimedCommand[]
  groupPosts: ClaimedGroupPost[]
}

/** Trần lệnh đăng nhóm trong 1 lượt lấy lệnh — tổng kết lớp chỉ 1 bài/ngày. */
const GROUP_POST_CLAIM_LIMIT = 5

/**
 * Bridge đến lấy lệnh: tôn trọng công tắc khẩn cấp + trần ngày + cổng
 * giờ yên lặng (22:00 → 06:00 giờ VN: chỉ nhả lệnh lớp 97 thuộc diện
 * ngoại lệ — lệnh kết quả day_close/group_daily_summary và lệnh trả
 * lời học viên chứa "-reply_" — mọi lệnh khác giữ tới 06:00). Chuyển
 * QUEUED → IN_FLIGHT trong 1 giao dịch có điều kiện
 * trạng thái để 2 bridge chạy song song cũng không lấy trùng 1 lệnh.
 * Lệnh đăng nhóm đi cùng lượt nhưng không tính vào trần ngày của lệnh
 * gửi riêng (khối lượng rất nhỏ, tính chất thông báo lớp).
 */
export async function claimCommands(requestedLimit: number, now = new Date(), bridgeVersion: string | null = null): Promise<ClaimResult> {
  const state = await getBridgeState()
  // Gói M 13/12/2026: claim kiêm heartbeat — bridge không còn gọi
  // /heartbeat riêng khi đang lấy lệnh đều. Ghi mốc online có tiết chế
  // (shouldRecordClaimHeartbeat) để không thêm lượt ghi DB vào mọi
  // claim; vẫn ghi cả khi held (tắt khẩn cấp/trần ngày/giờ yên lặng)
  // vì bridge còn sống. Lỗi ghi mốc không được chặn việc nhả lệnh.
  if (shouldRecordClaimHeartbeat(state.lastHeartbeatAt, now)) {
    try {
      await saveBridgeState({
        lastHeartbeatAt: now.toISOString(),
        bridgeVersion: bridgeVersion ?? state.bridgeVersion,
      })
    } catch (error) {
      console.error('[care-bridge claim] Không ghi được mốc online:', error instanceof Error ? error.name : 'Unknown error')
    }
  }
  const dayStart = vnDayStartUtc(vnDateString(now))
  const sentToday = await prisma.zaloCareCommand.count({
    where: { createdAt: { gte: dayStart }, status: { in: ['IN_FLIGHT', 'SENT'] } },
  })
  const decision = decideClaim({ killSwitch: state.killSwitch, sentOrInFlightToday: sentToday, requestedLimit })
  if (decision.held || decision.allowed <= 0) {
    return { held: true, reason: decision.reason, killSwitch: state.killSwitch, sentToday, dailyLimit: CARE_BRIDGE_DAILY_LIMIT, commands: [], groupPosts: [] }
  }
  const quiet = isBridgeQuietHours(now)
  // Trong giờ yên lặng, tầng DB lọc sẵn đúng diện ngoại lệ (khóa class97-*
  // kết thúc bằng hậu tố lệnh kết quả, hoặc chứa đoạn "-reply_" của lệnh
  // trả lời học viên 24/24) — isQuietHoursExceptionKey là nguồn luật duy
  // nhất, bộ lọc dưới đây phải khớp 1-1 với hàm đó.
  const quietKeyFilter = {
    OR: [
      { idempotencyKey: { startsWith: 'class97-', endsWith: '-day_close_ok' } },
      { idempotencyKey: { startsWith: 'class97-', endsWith: '-day_close_missing' } },
      { idempotencyKey: { startsWith: 'class97-', endsWith: '-group_daily_summary' } },
      { idempotencyKey: { startsWith: 'class97-', contains: '-reply_' } },
    ],
  }
  const claimed = await prisma.$transaction(async (tx) => {
    const queued = await tx.zaloCareCommand.findMany({
      where: quiet ? { status: 'QUEUED', ...quietKeyFilter } : { status: 'QUEUED' },
      orderBy: { createdAt: 'asc' },
      take: decision.allowed,
      select: { id: true },
    })
    const ids = queued.map((q) => q.id)
    let commands: ClaimedCommand[] = []
    if (ids.length > 0) {
      await tx.zaloCareCommand.updateMany({
        where: { id: { in: ids }, status: 'QUEUED' },
        data: { status: 'IN_FLIGHT', claimedAt: now },
      })
      const rows = await tx.zaloCareCommand.findMany({
        where: { id: { in: ids }, status: 'IN_FLIGHT', claimedAt: now },
        orderBy: { createdAt: 'asc' },
        select: {
          id: true, idempotencyKey: true, studentId: true, courseId: true, ruleId: true, body: true,
          targetZaloUserId: true, imageUrl: true,
          student: { select: { name: true, phone: true } },
        },
      })
      commands = rows.map((r) => ({
        id: r.id, idempotencyKey: r.idempotencyKey, studentId: r.studentId,
        studentName: r.student.name || `Học viên #${r.studentId}`, phone: r.student.phone,
        targetZaloUserId: r.targetZaloUserId, imageUrl: r.imageUrl,
        courseId: r.courseId, ruleId: r.ruleId, body: r.body,
      }))
    }
    const queuedPosts = await tx.zaloGroupPost.findMany({
      where: quiet ? { status: 'QUEUED', ...quietKeyFilter } : { status: 'QUEUED' },
      orderBy: { createdAt: 'asc' },
      take: GROUP_POST_CLAIM_LIMIT,
      select: { id: true },
    })
    const postIds = queuedPosts.map((p) => p.id)
    let groupPosts: ClaimedGroupPost[] = []
    if (postIds.length > 0) {
      await tx.zaloGroupPost.updateMany({
        where: { id: { in: postIds }, status: 'QUEUED' },
        data: { status: 'IN_FLIGHT', claimedAt: now },
      })
      const postRows = await tx.zaloGroupPost.findMany({
        where: { id: { in: postIds }, status: 'IN_FLIGHT', claimedAt: now },
        orderBy: { createdAt: 'asc' },
        select: { id: true, idempotencyKey: true, groupId: true, groupName: true, courseId: true, body: true, imageUrl: true },
      })
      groupPosts = postRows.map((p) => ({
        id: p.id, idempotencyKey: p.idempotencyKey, groupId: p.groupId, groupName: p.groupName,
        courseId: p.courseId, body: p.body, imageUrl: p.imageUrl,
      }))
    }
    return { commands, groupPosts }
  })
  if (quiet && claimed.commands.length === 0 && claimed.groupPosts.length === 0) {
    return { held: true, reason: 'quiet-hours', killSwitch: state.killSwitch, sentToday, dailyLimit: CARE_BRIDGE_DAILY_LIMIT, commands: [], groupPosts: [] }
  }
  return { held: false, reason: null, killSwitch: state.killSwitch, sentToday, dailyLimit: CARE_BRIDGE_DAILY_LIMIT, commands: claimed.commands, groupPosts: claimed.groupPosts }
}

/** Bridge báo kết quả 1 lệnh đăng nhóm: chỉ áp dụng khi lệnh đang IN_FLIGHT. */
export async function reportGroupPost(input: {
  groupPostId: number
  ok: boolean
  error?: string | null
  zaloMsgId?: string | null
}): Promise<{ applied: boolean; status: ZaloCommandStatus | null; reason: string }> {
  const post = await prisma.zaloGroupPost.findUnique({ where: { id: input.groupPostId }, select: { id: true, status: true } })
  if (!post) return { applied: false, status: null, reason: 'not-found' }
  const current = post.status as ZaloCommandStatus
  const next: ZaloCommandStatus = input.ok ? 'SENT' : 'FAILED'
  if (!canTransitionCommand(current, next)) return { applied: false, status: current, reason: 'invalid-state' }
  const updated = await prisma.zaloGroupPost.updateMany({
    where: { id: input.groupPostId, status: 'IN_FLIGHT' },
    data: {
      status: next,
      sentAt: input.ok ? new Date() : undefined,
      error: input.ok ? null : (input.error || 'Bridge báo đăng nhóm thất bại.').slice(0, 500),
      zaloMsgId: input.zaloMsgId ? input.zaloMsgId.slice(0, 100) : undefined,
    },
  })
  if (updated.count === 0) return { applied: false, status: current, reason: 'invalid-state' }
  return { applied: true, status: next, reason: 'ok' }
}

/** Bridge báo kết quả 1 lệnh: chỉ áp dụng khi lệnh đang IN_FLIGHT. */
export async function reportCommand(input: {
  commandId: number
  ok: boolean
  error?: string | null
  zaloUserId?: string | null
}): Promise<{ applied: boolean; status: ZaloCommandStatus | null; reason: string }> {
  const command = await prisma.zaloCareCommand.findUnique({ where: { id: input.commandId }, select: { id: true, status: true } })
  if (!command) return { applied: false, status: null, reason: 'not-found' }
  const current = command.status as ZaloCommandStatus
  const next: ZaloCommandStatus = input.ok ? 'SENT' : 'FAILED'
  if (!canTransitionCommand(current, next)) return { applied: false, status: current, reason: 'invalid-state' }
  const updated = await prisma.zaloCareCommand.updateMany({
    where: { id: input.commandId, status: 'IN_FLIGHT' },
    data: {
      status: next,
      sentAt: input.ok ? new Date() : undefined,
      error: input.ok ? null : (input.error || 'Bridge báo gửi thất bại.').slice(0, 500),
      zaloUserId: input.zaloUserId ? input.zaloUserId.slice(0, 100) : undefined,
    },
  })
  if (updated.count === 0) return { applied: false, status: current, reason: 'invalid-state' }
  return { applied: true, status: next, reason: 'ok' }
}

/** Số lệnh Zalo của 1 học viên đã sinh hôm nay (giờ VN), trừ lệnh đã hủy/lỗi — dùng cho trần 1 nhắc/ngày liên kênh. */
export async function countZaloTodayForStudent(userId: number, now = new Date()): Promise<number> {
  return prisma.zaloCareCommand.count({
    where: {
      studentId: userId,
      createdAt: { gte: vnDayStartUtc(vnDateString(now)) },
      status: { in: ['QUEUED', 'IN_FLIGHT', 'SENT', 'HELD'] },
    },
  })
}

/** Tổng lệnh Zalo đã sinh hôm nay — dùng cho trần khối lượng ngày ở chiều enqueue. */
export async function countZaloToday(now = new Date()): Promise<number> {
  return prisma.zaloCareCommand.count({
    where: { createdAt: { gte: vnDayStartUtc(vnDateString(now)) }, status: { in: ['QUEUED', 'IN_FLIGHT', 'SENT', 'HELD'] } },
  })
}

export interface EnqueueInput {
  studentId: number
  courseId: number | null
  ruleId: string | null
  body: string
  createdById: number
}

/**
 * Sinh 1 lệnh gửi Zalo với khóa chống trùng theo ngày. Nếu lệnh của
 * chính tín hiệu này đã tồn tại hôm nay: lệnh còn hiệu lực (QUEUED /
 * IN_FLIGHT / SENT / HELD) → trả existed; lệnh cũ FAILED/CANCELLED →
 * sinh lệnh thử lại với attempt tăng dần.
 */
export async function enqueueZaloCommand(input: EnqueueInput, now = new Date()): Promise<
  { created: true; commandId: number; idempotencyKey: string } | { created: false; reason: 'existed'; commandId: number; idempotencyKey: string }
> {
  const vnDate = vnDateString(now)
  for (let attempt = 1; attempt <= 5; attempt++) {
    const idempotencyKey = buildZaloIdempotencyKey({
      ruleId: input.ruleId, userId: input.studentId, courseId: input.courseId, vnDate, attempt,
    })
    const existing = await prisma.zaloCareCommand.findUnique({ where: { idempotencyKey }, select: { id: true, status: true } })
    if (existing) {
      if (existing.status === 'FAILED' || existing.status === 'CANCELLED') continue
      return { created: false, reason: 'existed', commandId: existing.id, idempotencyKey }
    }
    const state = await getBridgeState()
    const created = await prisma.zaloCareCommand.create({
      data: {
        studentId: input.studentId, courseId: input.courseId, ruleId: input.ruleId,
        body: input.body, status: state.killSwitch ? 'HELD' : 'QUEUED',
        idempotencyKey, createdById: input.createdById,
      },
      select: { id: true },
    })
    return { created: true, commandId: created.id, idempotencyKey }
  }
  const idempotencyKey = buildZaloIdempotencyKey({ ruleId: input.ruleId, userId: input.studentId, courseId: input.courseId, vnDate, attempt: 5 })
  const last = await prisma.zaloCareCommand.findUnique({ where: { idempotencyKey }, select: { id: true } })
  return { created: false, reason: 'existed', commandId: last?.id ?? 0, idempotencyKey }
}

const sha256 = (value: string) => createHash('sha256').update(value).digest('hex')

/** Các dạng số điện thoại VN tương đương để khớp học viên: 0xxxxxxxxx ↔ 84xxxxxxxxx ↔ +84xxxxxxxxx. */
export function phoneVariants(raw: string): string[] {
  const digits = raw.replace(/[^\d]/g, '')
  const variants = new Set<string>()
  if (!digits) return []
  variants.add(digits)
  if (digits.startsWith('84') && digits.length >= 11) variants.add('0' + digits.slice(2))
  if (digits.startsWith('0') && digits.length >= 10) variants.add('84' + digits.slice(1))
  if (digits.length >= 9) variants.add('0' + digits.slice(-9))
  return [...variants]
}

export interface InboundResult {
  duplicated: boolean
  inboundId: number | null
  crmRequestId: string | null
  studentId: number | null
  matchedBy: 'phone' | 'zalo-history' | 'zalo-command' | null
}

/**
 * Nhận 1 tin Zalo đến từ bridge: chống trùng bằng zaloMsgId (unique ở
 * DB), khớp học viên theo số điện thoại → lịch sử hội thoại Zalo → lệnh
 * gửi đã thành công cho chính zaloUserId đó; rồi tạo CrmRequest loại
 * SUPPORT nguồn "Zalo (Care Bridge)" để giảng viên xử lý trong CRM.
 * Chưa khớp được thì studentId để trống, chờ gán tay trong CRM.
 */
export async function receiveInbound(input: {
  zaloMsgId: string
  zaloUserId: string
  text: string
  phone?: string | null
}): Promise<InboundResult> {
  const zaloMsgId = input.zaloMsgId.slice(0, 200)
  const zaloUserId = input.zaloUserId.slice(0, 100)
  const existing = await prisma.zaloCareInbound.findUnique({ where: { zaloMsgId }, select: { id: true, crmRequestId: true, studentId: true } })
  if (existing) return { duplicated: true, inboundId: existing.id, crmRequestId: existing.crmRequestId, studentId: existing.studentId, matchedBy: null }

  let student: { id: number; name: string | null; phone: string | null } | null = null
  let matchedBy: InboundResult['matchedBy'] = null
  if (input.phone) {
    const variants = phoneVariants(input.phone)
    if (variants.length > 0) {
      student = await prisma.user.findFirst({ where: { phone: { in: variants } }, select: { id: true, name: true, phone: true } })
      if (student) matchedBy = 'phone'
    }
  }
  let courseId: number | null = null
  if (!student) {
    const previous = await prisma.zaloCareInbound.findFirst({
      where: { zaloUserId, studentId: { not: null } },
      orderBy: { createdAt: 'desc' },
      select: { studentId: true, courseId: true },
    })
    if (previous?.studentId) {
      student = await prisma.user.findUnique({ where: { id: previous.studentId }, select: { id: true, name: true, phone: true } })
      if (student) { matchedBy = 'zalo-history'; courseId = previous.courseId }
    }
  }
  if (!student) {
    const sent = await prisma.zaloCareCommand.findFirst({
      where: { zaloUserId, status: 'SENT' },
      orderBy: { sentAt: 'desc' },
      select: { studentId: true, courseId: true },
    })
    if (sent) {
      student = await prisma.user.findUnique({ where: { id: sent.studentId }, select: { id: true, name: true, phone: true } })
      if (student) { matchedBy = 'zalo-command'; courseId = sent.courseId }
    }
  }

  const text = input.text.slice(0, 4000)
  const result = await prisma.$transaction(async (tx) => {
    const request = await tx.crmRequest.create({
      data: {
        key: sha256('zalo-care-inbound:' + zaloMsgId),
        ipHash: sha256('zalo:' + zaloUserId),
        category: 'SUPPORT',
        source: 'Zalo (Care Bridge)',
        content: text,
        name: student?.name || 'Học viên qua Zalo',
        phone: student?.phone || (input.phone ? input.phone.slice(0, 30) : null),
        userId: student?.id ?? null,
        courseId,
      },
      select: { id: true },
    })
    const inbound = await tx.zaloCareInbound.create({
      data: { zaloMsgId, zaloUserId, studentId: student?.id ?? null, courseId, text, crmRequestId: request.id },
      select: { id: true },
    })
    return { requestId: request.id, inboundId: inbound.id }
  })
  return { duplicated: false, inboundId: result.inboundId, crmRequestId: result.requestId, studentId: student?.id ?? null, matchedBy }
}

export interface GroupInboundResult {
  duplicated: boolean
  inboundId: number | null
  studentId: number | null
  courseId: number | null
}

/**
 * Nhận 1 tin nhắn trong nhóm Zalo mà bridge theo dõi (bridge 1.2.0):
 * chống trùng bằng zaloMsgId (unique ở DB), gắn khóa học theo bảng ánh
 * xạ nhóm → khóa, khớp học viên theo lệnh đã gửi thành công cho chính
 * Zalo ID người gửi (targetZaloUserId của các lệnh gửi theo danh bạ
 * nhóm, hoặc zaloUserId đã ghi nhận khi gửi theo số điện thoại).
 * Tin nhóm chỉ lưu để trợ lý đọc và xử lý theo kịch bản — KHÔNG tạo
 * CrmRequest như tin riêng, tránh làm ngập hàng đợi hỗ trợ.
 */
export async function receiveGroupInbound(input: {
  groupId: string
  groupName?: string | null
  zaloMsgId: string
  senderZaloId: string
  senderName?: string | null
  text: string
  mentionsNick?: boolean
}): Promise<GroupInboundResult> {
  const zaloMsgId = input.zaloMsgId.slice(0, 200)
  const senderZaloId = input.senderZaloId.slice(0, 100)
  const existing = await prisma.zaloGroupInbound.findUnique({ where: { zaloMsgId }, select: { id: true, studentId: true, courseId: true } })
  if (existing) return { duplicated: true, inboundId: existing.id, studentId: existing.studentId, courseId: existing.courseId }

  let courseId = courseIdForBridgeGroup(input.groupId)
  let studentId: number | null = null
  const sent = await prisma.zaloCareCommand.findFirst({
    where: {
      status: 'SENT',
      OR: [{ targetZaloUserId: senderZaloId }, { zaloUserId: senderZaloId }],
    },
    orderBy: { sentAt: 'desc' },
    select: { studentId: true, courseId: true },
  })
  if (sent) {
    studentId = sent.studentId
    if (courseId == null) courseId = sent.courseId
  }

  const created = await prisma.zaloGroupInbound.create({
    data: {
      groupId: input.groupId.slice(0, 100),
      groupName: input.groupName ? input.groupName.slice(0, 200) : null,
      zaloMsgId,
      senderZaloId,
      senderName: input.senderName ? input.senderName.slice(0, 200) : null,
      studentId,
      courseId,
      text: input.text.slice(0, 4000),
      mentionsNick: input.mentionsNick === true,
    },
    select: { id: true },
  })
  return { duplicated: false, inboundId: created.id, studentId, courseId }
}

export interface BridgePanelData {
  state: BridgeState & { online: boolean }
  dailyLimit: number
  sentToday: number
  counts: Record<ZaloCommandStatus, number>
  commands: {
    id: number; studentId: number; studentName: string; courseId: number | null; courseName: string | null
    ruleId: string | null; body: string; status: ZaloCommandStatus; error: string | null
    createdAt: string; sentAt: string | null
  }[]
  inbounds: {
    id: number; zaloUserId: string; studentId: number | null; studentName: string | null
    courseId: number | null; courseName: string | null; text: string; crmRequestId: string | null; createdAt: string
  }[]
  groupPosts: {
    id: number; groupId: string; groupName: string | null; courseId: number | null; courseName: string | null
    body: string; imageUrl: string | null; status: ZaloCommandStatus; error: string | null
    createdAt: string; sentAt: string | null
  }[]
  directory: {
    syncedAt: string | null
    groups: { groupId: string; name: string | null; totalMember: number | null; memberCount: number }[]
  }
  canControl: boolean
}

/** Dữ liệu panel "Kênh Zalo" trong CRM, giới hạn theo phạm vi khóa của actor (admin = tất cả). */
export async function getBridgePanel(actor: CrmActor, now = new Date()): Promise<BridgePanelData> {
  const courseIds = await careScopeCourseIds(actor)
  const scope = courseIds ? { courseId: { in: courseIds } } : {}
  const state = await getBridgeState()
  const dayStart = vnDayStartUtc(vnDateString(now))
  const [grouped, sentToday, commandRows, inboundRows, groupPostRows, directory] = await Promise.all([
    prisma.zaloCareCommand.groupBy({ by: ['status'], where: scope, _count: { _all: true } }),
    prisma.zaloCareCommand.count({ where: { ...scope, createdAt: { gte: dayStart }, status: 'SENT' } }),
    prisma.zaloCareCommand.findMany({
      where: scope, orderBy: { createdAt: 'desc' }, take: 50,
      select: {
        id: true, studentId: true, courseId: true, ruleId: true, body: true, status: true, error: true, createdAt: true, sentAt: true,
        student: { select: { name: true } }, course: { select: { name_khoa: true, name_lop: true } },
      },
    }),
    prisma.zaloCareInbound.findMany({
      where: scope, orderBy: { createdAt: 'desc' }, take: 20,
      select: {
        id: true, zaloUserId: true, studentId: true, courseId: true, text: true, crmRequestId: true, createdAt: true,
        student: { select: { name: true } }, course: { select: { name_khoa: true, name_lop: true } },
      },
    }),
    prisma.zaloGroupPost.findMany({
      where: scope, orderBy: { createdAt: 'desc' }, take: 20,
      select: {
        id: true, groupId: true, groupName: true, courseId: true, body: true, imageUrl: true,
        status: true, error: true, createdAt: true, sentAt: true,
        course: { select: { name_khoa: true, name_lop: true } },
      },
    }),
    getBridgeDirectory(),
  ])
  const counts: Record<ZaloCommandStatus, number> = { QUEUED: 0, IN_FLIGHT: 0, SENT: 0, FAILED: 0, HELD: 0, CANCELLED: 0 }
  for (const g of grouped) counts[g.status as ZaloCommandStatus] = g._count._all
  return {
    state: { ...state, online: isBridgeOnline(state.lastHeartbeatAt, now) },
    dailyLimit: CARE_BRIDGE_DAILY_LIMIT,
    sentToday,
    counts,
    commands: commandRows.map((c) => ({
      id: c.id, studentId: c.studentId, studentName: c.student.name || `Học viên #${c.studentId}`,
      courseId: c.courseId, courseName: c.course ? (c.course.name_khoa || c.course.name_lop) : null,
      ruleId: c.ruleId, body: c.body, status: c.status as ZaloCommandStatus, error: c.error,
      createdAt: c.createdAt.toISOString(), sentAt: c.sentAt ? c.sentAt.toISOString() : null,
    })),
    inbounds: inboundRows.map((i) => ({
      id: i.id, zaloUserId: i.zaloUserId, studentId: i.studentId,
      studentName: i.student ? (i.student.name || `Học viên #${i.studentId}`) : null,
      courseId: i.courseId, courseName: i.course ? (i.course.name_khoa || i.course.name_lop) : null,
      text: i.text, crmRequestId: i.crmRequestId, createdAt: i.createdAt.toISOString(),
    })),
    groupPosts: groupPostRows.map((p) => ({
      id: p.id, groupId: p.groupId, groupName: p.groupName,
      courseId: p.courseId, courseName: p.course ? (p.course.name_khoa || p.course.name_lop) : null,
      body: p.body, imageUrl: p.imageUrl, status: p.status as ZaloCommandStatus, error: p.error,
      createdAt: p.createdAt.toISOString(), sentAt: p.sentAt ? p.sentAt.toISOString() : null,
    })),
    directory: {
      syncedAt: directory.syncedAt,
      groups: directory.groups.map((g) => ({
        groupId: g.groupId, name: g.name, totalMember: g.totalMember, memberCount: g.members.length,
      })),
    },
    canControl: actor.role === 'ADMIN',
  }
}

/** Hủy tay 1 lệnh đang chờ (QUEUED/HELD) trong phạm vi actor. */
export async function cancelZaloCommand(actor: CrmActor, commandId: number): Promise<{ status: ZaloCommandStatus }> {
  const command = await prisma.zaloCareCommand.findUnique({ where: { id: commandId }, select: { id: true, status: true, courseId: true } })
  if (!command) throw new CrmError('Không tìm thấy lệnh gửi Zalo.', 404)
  const courseIds = await careScopeCourseIds(actor)
  if (courseIds && (command.courseId == null || !courseIds.includes(command.courseId))) {
    throw new CrmError('Lệnh này không thuộc phạm vi phụ trách của bạn.', 403)
  }
  const current = command.status as ZaloCommandStatus
  if (!canTransitionCommand(current, 'CANCELLED')) {
    throw new CrmError('Chỉ hủy được lệnh đang chờ hoặc đang bị giữ.', 409)
  }
  await prisma.zaloCareCommand.updateMany({ where: { id: commandId, status: current }, data: { status: 'CANCELLED' } })
  return { status: 'CANCELLED' }
}
