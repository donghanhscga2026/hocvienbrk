/**
 * Dòng thời gian buổi học trong tab Bài giảng: gom tự tạo bài, soạn bài
 * trước, bài tập mặc định và up ảnh thành một lịch nhìn một lượt là biết
 * các buổi sắp tới học viên sẽ thấy gì. File này chứa logic thuần chiếu
 * lịch (projection) dùng chung cho giao diện và test: từ cài đặt lịch,
 * dấu mốc bài đã tạo, hàng đợi soạn trước và bài gắn theo ngày, tính ra
 * từng buổi sắp tới lấy bài tập từ đâu và mỗi bài trong hàng đợi sẽ được
 * dùng hay bị tiêu hao vào ngày nào.
 */

import {
    addDays,
    renderAutoLessonTitle,
    weekdayOf,
    type AutoLessonSettings,
} from '@/lib/auto-lesson/shared'
import type { PreparedAssignmentSettings } from '@/lib/assignment-prepared/shared'

export type TimelineSessionState = 'created' | 'hidden' | 'waiting'
export type TimelineAssignmentSource =
    | 'byDate'
    | 'queue'
    | 'custom'
    | 'default'
    | 'none'

export interface TimelineLessonInfo {
    title: string
    videoUrl: string | null
    content: string | null
}

export interface TimelineSession {
    date: string
    state: TimelineSessionState
    lessonId: string | null
    title: string
    /** Bài giảng đã soạn riêng (tiêu đề/video/nội dung) hay tự sinh. */
    preparedLesson: boolean
    hasVideo: boolean
    hasLessonContent: boolean
    assignmentSource: TimelineAssignmentSource
    assignmentExcerpt: string
    /** Bài hàng đợi được dùng cho buổi này (nếu có). */
    queueEntryId: string | null
    /** Bài hàng đợi bị tiêu hao bỏ qua ở buổi này (queueMode tiêu hao). */
    consumedQueueEntryId: string | null
}

export interface QueueProjection {
    entryId: string
    /** Ngày dự kiến dùng/tiêu hao; null là ngoài tầm chiếu hoặc lịch tắt. */
    date: string | null
    kind: 'use' | 'consume' | null
}

export interface TimelineProjection {
    sessions: TimelineSession[]
    queueProjection: QueueProjection[]
}

function excerpt(content: string): string {
    const firstLine = content.split('\n').find(line => line.trim())?.trim() || ''
    return firstLine.length > 90 ? `${firstLine.slice(0, 90)}…` : firstLine
}

export function projectTimeline(params: {
    auto: AutoLessonSettings
    prepared: PreparedAssignmentSettings
    markers: { date: string; lessonId: string }[]
    lessonsById: Record<string, TimelineLessonInfo>
    /** Chế độ bài tập riêng của bài đã tạo: custom/none; thiếu là theo mặc định. */
    lessonAssignmentModes: Record<string, 'custom' | 'none'>
    lessonAssignmentContents: Record<string, string>
    defaultEnabled: boolean
    defaultContent: string
    today: string
    nowTime: string
    horizon?: number
}): TimelineProjection {
    const horizon = params.horizon ?? 14
    const { auto, prepared } = params
    const markerByDate = new Map(params.markers.map(marker => [marker.date, marker.lessonId]))
    const defaultSource: TimelineAssignmentSource =
        params.defaultEnabled && params.defaultContent.trim() ? 'default' : 'none'
    const defaultExcerpt = defaultSource === 'default' ? excerpt(params.defaultContent) : ''

    const queueProjection = new Map<string, QueueProjection>(
        prepared.queue.map(entry => [entry.id, { entryId: entry.id, date: null, kind: null }]),
    )
    const sessions: TimelineSession[] = []

    const createdSession = (date: string, lessonId: string): TimelineSession => {
        const lesson = params.lessonsById[lessonId]
        const mode = params.lessonAssignmentModes[lessonId]
        const assignmentSource: TimelineAssignmentSource =
            mode === 'custom' ? 'custom' : mode === 'none' ? 'none' : defaultSource
        const hidden = date > params.today
            || (date === params.today && params.nowTime < auto.revealTime)
        return {
            date,
            state: hidden ? 'hidden' : 'created',
            lessonId,
            title: lesson?.title || renderAutoLessonTitle(auto.titleTemplate, date),
            preparedLesson: Boolean(lesson?.videoUrl || lesson?.content),
            hasVideo: Boolean(lesson?.videoUrl),
            hasLessonContent: Boolean(lesson?.content?.trim()),
            assignmentSource,
            assignmentExcerpt: assignmentSource === 'custom'
                ? excerpt(params.lessonAssignmentContents[lessonId] || '')
                : assignmentSource === 'default' ? defaultExcerpt : '',
            queueEntryId: null,
            consumedQueueEntryId: null,
        }
    }

    // Lịch tắt/tạm dừng: không chiếu buổi tự tạo, chỉ hiện buổi đã tạo từ
    // hôm nay và các ngày đã gắn bài riêng để giảng viên vẫn soạn tiếp được.
    if (!auto.enabled || auto.paused) {
        const dates = new Set<string>()
        for (const marker of params.markers) {
            if (marker.date >= params.today) dates.add(marker.date)
        }
        for (const date of Object.keys(prepared.byDate)) {
            if (date >= params.today) dates.add(date)
        }
        for (const date of [...dates].sort().slice(0, horizon)) {
            const lessonId = markerByDate.get(date)
            if (lessonId) {
                sessions.push(createdSession(date, lessonId))
                continue
            }
            const entry = prepared.byDate[date]
            sessions.push({
                date,
                state: 'waiting',
                lessonId: null,
                title: entry.title || renderAutoLessonTitle(auto.titleTemplate, date),
                preparedLesson: Boolean(entry.title || entry.videoUrl || entry.lessonContent),
                hasVideo: Boolean(entry.videoUrl),
                hasLessonContent: Boolean(entry.lessonContent),
                assignmentSource: entry.content ? 'byDate' : defaultSource,
                assignmentExcerpt: entry.content ? excerpt(entry.content) : defaultExcerpt,
                queueEntryId: null,
                consumedQueueEntryId: null,
            })
        }
        return { sessions, queueProjection: [...queueProjection.values()] }
    }

    const queue = [...prepared.queue]
    let projectedCreations = 0
    let date = params.today
    if (auto.startDate && date < auto.startDate) date = auto.startDate

    for (let step = 0; step < 400 && sessions.length < horizon; step++) {
        const lessonId = markerByDate.get(date)
        if (lessonId) {
            sessions.push(createdSession(date, lessonId))
            date = addDays(date, 1)
            continue
        }
        if (auto.endMode === 'date' && auto.endDate && date > auto.endDate) break
        if (
            auto.endMode === 'count'
            && auto.totalSessions != null
            && params.markers.length + projectedCreations >= auto.totalSessions
        ) break
        if (!auto.weekdays.includes(weekdayOf(date))) {
            date = addDays(date, 1)
            continue
        }

        const byDateEntry = prepared.byDate[date]
        let session: TimelineSession
        if (byDateEntry) {
            let consumedQueueEntryId: string | null = null
            if (prepared.queueMode === 'consume' && queue.length > 0) {
                const consumed = queue.shift()!
                consumedQueueEntryId = consumed.id
                queueProjection.set(consumed.id, {
                    entryId: consumed.id,
                    date,
                    kind: 'consume',
                })
            }
            session = {
                date,
                state: 'waiting',
                lessonId: null,
                title: byDateEntry.title || renderAutoLessonTitle(auto.titleTemplate, date),
                preparedLesson: Boolean(
                    byDateEntry.title || byDateEntry.videoUrl || byDateEntry.lessonContent,
                ),
                hasVideo: Boolean(byDateEntry.videoUrl),
                hasLessonContent: Boolean(byDateEntry.lessonContent),
                assignmentSource: byDateEntry.content ? 'byDate' : defaultSource,
                assignmentExcerpt: byDateEntry.content
                    ? excerpt(byDateEntry.content)
                    : defaultExcerpt,
                queueEntryId: null,
                consumedQueueEntryId,
            }
        } else if (queue.length > 0) {
            const head = queue.shift()!
            queueProjection.set(head.id, { entryId: head.id, date, kind: 'use' })
            session = {
                date,
                state: 'waiting',
                lessonId: null,
                title: head.title || renderAutoLessonTitle(auto.titleTemplate, date),
                preparedLesson: Boolean(head.title || head.videoUrl || head.lessonContent),
                hasVideo: Boolean(head.videoUrl),
                hasLessonContent: Boolean(head.lessonContent),
                assignmentSource: head.content ? 'queue' : defaultSource,
                assignmentExcerpt: head.content ? excerpt(head.content) : defaultExcerpt,
                queueEntryId: head.id,
                consumedQueueEntryId: null,
            }
        } else {
            session = {
                date,
                state: 'waiting',
                lessonId: null,
                title: renderAutoLessonTitle(auto.titleTemplate, date),
                preparedLesson: false,
                hasVideo: false,
                hasLessonContent: false,
                assignmentSource: defaultSource,
                assignmentExcerpt: defaultExcerpt,
                queueEntryId: null,
                consumedQueueEntryId: null,
            }
        }
        sessions.push(session)
        projectedCreations++
        date = addDays(date, 1)
    }

    return { sessions, queueProjection: [...queueProjection.values()] }
}

/**
 * Cờ mở tính năng lịch buổi học cho từng giảng viên/admin, quản trị bật
 * trong trang Kho ảnh nộp bài. Chủ sở hữu env luôn được dùng, không cần cờ.
 */
export interface LessonTimelineTeacherRecord {
    enabledByAdmin: boolean
}

export function lessonTimelineTeacherConfigKey(teacherId: number): string {
    return `lesson-timeline:teacher:${teacherId}`
}

export function parseLessonTimelineTeacherRecord(value: unknown): LessonTimelineTeacherRecord {
    if (value && typeof value === 'object' && !Array.isArray(value)) {
        const record = value as Record<string, unknown>
        return { enabledByAdmin: record.enabledByAdmin === true }
    }
    return { enabledByAdmin: false }
}
