/**
 * Soạn bài tập trước cho các buổi tự tạo: giảng viên soạn sẵn nội dung
 * theo hàng đợi buổi 1, 2, 3... và/hoặc gắn nội dung cho một ngày cụ thể.
 * Khi hệ thống tự tạo bài giảng cho một ngày, thứ tự ưu tiên là bài gắn
 * theo ngày, rồi đầu hàng đợi, rồi nội dung bài tập mặc định của khóa.
 * Bài soạn trước đã dùng trở thành nội dung riêng của buổi đó nên sửa
 * mặc định sau này không ảnh hưởng. Phạm vi khóa chặt giống các tính
 * năng bài tập khác: chỉ khóa của chủ sở hữu trong env
 * ASSIGNMENT_IMAGES_OWNER_EMAIL.
 *
 * File này chứa logic thuần dùng chung cho máy chủ, giao diện và test.
 */

import { ASSIGNMENT_DEFAULT_MAX_LENGTH } from '@/lib/assignment-default/shared'

export const PREPARED_TITLE_MAX_LENGTH = 200
export const PREPARED_VIDEO_URL_MAX_LENGTH = 500
export const PREPARED_LESSON_CONTENT_MAX_LENGTH = 20000
export const PREPARED_QUEUE_MAX_ENTRIES = 200
/** Hàng đợi còn từ số bài này trở xuống thì thẻ quản trị hiện nhắc. */
export const PREPARED_QUEUE_REMINDER_AT = 2

/**
 * Ngày có bài gắn riêng chen vào thì hàng đợi xử lý sao: 'keep' giữ lượt
 * bài đầu hàng đợi chờ buổi hôm sau, 'consume' vẫn tiêu hao bỏ qua bài
 * đầu hàng đợi hôm đó. Giảng viên tự chỉnh theo từng khóa, mặc định là
 * tiêu hao.
 */
export type PreparedQueueMode = 'keep' | 'consume'

export interface PreparedQueueEntry {
    id: string
    /** Tiêu đề bài giảng tùy chọn; rỗng thì dùng mẫu tiêu đề của lịch. */
    title: string
    /** Nội dung bài tập; rỗng thì buổi đó dùng bài tập mặc định của khóa. */
    content: string
    /** Link video bài giảng tùy chọn; rỗng thì bài không có video. */
    videoUrl: string
    /** Nội dung bài giảng tùy chọn; rỗng thì bài không có nội dung. */
    lessonContent: string
}

export interface PreparedByDateEntry {
    title: string
    content: string
    videoUrl: string
    lessonContent: string
}

export interface PreparedAssignmentSettings {
    queue: PreparedQueueEntry[]
    byDate: Record<string, PreparedByDateEntry>
    queueMode: PreparedQueueMode
}

export const PREPARED_DEFAULT_SETTINGS: PreparedAssignmentSettings = {
    queue: [],
    byDate: {},
    queueMode: 'consume',
}

export function isPreparedQueueMode(value: unknown): value is PreparedQueueMode {
    return value === 'keep' || value === 'consume'
}

/** Ngày dạng yyyy-mm-dd và là ngày có thật trên lịch. */
export function isValidPreparedDate(value: unknown): value is string {
    if (typeof value !== 'string') return false
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value)
    if (!match) return false
    const year = Number(match[1])
    const month = Number(match[2])
    const day = Number(match[3])
    if (month < 1 || month > 12 || day < 1 || day > 31) return false
    const date = new Date(Date.UTC(year, month - 1, day))
    return date.getUTCFullYear() === year
        && date.getUTCMonth() === month - 1
        && date.getUTCDate() === day
}

function parseEntryTitle(raw: unknown): string {
    return typeof raw === 'string' ? raw.trim().slice(0, PREPARED_TITLE_MAX_LENGTH) : ''
}

function parseEntryContent(raw: unknown): string {
    return typeof raw === 'string'
        ? raw.trim().slice(0, ASSIGNMENT_DEFAULT_MAX_LENGTH)
        : ''
}

function parseEntryVideoUrl(raw: unknown): string {
    return typeof raw === 'string'
        ? raw.trim().slice(0, PREPARED_VIDEO_URL_MAX_LENGTH)
        : ''
}

function parseEntryLessonContent(raw: unknown): string {
    return typeof raw === 'string'
        ? raw.trim().slice(0, PREPARED_LESSON_CONTENT_MAX_LENGTH)
        : ''
}

/** Bài soạn trước còn ý nghĩa khi ít nhất một trường có nội dung. */
function entryHasAnyField(entry: {
    title: string
    content: string
    videoUrl: string
    lessonContent: string
}): boolean {
    return Boolean(entry.title || entry.content || entry.videoUrl || entry.lessonContent)
}

/** Đọc cài đặt đã lưu trong SystemConfig; dữ liệu hỏng coi như chưa soạn. */
export function parsePreparedSettings(value: unknown): PreparedAssignmentSettings {
    if (!value || typeof value !== 'object') return { ...PREPARED_DEFAULT_SETTINGS }
    const record = value as Record<string, unknown>
    const queue: PreparedQueueEntry[] = []
    if (Array.isArray(record.queue)) {
        for (const item of record.queue) {
            if (!item || typeof item !== 'object') continue
            const entry = item as Record<string, unknown>
            const parsed = {
                title: parseEntryTitle(entry.title),
                content: parseEntryContent(entry.content),
                videoUrl: parseEntryVideoUrl(entry.videoUrl),
                lessonContent: parseEntryLessonContent(entry.lessonContent),
            }
            if (!entryHasAnyField(parsed)) continue
            queue.push({
                id: typeof entry.id === 'string' && entry.id ? entry.id : `q-${queue.length}`,
                ...parsed,
            })
            if (queue.length >= PREPARED_QUEUE_MAX_ENTRIES) break
        }
    }
    const byDate: Record<string, PreparedByDateEntry> = {}
    if (record.byDate && typeof record.byDate === 'object' && !Array.isArray(record.byDate)) {
        for (const [date, item] of Object.entries(record.byDate as Record<string, unknown>)) {
            if (!isValidPreparedDate(date) || !item || typeof item !== 'object') continue
            const entry = item as Record<string, unknown>
            const parsed = {
                title: parseEntryTitle(entry.title),
                content: parseEntryContent(entry.content),
                videoUrl: parseEntryVideoUrl(entry.videoUrl),
                lessonContent: parseEntryLessonContent(entry.lessonContent),
            }
            if (!entryHasAnyField(parsed)) continue
            byDate[date] = parsed
        }
    }
    return {
        queue,
        byDate,
        queueMode: isPreparedQueueMode(record.queueMode) ? record.queueMode : 'consume',
    }
}

/** Kiểm tra cài đặt giảng viên gửi lên trước khi lưu. */
export function validatePreparedSettings(
    raw: unknown,
): { ok: true; settings: PreparedAssignmentSettings } | { ok: false; error: string } {
    if (!raw || typeof raw !== 'object') {
        return { ok: false, error: 'Cài đặt không hợp lệ.' }
    }
    const record = raw as Record<string, unknown>
    if (!isPreparedQueueMode(record.queueMode)) {
        return { ok: false, error: 'Cách xử lý hàng đợi không hợp lệ.' }
    }
    if (!Array.isArray(record.queue)) {
        return { ok: false, error: 'Hàng đợi bài tập không hợp lệ.' }
    }
    if (record.queue.length > PREPARED_QUEUE_MAX_ENTRIES) {
        return {
            ok: false,
            error: `Hàng đợi tối đa ${PREPARED_QUEUE_MAX_ENTRIES} bài soạn trước.`,
        }
    }
    const queue: PreparedQueueEntry[] = []
    const seenIds = new Set<string>()
    for (const item of record.queue) {
        if (!item || typeof item !== 'object') {
            return { ok: false, error: 'Bài soạn trước không hợp lệ.' }
        }
        const entry = item as Record<string, unknown>
        const checked = validatePreparedEntry(entry)
        if (!checked.ok) return checked
        const id = typeof entry.id === 'string' && entry.id.trim()
            ? entry.id.trim().slice(0, 80)
            : `q-${queue.length}-${Date.now()}`
        if (seenIds.has(id)) {
            return { ok: false, error: 'Bài soạn trước bị trùng mã, vui lòng tải lại trang.' }
        }
        seenIds.add(id)
        queue.push({ id, title: checked.title, content: checked.content, videoUrl: checked.videoUrl, lessonContent: checked.lessonContent })
    }
    if (!record.byDate || typeof record.byDate !== 'object' || Array.isArray(record.byDate)) {
        return { ok: false, error: 'Bài tập theo ngày không hợp lệ.' }
    }
    const byDate: Record<string, PreparedByDateEntry> = {}
    for (const [date, item] of Object.entries(record.byDate as Record<string, unknown>)) {
        if (!isValidPreparedDate(date)) {
            return { ok: false, error: `Ngày ${date} không hợp lệ.` }
        }
        if (!item || typeof item !== 'object') {
            return { ok: false, error: 'Bài tập theo ngày không hợp lệ.' }
        }
        const entry = item as Record<string, unknown>
        const checked = validatePreparedEntry(entry)
        if (!checked.ok) return checked
        byDate[date] = { title: checked.title, content: checked.content, videoUrl: checked.videoUrl, lessonContent: checked.lessonContent }
    }
    return { ok: true, settings: { queue, byDate, queueMode: record.queueMode } }
}

function validatePreparedEntry(
    entry: Record<string, unknown>,
): { ok: true; title: string; content: string; videoUrl: string; lessonContent: string }
    | { ok: false; error: string } {
    const title = typeof entry.title === 'string' ? entry.title.trim() : ''
    if (title.length > PREPARED_TITLE_MAX_LENGTH) {
        return { ok: false, error: `Tiêu đề tối đa ${PREPARED_TITLE_MAX_LENGTH} ký tự.` }
    }
    const content = typeof entry.content === 'string' ? entry.content.trim() : ''
    if (content.length > ASSIGNMENT_DEFAULT_MAX_LENGTH) {
        return {
            ok: false,
            error: `Nội dung bài tập tối đa ${ASSIGNMENT_DEFAULT_MAX_LENGTH} ký tự.`,
        }
    }
    const videoUrl = typeof entry.videoUrl === 'string' ? entry.videoUrl.trim() : ''
    if (videoUrl.length > PREPARED_VIDEO_URL_MAX_LENGTH) {
        return { ok: false, error: `Link video tối đa ${PREPARED_VIDEO_URL_MAX_LENGTH} ký tự.` }
    }
    if (videoUrl && !/^https?:\/\//i.test(videoUrl)) {
        return { ok: false, error: 'Link video phải bắt đầu bằng http:// hoặc https://.' }
    }
    const lessonContent = typeof entry.lessonContent === 'string'
        ? entry.lessonContent.trim()
        : ''
    if (lessonContent.length > PREPARED_LESSON_CONTENT_MAX_LENGTH) {
        return {
            ok: false,
            error: `Nội dung bài giảng tối đa ${PREPARED_LESSON_CONTENT_MAX_LENGTH} ký tự.`,
        }
    }
    if (!title && !content && !videoUrl && !lessonContent) {
        return {
            ok: false,
            error: 'Hãy nhập ít nhất một mục: tiêu đề, video, nội dung bài giảng hoặc bài tập.',
        }
    }
    return { ok: true, title, content, videoUrl, lessonContent }
}

export interface PickedPreparedEntry {
    source: 'byDate' | 'queue'
    title: string
    content: string
    videoUrl: string
    lessonContent: string
}

export interface PickPreparedResult {
    /** Bài soạn trước được chọn cho ngày đích; null nghĩa là dùng mặc định. */
    picked: PickedPreparedEntry | null
    /** Cài đặt sau khi tiêu hao bài đã chọn (chưa ghi; máy chủ ghi khi tạo xong). */
    nextSettings: PreparedAssignmentSettings
}

/**
 * Chọn bài soạn trước cho ngày đích theo thứ tự ưu tiên: bài gắn theo
 * ngày thắng hàng đợi. Bài theo ngày được dùng thì hàng đợi giữ lượt hay
 * tiêu hao một bài tùy queueMode. Hàm thuần, không tự ghi dữ liệu: máy
 * chủ chỉ ghi nextSettings sau khi bài giảng và dấu mốc đã tạo thành
 * công, nên tạo bài tay hay lịch tạm dừng không tiêu hao bài soạn trước.
 */
export function pickPreparedForDate(
    settings: PreparedAssignmentSettings,
    date: string,
): PickPreparedResult {
    const byDateEntry = settings.byDate[date]
    if (byDateEntry) {
        const byDate = { ...settings.byDate }
        delete byDate[date]
        return {
            picked: { source: 'byDate', title: byDateEntry.title, content: byDateEntry.content, videoUrl: byDateEntry.videoUrl || '', lessonContent: byDateEntry.lessonContent || '' },
            nextSettings: {
                queue: settings.queueMode === 'consume'
                    ? settings.queue.slice(1)
                    : settings.queue,
                byDate,
                queueMode: settings.queueMode,
            },
        }
    }
    const head = settings.queue[0]
    if (head) {
        return {
            picked: { source: 'queue', title: head.title, content: head.content, videoUrl: head.videoUrl || '', lessonContent: head.lessonContent || '' },
            nextSettings: {
                queue: settings.queue.slice(1),
                byDate: settings.byDate,
                queueMode: settings.queueMode,
            },
        }
    }
    return { picked: null, nextSettings: settings }
}

/** Tiêu đề bài giảng: bài soạn trước có tiêu đề thì dùng, không thì mẫu lịch. */
export function resolvePreparedLessonTitle(
    picked: PickedPreparedEntry | null,
    templateTitle: string,
): string {
    const title = picked?.title.trim()
    return title ? title : templateTitle
}

/** Thẻ quản trị có hiện nhắc sắp hết hàng đợi hay không. */
export function shouldRemindQueueLow(queueLength: number): boolean {
    return queueLength <= PREPARED_QUEUE_REMINDER_AT
}
