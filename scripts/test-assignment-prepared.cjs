// Kiểm tra logic soạn bài tập trước: thứ tự ưu tiên bài theo ngày, hàng
// đợi, mặc định; giữ lượt/tiêu hao hàng đợi; tiêu đề tùy chọn; đọc và
// kiểm tra cài đặt đã lưu; nhắc khi hàng đợi sắp hết.
const assert = require('node:assert/strict')
const load = require('./helpers/load-ts.cjs')

const shared = load('lib/assignment-prepared/shared.ts')

const queueEntry = (id, content, title = '') => ({ id, title, content })
const base = {
    queue: [queueEntry('a', 'Bài hàng đợi 1'), queueEntry('b', 'Bài hàng đợi 2')],
    byDate: { '2026-12-28': { title: '', content: 'Bài riêng ngày 28' } },
    queueMode: 'keep',
}

// Bài gắn theo ngày thắng hàng đợi; giữ lượt thì hàng đợi nguyên vẹn
let result = shared.pickPreparedForDate(base, '2026-12-28')
assert.equal(result.picked.source, 'byDate')
assert.equal(result.picked.content, 'Bài riêng ngày 28')
assert.equal(result.nextSettings.queue.length, 2)
assert.equal(result.nextSettings.queue[0].id, 'a')
assert.deepEqual(result.nextSettings.byDate, {})

// Tiêu hao: bài theo ngày dùng xong, đầu hàng đợi bị bỏ qua hôm đó
result = shared.pickPreparedForDate({ ...base, queueMode: 'consume' }, '2026-12-28')
assert.equal(result.picked.source, 'byDate')
assert.equal(result.nextSettings.queue.length, 1)
assert.equal(result.nextSettings.queue[0].id, 'b')

// Ngày không có bài riêng: lấy đầu hàng đợi, bài đã dùng rời hàng đợi
result = shared.pickPreparedForDate(base, '2026-12-29')
assert.equal(result.picked.source, 'queue')
assert.equal(result.picked.content, 'Bài hàng đợi 1')
assert.equal(result.nextSettings.queue.length, 1)
assert.equal(result.nextSettings.queue[0].id, 'b')
assert.deepEqual(result.nextSettings.byDate, base.byDate)

// Không có bài soạn trước: picked null, buổi đó dùng mặc định như cũ
result = shared.pickPreparedForDate(
    { queue: [], byDate: {}, queueMode: 'keep' },
    '2026-12-29',
)
assert.equal(result.picked, null)

// Chỉ chọn, chưa tiêu hao: cài đặt gốc không bị sửa tại chỗ, nên tạo bài
// tay hay lịch tạm dừng (không gọi ghi) không làm mất bài soạn trước
const untouched = JSON.parse(JSON.stringify(base))
shared.pickPreparedForDate(base, '2026-12-28')
assert.deepEqual(base, untouched)

// Tiêu đề tùy chọn thắng mẫu lịch; để trống thì dùng mẫu
assert.equal(
    shared.resolvePreparedLessonTitle(
        { source: 'queue', title: 'Lắng nghe chính mình', content: 'x' },
        'Buổi 29/12',
    ),
    'Lắng nghe chính mình',
)
assert.equal(
    shared.resolvePreparedLessonTitle(
        { source: 'queue', title: '', content: 'x' },
        'Buổi 29/12',
    ),
    'Buổi 29/12',
)
assert.equal(shared.resolvePreparedLessonTitle(null, 'Buổi 29/12'), 'Buổi 29/12')

// Nhắc khi hàng đợi còn từ 2 bài trở xuống
assert.equal(shared.shouldRemindQueueLow(0), true)
assert.equal(shared.shouldRemindQueueLow(2), true)
assert.equal(shared.shouldRemindQueueLow(3), false)

// Đọc cài đặt đã lưu: dữ liệu hỏng coi như chưa soạn, mode lạ về mặc định
// tiêu hao; cài đặt mới cũng mặc định tiêu hao
assert.deepEqual(shared.parsePreparedSettings(null), {
    queue: [],
    byDate: {},
    queueMode: 'consume',
})
assert.equal(shared.parsePreparedSettings({ queueMode: 'lạ' }).queueMode, 'consume')
assert.equal(shared.PREPARED_DEFAULT_SETTINGS.queueMode, 'consume')
const parsed = shared.parsePreparedSettings({
    queue: [
        { id: 'x', title: '  Tiêu đề  ', content: '  Nội dung  ' },
        { id: 'y', content: '' },
        'hỏng',
    ],
    byDate: {
        '2026-12-28': { content: 'Bài theo ngày' },
        '2026-02-30': { content: 'Ngày không có thật' },
        'không-phải-ngày': { content: 'Hỏng' },
    },
    queueMode: 'consume',
})
assert.deepEqual(parsed.queue, [{ id: 'x', title: 'Tiêu đề', content: 'Nội dung' }])
assert.deepEqual(Object.keys(parsed.byDate), ['2026-12-28'])
assert.equal(parsed.queueMode, 'consume')

// Kiểm tra cài đặt gửi lên: nội dung rỗng, ngày hỏng, trùng mã đều bị chặn
assert.equal(shared.validatePreparedSettings(base).ok, true)
assert.equal(
    shared.validatePreparedSettings({
        queue: [queueEntry('a', '   ')],
        byDate: {},
        queueMode: 'keep',
    }).ok,
    false,
)
assert.equal(
    shared.validatePreparedSettings({
        queue: [],
        byDate: { '2026-13-01': { title: '', content: 'x' } },
        queueMode: 'keep',
    }).ok,
    false,
)
assert.equal(
    shared.validatePreparedSettings({
        queue: [queueEntry('a', 'Một'), queueEntry('a', 'Hai')],
        byDate: {},
        queueMode: 'keep',
    }).ok,
    false,
)
assert.equal(
    shared.validatePreparedSettings({ queue: [], byDate: {}, queueMode: 'lạ' }).ok,
    false,
)
assert.equal(shared.isValidPreparedDate('2026-12-28'), true)
assert.equal(shared.isValidPreparedDate('2026-02-29'), false)
assert.equal(shared.isValidPreparedDate('28/12/2026'), false)

console.log('test-assignment-prepared: ok')
