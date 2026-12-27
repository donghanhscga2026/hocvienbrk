import 'server-only'
import prisma from '@/lib/prisma'
// Nhập thẳng từ assignment-storage để đường cron GitHub Actions không kéo
// theo next/headers (assignment-images/server dùng headers() của Next).
import { isAssignmentImagesOwnerCourse } from '@/lib/assignment-storage/server'
import {
    pickPreparedForDate,
    resolvePreparedLessonTitle,
} from '@/lib/assignment-prepared/shared'
import {
    applyPickedPreparedEntry,
    readPreparedSettings,
} from '@/lib/assignment-prepared/server'
import {
    addDays,
    autoLessonSkipReason,
    isAutoLessonRevealed,
    nextScheduledDate,
    parseAutoLessonSettings,
    renderAutoLessonTitle,
    targetLessonDate,
    vietnamNowParts,
    type AutoLessonSettings,
} from './shared'

/**
 * Phần phía máy chủ của tự tạo bài giảng mỗi ngày: cài đặt và dấu mốc bài
 * đã tạo lưu trong SystemConfig (không cần thêm bảng hay cột dữ liệu).
 * Bài được tạo qua hai đường cùng một hàm ensureAutoLessonForCourse:
 * cron hằng ngày và kiểm tra lười khi quản trị/học viên mở trang, nên giờ
 * tạo bài giảng viên tự chỉnh vẫn chạy đúng kể cả khi cron cố định một giờ.
 * Phạm vi chủ sở hữu dùng chung với tính năng up ảnh nộp bài.
 */

export function autoLessonSettingsKey(courseId: number): string {
    return `auto-lesson:course:${courseId}`
}

export function autoLessonMarkerKey(courseId: number, date: string): string {
    return `auto-lesson:created:${courseId}:${date}`
}

function autoLessonMarkerPrefix(courseId: number): string {
    return `auto-lesson:created:${courseId}:`
}

/**
 * [Tối ưu Vercel gói 4, 27/12/2026] Cache ngắn trong tiến trình cho cài
 * đặt + dấu mốc: kiểm tra lười chạy ở mỗi lượt mở trang học của mọi học
 * viên, trước đây mỗi lượt tốn 3 truy vấn DB (chủ sở hữu, cài đặt, dấu
 * mốc) dù kết quả gần như không đổi trong ngày. Cache 60 giây theo khóa;
 * giảng viên lưu cài đặt mới thì route cài đặt gọi
 * invalidateAutoLessonCache để áp ngay, bài vừa tạo cũng xóa cache dấu
 * mốc. Độ trễ tối đa 60 giây ở các tiến trình khác là chấp nhận được cho
 * lịch tạo/hiện bài theo ngày.
 */
const AUTO_LESSON_CACHE_TTL_MS = 60_000
const settingsCache = new Map<number, { at: number; value: AutoLessonSettings }>()
const markersCache = new Map<number, { at: number; value: { date: string; lessonId: string }[] }>()
const ownerCourseCache = new Map<number, { at: number; value: boolean }>()

export function invalidateAutoLessonCache(courseId: number): void {
    settingsCache.delete(courseId)
    markersCache.delete(courseId)
}

async function isOwnerCourseCached(courseId: number): Promise<boolean> {
    const hit = ownerCourseCache.get(courseId)
    if (hit && Date.now() - hit.at < AUTO_LESSON_CACHE_TTL_MS) return hit.value
    const value = await isAssignmentImagesOwnerCourse(courseId)
    ownerCourseCache.set(courseId, { at: Date.now(), value })
    return value
}

export async function readAutoLessonSettings(
    courseId: number,
): Promise<AutoLessonSettings> {
    const hit = settingsCache.get(courseId)
    if (hit && Date.now() - hit.at < AUTO_LESSON_CACHE_TTL_MS) return hit.value
    const row = await prisma.systemConfig.findUnique({
        where: { key: autoLessonSettingsKey(courseId) },
        select: { value: true },
    })
    const value = parseAutoLessonSettings(row?.value)
    settingsCache.set(courseId, { at: Date.now(), value })
    return value
}

export async function readAutoLessonMarkers(
    courseId: number,
): Promise<{ date: string; lessonId: string }[]> {
    const hit = markersCache.get(courseId)
    if (hit && Date.now() - hit.at < AUTO_LESSON_CACHE_TTL_MS) return hit.value
    const prefix = autoLessonMarkerPrefix(courseId)
    const rows = await prisma.systemConfig.findMany({
        where: { key: { startsWith: prefix } },
        select: { key: true, value: true },
    })
    const markers: { date: string; lessonId: string }[] = []
    for (const row of rows) {
        const value = row.value as { lessonId?: unknown } | null
        if (value && typeof value.lessonId === 'string') {
            markers.push({ date: row.key.slice(prefix.length), lessonId: value.lessonId })
        }
    }
    markersCache.set(courseId, { at: Date.now(), value: markers })
    return markers
}

export interface EnsureAutoLessonResult {
    created: boolean
    lessonId?: string
    date?: string
    reason?: string
}

/**
 * Tạo bài tự động cho ngày đích nếu đã tới lúc và chưa có. Idempotent theo
 * dấu mốc từng ngày: gọi nhiều lần, từ cron hay từ trang học, cũng chỉ tạo
 * đúng một bài. Ngày đã lỡ qua không tạo bù; bật lại sau tạm dừng tính tiếp
 * từ ngày hiện tại.
 */
export async function ensureAutoLessonForCourse(
    courseId: number,
    now: Date = new Date(),
): Promise<EnsureAutoLessonResult> {
    if (!(await isOwnerCourseCached(courseId))) {
        return { created: false, reason: 'not-owner' }
    }
    const settings = await readAutoLessonSettings(courseId)
    const targetDate = targetLessonDate(settings, now)
    if (!targetDate) return { created: false, reason: 'not-yet-time' }

    const markers = await readAutoLessonMarkers(courseId)
    const existing = markers.find(marker => marker.date === targetDate)
    if (existing) {
        return { created: false, lessonId: existing.lessonId, date: targetDate, reason: 'exists' }
    }

    const skip = autoLessonSkipReason(settings, targetDate, markers.length)
    if (skip) return { created: false, date: targetDate, reason: skip }

    // Bài tập soạn trước: bài gắn theo ngày thắng hàng đợi, không có thì
    // buổi này dùng nội dung mặc định của khóa như trước. Chỉ chọn ở đây,
    // tiêu hao thật sau khi bài giảng và dấu mốc đã tạo thành công.
    const prepared = pickPreparedForDate(
        await readPreparedSettings(courseId),
        targetDate,
    )
    const title = resolvePreparedLessonTitle(
        prepared.picked,
        renderAutoLessonTitle(settings.titleTemplate, targetDate),
    )
    const sameTitle = await prisma.lesson.findFirst({
        where: { courseId, title },
        select: { id: true },
    })
    if (sameTitle) {
        // Giảng viên đã tự tạo tay bài trùng tiêu đề ngày này: không tạo
        // thêm, cũng không ghi dấu mốc để bài tay không bị ẩn tới giờ hiện.
        return { created: false, lessonId: sameTitle.id, date: targetDate, reason: 'manual-exists' }
    }

    const maxOrder = await prisma.lesson.aggregate({
        where: { courseId },
        _max: { order: true },
    })
    let lesson: { id: string } | null = null
    for (let attempt = 0; attempt < 3 && !lesson; attempt++) {
        try {
            lesson = await prisma.lesson.create({
                data: {
                    courseId,
                    title,
                    order: (maxOrder._max.order ?? 0) + 1 + attempt,
                    isDailyChallenge: settings.requireAssignment === true,
                    videoUrl: prepared.picked?.videoUrl?.trim() || null,
                    content: prepared.picked?.lessonContent?.trim() || null,
                },
                select: { id: true },
            })
        } catch (error: any) {
            // Trùng thứ tự do hai lượt tạo cùng lúc: thử thứ tự kế tiếp.
            if (error?.code !== 'P2002') throw error
        }
    }
    if (!lesson) return { created: false, date: targetDate, reason: 'order-conflict' }

    try {
        await prisma.systemConfig.create({
            data: {
                key: autoLessonMarkerKey(courseId, targetDate),
                value: { lessonId: lesson.id },
            },
        })
    } catch (error: any) {
        if (error?.code === 'P2002') {
            // Lượt tạo song song đã ghi dấu mốc trước: gỡ bài vừa tạo thừa
            // nếu chưa ai nộp vào, giữ đúng một bài cho ngày này.
            const submissions = await prisma.lessonProgress.count({
                where: { lessonId: lesson.id, submittedAt: { not: null } },
            })
            if (submissions === 0) {
                await prisma.lesson.delete({ where: { id: lesson.id } }).catch(() => null)
            }
            return { created: false, date: targetDate, reason: 'exists' }
        }
        throw error
    }

    if (prepared.picked) {
        await applyPickedPreparedEntry({
            courseId,
            lessonId: lesson.id,
            picked: prepared.picked,
            nextSettings: prepared.nextSettings,
        })
    }

    await prisma.course.update({
        where: { id: courseId },
        data: { updatedAt: new Date() },
    }).catch(() => null)

    markersCache.delete(courseId)
    return { created: true, lessonId: lesson.id, date: targetDate }
}

/** Cron hằng ngày: rà mọi khóa đã cài lịch tự tạo bài và tạo bài đến hạn. */
export async function ensureAllAutoLessons(
    now: Date = new Date(),
): Promise<{ checked: number; created: number }> {
    const rows = await prisma.systemConfig.findMany({
        where: { key: { startsWith: 'auto-lesson:course:' } },
        select: { key: true },
    })
    let created = 0
    for (const row of rows) {
        const courseId = Number(row.key.slice('auto-lesson:course:'.length))
        if (!Number.isSafeInteger(courseId) || courseId <= 0) continue
        try {
            const result = await ensureAutoLessonForCourse(courseId, now)
            if (result.created) created++
        } catch (error) {
            console.error(`[auto-lesson] course ${courseId} error:`, error)
        }
    }
    return { checked: rows.length, created }
}

/**
 * Các bài tự tạo học viên chưa được thấy (chưa tới giờ hiện bài của ngày
 * bài). Chỉ khóa chủ sở hữu mới có dấu mốc nên khóa giảng viên khác không
 * bị ảnh hưởng; giảng viên/quản trị không qua bộ lọc này ở trang học.
 */
export async function hiddenAutoLessonIdsForStudent(
    courseId: number,
    now: Date = new Date(),
): Promise<Set<string>> {
    const markers = await readAutoLessonMarkers(courseId)
    if (markers.length === 0) return new Set()
    const settings = await readAutoLessonSettings(courseId)
    const hidden = new Set<string>()
    for (const marker of markers) {
        if (!isAutoLessonRevealed(marker.date, settings.revealTime, now)) {
            hidden.add(marker.lessonId)
        }
    }
    return hidden
}

export interface AutoLessonStatus {
    createdCount: number
    nextDate: string | null
    state: 'disabled' | 'paused' | 'not-started' | 'ended' | 'scheduled'
}

/** Trạng thái lịch cho dòng thông tin ở màn hình quản trị. */
export async function autoLessonStatus(
    courseId: number,
    settings: AutoLessonSettings,
    now: Date = new Date(),
): Promise<AutoLessonStatus> {
    const markers = await readAutoLessonMarkers(courseId)
    const vn = vietnamNowParts(now)
    if (!settings.enabled) {
        return { createdCount: markers.length, nextDate: null, state: 'disabled' }
    }
    if (settings.paused) {
        return { createdCount: markers.length, nextDate: null, state: 'paused' }
    }
    // Ngày đích gần nhất chưa có bài: nếu bài hôm nay/ngày mai đã tạo rồi
    // thì nhìn tiếp từ ngày sau ngày đích hiện tại.
    const target = targetLessonDate(settings, now)
    let fromDate = vn.date
    if (target && markers.some(marker => marker.date === target)) {
        fromDate = addDays(target, 1)
    } else if (target) {
        fromDate = target
    }
    const nextDate = nextScheduledDate(settings, markers.length, fromDate)
    if (!nextDate) {
        return { createdCount: markers.length, nextDate: null, state: 'ended' }
    }
    if (settings.startDate && vn.date < settings.startDate) {
        return { createdCount: markers.length, nextDate, state: 'not-started' }
    }
    return { createdCount: markers.length, nextDate, state: 'scheduled' }
}
