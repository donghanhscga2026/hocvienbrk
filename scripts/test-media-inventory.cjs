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

// Danh sách từng ảnh: lọc/tìm/sắp xếp/phân trang, kiểm tra ảnh tick chọn,
// quyết định xóa gốc và ngân sách đợt chuyển.
function loadFilesShared() {
  const migrationCode = ts.transpileModule(
    fs.readFileSync(path.join(root, 'lib/media-inventory/migration-shared.ts'), 'utf8'),
    { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } },
  ).outputText
  const migrationMod = { exports: {} }
  new Function('require', 'exports', 'module', migrationCode)(require, migrationMod.exports, migrationMod)
  const code = ts.transpileModule(
    fs.readFileSync(path.join(root, 'lib/media-inventory/files-shared.ts'), 'utf8'),
    { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } },
  ).outputText
  const mod = { exports: {} }
  const localRequire = name => name === './migration-shared' ? migrationMod.exports : require(name)
  new Function('require', 'exports', 'module', code)(localRequire, mod.exports, mod)
  return mod.exports
}
const filesShared = loadFilesShared()
const detail = (path, size, referenced, migrated, modifiedAt) => ({
  path, folder: path.split('/')[0], filename: path.split('/').pop(), size,
  modifiedAt: modifiedAt || null, url: 'https://example.supabase.co/' + path,
  referenced, referenceSources: referenced ? ['Course'] : [], migrated,
  compressed: migrated ? true : null, savedBytes: migrated ? 10 : 0,
  newUrl: migrated ? '/api/media/x.webp' : null,
})
const detailFiles = [
  detail('courses/a.webp', 3000, true, true, '2026-01-01T00:00:00.000Z'),
  detail('courses/b.webp', 1000, false, false, '2026-03-01T00:00:00.000Z'),
  detail('courses/c.webp', 2000, false, true, '2026-02-01T00:00:00.000Z'),
  detail('avatars/d.webp', 500, null, false, null),
]
assert.deepEqual(
  filesShared.filterInventoryFiles(detailFiles, { folder: 'courses', filter: 'unused', sort: 'size' }).map(f => f.path),
  ['courses/c.webp', 'courses/b.webp'],
)
assert.deepEqual(
  filesShared.filterInventoryFiles(detailFiles, { filter: 'used' }).map(f => f.path),
  ['courses/a.webp'],
  'ảnh chưa đối chiếu đủ không bị tính là đang dùng hay chưa dùng',
)
assert.deepEqual(
  filesShared.filterInventoryFiles(detailFiles, { filter: 'migrated', sort: 'newest' }).map(f => f.path),
  ['courses/c.webp', 'courses/a.webp'],
)
assert.deepEqual(
  filesShared.filterInventoryFiles(detailFiles, { query: 'B.WEBP' }).map(f => f.path),
  ['courses/b.webp'],
)
const filePageResult = filesShared.paginateInventoryFiles(detailFiles, 99, 2)
assert.equal(filePageResult.page, 2, 'trang vượt khoảng kéo về trang cuối')
assert.equal(filePageResult.pageCount, 2)
assert.equal(filePageResult.items.length, 2)
assert.equal(filesShared.paginateInventoryFiles([], 5, 24).page, 1)

// Tick chọn: chỉ 4 loại chuyển được qua; payments/system/loại chờ quyết,
// đường dẫn lách và đuôi lạ bị loại; bỏ trùng; trần một lượt.
const picked = filesShared.sanitizeSelectedPaths(
  ['courses/a.webp', 'payments/p.webp', 'site/logo.png', 'posts/x.webp', 'courses/../payments/p.webp', 'lessons/b.pdf', 'courses/a.webp', 'avatars/u.png', 42],
  20,
)
assert.deepEqual(picked.paths, ['courses/a.webp', 'avatars/u.png'])
assert.equal(picked.invalid.length, 6)
assert.equal(picked.tooMany, false)
const many = filesShared.sanitizeSelectedPaths(
  Array.from({ length: 25 }, (_, i) => `comments/c${i}.webp`), 20,
)
assert.equal(many.paths.length, 20)
assert.equal(many.tooMany, true)
assert.deepEqual(filesShared.sanitizeSelectedPaths('courses/a.webp', 20).paths, [])

// Xóa gốc: còn nơi dùng hoặc quét chưa đủ thì chặn, sạch mới xóa.
assert.equal(filesShared.decideDeleteOriginal({ references: [{}], unchecked: [] }).action, 'blocked-used')
assert.equal(filesShared.decideDeleteOriginal({ references: [], unchecked: ['Course'] }).action, 'blocked-unchecked')
assert.equal(filesShared.decideDeleteOriginal({ references: [], unchecked: [] }).action, 'delete')

// Ngân sách đợt chuyển: ảnh đầu luôn chạy; sau đó chặn theo số ảnh,
// dung lượng và thời gian để đợt không chạm giới hạn máy chủ.
assert.equal(filesShared.MIGRATION_BATCH_MAX_FILES, 3)
assert.equal(filesShared.shouldStartNextMigrationFile({ attempted: 0, attemptedBytes: 0, nextSize: 50 * 1024 * 1024, elapsedMs: 99999 }), true)
assert.equal(filesShared.shouldStartNextMigrationFile({ attempted: 3, attemptedBytes: 0, nextSize: 1, elapsedMs: 0 }), false)
assert.equal(filesShared.shouldStartNextMigrationFile({ attempted: 1, attemptedBytes: 5 * 1024 * 1024, nextSize: 2 * 1024 * 1024, elapsedMs: 0 }), false)
assert.equal(filesShared.shouldStartNextMigrationFile({ attempted: 1, attemptedBytes: 0, nextSize: 1, elapsedMs: filesShared.MIGRATION_BATCH_DEADLINE_MS }), false)
assert.equal(filesShared.shouldStartNextMigrationFile({ attempted: 1, attemptedBytes: 0, nextSize: 1, elapsedMs: 1000 }), true)
// Tự thử lại khi mất kết nối: chờ tăng dần rồi dừng hẳn.
assert.equal(filesShared.migrationRetryDelayMs(1), 2000)
assert.equal(filesShared.migrationRetryDelayMs(2), 5000)
assert.equal(filesShared.migrationRetryDelayMs(3), 10000)
assert.equal(filesShared.migrationRetryDelayMs(4), null)

// Chốt an toàn: xóa gốc chỉ Admin, cần xác nhận, kiểm tra nơi dùng,
// giữ bản đồ đối chiếu kèm dấu bản gốc đã xóa; giao diện có tick chọn,
// lọc từng ảnh và tự thử lại.
const deleteRoute = fs.readFileSync(path.join(root, 'app/api/admin/media-inventory/delete/route.ts'), 'utf8')
assert.match(deleteRoute, /requireAdmin\(\)/)
assert.match(deleteRoute, /confirm !== 'DELETE'/)
const deleteServer = fs.readFileSync(path.join(root, 'lib/media-inventory/delete-server.ts'), 'utf8')
assert.match(deleteServer, /sanitizeSelectedPaths\(input\.paths, DELETE_ORIGINALS_MAX\)/)
assert.match(deleteServer, /mediaUsageBatch/)
assert.match(deleteServer, /decideDeleteOriginal/)
assert.match(deleteServer, /originalDeletedAt/)
assert.doesNotMatch(deleteServer, /payments/, 'không đụng ảnh chứng từ thanh toán')
const inventoryServer = fs.readFileSync(path.join(root, 'lib/media-inventory/server.ts'), 'utf8')
assert.match(inventoryServer, /media-migration:%/, 'bản đồ đối chiếu không bị tính là nơi đang dùng')
assert.match(inventoryServer, /InventoryFileDetail/)
const inventoryUi = fs.readFileSync(path.join(root, 'components/admin/MediaInventory.tsx'), 'utf8')
assert.match(inventoryUi, /Xem từng ảnh/)
assert.match(inventoryUi, /Chọn ảnh chưa thấy dùng ở trang này/)
assert.match(inventoryUi, /Chuyển ảnh đã chọn sang kho chung/)
assert.match(inventoryUi, /Xóa ảnh đã chọn khỏi Supabase/)
assert.match(inventoryUi, /Xóa vĩnh viễn/)
assert.match(inventoryUi, /migrationRetryDelayMs/)
assert.match(inventoryUi, /Failed to fetch/)

console.log('test-media-inventory: ok')
