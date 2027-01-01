// Kiểm tra màn hình xem kho ảnh chung: phân tích danh sách kho, gom theo
// loại, lọc/tìm/sắp xếp/phân trang, và chỉ quản trị mới xem được.
const assert = require('node:assert/strict')
const load = require('./helpers/load-ts.cjs')

const list = load('lib/public-media/list.ts')
const del = load('lib/public-media/delete.ts')

const xml = `<?xml version="1.0" encoding="UTF-8"?>
<ListBucketResult>
  <Name>anhweb</Name>
  <IsTruncated>true</IsTruncated>
  <NextContinuationToken>token-2</NextContinuationToken>
  <Contents>
    <Key>course-covers/course-1.webp</Key>
    <LastModified>2027-01-01T05:00:00.000Z</LastModified>
    <Size>204800</Size>
  </Contents>
  <Contents>
    <Key>avatars/user-9.jpg</Key>
    <LastModified>2027-01-01T06:00:00.000Z</LastModified>
    <Size>51200</Size>
  </Contents>
  <Contents>
    <Key>payments/secret.jpg</Key>
    <LastModified>2027-01-01T07:00:00.000Z</LastModified>
    <Size>999</Size>
  </Contents>
  <Contents>
    <Key>lessons/a&amp;b.png</Key>
    <LastModified>2026-12-31T07:00:00.000Z</LastModified>
    <Size>1024</Size>
  </Contents>
</ListBucketResult>`

const page = list.parsePublicMediaListXml(xml)
// File ngoài thư mục công khai và tên file lạ bị bỏ qua, không hiện ra màn hình.
assert.equal(page.items.length, 2)
assert.equal(page.isTruncated, true)
assert.equal(page.nextContinuationToken, 'token-2')
assert.equal(page.items[0].url, '/api/media/course-covers/course-1.webp')
assert.equal(page.items[0].filename, 'course-1.webp')
assert.equal(page.items[1].sizeBytes, 51200)

const lastPage = list.parsePublicMediaListXml(
    '<ListBucketResult><IsTruncated>false</IsTruncated></ListBucketResult>',
)
assert.deepEqual(lastPage.items, [])
assert.equal(lastPage.nextContinuationToken, null)

const summary = list.summarizePublicMedia(page.items)
assert.equal(summary.length, 4)
assert.deepEqual(
    summary.map(row => [row.prefix, row.count, row.sizeBytes]),
    [
        ['course-covers', 1, 204800],
        ['avatars', 1, 51200],
        ['lessons', 0, 0],
        ['comments', 0, 0],
    ],
)
assert.equal(summary[0].label, 'Ảnh bìa khóa học')

// Mới nhất trước, lọc theo loại, tìm theo tên file không phân biệt hoa thường.
const all = list.queryPublicMedia(page.items, {})
assert.equal(all.items[0].key, 'avatars/user-9.jpg')
assert.equal(all.total, 2)
assert.equal(all.nextOffset, null)
assert.equal(list.queryPublicMedia(page.items, { prefix: 'course-covers' }).total, 1)
assert.equal(list.queryPublicMedia(page.items, { prefix: 'payments' }).total, 2)
assert.equal(list.queryPublicMedia(page.items, { search: 'COURSE' }).total, 1)
assert.equal(list.queryPublicMedia(page.items, { search: 'khong-co' }).total, 0)

// Phân trang có điểm tiếp theo rõ ràng.
const first = list.queryPublicMedia(page.items, { limit: 1 })
assert.equal(first.items.length, 1)
assert.equal(first.nextOffset, 1)
const second = list.queryPublicMedia(page.items, { limit: 1, offset: first.nextOffset })
assert.equal(second.items[0].key, 'course-covers/course-1.webp')
assert.equal(second.nextOffset, null)
// Đọc một lượt toàn bộ thông tin file để phân trang trên trang, không tải chồng.
assert.equal(list.queryPublicMedia(page.items, { limit: 10000 }).items.length, 2)

// Chỉ quản trị xem được kho ảnh chung.
assert.equal(list.canViewPublicMedia('ADMIN'), true)
assert.equal(list.canViewPublicMedia('TEACHER'), false)
assert.equal(list.canViewPublicMedia('INSTRUCTOR'), false)
assert.equal(list.canViewPublicMedia('STUDENT'), false)
assert.equal(list.canViewPublicMedia(null), false)
assert.equal(list.canViewPublicMedia(undefined), false)


// Xóa ảnh: chỉ khóa thuộc 4 thư mục công khai mới qua được, bỏ trùng,
// khóa lạ/đường dẫn lồng bị loại, trần 20 ảnh một lượt.
const parsed = del.parsePublicMediaDeleteKeys([
    'course-covers/a.webp',
    'avatars/b.jpg',
    'course-covers/a.webp',
    'payments/secret.jpg',
    '../avatars/b.jpg',
    'lessons/sub/c.png',
    'comments/d.exe',
    '',
    123,
])
assert.deepEqual(parsed.keys, ['course-covers/a.webp', 'avatars/b.jpg'])
assert.deepEqual(parsed.invalid, [
    'payments/secret.jpg',
    '../avatars/b.jpg',
    'lessons/sub/c.png',
    'comments/d.exe',
    '123',
])
assert.equal(parsed.tooMany, false)
assert.deepEqual(del.parsePublicMediaDeleteKeys('course-covers/a.webp').keys, [])
const many = del.parsePublicMediaDeleteKeys(
    Array.from({ length: 21 }, (_, i) => `comments/c-${i}.jpg`),
)
assert.equal(many.keys.length, 20)
assert.equal(many.tooMany, true)

// Quyết định xóa: đang dùng thì chặn, quét chưa đủ thì chặn, sạch mới xóa.
assert.deepEqual(
    del.decidePublicMediaDelete({ references: [{ type: 'Course' }], unchecked: [] }),
    { action: 'blocked-used' },
)
assert.deepEqual(
    del.decidePublicMediaDelete({ references: [], unchecked: ['Course'] }),
    { action: 'blocked-unchecked' },
)
assert.deepEqual(del.decidePublicMediaDelete({ references: [], unchecked: [] }), {
    action: 'delete',
})

// Nhãn đang dùng: còn nơi dùng là đang dùng kể cả quét chưa đủ; quét
// chưa đủ mà chưa thấy nơi dùng là chưa kiểm tra được, không gắn chưa
// dùng; quét đủ và trống mới là chưa thấy dùng.
const usage = load('lib/public-media/usage.ts')
assert.equal(
    usage.classifyPublicMediaUsage({ references: [{ type: 'Course' }], unchecked: ['Post'] }),
    'used',
)
assert.equal(
    usage.classifyPublicMediaUsage({ references: [], unchecked: ['Course'] }),
    'unknown',
)
assert.equal(usage.classifyPublicMediaUsage({ references: [], unchecked: [] }), 'unused')

// Khóa quét nhãn: bỏ trùng, loại khóa lạ, trần một trang 60 ảnh.
const usageKeys = usage.parsePublicMediaUsageKeys([
    'course-covers/a.webp',
    'course-covers/a.webp',
    'payments/secret.jpg',
    'avatars/b.jpg',
])
assert.deepEqual(usageKeys.keys, ['course-covers/a.webp', 'avatars/b.jpg'])
assert.deepEqual(usageKeys.invalid, ['payments/secret.jpg'])
const usageMany = usage.parsePublicMediaUsageKeys(
    Array.from({ length: 61 }, (_, i) => `comments/c-${i}.jpg`),
)
assert.equal(usageMany.keys.length, 60)
assert.equal(usageMany.tooMany, true)

// Chia đợt quét nhỏ giữ thứ tự.
assert.deepEqual(
    usage.chunkPublicMediaUsageKeys(['a', 'b', 'c', 'd', 'e'], 2),
    [['a', 'b'], ['c', 'd'], ['e']],
)
assert.deepEqual(usage.chunkPublicMediaUsageKeys([]), [])

console.log('test-public-media-viewer: đạt')
