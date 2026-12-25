/* Kiểm chứng matcher của proxy.ts sau tối ưu Vercel giai đoạn D (11/12/2026).
   Chạy tay: node scripts/test-proxy-matcher.cjs (chưa gắn vào Security CI
   vì GitHub App của Leo không có quyền sửa workflow).
   1) Host nền tảng: proxy chỉ chạy ở đường thật sự cần (trang chủ, đường một
      đoạn, khu quản trị, /site-domain, đường dò quét); API thường và trang
      nhiều đoạn không còn tốn lượt middleware.
   2) Regex host neo hai đầu: domain lạ chứa chuỗi nền tảng không lọt vào
      nhánh gọn; host khai trong PLATFORM_HOSTS (wi300.vn) vẫn đi matcher
      rộng cũ như domain riêng.
   3) Matcher rộng cho host còn lại vẫn phủ API/trang như trước để việc phân
      giải + cấp quyền theo domain riêng không đổi. */
const fs = require('node:fs')
const path = require('node:path')
const assert = require('node:assert/strict')
const { match } = require('next/dist/compiled/path-to-regexp')
const root = path.resolve(__dirname, '..')
let checks = 0
const ok = (cond, label) => { assert.ok(cond, label); checks++ }

const proxySource = fs.readFileSync(path.join(root, 'proxy.ts'), 'utf8')
const configStart = proxySource.indexOf('export const config')
ok(configStart >= 0, 'proxy.ts có export const config')
const configText = proxySource.slice(configStart)

// Lấy mọi source + mẫu host từ văn bản config (matcher phải là hằng số tĩnh).
const sources = [...configText.matchAll(/source:\s*'([^']+)'/g)].map((m) => m[1])
const broadMatch = configText.match(/source:\s*"([^"]+)"/)
ok(sources.length >= 11, 'Đủ các entry matcher gọn cho host nền tảng')
ok(!!broadMatch, 'Còn matcher rộng cho host còn lại')
const hostPatterns = [...configText.matchAll(/type: 'host', value: '([^']+)'/g)].map((m) => m[1])
ok(hostPatterns.length === sources.length + 1, 'Mọi entry đều gắn điều kiện host')
ok(new Set(hostPatterns).size === 1, 'Một mẫu host duy nhất dùng chung')
const hostRegex = new RegExp(hostPatterns[0].replaceAll('\\\\', '\\'))

// 1) Regex host
for (const host of ['giautoandien.io.vn', 'www.giautoandien.io.vn', 'giautoandien.vercel.app', 'localhost', '127.0.0.1']) {
  ok(hostRegex.test(host), 'Host nền tảng khớp: ' + host)
}
for (const host of ['wi300.vn', 'evilgiautoandien.io.vn', 'giautoandien.io.vn.evil.com', 'khach-hang.vn', 'a.b.vercel.app']) {
  ok(!hostRegex.test(host), 'Host lạ không lọt nhánh gọn: ' + host)
}

// 2) Entry gọn: đường cần proxy thì khớp, đường thường thì không.
const refSource = sources.find((source) => source.includes('?!api'))
ok(!!refSource, 'Có entry ?ref= loại trừ /api/* (gói S)')
const slimMatchers = sources
  .filter((source) => source !== refSource) // entry ?ref= xét riêng ở dưới
  .map((source) => match(source.replaceAll('\\\\', '\\'), { decode: decodeURIComponent }))
const slimMatches = (pathname) => slimMatchers.some((fn) => fn(pathname))
// Cập nhật 23/12/2026: route thật cấp 1 (/khoa-hoc, /login, /admin) đã bị
// loại khỏi entry slug từ gói cắt 21/12 nên bỏ qua proxy; file dò quét đuôi
// php/xml qua proxy để chặn 404 sớm (riêng /sitemap.xml được miễn trong proxy).
// Cập nhật 25/12/2026 (gói 3): trang chủ '/' bỏ qua proxy, chỉ link có
// ?ref= mới qua entry query ref xét riêng phía dưới.
for (const p of ['/trang-tu-tao', '/admin', '/admin/users', '/dashboard/x',
  '/api/admin/x', '/api/sync-tca/x', '/api/system-tree/x', '/site-domain/x',
  '/.env', '/.git/config', '/a/b/backup.sql', '/backup.sql',
  '/wp-login.php', '/xmlrpc.php', '/sitemap.xml']) {
  ok(slimMatches(p), 'Host nền tảng vẫn qua proxy: ' + p)
}
for (const p of ['/', '/api/care-bridge/claim', '/api/care-bridge/watch-status', '/api/cron/web-push',
  '/api/webhooks/sepay', '/api/auth/session', '/api/notifications', '/khoa-hoc', '/login',
  '/khoa-hoc/abc/learn', '/bai-viet/123', '/tools/crm', '/robots.txt', '/sw.js', '/manifest.webmanifest']) {
  ok(!slimMatches(p), 'Host nền tảng bỏ qua proxy: ' + p)
}
ok(configText.includes("{ type: 'query', key: 'ref' }"), 'Đường có ?ref= vẫn qua proxy để gắn cookie giới thiệu')
// Entry ?ref= (gói S): khớp mọi đường thường nhưng không khớp /api/* —
// API có gắn ref không còn tốn lượt middleware; slug bắt đầu bằng "api"
// (ví dụ /apixyz) vẫn là trang thường nên vẫn khớp.
const refMatcher = match(refSource.replaceAll('\\\\', '\\'), { decode: decodeURIComponent })
for (const p of ['/', '/khoa-hoc/abc', '/login', '/apixyz', '/apiary/x']) {
  ok(!!refMatcher(p), 'Đường ?ref= vẫn qua proxy: ' + p)
}
for (const p of ['/api', '/api/notifications', '/api/cron/web-push', '/api/webhooks/sepay']) {
  ok(!refMatcher(p), 'API có ?ref= bỏ qua proxy: ' + p)
}

// 3) Matcher rộng (domain riêng) giữ nguyên độ phủ cũ.
const broad = match(broadMatch[1].replaceAll('\\\\', '\\'), { decode: decodeURIComponent })
for (const p of ['/api/care-bridge/claim', '/khoa-hoc/abc', '/tools/crm', '/login', '/robots.txt']) {
  ok(!!broad(p), 'Domain riêng vẫn qua proxy như cũ: ' + p)
}
for (const p of ['/_next/static/chunk.js', '/favicon.ico', '/images/logo.png']) {
  ok(!broad(p), 'Tài sản tĩnh vẫn bị loại trừ như cũ: ' + p)
}
ok(configText.includes('missing:'), 'Matcher rộng chỉ áp cho host không phải nền tảng')

console.log(`test-proxy-matcher: PASS (${checks} kiểm chứng)`)
