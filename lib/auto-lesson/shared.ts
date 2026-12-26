/**
 * Tự tạo bài giảng mỗi ngày: hệ thống tự sinh một bài học cho mỗi ngày học
 * (ví dụ "Buổi 27/12") để học viên luôn có bài hôm nay để nộp, giảng viên
 * không phải tạo tay từng buổi. Bài tự tạo mang sẵn nội dung bài tập mặc
 * định và mục up ảnh theo cài đặt của khóa; không có video vẫn nộp/chấm
 * bình thường. Phạm vi khóa chặt giống tính năng up ảnh nộp bài: chỉ khóa
 * của chủ sở hữu trong env ASSIGNMENT_IMAGES_OWNER_EMAIL.
 *
 * File này chứa logic thuần (lịch, ngày giờ Asia/Ho_Chi_Minh, điều kiện
 * kết thúc, tiêu đề, giờ hiện bài) dùng chung cho máy chủ, giao diện, test.
 */

export type AutoLessonEndMode = 'count' | 'date'

export interface AutoLessonSettings {
    enabled: boolean
    paused: boolean
    /** Giờ tạo bài "HH:mm" giờ Việt Nam. Buổi tối (>= 12:00) thì tạo bài
     *  cho ngày hôm sau; buổi sáng thì tạo bài cho chính ngày hôm đó. */
    createTime: string
    /** Giờ học viên bắt đầu thấy bài "HH:mm" giờ Việt Nam, vào ngày của bài. */
    revealTime: string
    /** Ngày bắt đầu lịch "yyyy-mm-dd". */
    startDate: string
    endMode: AutoLessonEndMode
    /** Tổng số buổi tự tạo tối đa khi endMode = 'count'. */
    totalSessions: number | null
    /** Ngày kết thúc "yyyy-mm-dd" khi endMode = 'date'. */
    endDate: string | null
    /** Ngày học trong tuần, 0 = chủ nhật … 6 = thứ bảy. */
    weekdays: number[]
    /** Mẫu tiêu đề, hỗ trợ {dd/MM}, {dd-MM}, {yyyy}. */
    titleTemplate: string
    /** Bài tự tạo có bật "Bài tập bắt buộc" không: học viên phải hoàn
     *  thành bài tập mới chuyển được bài mới. Mặc định tắt. */
    requireAssignment: boolean
}

export const AUTO_LESSON_DEFAULT_SETTINGS: AutoLessonSettings = {
    enabled: false,
    paused: false,
    createTime: '21:00',
    revealTime: '04:00',
    startDate: '',
    endMode: 'count',
    totalSessions: 30,
    endDate: null,
    weekdays: [0, 1, 2, 3, 4, 5, 6],
    titleTemplate: 'Buổi {dd/MM}',
    requireAssignment: false,
}

const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/

export function isValidTime(value: unknown): value is string {
    return typeof value === 'string' && TIME_PATTERN.test(value)
}

export function isValidDateString(value: unknown): value is string {
    if (typeof value !== 'string' || !DATE_PATTERN.test(value)) return false
    const [year, month, day] = value.split('-').map(Number)
    const date = new Date(Date.UTC(year, month - 1, day))
    return (
        date.getUTCFullYear() === year &&
        date.getUTCMonth() === month - 1 &&
        date.getUTCDate() === day
    )
}

function normalizeWeekdays(value: unknown): number[] {
    if (!Array.isArray(value)) return [...AUTO_LESSON_DEFAULT_SETTINGS.weekdays]
    const days = [...new Set(value.filter(
        (day): day is number => Number.isInteger(day) && day >= 0 && day <= 6,
    ))].sort((a, b) => a - b)
    return days
}

/** Đọc cài đặt đã lưu trong SystemConfig; dữ liệu hỏng thì về mặc định tắt. */
export function parseAutoLessonSettings(value: unknown): AutoLessonSettings {
    if (!value || typeof value !== 'object') return { ...AUTO_LESSON_DEFAULT_SETTINGS }
    const record = value as Record<string, unknown>
    return {
        enabled: record.enabled === true,
        paused: record.paused === true,
        createTime: isValidTime(record.createTime)
            ? record.createTime
            : AUTO_LESSON_DEFAULT_SETTINGS.createTime,
        revealTime: isValidTime(record.revealTime)
            ? record.revealTime
            : AUTO_LESSON_DEFAULT_SETTINGS.revealTime,
        startDate: isValidDateString(record.startDate) ? record.startDate : '',
        endMode: record.endMode === 'date' ? 'date' : 'count',
        totalSessions:
            Number.isInteger(record.totalSessions) && (record.totalSessions as number) > 0
                ? (record.totalSessions as number)
                : null,
        endDate: isValidDateString(record.endDate) ? record.endDate : null,
        weekdays: normalizeWeekdays(record.weekdays),
        titleTemplate:
            typeof record.titleTemplate === 'string' && record.titleTemplate.trim()
                ? record.titleTemplate.trim().slice(0, 120)
                : AUTO_LESSON_DEFAULT_SETTINGS.titleTemplate,
        requireAssignment: record.requireAssignment === true,
    }
}

/** Kiểm tra cài đặt giảng viên gửi lên trước khi lưu. */
export function validateAutoLessonSettings(
    raw: unknown,
): { ok: true; settings: AutoLessonSettings } | { ok: false; error: string } {
    if (!raw || typeof raw !== 'object') {
        return { ok: false, error: 'Cài đặt tự tạo bài không hợp lệ.' }
    }
    const settings = parseAutoLessonSettings(raw)
    if (settings.enabled) {
        if (!settings.startDate) {
            return { ok: false, error: 'Hãy chọn ngày bắt đầu lịch tự tạo bài.' }
        }
        if (settings.weekdays.length === 0) {
            return { ok: false, error: 'Hãy chọn ít nhất một ngày học trong tuần.' }
        }
        if (settings.endMode === 'count' && settings.totalSessions == null) {
            return { ok: false, error: 'Hãy nhập tổng số buổi tự tạo.' }
        }
        if (settings.endMode === 'date') {
            if (!settings.endDate) {
                return { ok: false, error: 'Hãy chọn ngày kết thúc lịch tự tạo bài.' }
            }
            if (settings.endDate < settings.startDate) {
                return { ok: false, error: 'Ngày kết thúc phải từ ngày bắt đầu trở đi.' }
            }
        }
    }
    return { ok: true, settings }
}

/** Ngày/giờ hiện tại theo Asia/Ho_Chi_Minh, không phụ thuộc múi giờ máy chủ. */
export function vietnamNowParts(now: Date): { date: string; time: string; weekday: number } {
    const parts = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Ho_Chi_Minh',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23',
        weekday: 'short',
    }).formatToParts(now)
    const get = (type: string) => parts.find(part => part.type === type)?.value || ''
    const weekdayMap: Record<string, number> = {
        Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6,
    }
    return {
        date: `${get('year')}-${get('month')}-${get('day')}`,
        time: `${get('hour')}:${get('minute')}`,
        weekday: weekdayMap[get('weekday')] ?? 0,
    }
}

/** Cộng/trừ ngày trên chuỗi "yyyy-mm-dd" (tính theo UTC trưa để tránh lệch). */
export function addDays(date: string, days: number): string {
    const [year, month, day] = date.split('-').map(Number)
    const next = new Date(Date.UTC(year, month - 1, day + days, 12))
    const pad = (value: number) => String(value).padStart(2, '0')
    return `${next.getUTCFullYear()}-${pad(next.getUTCMonth() + 1)}-${pad(next.getUTCDate())}`
}

/** Thứ trong tuần của một ngày "yyyy-mm-dd": 0 = chủ nhật … 6 = thứ bảy. */
export function weekdayOf(date: string): number {
    const [year, month, day] = date.split('-').map(Number)
    return new Date(Date.UTC(year, month - 1, day, 12)).getUTCDay()
}

/**
 * Ngày của bài cần tạo ở thời điểm hiện tại, hoặc null nếu chưa tới giờ tạo.
 * Giờ tạo buổi tối (>= 12:00, mặc định 21:00): từ giờ tạo trở đi là tạo bài
 * cho ngày mai; trước giờ tạo thì bài của hôm nay lẽ ra đã được tạo tối qua,
 * nếu lỡ chưa tạo (không ai mở web, cron lỗi) thì tạo bù ngay lúc này để
 * học viên sáng sớm vẫn có bài. Giờ tạo buổi sáng: tới giờ mới tạo bài hôm
 * nay, trước giờ thì chưa tạo gì.
 */
export function targetLessonDate(settings: AutoLessonSettings, now: Date): string | null {
    const vn = vietnamNowParts(now)
    const evening = settings.createTime >= '12:00'
    if (evening) {
        return vn.time >= settings.createTime ? addDays(vn.date, 1) : vn.date
    }
    return vn.time >= settings.createTime ? vn.date : null
}

export type AutoLessonSkipReason =
    | 'disabled'
    | 'paused'
    | 'before-start'
    | 'weekday-off'
    | 'ended-count'
    | 'ended-date'

/**
 * Lịch có được tạo bài cho ngày đích không. createdCount là số bài đã tự
 * tạo từ trước (đếm theo dấu mốc), không tính bài giảng viên tạo tay.
 */
export function autoLessonSkipReason(
    settings: AutoLessonSettings,
    targetDate: string,
    createdCount: number,
): AutoLessonSkipReason | null {
    if (!settings.enabled) return 'disabled'
    if (settings.paused) return 'paused'
    if (!settings.startDate || targetDate < settings.startDate) return 'before-start'
    if (!settings.weekdays.includes(weekdayOf(targetDate))) return 'weekday-off'
    if (settings.endMode === 'count') {
        if (settings.totalSessions != null && createdCount >= settings.totalSessions) {
            return 'ended-count'
        }
    } else if (settings.endDate && targetDate > settings.endDate) {
        return 'ended-date'
    }
    return null
}

/**
 * Ngày buổi tự tạo tiếp theo kể từ một ngày cho trước (chưa xét bài ngày đó
 * đã tạo hay chưa), hoặc null nếu lịch đã kết thúc. Dùng cho dòng trạng
 * thái ở màn hình quản trị.
 */
export function nextScheduledDate(
    settings: AutoLessonSettings,
    createdCount: number,
    fromDate: string,
): string | null {
    if (!settings.enabled || settings.paused || !settings.startDate) return null
    if (
        settings.endMode === 'count' &&
        settings.totalSessions != null &&
        createdCount >= settings.totalSessions
    ) {
        return null
    }
    let date = fromDate < settings.startDate ? settings.startDate : fromDate
    for (let i = 0; i < 370; i++) {
        if (settings.endMode === 'date' && settings.endDate && date > settings.endDate) {
            return null
        }
        if (settings.weekdays.includes(weekdayOf(date))) return date
        date = addDays(date, 1)
    }
    return null
}

/** Tiêu đề bài tự tạo từ mẫu, ví dụ "Buổi {dd/MM}" → "Buổi 27/12". */
export function renderAutoLessonTitle(template: string, date: string): string {
    const [year, month, day] = date.split('-')
    const title = template
        .replaceAll('{dd/MM}', `${day}/${month}`)
        .replaceAll('{dd-MM}', `${day}-${month}`)
        .replaceAll('{yyyy}', year)
        .trim()
    return title || `Buổi ${day}/${month}`
}

/**
 * Học viên đã được thấy bài tự tạo chưa: từ giờ hiện bài (mặc định 04:00)
 * của chính ngày bài trở đi. Giảng viên/quản trị không qua kiểm tra này.
 */
export function isAutoLessonRevealed(
    lessonDate: string,
    revealTime: string,
    now: Date,
): boolean {
    const vn = vietnamNowParts(now)
    if (vn.date > lessonDate) return true
    if (vn.date < lessonDate) return false
    return vn.time >= revealTime
}
