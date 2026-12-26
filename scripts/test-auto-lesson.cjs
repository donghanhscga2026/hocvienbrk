// Kiểm tra logic tự tạo bài giảng mỗi ngày: đọc cài đặt, ngày đích theo
// giờ tạo tối/sáng, ngày học trong tuần, kết thúc theo số buổi/ngày,
// tạm dừng, tiêu đề, giờ hiện bài và múi giờ Asia/Ho_Chi_Minh.
const assert = require('node:assert/strict')
const load = require('./helpers/load-ts.cjs')

const shared = load('lib/auto-lesson/shared.ts')

const base = {
    enabled: true,
    paused: false,
    createTime: '21:00',
    revealTime: '04:00',
    startDate: '2026-12-27',
    endMode: 'count',
    totalSessions: 30,
    endDate: null,
    weekdays: [0, 1, 2, 3, 4, 5, 6],
    titleTemplate: 'Buổi {dd/MM}',
    requireAssignment: false,
}

// Đọc cài đặt: dữ liệu hỏng về mặc định tắt
assert.equal(shared.parseAutoLessonSettings(null).enabled, false)
assert.equal(shared.parseAutoLessonSettings('lạ').createTime, '21:00')
assert.deepEqual(
    shared.parseAutoLessonSettings({ enabled: true, createTime: '25:99', weekdays: [1, 1, 9, 'x'] }),
    {
        ...shared.AUTO_LESSON_DEFAULT_SETTINGS,
        enabled: true,
        totalSessions: null,
        weekdays: [1],
    },
)

// Bài tập bắt buộc: mặc định tắt, cài đặt cũ không có trường này cũng
// tắt, chỉ bật khi lưu đúng giá trị true
assert.equal(shared.AUTO_LESSON_DEFAULT_SETTINGS.requireAssignment, false)
assert.equal(shared.parseAutoLessonSettings(base).requireAssignment, false)
const { requireAssignment: _omitted, ...legacySettings } = base
assert.equal(shared.parseAutoLessonSettings(legacySettings).requireAssignment, false)
assert.equal(
    shared.parseAutoLessonSettings({ ...base, requireAssignment: true }).requireAssignment,
    true,
)
assert.equal(
    shared.parseAutoLessonSettings({ ...base, requireAssignment: 'true' }).requireAssignment,
    false,
)
assert.equal(
    shared.validateAutoLessonSettings({ ...base, requireAssignment: true }).settings
        .requireAssignment,
    true,
)

// Kiểm tra cài đặt gửi lên
assert.equal(shared.validateAutoLessonSettings({ enabled: true }).ok, false)
assert.equal(
    shared.validateAutoLessonSettings({ ...base, endMode: 'date', endDate: '2026-12-01' }).ok,
    false,
)
assert.equal(shared.validateAutoLessonSettings(base).ok, true)
assert.equal(
    shared.validateAutoLessonSettings({ ...base, endMode: 'date', endDate: '2027-01-25' }).ok,
    true,
)

// Múi giờ Việt Nam: 17:30 UTC = 00:30 hôm sau ở Việt Nam
assert.deepEqual(
    shared.vietnamNowParts(new Date('2026-12-26T17:30:00Z')),
    { date: '2026-12-27', time: '00:30', weekday: 0 },
)
assert.equal(shared.addDays('2026-12-31', 1), '2027-01-01')
assert.equal(shared.weekdayOf('2026-12-27'), 0)

// Giờ tạo buổi tối 21:00: tối 26/12 tạo bài 27/12; sáng 27/12 (lỡ tối qua
// chưa tạo) vẫn đích là bài 27/12 để tạo bù ngay
assert.equal(
    shared.targetLessonDate(base, new Date('2026-12-26T14:05:00Z')), // 21:05 VN 26/12
    '2026-12-27',
)
assert.equal(
    shared.targetLessonDate(base, new Date('2026-12-26T20:00:00Z')), // 03:00 VN 27/12
    '2026-12-27',
)
assert.equal(
    shared.targetLessonDate(base, new Date('2026-12-27T13:59:00Z')), // 20:59 VN 27/12
    '2026-12-27',
)

// Giờ tạo buổi sáng 03:30: trước giờ chưa tạo, tới giờ tạo bài cùng ngày
const morning = { ...base, createTime: '03:30' }
assert.equal(shared.targetLessonDate(morning, new Date('2026-12-26T20:00:00Z')), null) // 03:00 VN
assert.equal(
    shared.targetLessonDate(morning, new Date('2026-12-26T20:35:00Z')), // 03:35 VN 27/12
    '2026-12-27',
)

// Điều kiện bỏ qua: tắt, tạm dừng, chưa tới ngày bắt đầu, ngày nghỉ trong
// tuần, đủ số buổi, quá ngày kết thúc
assert.equal(shared.autoLessonSkipReason({ ...base, enabled: false }, '2026-12-27', 0), 'disabled')
assert.equal(shared.autoLessonSkipReason({ ...base, paused: true }, '2026-12-27', 0), 'paused')
assert.equal(shared.autoLessonSkipReason(base, '2026-12-26', 0), 'before-start')
assert.equal(
    shared.autoLessonSkipReason({ ...base, weekdays: [1, 2, 3, 4, 5, 6] }, '2026-12-27', 0),
    'weekday-off',
)
assert.equal(shared.autoLessonSkipReason(base, '2026-12-27', 30), 'ended-count')
assert.equal(
    shared.autoLessonSkipReason(
        { ...base, endMode: 'date', endDate: '2027-01-25' },
        '2027-01-26',
        0,
    ),
    'ended-date',
)
assert.equal(shared.autoLessonSkipReason(base, '2026-12-27', 0), null)

// Ngày buổi tiếp theo: bỏ qua chủ nhật, dừng khi đủ số buổi/quá ngày kết thúc
assert.equal(
    shared.nextScheduledDate({ ...base, weekdays: [1, 2, 3, 4, 5, 6] }, 0, '2026-12-27'),
    '2026-12-28',
)
assert.equal(shared.nextScheduledDate(base, 30, '2026-12-27'), null)
assert.equal(
    shared.nextScheduledDate(
        { ...base, endMode: 'date', endDate: '2026-12-28' },
        0,
        '2026-12-29',
    ),
    null,
)
assert.equal(shared.nextScheduledDate({ ...base, paused: true }, 0, '2026-12-27'), null)

// Tiêu đề từ mẫu
assert.equal(shared.renderAutoLessonTitle('Buổi {dd/MM}', '2026-12-27'), 'Buổi 27/12')
assert.equal(
    shared.renderAutoLessonTitle('Ngày {dd-MM}-{yyyy}', '2027-01-05'),
    'Ngày 05-01-2027',
)
assert.equal(shared.renderAutoLessonTitle('   ', '2026-12-27'), 'Buổi 27/12')

// Giờ hiện bài 04:00: trước giờ ẩn, đúng giờ hiện, ngày sau hiện
assert.equal(
    shared.isAutoLessonRevealed('2026-12-27', '04:00', new Date('2026-12-26T20:59:00Z')), // 03:59 VN
    false,
)
assert.equal(
    shared.isAutoLessonRevealed('2026-12-27', '04:00', new Date('2026-12-26T21:00:00Z')), // 04:00 VN
    true,
)
assert.equal(
    shared.isAutoLessonRevealed('2026-12-27', '04:00', new Date('2026-12-26T14:00:00Z')), // 21:00 VN hôm trước
    false,
)
assert.equal(
    shared.isAutoLessonRevealed('2026-12-27', '04:00', new Date('2026-12-27T17:00:00Z')), // 00:00 VN hôm sau
    true,
)

console.log('test-auto-lesson: đạt')
