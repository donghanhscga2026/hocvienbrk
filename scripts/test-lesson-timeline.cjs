// Kiểm tra logic chiếu dòng thời gian buổi học: nguồn bài tập từng buổi,
// ngày dùng/tiêu hao dự kiến của hàng đợi theo hai chế độ, buổi đã tạo,
// lịch tắt và điều kiện kết thúc.
const assert = require('node:assert/strict')
const load = require('./helpers/load-ts.cjs')

const timeline = load('lib/lesson-timeline/shared.ts')

const auto = {
    enabled: true,
    paused: false,
    createTime: '21:00',
    revealTime: '04:00',
    startDate: '2026-12-21',
    endMode: 'count',
    totalSessions: 30,
    endDate: null,
    weekdays: [0, 1, 2, 3, 4, 5, 6],
    titleTemplate: 'Buổi {dd/MM}',
    requireAssignment: false,
}
const entry = (id, content, extra = {}) => ({
    id, title: '', content, videoUrl: '', lessonContent: '', ...extra,
})
const prepared = {
    queue: [entry('a', 'Bài hàng đợi 1'), entry('b', 'Bài hàng đợi 2')],
    byDate: {
        '2026-12-28': {
            title: 'Buổi riêng 28',
            content: 'Bài riêng ngày 28',
            videoUrl: 'https://www.youtube.com/watch?v=x',
            lessonContent: 'Nội dung 28',
        },
    },
    queueMode: 'consume',
}
const baseParams = {
    auto,
    prepared,
    markers: [{ date: '2026-12-27', lessonId: 'lesson-27' }],
    lessonsById: {
        'lesson-27': { title: 'Buổi 27/12', videoUrl: null, content: null },
    },
    lessonAssignmentModes: {},
    lessonAssignmentContents: {},
    defaultEnabled: true,
    defaultContent: 'Bài tập mặc định',
    today: '2026-12-27',
    nowTime: '10:00',
    horizon: 5,
}

// Tiêu hao: 28/12 dùng bài riêng và bỏ qua đầu hàng đợi, 29/12 dùng bài b,
// 30/12 hết hàng đợi quay về mặc định
let result = timeline.projectTimeline(baseParams)
assert.equal(result.sessions.length, 5)
assert.equal(result.sessions[0].state, 'created')
assert.equal(result.sessions[0].assignmentSource, 'default')
assert.equal(result.sessions[1].date, '2026-12-28')
assert.equal(result.sessions[1].assignmentSource, 'byDate')
assert.equal(result.sessions[1].title, 'Buổi riêng 28')
assert.equal(result.sessions[1].hasVideo, true)
assert.equal(result.sessions[1].consumedQueueEntryId, 'a')
assert.equal(result.sessions[2].assignmentSource, 'queue')
assert.equal(result.sessions[2].queueEntryId, 'b')
assert.equal(result.sessions[3].assignmentSource, 'default')
assert.deepEqual(result.queueProjection, [
    { entryId: 'a', date: '2026-12-28', kind: 'consume' },
    { entryId: 'b', date: '2026-12-29', kind: 'use' },
])

// Giữ lượt: hàng đợi chờ sang hôm sau, lịch chiếu lại ngay
result = timeline.projectTimeline({
    ...baseParams,
    prepared: { ...prepared, queueMode: 'keep' },
})
assert.equal(result.sessions[1].consumedQueueEntryId, null)
assert.equal(result.sessions[2].queueEntryId, 'a')
assert.equal(result.sessions[3].queueEntryId, 'b')
assert.equal(result.sessions[4].assignmentSource, 'default')
assert.deepEqual(result.queueProjection, [
    { entryId: 'a', date: '2026-12-29', kind: 'use' },
    { entryId: 'b', date: '2026-12-30', kind: 'use' },
])

// Bài soạn trước chỉ có video, không bài tập: nguồn bài tập là mặc định
result = timeline.projectTimeline({
    ...baseParams,
    prepared: {
        queue: [entry('v', '', { videoUrl: 'https://www.youtube.com/watch?v=v' })],
        byDate: {},
        queueMode: 'consume',
    },
})
assert.equal(result.sessions[1].hasVideo, true)
assert.equal(result.sessions[1].assignmentSource, 'default')
assert.equal(result.sessions[1].queueEntryId, 'v')

// Buổi đã tạo chưa tới giờ hiện: trạng thái ẩn; bài tập riêng hiện nhãn riêng
result = timeline.projectTimeline({
    ...baseParams,
    markers: [{ date: '2026-12-28', lessonId: 'lesson-28' }],
    lessonsById: {
        'lesson-28': { title: 'Buổi 28/12', videoUrl: 'https://youtu.be/x', content: 'Nội dung' },
    },
    lessonAssignmentModes: { 'lesson-28': 'custom' },
    lessonAssignmentContents: { 'lesson-28': 'Bài riêng đã gắn' },
})
assert.equal(result.sessions[1].state, 'hidden')
assert.equal(result.sessions[1].assignmentSource, 'custom')
assert.equal(result.sessions[1].assignmentExcerpt, 'Bài riêng đã gắn')

// Lịch tắt: chỉ hiện ngày đã gắn bài riêng, hàng đợi không có ngày dự kiến
result = timeline.projectTimeline({
    ...baseParams,
    auto: { ...auto, enabled: false },
    markers: [],
    lessonsById: {},
})
assert.equal(result.sessions.length, 1)
assert.equal(result.sessions[0].date, '2026-12-28')
assert.deepEqual(result.queueProjection, [
    { entryId: 'a', date: null, kind: null },
    { entryId: 'b', date: null, kind: null },
])

// Kết thúc theo tổng số buổi: đã tạo 1 + chiếu thêm 1 là dừng
result = timeline.projectTimeline({
    ...baseParams,
    auto: { ...auto, totalSessions: 2 },
    horizon: 10,
})
assert.equal(result.sessions.length, 2)

// Ngày học trong tuần: chỉ học thứ 2 (28/12/2026 là thứ 2)
result = timeline.projectTimeline({
    ...baseParams,
    auto: { ...auto, weekdays: [1] },
    markers: [],
    lessonsById: {},
    horizon: 2,
})
assert.equal(result.sessions[0].date, '2026-12-28')
assert.equal(result.sessions[1].date, '2027-01-04')

// Cờ mở tính năng theo giảng viên: chỉ bật khi quản trị bật đúng true,
// dữ liệu lạ/thiếu đều coi như chưa bật (khóa giữ giao diện cũ)
assert.equal(timeline.lessonTimelineTeacherConfigKey(7), 'lesson-timeline:teacher:7')
assert.deepEqual(timeline.parseLessonTimelineTeacherRecord({ enabledByAdmin: true }), {
    enabledByAdmin: true,
})
assert.deepEqual(timeline.parseLessonTimelineTeacherRecord({ enabledByAdmin: false }), {
    enabledByAdmin: false,
})
assert.deepEqual(timeline.parseLessonTimelineTeacherRecord(null), { enabledByAdmin: false })
assert.deepEqual(timeline.parseLessonTimelineTeacherRecord('bat'), { enabledByAdmin: false })
assert.deepEqual(timeline.parseLessonTimelineTeacherRecord({ enabledByAdmin: 'true' }), {
    enabledByAdmin: false,
})

console.log('test-lesson-timeline: ok')
