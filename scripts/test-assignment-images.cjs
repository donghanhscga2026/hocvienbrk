// Kiểm tra logic up ảnh nộp bài: mode hiệu lực, khóa ảnh, kiểm tra danh
// sách ảnh khi nộp, quyền xem và ký SigV4 cho Backblaze B2.
const assert = require('node:assert/strict')
const load = require('./helpers/load-ts.cjs')

const shared = load('lib/assignment-images/shared.ts')
const b2 = load('lib/assignment-images/b2.ts')

// Mode hiệu lực: bài thắng khóa, không đặt ở đâu thì tắt
assert.equal(shared.resolveEffectiveMode(null, null), 'off')
assert.equal(shared.resolveEffectiveMode('optional', null), 'optional')
assert.equal(shared.resolveEffectiveMode('required', 'off'), 'off')
assert.equal(shared.resolveEffectiveMode('off', 'required'), 'required')
assert.equal(shared.parseStoredMode({ mode: 'required' }), 'required')
assert.equal(shared.parseStoredMode({ mode: 'lạ' }), null)
assert.equal(shared.parseStoredMode(null), null)

// Chủ sở hữu và tên miền
assert.deepEqual(shared.parseOwnerEmails(' A@Example.com, b@example.com ,'), [
    'a@example.com',
    'b@example.com',
])
assert.deepEqual(shared.parseOwnerEmails(''), [])
assert.deepEqual(shared.parseOwnerEmails(undefined), [])
assert.equal(shared.isOwnerTeacherEmail('a@example.com', ['a@example.com']), true)
assert.equal(shared.isOwnerTeacherEmail(' A@Example.com ', ['a@example.com']), true)
assert.equal(shared.isOwnerTeacherEmail('c@example.com', ['a@example.com']), false)
assert.equal(shared.isOwnerTeacherEmail(null, ['a@example.com']), false)
assert.equal(shared.isOwnerTeacherEmail('a@example.com', []), false)
assert.equal(shared.isAssignmentImageHost('giautoandien.io.vn'), true)
assert.equal(shared.isAssignmentImageHost('www.giautoandien.io.vn'), true)
assert.equal(shared.isAssignmentImageHost('wi300.vn'), false)
assert.equal(shared.isAssignmentImageHost('giautoandien.io.vn.evil.com'), false)
assert.equal(shared.isAssignmentImageHost(''), false)

// Khóa ảnh
const uuid = '123e4567-e89b-42d3-a456-426614174000'
const key = shared.buildAssignmentImageKey({
    courseId: 12,
    lessonId: 'lesson-abc',
    userId: 34,
    uuid,
    extension: 'webp',
})
assert.equal(key, `assignments/12/lesson-abc/34/${uuid}.webp`)
assert.deepEqual(shared.parseAssignmentImageKey(key), {
    courseId: 12,
    lessonId: 'lesson-abc',
    userId: 34,
})
assert.equal(shared.parseAssignmentImageKey('assignments/12/lesson-abc/34/x.webp'), null)
assert.equal(shared.parseAssignmentImageKey(`assignments/12/lesson-abc/34/${uuid}.exe`), null)
assert.equal(shared.parseAssignmentImageKey(`../${key}`), null)
assert.equal(shared.isKeyForSubmission(key, { courseId: 12, lessonId: 'lesson-abc', userId: 34 }), true)
assert.equal(shared.isKeyForSubmission(key, { courseId: 12, lessonId: 'lesson-abc', userId: 35 }), false)
assert.equal(shared.isKeyForSubmission(key, { courseId: 13, lessonId: 'lesson-abc', userId: 34 }), false)

// Đọc ảnh đã lưu: bỏ phần tử hỏng, mức hiển thị lạ coi như cả lớp
assert.deepEqual(shared.parseStoredImages(null), [])
assert.deepEqual(shared.parseStoredImages({ reflection: 'x' }), [])
assert.deepEqual(
    shared.parseStoredImages({
        images: [
            { key, visibility: 'private', uploadedAt: '2026-12-26T00:00:00.000Z' },
            { key: 'hỏng', visibility: 'private' },
            { key, visibility: 'lạ' },
            'không phải object',
        ],
    }),
    [
        { key, visibility: 'private', uploadedAt: '2026-12-26T00:00:00.000Z' },
        { key, visibility: 'class', uploadedAt: '' },
    ],
)

// Kiểm tra danh sách ảnh khi nộp
const base = { courseId: 12, lessonId: 'lesson-abc', userId: 34 }
const otherKey = shared.buildAssignmentImageKey({ ...base, uuid: '123e4567-e89b-42d3-a456-426614174001', extension: 'jpg' })
assert.equal(shared.validateSubmittedImages({ ...base, mode: 'optional', input: undefined }).ok, true)
assert.equal(shared.validateSubmittedImages({ ...base, mode: 'required', input: undefined }).ok, false)
assert.equal(shared.validateSubmittedImages({ ...base, mode: 'required', input: [] }).ok, false)
assert.deepEqual(
    shared.validateSubmittedImages({
        ...base,
        mode: 'required',
        input: [{ key, visibility: 'private' }],
    }),
    { ok: true, images: [{ key, visibility: 'private' }] },
)
assert.equal(
    shared.validateSubmittedImages({
        ...base,
        mode: 'optional',
        input: Array.from({ length: 6 }, (_, i) => ({
            key: shared.buildAssignmentImageKey({
                ...base,
                uuid: `123e4567-e89b-42d3-a456-42661417400${i}`,
                extension: 'webp',
            }),
            visibility: 'class',
        })),
    }).ok,
    false,
)
assert.equal(
    shared.validateSubmittedImages({
        ...base,
        mode: 'optional',
        input: [{ key: otherKey.replace('/34/', '/99/'), visibility: 'class' }],
    }).ok,
    false,
)
assert.equal(
    shared.validateSubmittedImages({
        ...base,
        mode: 'optional',
        input: [{ key, visibility: 'public' }],
    }).ok,
    false,
)
// Khóa trùng nhau chỉ giữ một
assert.deepEqual(
    shared.validateSubmittedImages({
        ...base,
        mode: 'optional',
        input: [
            { key, visibility: 'class' },
            { key, visibility: 'private' },
        ],
    }).images,
    [{ key, visibility: 'class' }],
)

// Gắn thời điểm up và tìm ảnh đã gỡ
const previous = [
    { key, visibility: 'class', uploadedAt: '2026-12-25T00:00:00.000Z' },
    { key: otherKey, visibility: 'private', uploadedAt: '2026-12-25T01:00:00.000Z' },
]
assert.deepEqual(
    shared.stampSubmittedImages(
        [{ key, visibility: 'private' }],
        previous,
        '2026-12-26T00:00:00.000Z',
    ),
    [{ key, visibility: 'private', uploadedAt: '2026-12-25T00:00:00.000Z' }],
)
assert.deepEqual(
    shared.removedImageKeys(previous, [{ key, visibility: 'class' }]),
    [otherKey],
)
assert.deepEqual(shared.removedImageKeys(previous, previous), [])

// Quyền xem ảnh
const viewer = {
    viewerId: 50,
    isAdmin: false,
    isCourseTeacher: false,
    isSubmitter: false,
    hasActiveEnrollment: false,
    onAssignmentImageHost: true,
}
assert.equal(shared.canViewAssignmentImage('class', viewer), false)
assert.equal(
    shared.canViewAssignmentImage('class', { ...viewer, hasActiveEnrollment: true }),
    true,
)
assert.equal(
    shared.canViewAssignmentImage('class', {
        ...viewer,
        hasActiveEnrollment: true,
        onAssignmentImageHost: false,
    }),
    false,
)
assert.equal(
    shared.canViewAssignmentImage('private', { ...viewer, hasActiveEnrollment: true }),
    false,
)
assert.equal(shared.canViewAssignmentImage('private', { ...viewer, isSubmitter: true }), true)
assert.equal(shared.canViewAssignmentImage('private', { ...viewer, isCourseTeacher: true }), true)
assert.equal(shared.canViewAssignmentImage('private', { ...viewer, isAdmin: true }), true)

// Ký SigV4 cho Backblaze B2: cấu trúc chữ ký và tính ổn định
const config = {
    keyId: 'test-key-id',
    applicationKey: 'test-application-key',
    bucket: 'giautoandien-bai-nop',
    endpoint: 'https://s3.us-west-004.backblazeb2.com',
    region: 'us-west-004',
}
const now = new Date('2026-12-26T04:00:00.000Z')
const signed = b2.signB2Request({
    config,
    method: 'PUT',
    key,
    payloadHash: 'a'.repeat(64),
    contentType: 'image/webp',
    now,
})
assert.equal(
    signed.url,
    `https://s3.us-west-004.backblazeb2.com/giautoandien-bai-nop/${key}`,
)
assert.match(
    signed.headers.authorization,
    /^AWS4-HMAC-SHA256 Credential=test-key-id\/20261226\/us-west-004\/s3\/aws4_request, SignedHeaders=content-type;host;x-amz-content-sha256;x-amz-date, Signature=[0-9a-f]{64}$/,
)
assert.equal(signed.headers['x-amz-date'], '20261226T040000Z')
// Cùng đầu vào cho cùng chữ ký; đổi khóa bí mật thì chữ ký khác
const signedAgain = b2.signB2Request({
    config,
    method: 'PUT',
    key,
    payloadHash: 'a'.repeat(64),
    contentType: 'image/webp',
    now,
})
assert.equal(signedAgain.headers.authorization, signed.headers.authorization)
const signedOtherSecret = b2.signB2Request({
    config: { ...config, applicationKey: 'khác' },
    method: 'PUT',
    key,
    payloadHash: 'a'.repeat(64),
    contentType: 'image/webp',
    now,
})
assert.notEqual(signedOtherSecret.headers.authorization, signed.headers.authorization)

const presigned = b2.presignB2GetUrl({ config, key, expiresSeconds: 3600, now })
assert.ok(presigned.startsWith(`https://s3.us-west-004.backblazeb2.com/giautoandien-bai-nop/${key}?`))
assert.match(presigned, /X-Amz-Algorithm=AWS4-HMAC-SHA256/)
assert.match(presigned, /X-Amz-Expires=3600/)
assert.match(presigned, /X-Amz-Signature=[0-9a-f]{64}$/)
// Không lộ khóa bí mật trong link xem
assert.ok(!presigned.includes('test-application-key'))
assert.ok(!signed.headers.authorization.includes('test-application-key'))

console.log('test-assignment-images: đạt')
