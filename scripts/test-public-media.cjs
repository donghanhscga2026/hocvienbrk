// Kiểm tra kho ảnh công khai chung: định tuyến loại ảnh vào thư mục,
// kiểm tra khóa an toàn cho route phát ảnh, nhận diện địa chỉ ảnh của kho.
const assert = require('node:assert/strict')
const load = require('./helpers/load-ts.cjs')

const shared = load('lib/public-media/shared.ts')

// Loại ảnh thuộc kho chung -> thư mục theo loại
assert.equal(shared.buildPublicMediaKey('courses', 'course-1.webp'), 'course-covers/course-1.webp')
assert.equal(shared.buildPublicMediaKey('avatars', 'img_1.jpg'), 'avatars/img_1.jpg')
assert.equal(shared.buildPublicMediaKey('lessons', 'lesson-1.png'), 'lessons/lesson-1.png')
assert.equal(shared.buildPublicMediaKey('comments', 'comment-1.gif'), 'comments/comment-1.gif')

// Loại ảnh ngoài phạm vi giữ cách lưu cũ (thanh toán riêng tư, bài viết...)
assert.equal(shared.buildPublicMediaKey('payments', 'pay-1.jpg'), null)
assert.equal(shared.buildPublicMediaKey('posts', 'post-1.jpg'), null)
assert.equal(shared.buildPublicMediaKey('course-templates', 'tpl-1.webp'), null)
assert.equal(shared.isPublicMediaSubDir('payments'), false)

// Tên file lạ bị chặn
assert.equal(shared.buildPublicMediaKey('courses', '../secret.jpg'), null)
assert.equal(shared.buildPublicMediaKey('courses', 'a/b.jpg'), null)
assert.equal(shared.buildPublicMediaKey('courses', 'shell.php'), null)
assert.equal(shared.buildPublicMediaKey('courses', 'image.svg'), null)

// Khóa đọc qua /api/media chỉ đúng thư mục công khai + tên file ảnh
assert.equal(shared.parsePublicMediaKey('course-covers/course-1.webp'), 'course-covers/course-1.webp')
assert.equal(shared.parsePublicMediaKey('avatars/img_1.jpg'), 'avatars/img_1.jpg')
assert.equal(shared.parsePublicMediaKey('payments/pay-1.jpg'), null)
assert.equal(shared.parsePublicMediaKey('assignments/1/2/3/x.webp'), null)
assert.equal(shared.parsePublicMediaKey('course-covers/../avatars/x.jpg'), null)
assert.equal(shared.parsePublicMediaKey('course-covers/sub/x.jpg'), null)
assert.equal(shared.parsePublicMediaKey('course-covers\\x.jpg'), null)
assert.equal(shared.parsePublicMediaKey(''), null)

// Địa chỉ ảnh đã lưu: chỉ nhận ảnh của kho chung để xóa khi thay ảnh
assert.equal(shared.publicMediaUrl('avatars/img_1.jpg'), '/api/media/avatars/img_1.jpg')
assert.equal(shared.parsePublicMediaUrl('/api/media/avatars/img_1.jpg'), 'avatars/img_1.jpg')
assert.equal(
    shared.parsePublicMediaUrl('https://giautoandien.io.vn/api/media/course-covers/c-1.webp'),
    'course-covers/c-1.webp',
)
assert.equal(shared.parsePublicMediaUrl('https://x.supabase.co/storage/v1/object/public/uploads/courses/c.jpg'), null)
assert.equal(shared.parsePublicMediaUrl('https://postimg.cc/abc.jpg'), null)
assert.equal(shared.parsePublicMediaUrl(null), null)
assert.equal(shared.parsePublicMediaUrl('/api/media/payments/p.jpg'), null)

// Loại nội dung theo đuôi file
assert.equal(shared.contentTypeForPublicMediaKey('avatars/a.jpg'), 'image/jpeg')
assert.equal(shared.contentTypeForPublicMediaKey('avatars/a.webp'), 'image/webp')
assert.equal(shared.contentTypeForPublicMediaKey('avatars/a.gif'), 'image/gif')

console.log('test-public-media: đạt')
