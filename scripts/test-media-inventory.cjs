// Kiểm kê ảnh Supabase theo loại: logic gom nhóm/phân loại và các chốt an toàn chỉ đọc.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const ts = require('typescript')

const root = path.resolve(__dirname, '..')
function loadShared() {
  const file = path.join(root, 'lib/media-inventory/shared.ts')
  const code = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText
  const mod = { exports: {} }
  new Function('require', 'exports', 'module', code)(require, mod.exports, mod)
  return mod.exports
}
const { aggregateInventory, categoryForPath, formatBytes, normalizeReference, topFolder } = loadShared()

// Phân loại theo thư mục cấp một, đúng nhãn tiếng Việt và nhóm quyết định.
assert.equal(topFolder('courses/a.webp'), 'courses')
assert.equal(topFolder('a.webp'), '(gốc kho)')
assert.deepEqual(
  ['courses/x.webp', 'avatars/x.webp', 'lessons/x.webp', 'comments/x.webp'].map(p => categoryForPath(p).kind),
  ['candidate', 'candidate', 'candidate', 'candidate'],
)
assert.equal(categoryForPath('courses/x.webp').label, 'Ảnh bìa khóa học')
assert.equal(categoryForPath('avatars/x.webp').label, 'Ảnh đại diện')
assert.equal(categoryForPath('lessons/x.webp').label, 'Ảnh bài giảng')
assert.equal(categoryForPath('comments/x.webp').label, 'Ảnh bình luận')
assert.equal(categoryForPath('posts/x.webp').label, 'Ảnh bài viết')
assert.equal(categoryForPath('posts/x.webp').kind, 'review')
assert.equal(categoryForPath('course-templates/x.webp').label, 'Ảnh mẫu khóa học')
assert.equal(categoryForPath('payments/x.webp').kind, 'private')
assert.match(categoryForPath('payments/x.webp').note, /không chuyển/)
assert.equal(categoryForPath('course-template-sources/x.html').kind, 'system')
assert.equal(categoryForPath('backups/2026/x.json').kind, 'system')
assert.equal(categoryForPath('site/logo.png').kind, 'system')
assert.equal(categoryForPath('la-thu-muc/x.png').kind, 'system')
assert.equal(categoryForPath('x.png').label, 'File ở gốc kho')

// Gom nhóm: số file, dung lượng, cũ/mới nhất, ví dụ, đang dùng/chưa thấy dùng.
const files = [
  { path: 'courses/a.webp', size: 1000, createdAt: '2026-01-02T00:00:00.000Z' },
  { path: 'courses/b.webp', size: 3000, createdAt: '2026-03-04T00:00:00.000Z' },
  { path: 'courses/sub/c.webp', size: 500, createdAt: 'not-a-date' },
  { path: 'payments/p.webp', size: 2000, createdAt: '2026-02-01T00:00:00.000Z' },
  { path: 'root.png', size: -5, createdAt: null },
]
const rows = aggregateInventory(files, new Set(['courses/a.webp', 'payments/p.webp', 'khong-ton-tai/x.webp']))
assert.equal(rows[0].folder, 'courses', 'xếp theo dung lượng giảm dần')
assert.equal(rows[0].fileCount, 3)
assert.equal(rows[0].totalSize, 4500)
assert.equal(rows[0].oldest, '2026-01-02T00:00:00.000Z')
assert.equal(rows[0].newest, '2026-03-04T00:00:00.000Z')
assert.deepEqual(rows[0].samples, ['courses/a.webp', 'courses/b.webp', 'courses/sub/c.webp'])
assert.equal(rows[0].referencedCount, 1)
assert.equal(rows[0].orphanCount, 2)
assert.equal(rows[0].referencedSize, 1000)
assert.equal(rows[0].orphanSize, 3500)
const payments = rows.find(row => row.folder === 'payments')
assert.equal(payments.referencedCount, 1)
assert.equal(payments.orphanCount, 0)
const rootRow = rows.find(row => row.folder === '(gốc kho)')
assert.equal(rootRow.totalSize, 0, 'dung lượng âm/hỏng tính là 0')
assert.equal(rootRow.oldest, null)

// Chưa kiểm tra được tham chiếu thì để null, không bịa số file thừa.
const uncheckedRows = aggregateInventory(files, null)
assert.equal(uncheckedRows[0].referencedCount, null)
assert.equal(uncheckedRows[0].orphanCount, null)

// Chuẩn hóa tham chiếu trích từ dữ liệu.
assert.equal(normalizeReference('courses/a%20b.webp'), 'courses/a b.webp')
assert.equal(normalizeReference('/courses/a.webp.'), 'courses/a.webp')
assert.equal(normalizeReference('courses/../secret'), null)
assert.equal(normalizeReference('courses/'), null)
assert.equal(normalizeReference(''), null)

assert.equal(formatBytes(0), '0 B')
assert.equal(formatBytes(512), '512 B')
assert.equal(formatBytes(1536), '1,5 KB')
assert.equal(formatBytes(5 * 1024 * 1024), '5,0 MB')

// Chốt an toàn: route chỉ Admin, quét chỉ đọc, menu có mục riêng cho Admin.
const route = fs.readFileSync(path.join(root, 'app/api/admin/media-inventory/route.ts'), 'utf8')
assert.match(route, /requireAdmin\(\)/)
assert.doesNotMatch(route, /export async function (POST|PATCH|PUT|DELETE)/)
const server = fs.readFileSync(path.join(root, 'lib/media-inventory/server.ts'), 'utf8')
assert.match(server, /mediaStorage\(\)/)
assert.doesNotMatch(server, /\.remove\(|\.upload\(|\.move\(|\.copy\(/, 'kiểm kê không được chuyển/xóa file')
assert.match(server, /MAX_FILES|storageTruncated/, 'quét phải có giới hạn và báo cắt ngắn')
const page = fs.readFileSync(path.join(root, 'app/tools/media-inventory/page.tsx'), 'utf8')
assert.match(page, /role !== 'ADMIN'/)
const toolsRoute = fs.readFileSync(path.join(root, 'app/api/tools/route.ts'), 'utf8')
assert.match(toolsRoute, /slug: 'media-inventory', name: 'Kiểm kê ảnh Supabase'/)
assert.match(toolsRoute, /tool\.slug !== 'media-inventory' \|\| viewerRole === 'ADMIN'/)

console.log('test-media-inventory: ok')
