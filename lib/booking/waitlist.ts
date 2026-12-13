/**
 * Danh sách chờ đặt lịch 1:1 + ngữ cảnh slot theo ngày, tách từ
 * ./service.ts (nhóm d chuyển cron sang GitHub Actions): cron
 * booking-reminders chỉ cần phần này, không cần kéo toàn bộ service
 * (kèm offerings/booking) vào runner. Chỉ phụ thuộc prisma, ./slots và
 * ./notify. service.ts import ngược + re-export hasAvailableSlot /
 * notifyWaitlistForDate để các nơi gọi cũ không đổi.
 */
import prisma from '@/lib/prisma'
import {
  addDaysVN,
  generateDaySlots,
  resolveWindows,
  slotStartUtc,
  type DaySlot,
} from './slots'
import { notifyWaitlistSlotOpen } from './notify'

export function dateOnly(dateVN: string): Date {
  return new Date(`${dateVN}T00:00:00.000Z`)
}

export function activeBookingOr() {
  return [
    { status: { in: ['CONFIRMED', 'PENDING'] as ('CONFIRMED' | 'PENDING')[] } },
    { status: 'HELD' as const, holdExpiresAt: { gt: new Date() } },
  ]
}

export interface DayContextSession {
  expertId: number
  durationMin: number
  bufferMin: number
  minNoticeHours: number
}

export async function loadDayContext(session: DayContextSession, dateVN: string): Promise<DaySlot[]> {
  const [rules, exceptionRow, busyRows] = await Promise.all([
    prisma.expertAvailability.findMany({ where: { expertId: session.expertId } }),
    prisma.availabilityException.findUnique({
      where: { expertId_date: { expertId: session.expertId, date: dateOnly(dateVN) } },
    }),
    prisma.booking.findMany({
      where: {
        expertId: session.expertId,
        startsAt: { gte: slotStartUtc(dateVN, 0), lt: slotStartUtc(addDaysVN(dateVN, 1), 0) },
        OR: activeBookingOr(),
      },
      select: { startsAt: true, endsAt: true },
    }),
  ])
  const windows = resolveWindows(
    dateVN,
    rules,
    exceptionRow
      ? { dateVN, isOff: exceptionRow.isOff, startMin: exceptionRow.startMin, endMin: exceptionRow.endMin }
      : null,
  )
  return generateDaySlots({
    dateVN,
    durationMin: session.durationMin,
    bufferMin: session.bufferMin,
    minNoticeHours: session.minNoticeHours,
    now: new Date(),
    windows,
    busy: busyRows,
  })
}

/** Ngày dateVN của phiên còn ít nhất một slot đặt được không. */
export async function hasAvailableSlot(
  session: { expertId: number; durationMin: number; bufferMin: number; minNoticeHours: number },
  dateVN: string,
): Promise<boolean> {
  const slots = await loadDayContext(session, dateVN)
  return slots.some((s) => s.available)
}

/**
 * Mời những người đang WAITING của một ngày đặt lịch khi ngày đó có slot
 * trống: gửi email mời và chuyển trạng thái NOTIFIED để không mời lặp.
 * Trả số email đã gửi. Dùng cho luồng hủy/đổi lịch và cron quét định kỳ.
 */
export async function notifyWaitlistForDate(sessionId: number, dateVN: string): Promise<number> {
  const session = await prisma.bookingSession.findUnique({
    where: { id: sessionId },
    include: { expert: { select: { name: true } } },
  })
  if (!session || session.status !== 'ACTIVE') return 0
  const entries = await prisma.bookingWaitlist.findMany({
    where: { sessionId, date: dateOnly(dateVN), status: 'WAITING' },
    orderBy: { createdAt: 'asc' },
    take: 20,
  })
  if (entries.length === 0) return 0
  if (!(await hasAvailableSlot(session, dateVN))) return 0
  let sent = 0
  for (const entry of entries) {
    await notifyWaitlistSlotOpen({
      name: entry.name,
      email: entry.email,
      sessionTitle: session.title,
      sessionCode: session.code,
      expertName: session.expert.name || 'Chuyên gia',
      dateVN,
    })
    await prisma.bookingWaitlist.update({ where: { id: entry.id }, data: { status: 'NOTIFIED' } })
    sent++
  }
  return sent
}
