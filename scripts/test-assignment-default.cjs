// Kiểm tra logic nội dung bài tập mặc định: đọc cài đặt đã lưu, nội dung
// hiệu lực theo khóa/bài, kiểm tra nội dung nhập và đếm bài đang áp dụng.
const assert = require('node:assert/strict')
const load = require('./helpers/load-ts.cjs')

const shared = load('lib/assignment-default/shared.ts')

// Đọc cài đặt tầng khóa: dữ liệu hỏng coi như tắt
assert.deepEqual(shared.parseCourseAssignmentDefault(null), { enabled: false, content: '' })
assert.deepEqual(shared.parseCourseAssignmentDefault('lạ'), { enabled: false, content: '' })
assert.deepEqual(
    shared.parseCourseAssignmentDefault({ enabled: true, content: 'Bài tập chung' }),
    { enabled: true, content: 'Bài tập chung' },
)
assert.deepEqual(
    shared.parseCourseAssignmentDefault({ enabled: 'yes', content: 42 }),
    { enabled: false, content: '' },
)

// Đọc cài đặt tầng bài: không có bản ghi hoặc mode lạ thì theo mặc định
assert.deepEqual(shared.parseLessonAssignmentDefault(null), { mode: 'inherit', content: '' })
assert.deepEqual(shared.parseLessonAssignmentDefault({ mode: 'lạ' }), { mode: 'inherit', content: '' })
assert.deepEqual(
    shared.parseLessonAssignmentDefault({ mode: 'custom', content: 'Bài riêng' }),
    { mode: 'custom', content: 'Bài riêng' },
)
assert.deepEqual(
    shared.parseLessonAssignmentDefault({ mode: 'none', content: 'thừa' }),
    { mode: 'none', content: 'thừa' },
)
assert.equal(shared.isLessonAssignmentMode('inherit'), true)
assert.equal(shared.isLessonAssignmentMode('custom'), true)
assert.equal(shared.isLessonAssignmentMode('none'), true)
assert.equal(shared.isLessonAssignmentMode('off'), false)

// Nội dung hiệu lực: bài thắng khóa, tắt/rỗng thì không hiện
const courseOn = { enabled: true, content: 'Bài tập mặc định của khóa' }
const courseOff = { enabled: false, content: 'Bài tập mặc định của khóa' }
assert.equal(
    shared.resolveEffectiveAssignmentContent(courseOn, { mode: 'inherit', content: '' }),
    'Bài tập mặc định của khóa',
)
assert.equal(
    shared.resolveEffectiveAssignmentContent(courseOff, { mode: 'inherit', content: '' }),
    null,
)
assert.equal(
    shared.resolveEffectiveAssignmentContent(courseOn, { mode: 'custom', content: 'Bài riêng buổi này' }),
    'Bài riêng buổi này',
)
assert.equal(
    shared.resolveEffectiveAssignmentContent(courseOff, { mode: 'custom', content: 'Bài riêng buổi này' }),
    'Bài riêng buổi này',
)
assert.equal(
    shared.resolveEffectiveAssignmentContent(courseOn, { mode: 'none', content: '' }),
    null,
)
assert.equal(
    shared.resolveEffectiveAssignmentContent(
        { enabled: true, content: '   ' },
        { mode: 'inherit', content: '' },
    ),
    null,
)
assert.equal(
    shared.resolveEffectiveAssignmentContent(courseOn, { mode: 'custom', content: '  \n ' }),
    null,
)
// Giữ nguyên dấu xuống dòng, chỉ cắt khoảng trắng hai đầu
assert.equal(
    shared.resolveEffectiveAssignmentContent(
        { enabled: true, content: '  Dòng một\nDòng hai  ' },
        { mode: 'inherit', content: '' },
    ),
    'Dòng một\nDòng hai',
)

// Kiểm tra nội dung nhập: giới hạn độ dài, không phải chuỗi thì lỗi
assert.deepEqual(shared.validateAssignmentContent('  Bài tập  '), { ok: true, content: 'Bài tập' })
assert.deepEqual(shared.validateAssignmentContent(''), { ok: true, content: '' })
assert.equal(shared.validateAssignmentContent(42).ok, false)
assert.equal(shared.validateAssignmentContent(null).ok, false)
assert.equal(
    shared.validateAssignmentContent('a'.repeat(shared.ASSIGNMENT_DEFAULT_MAX_LENGTH)).ok,
    true,
)
assert.equal(
    shared.validateAssignmentContent('a'.repeat(shared.ASSIGNMENT_DEFAULT_MAX_LENGTH + 1)).ok,
    false,
)

// Đếm bài đang theo mặc định
assert.equal(shared.countLessonsApplyingDefault(30, []), 30)
assert.equal(shared.countLessonsApplyingDefault(30, ['custom', 'none']), 28)
assert.equal(shared.countLessonsApplyingDefault(30, ['inherit', 'custom']), 29)
assert.equal(shared.countLessonsApplyingDefault(0, []), 0)
assert.equal(shared.countLessonsApplyingDefault(2, ['custom', 'none', 'custom']), 0)

console.log('test-assignment-default: đạt')
