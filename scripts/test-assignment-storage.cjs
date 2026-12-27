// Kiểm tra logic cấu hình kho ảnh giảng viên: vùng/endpoint, tên kho,
// bản ghi cấu hình, chặn ngắt kết nối, bộ đếm dung lượng và che mã khóa.
const assert = require('node:assert/strict')
const load = require('./helpers/load-ts.cjs')

const shared = load('lib/assignment-storage/shared.ts')
const images = load('lib/assignment-images/shared.ts')

// Endpoint chỉ suy ra từ vùng trong danh sách (chặn SSRF)
assert.equal(shared.endpointForRegion('us-west-004'), 'https://s3.us-west-004.backblazeb2.com')
assert.equal(shared.endpointForRegion('eu-central-003'), 'https://s3.eu-central-003.backblazeb2.com')
assert.equal(shared.endpointForRegion('evil.com'), null)
assert.equal(shared.endpointForRegion('us-west-004.backblazeb2.com.evil.com'), null)
assert.equal(shared.endpointForRegion(''), null)
assert.equal(shared.isB2Region('ca-east-006'), true)
assert.equal(shared.isB2Region('ap-southeast-001'), false)

// Tên kho
assert.equal(shared.isValidBucketName('yeuthuong'), true)
assert.equal(shared.isValidBucketName('anh-nop-bai-123'), true)
assert.equal(shared.isValidBucketName('abc'), false)
assert.equal(shared.isValidBucketName('Anh_Nop_Bai'), false)
assert.equal(shared.isValidBucketName('-anh-nop-bai'), false)
assert.equal(shared.isValidBucketName('anh--nop-bai'), false)
assert.equal(shared.isValidBucketName('a'.repeat(51)), false)

// Kiểm tra thông tin nhập
const good = shared.validateStorageInput({
    bucket: ' Anh-Nop-Bai ',
    region: 'us-west-004',
    keyId: '004abcDEF123456',
    applicationKey: 'K004secretsecretsecret',
})
assert.equal(good.ok, true)
assert.equal(good.input.bucket, 'anh-nop-bai')
assert.equal(good.endpoint, 'https://s3.us-west-004.backblazeb2.com')
assert.equal(shared.validateStorageInput({ bucket: 'x', region: 'us-west-004', keyId: '004abcDEF123456', applicationKey: 'K004secretsecret' }).ok, false)
assert.equal(shared.validateStorageInput({ bucket: 'anh-nop-bai', region: 'https://evil.com', keyId: '004abcDEF123456', applicationKey: 'K004secretsecret' }).ok, false)
assert.equal(shared.validateStorageInput({ bucket: 'anh-nop-bai', region: 'us-west-004', keyId: 'ngắn', applicationKey: 'K004secretsecret' }).ok, false)
assert.equal(shared.validateStorageInput({ bucket: 'anh-nop-bai', region: 'us-west-004', keyId: '004abcDEF123456', applicationKey: 'ngắn' }).ok, false)
assert.equal(shared.validateStorageInput(null).ok, false)

// Bản ghi cấu hình
assert.deepEqual(shared.parseTeacherStorageRecord(null), {
    enabledByAdmin: false,
    imageCount: 0,
    totalBytes: 0,
})
const record = shared.parseTeacherStorageRecord({
    enabledByAdmin: true,
    bucket: 'anh-nop-bai',
    region: 'us-west-004',
    keyIdEncrypted: 'v1.a.b.c',
    applicationKeyEncrypted: 'v1.d.e.f',
    connectedAt: '2026-12-27T00:00:00.000Z',
    imageCount: 12,
    totalBytes: 3456789,
})
assert.equal(shared.isStorageConnected(record), true)
assert.equal(shared.isStorageConnected(shared.emptyTeacherStorageRecord()), false)
assert.equal(shared.parseTeacherStorageRecord({ bucket: 'XẤU', region: 'evil' }).bucket, undefined)
assert.equal(shared.parseTeacherStorageRecord({ imageCount: -5, totalBytes: -1 }).imageCount, 0)

// Chặn ngắt kết nối khi còn ảnh học viên
assert.equal(shared.canDisconnectStorage(record), false)
assert.equal(shared.canDisconnectStorage({ ...record, imageCount: 0 }), true)

// Bộ đếm dung lượng
const adjusted = shared.adjustStorageCounters(
    record,
    [{ sizeBytes: 300000 }, { sizeBytes: 200000 }],
    [{ sizeBytes: 100000 }],
)
assert.equal(adjusted.imageCount, 13)
assert.equal(adjusted.totalBytes, 3456789 + 400000)
const floored = shared.adjustStorageCounters(
    { ...record, imageCount: 1, totalBytes: 100 },
    [],
    [{ sizeBytes: 999999 }, {}],
)
assert.equal(floored.imageCount, 0)
assert.equal(floored.totalBytes, 0)

// Định danh kho và che mã khóa
assert.equal(shared.teacherStorageId(42), 'teacher:42')
assert.equal(shared.isValidStorageId('env'), true)
assert.equal(shared.isValidStorageId('teacher:42'), true)
assert.equal(shared.isValidStorageId('teacher:abc'), false)
assert.equal(shared.maskKeyId('004abcDEF123456'), '004a••••3456')
assert.equal(shared.maskKeyId('ngắn'), '••••••••')

// Định dạng dung lượng
assert.equal(shared.formatBytes(0), '0 KB')
assert.equal(shared.formatBytes(300000), '293 KB')
assert.equal(shared.formatBytes(5 * 1024 * 1024), '5.0 MB')
assert.equal(shared.formatBytes(2 * 1024 * 1024 * 1024), '2.00 GB')

// Ảnh đã nộp giữ dung lượng + định danh kho qua parse/validate/stamp
const stored = images.parseStoredImages({
    images: [{
        key: 'assignments/12/lesson-abc/7/123e4567-e89b-42d3-a456-426614174000.webp',
        visibility: 'private',
        uploadedAt: '2026-12-27T00:00:00.000Z',
        sizeBytes: 300000,
        storageId: 'teacher:42',
    }],
})
assert.equal(stored[0].sizeBytes, 300000)
assert.equal(stored[0].storageId, 'teacher:42')
const validated = images.validateSubmittedImages({
    input: [{
        key: stored[0].key,
        visibility: 'class',
        sizeBytes: 999999999,
        storageId: 'kho-lạ',
    }],
    mode: 'optional',
    courseId: 12,
    lessonId: 'lesson-abc',
    userId: 7,
})
assert.equal(validated.ok, true)
assert.equal(validated.images[0].sizeBytes, undefined)
assert.equal(validated.images[0].storageId, undefined)
const stamped = images.stampSubmittedImages(
    [{ key: stored[0].key, visibility: 'class' }],
    stored,
    '2026-12-28T00:00:00.000Z',
)
assert.equal(stamped[0].sizeBytes, 300000)
assert.equal(stamped[0].storageId, 'teacher:42')
assert.equal(stamped[0].uploadedAt, '2026-12-27T00:00:00.000Z')

console.log('test-assignment-storage: đạt')
