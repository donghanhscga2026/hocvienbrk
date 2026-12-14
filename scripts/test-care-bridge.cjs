/* Kiểm chứng Care Engine GĐ4 — kênh Zalo qua Care Bridge:
   1) HMAC: ký rồi xác thực khớp; sai secret / sửa body / thiếu header /
      timestamp quá 5 phút (cả quá khứ lẫn tương lai) đều bị từ chối
      đúng lý do; trong cửa sổ thì qua.
   2) Idempotency: khóa ổn định theo luật/học viên/khóa/ngày, lần thử
      lại có hậu tố attempt, luật trống → 'manual', khóa trống → 0.
   3) Chuyển trạng thái lệnh: đủ các cạnh hợp lệ của vòng đời, trạng
      thái cuối (SENT/FAILED/CANCELLED) không chuyển đi đâu được.
   4) decideClaim: tắt khẩn cấp → giữ toàn bộ; chạm trần ngày → giữ;
      gần trần → allowed bị cắt theo phần còn lại; bình thường → limit.
   5) isBridgeOnline: nhịp tim mới → trực tuyến; cũ / trống / sai dạng
      → ngoại tuyến.
   6) Kiểm tra nguồn: schema có 2 model + enum + khóa unique; migration
      tồn tại; 4 route bridge đều qua authorizeBridgeRequest (503 khi
      chưa đặt secret); CRM có tab Kênh Zalo + nút Gửi qua Zalo.
   7) Nâng cấp 01/12/2026: giờ yên lặng 22:00–06:00 giờ VN (đúng các
      mốc biên), khóa ngoại lệ chỉ gồm lệnh kết quả lớp 97; schema có
      targetZaloUserId/imageUrl + model ZaloGroupPost; migration nâng
      cấp tồn tại; route directory qua HMAC; bridge gửi được theo uid,
      đăng nhóm, đồng bộ danh bạ và không còn tự chặn giờ yên lặng. */
const fs = require('node:fs')
const path = require('node:path')
const assert = require('node:assert/strict')
const ts = require('typescript')
const root = path.resolve(__dirname, '..')
let checks = 0
const ok = (cond, label) => { assert.ok(cond, label); checks++ }

function loadModule(relative) {
  const file = path.resolve(root, relative)
  const code = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText
  const module = { exports: {} }
  new Function('require', 'module', 'exports', code)(require, module, module.exports)
  return module.exports
}

const bridge = loadModule('lib/care/bridge.ts')
const {
  careBridgeSignature, verifyCareBridgeSignature, buildZaloIdempotencyKey,
  canTransitionCommand, decideClaim, isBridgeOnline,
  isBridgeQuietHours, isQuietHoursExceptionKey, courseIdForBridgeGroup,
  shouldRecordClaimHeartbeat,
  CARE_BRIDGE_DAILY_LIMIT,
} = bridge

/* 1) HMAC */
const secret = 'test-secret-gd4'
const nowMs = 1_730_000_000_000
const body = JSON.stringify({ limit: 5 })
const tsOk = String(nowMs)
const sigOk = careBridgeSignature(secret, tsOk, body)
ok(verifyCareBridgeSignature({ secret, timestamp: tsOk, signature: sigOk, rawBody: body, nowMs }).ok === true, 'HMAC đúng phải qua')
ok(verifyCareBridgeSignature({ secret: 'sai-secret', timestamp: tsOk, signature: sigOk, rawBody: body, nowMs }).reason === 'mismatch', 'sai secret → mismatch')
ok(verifyCareBridgeSignature({ secret, timestamp: tsOk, signature: sigOk, rawBody: body + ' ', nowMs }).reason === 'mismatch', 'body bị sửa → mismatch')
ok(verifyCareBridgeSignature({ secret, timestamp: null, signature: sigOk, rawBody: body, nowMs }).reason === 'missing', 'thiếu timestamp → missing')
ok(verifyCareBridgeSignature({ secret, timestamp: tsOk, signature: null, rawBody: body, nowMs }).reason === 'missing', 'thiếu chữ ký → missing')
ok(verifyCareBridgeSignature({ secret, timestamp: 'abc', signature: sigOk, rawBody: body, nowMs }).reason === 'missing', 'timestamp không phải số → missing')
const tsOld = String(nowMs - 6 * 60 * 1000)
ok(verifyCareBridgeSignature({ secret, timestamp: tsOld, signature: careBridgeSignature(secret, tsOld, body), rawBody: body, nowMs }).reason === 'expired', 'timestamp quá 5 phút trong quá khứ → expired')
const tsFuture = String(nowMs + 6 * 60 * 1000)
ok(verifyCareBridgeSignature({ secret, timestamp: tsFuture, signature: careBridgeSignature(secret, tsFuture, body), rawBody: body, nowMs }).reason === 'expired', 'timestamp quá 5 phút trong tương lai → expired')
const tsEdge = String(nowMs - 4 * 60 * 1000)
ok(verifyCareBridgeSignature({ secret, timestamp: tsEdge, signature: careBridgeSignature(secret, tsEdge, body), rawBody: body, nowMs }).ok === true, 'timestamp trong cửa sổ 5 phút phải qua')
ok(verifyCareBridgeSignature({ secret, timestamp: tsOk, signature: sigOk.slice(0, 10), rawBody: body, nowMs }).reason === 'mismatch', 'chữ ký bị cắt ngắn → mismatch (không vỡ timingSafeEqual)')

/* 2) Idempotency */
const key1 = buildZaloIdempotencyKey({ ruleId: 'R2', userId: 42, courseId: 38, vnDate: '2026-11-07' })
ok(key1 === 'care-zalo:R2:42:38:2026-11-07', 'khóa idempotency đúng định dạng')
ok(buildZaloIdempotencyKey({ ruleId: 'R2', userId: 42, courseId: 38, vnDate: '2026-11-07' }) === key1, 'khóa idempotency ổn định khi gọi lại')
ok(buildZaloIdempotencyKey({ ruleId: 'R2', userId: 42, courseId: 38, vnDate: '2026-11-07', attempt: 2 }) === key1 + ':try2', 'lần thử lại có hậu tố :try2')
ok(buildZaloIdempotencyKey({ ruleId: 'R2', userId: 42, courseId: 38, vnDate: '2026-11-07', attempt: 1 }) === key1, 'attempt=1 không thêm hậu tố')
ok(buildZaloIdempotencyKey({ ruleId: null, userId: 7, courseId: null, vnDate: '2026-11-07' }) === 'care-zalo:manual:7:0:2026-11-07', 'luật trống → manual, khóa trống → 0')
ok(buildZaloIdempotencyKey({ ruleId: 'R1', userId: 42, courseId: 38, vnDate: '2026-11-08' }) !== key1, 'khác ngày → khác khóa')

/* 3) Chuyển trạng thái */
const valid = [
  ['QUEUED', 'IN_FLIGHT'], ['QUEUED', 'HELD'], ['QUEUED', 'CANCELLED'],
  ['HELD', 'QUEUED'], ['HELD', 'CANCELLED'],
  ['IN_FLIGHT', 'SENT'], ['IN_FLIGHT', 'FAILED'], ['IN_FLIGHT', 'QUEUED'], ['IN_FLIGHT', 'CANCELLED'],
]
for (const [from, to] of valid) ok(canTransitionCommand(from, to) === true, `chuyển ${from} → ${to} phải hợp lệ`)
const invalid = [
  ['QUEUED', 'SENT'], ['QUEUED', 'FAILED'], ['QUEUED', 'QUEUED'],
  ['HELD', 'IN_FLIGHT'], ['HELD', 'SENT'],
  ['SENT', 'QUEUED'], ['SENT', 'CANCELLED'], ['FAILED', 'QUEUED'], ['FAILED', 'SENT'], ['CANCELLED', 'QUEUED'],
  ['IN_FLIGHT', 'HELD'], ['IN_FLIGHT', 'IN_FLIGHT'],
]
for (const [from, to] of invalid) ok(canTransitionCommand(from, to) === false, `chuyển ${from} → ${to} phải bị chặn`)

/* 4) decideClaim */
let d = decideClaim({ killSwitch: true, sentOrInFlightToday: 0, requestedLimit: 10 })
ok(d.held === true && d.reason === 'kill-switch' && d.allowed === 0, 'tắt khẩn cấp → giữ toàn bộ')
d = decideClaim({ killSwitch: false, sentOrInFlightToday: CARE_BRIDGE_DAILY_LIMIT, requestedLimit: 10 })
ok(d.held === true && d.reason === 'daily-cap' && d.allowed === 0, 'chạm trần ngày → giữ')
d = decideClaim({ killSwitch: false, sentOrInFlightToday: CARE_BRIDGE_DAILY_LIMIT - 3, requestedLimit: 10 })
ok(d.held === false && d.allowed === 3, 'gần trần → allowed cắt theo phần còn lại')
d = decideClaim({ killSwitch: false, sentOrInFlightToday: 5, requestedLimit: 10 })
ok(d.held === false && d.reason === null && d.allowed === 10, 'bình thường → lấy đúng limit yêu cầu')
d = decideClaim({ killSwitch: false, sentOrInFlightToday: 0, requestedLimit: 0 })
ok(d.allowed === 1, 'limit yêu cầu 0 → tối thiểu 1')
d = decideClaim({ killSwitch: false, sentOrInFlightToday: 40, requestedLimit: 10, dailyLimit: 50 })
ok(d.allowed === 10, 'trần ngày tùy chỉnh 50, đã 40 → còn 10')
d = decideClaim({ killSwitch: false, sentOrInFlightToday: 49, requestedLimit: 10, dailyLimit: 50 })
ok(d.allowed === 1, 'trần ngày tùy chỉnh 50, đã 49 → còn 1')

/* 5) isBridgeOnline */
const now = new Date(nowMs)
ok(isBridgeOnline(new Date(nowMs - 60_000), now) === true, 'nhịp tim 1 phút trước → trực tuyến')
ok(isBridgeOnline(new Date(nowMs - 10 * 60_000), now) === true, 'nhịp tim 10 phút trước → vẫn trực tuyến (cửa sổ 11 phút, heartbeat 300s từ giai đoạn D)')
ok(isBridgeOnline(new Date(nowMs - 12 * 60_000), now) === false, 'nhịp tim 12 phút trước → ngoại tuyến')
ok(isBridgeOnline(null, now) === false, 'chưa có nhịp tim → ngoại tuyến')
ok(isBridgeOnline('không-phải-ngày', now) === false, 'nhịp tim sai dạng → ngoại tuyến')
ok(isBridgeOnline(new Date(nowMs - 60_000).toISOString(), now) === true, 'nhịp tim dạng ISO string vẫn đọc được')

/* 6) Kiểm tra nguồn */
const read = (relative) => fs.readFileSync(path.resolve(root, relative), 'utf8')
const schema = read('prisma/schema.prisma')
ok(schema.includes('model ZaloCareCommand') && schema.includes('model ZaloCareInbound'), 'schema có 2 model Zalo GĐ4')
ok(schema.includes('ZaloCareCommandStatus') && schema.includes('idempotencyKey String') && schema.includes('@unique'), 'schema có enum trạng thái + idempotencyKey unique')
ok(schema.includes('zaloMsgId    String   @unique') || schema.includes('zaloMsgId') && schema.includes('@unique'), 'schema có zaloMsgId unique')
const migrationDir = path.resolve(root, 'prisma/migrations')
const gd4Migration = fs.readdirSync(migrationDir).find((name) => name.includes('care_gd4_zalo_bridge'))
ok(Boolean(gd4Migration), 'có thư mục migration GĐ4')
if (gd4Migration) {
  const sql = read('prisma/migrations/' + gd4Migration + '/migration.sql')
  ok(sql.includes('CREATE TABLE "ZaloCareCommand"') && sql.includes('CREATE TABLE "ZaloCareInbound"'), 'migration tạo đủ 2 bảng')
  ok(sql.includes('GRANT ALL PRIVILEGES ON TABLE public."ZaloCareCommand"'), 'migration có GRANT theo AGENTS.md mục G')
}
for (const route of ['commands/claim', 'commands/report', 'inbound', 'heartbeat']) {
  const source = read('app/api/care-bridge/' + route + '/route.ts')
  ok(source.includes('authorizeBridgeRequest'), `route bridge ${route} đi qua xác thực HMAC`)
}
ok(read('lib/care/bridge-http.ts').includes('CARE_BRIDGE_SECRET') && read('lib/care/bridge-http.ts').includes('503'), 'chưa đặt CARE_BRIDGE_SECRET → 503 mềm')
ok(read('lib/care/bridge-store.ts').includes('SystemConfig') || read('lib/care/bridge-store.ts').includes('systemConfig'), 'trạng thái bridge lưu trong SystemConfig sẵn có')
ok(read('components/crm/CrmWorkspace.tsx').includes("tab === 'zalo'") && read('components/crm/CrmWorkspace.tsx').includes('Kênh Zalo'), 'CRM có tab Kênh Zalo')
ok(read('components/crm/CrmCareToday.tsx').includes('/api/crm/care-zalo/enqueue'), 'hàng đợi cần chăm có nút Gửi qua Zalo')
const importsZca = (source) => /from\s+['"]zca-js['"]/.test(source) || /require\(\s*['"]zca-js['"]\s*\)/.test(source)
ok(!importsZca(read('lib/care/bridge.ts')) && !importsZca(read('lib/care/bridge-store.ts')) && !importsZca(read('lib/care/bridge-http.ts')), 'phía website tuyệt đối không import zca-js')

/* 7) Nâng cấp 01/12/2026 — giờ yên lặng + ngoại lệ + nguồn mới */
const atVn = (isoLocal) => new Date(isoLocal + '+07:00')
ok(isBridgeQuietHours(atVn('2026-12-03T04:00:00')) === true, '04:00 giờ VN nằm trong giờ yên lặng')
ok(isBridgeQuietHours(atVn('2026-12-03T06:00:00')) === false, '06:00 giờ VN hết giờ yên lặng')
ok(isBridgeQuietHours(atVn('2026-12-02T21:59:00')) === false, '21:59 chưa vào giờ yên lặng')
ok(isBridgeQuietHours(atVn('2026-12-02T22:00:00')) === true, '22:00 bắt đầu giờ yên lặng')
ok(isBridgeQuietHours(atVn('2026-12-02T12:00:00')) === false, '12:00 trưa không yên lặng')
ok(isBridgeQuietHours(atVn('2026-12-02T23:30:00')) === true, '23:30 nằm trong giờ yên lặng')
ok(isQuietHoursExceptionKey('class97-229-2026-12-02-day_close_ok') === true, 'khóa chốt ngày đạt → ngoại lệ giờ yên lặng')
ok(isQuietHoursExceptionKey('class97-1853-2026-12-02-day_close_missing') === true, 'khóa chốt ngày thiếu → ngoại lệ giờ yên lặng')
ok(isQuietHoursExceptionKey('class97-group-2026-12-02-group_daily_summary') === true, 'khóa tổng kết nhóm → ngoại lệ giờ yên lặng')
ok(isQuietHoursExceptionKey('class97-229-2026-12-02-remind_video_1') === false, 'khóa nhắc video ban ngày KHÔNG thuộc ngoại lệ')
ok(isQuietHoursExceptionKey('class97-229-2026-12-02-announce_zoom_b1') === false, 'khóa thông báo Zoom KHÔNG thuộc ngoại lệ')
ok(isQuietHoursExceptionKey('care-zalo:manual:229:97:2026-12-02') === false, 'khóa care-zalo thường KHÔNG thuộc ngoại lệ')
ok(isQuietHoursExceptionKey('class97-229-2026-12-02-day_close_ok:try2') === false, 'khóa thử lại có hậu tố :try2 KHÔNG thuộc ngoại lệ (chỉ khóa gốc)')
ok(isQuietHoursExceptionKey('class97-790-2026-12-02-reply_inbound30') === true, 'khóa trả lời tin riêng → ngoại lệ giờ yên lặng (trả lời 24/24)')
ok(isQuietHoursExceptionKey('class97-379-2026-12-02-reply_group9') === true, 'khóa trả lời tin nhóm → ngoại lệ giờ yên lặng (trả lời 24/24)')
ok(isQuietHoursExceptionKey('class97-229-2026-12-02-conn_check') === false, 'khóa kiểm tra kết nối (chủ động) KHÔNG thuộc ngoại lệ')
ok(isQuietHoursExceptionKey('other-790-2026-12-02-reply_inbound30') === false, 'khóa trả lời KHÔNG có tiền tố class97- KHÔNG thuộc ngoại lệ')
ok(schema.includes('targetZaloUserId') && schema.includes('imageUrl'), 'schema lệnh có targetZaloUserId + imageUrl')
ok(schema.includes('model ZaloGroupPost'), 'schema có model ZaloGroupPost')
const upgradeMigration = fs.readdirSync(migrationDir).find((name) => name.includes('care_bridge_upgrade'))
ok(Boolean(upgradeMigration), 'có thư mục migration nâng cấp cầu nối')
if (upgradeMigration) {
  const sql = read('prisma/migrations/' + upgradeMigration + '/migration.sql')
  ok(sql.includes('CREATE TABLE "ZaloGroupPost"') && sql.includes('"targetZaloUserId"') && sql.includes('"imageUrl"'), 'migration nâng cấp tạo bảng nhóm + 2 cột mới')
  ok(sql.includes('GRANT ALL PRIVILEGES ON TABLE public."ZaloGroupPost"'), 'migration nâng cấp có GRANT cho bảng nhóm')
}
const directoryRoute = read('app/api/care-bridge/directory/route.ts')
ok(directoryRoute.includes('authorizeBridgeRequest') && directoryRoute.includes('saveBridgeDirectory'), 'route directory qua HMAC + lưu danh bạ')
ok(read('app/api/care-bridge/commands/report/route.ts').includes('reportGroupPost'), 'route report nhận cả kết quả đăng nhóm')
const bridgeIndex = read('care-bridge/src/index.js')
ok(!bridgeIndex.includes('isQuietHours'), 'bridge không còn tự chặn giờ yên lặng (website quyết ở khâu nhả lệnh)')
ok(bridgeIndex.includes('sendGroupPost') && bridgeIndex.includes('syncDirectory'), 'bridge có đăng nhóm + đồng bộ danh bạ')
const bridgeZalo = read('care-bridge/src/zalo.js')
ok(bridgeZalo.includes('sendGroupMessage') && bridgeZalo.includes('listGroupsWithMembers') && bridgeZalo.includes('getGroupMembersInfo'), 'bridge đọc được nhóm + thành viên qua zca-js')
ok(bridgeZalo.includes('attachments') && bridgeZalo.includes('downloadImageAttachment'), 'bridge gửi được ảnh đính kèm')
ok(read('care-bridge/src/api-client.js').includes('/api/care-bridge/directory'), 'bridge gọi được route đồng bộ danh bạ')

/* 8) Bridge 1.2.0 — nghe tin nhắn trong nhóm lớp */
ok(courseIdForBridgeGroup('6861368392075230672') === 97, 'nhóm lớp 1000 video → khóa 97')
ok(courseIdForBridgeGroup('123') === null, 'nhóm lạ → courseId trống')
ok(schema.includes('model ZaloGroupInbound') && schema.includes('mentionsNick'), 'schema có model ZaloGroupInbound + mentionsNick')
const groupInboundMigration = fs.readdirSync(migrationDir).find((name) => name.includes('care_bridge_group_inbound'))
ok(Boolean(groupInboundMigration), 'có thư mục migration tin nhóm')
if (groupInboundMigration) {
  const sql = read('prisma/migrations/' + groupInboundMigration + '/migration.sql')
  ok(sql.includes('CREATE TABLE "ZaloGroupInbound"') && sql.includes('GRANT ALL PRIVILEGES ON TABLE public."ZaloGroupInbound"'), 'migration tin nhóm tạo bảng + GRANT')
}
const groupInboundRoute = read('app/api/care-bridge/group-inbound/route.ts')
ok(groupInboundRoute.includes('authorizeBridgeRequest') && groupInboundRoute.includes('receiveGroupInbound'), 'route group-inbound qua HMAC + lưu tin nhóm')
const bridgeStore = read('lib/care/bridge-store.ts')
ok(bridgeStore.includes('receiveGroupInbound') && bridgeStore.includes('zaloGroupInbound.create'), 'bridge-store có hàm nhận tin nhóm')
ok(bridgeZalo.includes('ThreadType.Group') && bridgeZalo.includes('watchGroupIds') && bridgeZalo.includes('onGroupMessage'), 'bridge nghe tin nhóm theo danh sách theo dõi')
ok(bridgeIndex.includes('handleGroupInbound') && bridgeIndex.includes('groupInbound'), 'tiến trình chính đẩy tin nhóm về website')
ok(read('care-bridge/src/api-client.js').includes('/api/care-bridge/group-inbound'), 'bridge gọi được route tin nhóm')
ok(read('care-bridge/src/config.js').includes("version: 'care-bridge@1.3.0'"), 'phiên bản bridge là 1.3.0 (gói M: claim thích ứng + gộp heartbeat)')

/* 9) Đầu mối trạng thái cho cơ chế dò sự kiện (chỉ số đếm, không nội dung) */
const watchStatusRoute = read('app/api/care-bridge/watch-status/route.ts')
ok(watchStatusRoute.includes('zaloCareInbound.findFirst') && watchStatusRoute.includes('zaloGroupInbound.findFirst'), 'đầu mối trạng thái đọc mã mới nhất của tin riêng + tin nhóm')
ok(watchStatusRoute.includes('courseId: 97') && watchStatusRoute.includes('lesson97'), 'đầu mối trạng thái theo dõi bài học khóa 97')
ok(!watchStatusRoute.includes('content') && !watchStatusRoute.includes('senderName') && !watchStatusRoute.includes('zaloMsgId'), 'đầu mối trạng thái KHÔNG chứa nội dung tin hay người gửi')
ok(watchStatusRoute.includes('no-store'), 'đầu mối trạng thái tắt cache')

/* 10) Gói M 13/12/2026 — claim kiêm heartbeat + nhịp thích ứng */
ok(shouldRecordClaimHeartbeat(null, now) === true, 'chưa có mốc online → claim ghi mốc')
ok(shouldRecordClaimHeartbeat('không-phải-ngày', now) === true, 'mốc online sai dạng → claim ghi lại')
ok(shouldRecordClaimHeartbeat(new Date(nowMs - 90_000).toISOString(), now) === false, 'mốc mới 90 giây → không ghi lại (tiết chế ghi DB)')
ok(shouldRecordClaimHeartbeat(new Date(nowMs - 200_000).toISOString(), now) === true, 'mốc đủ 200 giây → ghi lại')
ok(shouldRecordClaimHeartbeat(new Date(nowMs - 240_000).toISOString(), now) === true, 'mốc 240 giây (nhịp claim chậm nhất) → ghi lại')
ok(isBridgeOnline(new Date(nowMs - 270_000), now) === true, 'tuổi nhịp tim đỉnh ~270 giây khi rảnh vẫn trực tuyến (cửa sổ 11 phút giữ nguyên)')
const bridgeIndexM = read('care-bridge/src/index.js')
ok(bridgeIndexM.includes('CLAIM_STEPS_MS = [90_000, 150_000, 240_000]'), 'claim thích ứng 90 → 150 → 240 giây')
ok(!bridgeIndexM.includes('heartbeatLoop'), 'bridge không còn vòng heartbeat riêng khi đang claim đều')
ok(bridgeIndexM.includes('heartbeatOnce'), 'heartbeat dự phòng còn cho lúc phiên Zalo rớt + khởi động')
ok(read('care-bridge/src/api-client.js').includes("claim: (limit) => signedPost('/api/care-bridge/commands/claim', { limit, version:"), 'claim gửi kèm phiên bản để ghi mốc online')
ok(read('lib/care/bridge-store.ts').includes('shouldRecordClaimHeartbeat(state.lastHeartbeatAt, now)'), 'claim phía website cập nhật mốc online có tiết chế')
ok(read('app/api/care-bridge/commands/claim/route.ts').includes('version: z.string().max(50).nullable().optional()'), 'route claim nhận version tùy chọn (bridge cũ vẫn qua)')

/* 11) Khóa Zalo trực tiếp trên website 14/12/2026 — chăm sóc Zalo chạy
   hệ thống riêng, web mặc định khóa để tránh usage CPU Vercel. */
const zaloDirectShared = read('lib/care/zalo-direct-shared.ts')
ok(zaloDirectShared.includes("NEXT_PUBLIC_CARE_ZALO_DIRECT_ENABLED === 'true'"), 'cờ khóa Zalo trực tiếp mặc định tắt, chỉ mở khi env = true')
ok(read('lib/care/zalo-direct.ts').includes('status: 410') && read('lib/care/zalo-direct.ts').includes('CARE_ZALO_DIRECT_LOCKED'), 'API bị khóa trả 410 kèm mã CARE_ZALO_DIRECT_LOCKED')
for (const route of [
  'app/api/care-bridge/commands/claim/route.ts',
  'app/api/care-bridge/commands/report/route.ts',
  'app/api/care-bridge/directory/route.ts',
  'app/api/care-bridge/group-inbound/route.ts',
  'app/api/care-bridge/heartbeat/route.ts',
  'app/api/care-bridge/inbound/route.ts',
  'app/api/care-bridge/watch-status/route.ts',
  'app/api/crm/care-zalo/route.ts',
  'app/api/crm/care-zalo/[id]/route.ts',
  'app/api/crm/care-zalo/enqueue/route.ts',
]) {
  const source = read(route)
  ok(source.includes('if (!CARE_ZALO_DIRECT_ENABLED) return careZaloDirectLockedResponse()'), `route ${route} chặn ngay đầu handler khi khóa`)
}
ok(read('components/crm/CrmWorkspace.tsx').includes("item.key !== 'zalo' || CARE_ZALO_DIRECT_ENABLED"), 'CRM ẩn tab Kênh Zalo khi khóa')
ok(read('components/crm/CrmCareToday.tsx').includes('CARE_ZALO_DIRECT_ENABLED && row.status'), 'CRM ẩn nút Gửi qua Zalo khi khóa')

console.log(`test-care-bridge: ${checks}/${checks} kiểm chứng PASS`)
