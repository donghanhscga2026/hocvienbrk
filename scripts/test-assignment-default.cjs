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
assert.deepEqual(shared.parseLessonAssignmentDefault(null), {
    mode: 'inherit', content: '', frozenFromDefault: false,
})
assert.deepEqual(shared.parseLessonAssignmentDefault({ mode: 'lạ' }), {
    mode: 'inherit', content: '', frozenFromDefault: false,
})
assert.deepEqual(
    shared.parseLessonAssignmentDefault({ mode: 'custom', content: 'Bài riêng' }),
    { mode: 'custom', content: 'Bài riêng', frozenFromDefault: false },
)
assert.deepEqual(
    shared.parseLessonAssignmentDefault({ mode: 'none', content: 'thừa' }),
    { mode: 'none', content: 'thừa', frozenFromDefault: false },
)
// Dấu đóng băng chỉ có nghĩa với bài nội dung riêng
assert.deepEqual(
    shared.parseLessonAssignmentDefault({
        mode: 'custom', content: 'Nội dung cũ', frozenFromDefault: true,
    }),
    { mode: 'custom', content: 'Nội dung cũ', frozenFromDefault: true },
)
assert.equal(
    shared.parseLessonAssignmentDefault({ mode: 'inherit', frozenFromDefault: true })
        .frozenFromDefault,
    false,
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

// Phạm vi áp dụng khi sửa nội dung mặc định
assert.equal(shared.isAssignmentDefaultSaveScope('future'), true)
assert.equal(shared.isAssignmentDefaultSaveScope('now'), true)
assert.equal(shared.isAssignmentDefaultSaveScope('later'), false)
assert.equal(shared.assignmentDefaultContentChanged('Bài cũ', 'Bài mới'), true)
assert.equal(shared.assignmentDefaultContentChanged('  Bài cũ  ', 'Bài cũ'), false)
assert.equal(shared.assignmentDefaultContentChanged('', '  '), false)
// Chỉ hỏi khi đã có nội dung cũ và nội dung thật sự đổi; lần đầu lưu thẳng
assert.equal(shared.shouldAskAssignmentDefaultSaveScope('', 'Bài đầu tiên'), false)
assert.equal(shared.shouldAskAssignmentDefaultSaveScope('Bài cũ', 'Bài cũ'), false)
assert.equal(shared.shouldAskAssignmentDefaultSaveScope('Bài cũ', 'Bài mới'), true)
assert.equal(shared.shouldAskAssignmentDefaultSaveScope('Bài cũ', ''), true)

const freezeLessons = [
    { id: 'buoi-cu', mode: 'inherit', frozenFromDefault: false },
    { id: 'buoi-hom-nay', mode: 'inherit', frozenFromDefault: false },
    { id: 'buoi-mai-chua-hien', mode: 'inherit', frozenFromDefault: false },
    { id: 'buoi-rieng', mode: 'custom', frozenFromDefault: false },
    { id: 'buoi-tat', mode: 'none', frozenFromDefault: false },
    { id: 'buoi-da-dong-bang', mode: 'custom', frozenFromDefault: true },
]
// Từ buổi sau mới đổi: đóng băng buổi đã tạo theo mặc định, trừ buổi tự
// tạo chưa tới giờ hiện bài; bài riêng/tắt/đã đóng băng giữ nguyên
assert.deepEqual(
    shared.planAssignmentDefaultSave({
        scope: 'future',
        oldCourse: { enabled: true, content: 'Bài cũ' },
        newContent: 'Bài mới',
        lessons: freezeLessons,
        hiddenLessonIds: new Set(['buoi-mai-chua-hien']),
    }),
    { freezeLessonIds: ['buoi-cu', 'buoi-hom-nay'], unfreezeLessonIds: [] },
)
// Đổi luôn cả buổi hôm nay: mở đóng băng, bài riêng bằng tay giữ nguyên
assert.deepEqual(
    shared.planAssignmentDefaultSave({
        scope: 'now',
        oldCourse: { enabled: true, content: 'Bài cũ' },
        newContent: 'Bài mới',
        lessons: freezeLessons,
        hiddenLessonIds: new Set(),
    }),
    { freezeLessonIds: [], unfreezeLessonIds: ['buoi-da-dong-bang'] },
)
// Nội dung không đổi thì không đụng buổi nào, kể cả bật/tắt công tắc
assert.deepEqual(
    shared.planAssignmentDefaultSave({
        scope: 'future',
        oldCourse: { enabled: true, content: 'Bài cũ' },
        newContent: '  Bài cũ  ',
        lessons: freezeLessons,
        hiddenLessonIds: new Set(),
    }),
    { freezeLessonIds: [], unfreezeLessonIds: [] },
)
// Nội dung cũ đang tắt hoặc rỗng: học viên chưa thấy gì, không đóng băng
// (đóng băng sẽ làm nội dung tự hiện dù khóa đang tắt)
assert.deepEqual(
    shared.planAssignmentDefaultSave({
        scope: 'future',
        oldCourse: { enabled: false, content: 'Bài cũ' },
        newContent: 'Bài mới',
        lessons: freezeLessons,
        hiddenLessonIds: new Set(),
    }),
    { freezeLessonIds: [], unfreezeLessonIds: [] },
)
assert.deepEqual(
    shared.planAssignmentDefaultSave({
        scope: 'future',
        oldCourse: { enabled: true, content: '' },
        newContent: 'Bài đầu tiên',
        lessons: freezeLessons,
        hiddenLessonIds: new Set(),
    }),
    { freezeLessonIds: [], unfreezeLessonIds: [] },
)
// Xóa trắng nội dung theo kiểu từ buổi sau: buổi đã tạo vẫn giữ bài cũ
assert.deepEqual(
    shared.planAssignmentDefaultSave({
        scope: 'future',
        oldCourse: { enabled: true, content: 'Bài cũ' },
        newContent: '',
        lessons: freezeLessons,
        hiddenLessonIds: new Set(['buoi-mai-chua-hien']),
    }).freezeLessonIds,
    ['buoi-cu', 'buoi-hom-nay'],
)

console.log('test-assignment-default: đạt')
