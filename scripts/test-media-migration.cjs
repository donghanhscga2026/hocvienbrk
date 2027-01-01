// Chuyển ảnh Supabase sang kho chung: danh sách loại được phép, khóa đích,
// thay tham chiếu và các chốt an toàn của engine.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const ts = require('typescript')

const root = path.resolve(__dirname, '..')
function load(file) {
  const code = ts.transpileModule(fs.readFileSync(path.join(root, file), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText
  const mod = { exports: {} }
  new Function('require', 'exports', 'module', code)(require, mod.exports, mod)
  return mod.exports
}
const migration = load('lib/media-inventory/migration-shared.ts')
const { sanitizeMigrationFolders, isMigratableFolder, isMigratableImagePath, destinationKeyFor, collisionKeyFor, replaceOldReferences, isCompressibleImagePath, webpKeyFor, shouldUseCompressed, MIGRATION_COMPRESS_MAX_EDGE, MIGRATION_COMPRESS_WEBP_QUALITY } = migration

// Chỉ 4 loại ảnh công khai được chuyển; gửi thẳng loại khóa lên cũng bị loại.
assert.deepEqual(
  sanitizeMigrationFolders(['comments', 'payments', 'courses', 'site', 'posts', 'courses', 42, null]),
  ['courses', 'comments'],
)
assert.deepEqual(sanitizeMigrationFolders('courses'), [])
assert.deepEqual(sanitizeMigrationFolders(undefined), [])
assert.equal(isMigratableFolder('avatars'), true)
assert.equal(isMigratableFolder('payments'), false)
assert.equal(isMigratableFolder('media'), false)

// Đường dẫn file hợp lệ: đúng thư mục được phép, đúng đuôi ảnh, không lách.
assert.equal(isMigratableImagePath('courses/a.webp'), true)
assert.equal(isMigratableImagePath('lessons/sub/b.JPG'), true)
assert.equal(isMigratableImagePath('payments/p.webp'), false)
assert.equal(isMigratableImagePath('courses/../payments/p.webp'), false)
assert.equal(isMigratableImagePath('courses/tai-lieu.pdf'), false)
assert.equal(isMigratableImagePath('courses'), false)
assert.equal(isMigratableImagePath('/courses/a.webp'), false)

// Khóa đích: file phẳng giữ tên, file lồng/tên lạ làm phẳng kèm hậu tố băm.
assert.equal(destinationKeyFor('courses/bia-khoa.webp', 'abcd1234'), 'course-covers/bia-khoa.webp')
assert.equal(destinationKeyFor('avatars/u1.png', 'abcd1234'), 'avatars/u1.png')
assert.equal(destinationKeyFor('lessons/sub/bai 1.webp', 'abcd1234'), 'lessons/bai-1-abcd1234.webp')
assert.equal(destinationKeyFor('comments/ảnh đẹp.png', 'abcd1234'), 'comments/nh-p-abcd1234.png')
assert.equal(destinationKeyFor('payments/p.webp', 'abcd1234'), null)
assert.equal(collisionKeyFor('courses/bia.webp', 'abcd1234'), 'course-covers/bia-abcd1234.webp')

// Thay tham chiếu: mọi dạng địa chỉ cũ, không cắt vào đường dẫn dài hơn.
const supabase = 'https://osqcudipywyfvvutbctb.supabase.co'
const html = `<img src="${supabase}/storage/v1/object/public/uploads/courses/a.webp">`
  + ' {"cover":"courses/a.webp"} uploads/courses/a.webp'
  + ' x/courses/a.webp.bak courses/a.webp2'
const replaced = replaceOldReferences(html, 'courses/a.webp', supabase, '/api/media/course-covers/a.webp')
assert.equal(replaced.replacements, 3)
assert.equal(
  replaced.content,
  '<img src="/api/media/course-covers/a.webp"> {"cover":"/api/media/course-covers/a.webp"} /api/media/course-covers/a.webp'
  + ' x/courses/a.webp.bak courses/a.webp2',
)
// Chạy lại lần hai không thay thêm: idempotent.
assert.equal(replaceOldReferences(replaced.content, 'courses/a.webp', supabase, '/api/media/course-covers/a.webp').replacements, 0)
// Địa chỉ đã mã hóa URL cũng được thay.
const encoded = replaceOldReferences('src="uploads/courses/anh%20bia.webp"', 'courses/anh bia.webp', supabase, '/api/media/course-covers/anh-bia-x.webp')
assert.equal(encoded.replacements, 1)

// Chốt an toàn trong code: route chỉ Admin, engine lọc loại ở máy chủ,
// không xóa bản gốc Supabase, có bản đồ đối chiếu và giới hạn đợt.
const route = fs.readFileSync(path.join(root, 'app/api/admin/media-inventory/migrate/route.ts'), 'utf8')
assert.match(route, /requireAdmin\(\)/)
assert.match(route, /export async function POST/)
const engine = fs.readFileSync(path.join(root, 'lib/media-inventory/migration-server.ts'), 'utf8')
assert.match(engine, /sanitizeMigrationFolders\(input\.folders\)/)
assert.match(engine, /publicMediaConfig\(\)/)
assert.match(engine, /media-migration:/)
assert.doesNotMatch(engine, /\.remove\(/, 'không xóa bản gốc Supabase')
assert.match(engine, /deleteB2Object\(\{ config, key: oldKey \}\)/, 'chỉ xóa bản chưa nén thừa trong kho chung sau khi nén lại')
assert.doesNotMatch(engine, /'Payment'/, 'không rà/ghi bảng thanh toán')
assert.match(engine, /MAX_FILES_PER_BATCH|BATCH_DEADLINE_MS/, 'chuyển theo đợt nhỏ có giới hạn')
assert.match(engine, /admin-media:%/, 'bỏ qua metadata thư viện media khi đổi tham chiếu')
const ui = fs.readFileSync(path.join(root, 'components/admin/MediaInventory.tsx'), 'utf8')
assert.match(ui, /type="checkbox"/)
assert.match(ui, /Chuyển sang kho chung/)
assert.match(ui, /bản gốc trên Supabase vẫn giữ nguyên/i)
assert.match(ui, /role="progressbar"/)

// Nén khi chuyển: jpg/png/webp nén được, GIF giữ nguyên; khóa đích đổi
// đuôi .webp; chỉ dùng bản nén khi nhỏ hơn bản gốc.
assert.equal(MIGRATION_COMPRESS_MAX_EDGE, 1600)
assert.equal(MIGRATION_COMPRESS_WEBP_QUALITY, 82)
assert.equal(isCompressibleImagePath('comments/a.jpg'), true)
assert.equal(isCompressibleImagePath('comments/a.PNG'), true)
assert.equal(isCompressibleImagePath('avatars/a.webp'), true)
assert.equal(isCompressibleImagePath('comments/a.gif'), false)
assert.equal(webpKeyFor('course-covers/bia.png'), 'course-covers/bia.webp')
assert.equal(webpKeyFor('comments/anh-1a2b3c4d.jpeg'), 'comments/anh-1a2b3c4d.webp')
assert.equal(webpKeyFor('avatars/u1.webp'), 'avatars/u1.webp')
assert.equal(shouldUseCompressed(1000, 400), true)
assert.equal(shouldUseCompressed(1000, 1000), false)
assert.equal(shouldUseCompressed(1000, 1200), false)
assert.equal(shouldUseCompressed(1000, 0), false)
// Engine: nén bằng sharp, lỗi nén thì chép nguyên, báo byte tiết kiệm.
assert.match(engine, /sharp\(original\)/)
assert.match(engine, /withoutEnlargement: true/)
assert.match(engine, /Không nén được ảnh này nên đã chép nguyên bản gốc/)
assert.match(engine, /savedBytes/)
assert.match(ui, /nén tiết kiệm/)
assert.match(ui, /cạnh tối đa 1600px/)

// Nén lại file đã chuyển chưa nén: nhận diện qua dấu chưa kiểm tra nén,
// đổi tham chiếu từ địa chỉ kho chung cũ, đánh dấu đã kiểm tra.
assert.match(engine, /compressionChecked/)
assert.match(engine, /recompressMigratedFile/)
assert.match(engine, /extraOldUrl: oldUrl/, 'nén lại đổi tham chiếu từ địa chỉ kho chung cũ')
assert.match(ui, /đã chuyển trước đó mà chưa nén cũng được nén lại/)

// Đợt chuyển nhỏ + chuyển riêng ảnh đã chọn + gom rà tham chiếu một lần
// cho cả đợt, ảnh đã rà xong bị bỏ qua ngay không rà lại.
assert.match(engine, /MIGRATION_BATCH_MAX_FILES/)
assert.match(engine, /shouldStartNextMigrationFile/)
assert.match(engine, /sanitizeSelectedPaths\(input\.paths, MIGRATE_SELECTED_MAX\)/)
assert.match(engine, /updateReferencesBatch\(referenceUpdates\)/)
assert.match(engine, /referencesUpdatedAt/)
assert.match(engine, /processedPaths/)
assert.doesNotMatch(engine, /await updateReferences\(/, 'không rà tham chiếu riêng cho từng ảnh nữa')
assert.match(route, /paths: body\?\.paths/)
assert.match(ui, /Chuyển tiếp/)
assert.match(ui, /Tự thử lại sau/)

console.log('test-media-migration: ok')
