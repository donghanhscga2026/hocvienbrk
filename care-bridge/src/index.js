import fs from 'node:fs'
import { bridgeApi } from './api-client.js'
import { config } from './config.js'
import { ZaloConnection } from './zalo.js'

/**
 * Care Bridge — vòng lặp chính (Care Engine GĐ4).
 *
 * Nhiệm vụ: giữ phiên nick Zalo PHỤ, định kỳ hỏi website (API ký HMAC)
 * để lấy lệnh gửi nhắc của Care Engine rồi gửi qua Zalo với nhịp chống
 * khóa nick: giãn cách ngẫu nhiên 10–25 giây/tin (tối thiểu 3 giây,
 * tối đa 20 tin/phút). Giờ yên lặng 22:00–06:00 do WEBSITE quyết ở
 * khâu nhả lệnh (từ nâng cấp 01/12/2026): bridge hỏi lệnh liên tục,
 * trong giờ yên lặng website chỉ nhả lệnh kết quả lớp 97 thuộc diện
 * ngoại lệ (chốt ngày 04:00 + tổng kết nhóm) — bridge không tự chặn
 * theo giờ nữa. Bridge còn đăng bài vào nhóm lớp theo lệnh, gửi tin
 * đính kèm ảnh, gửi thẳng theo Zalo ID từ danh sách nhóm, và định kỳ
 * đồng bộ danh bạ nhóm + thành viên về website.
 * Tin học viên nhắn đến được đẩy ngược về website thành CrmRequest.
 *
 * Chống gửi trùng 2 lớp: website khóa idempotencyKey ở DB + bridge lưu
 * danh sách khóa đã gửi thành công vào data/sent-keys.json (sống qua
 * khởi động lại) — khóa đã có trong danh sách thì báo SENT luôn, không
 * gửi lại lần nữa.
 */

// [Tối ưu Vercel giai đoạn D 11/12/2026] Giãn nhịp hỏi website để cắt
// lượt gọi máy-tự-gọi-máy: heartbeat 60s -> 300s (1.440 -> 288 lượt/ngày),
// claim 20s -> 90s (4.320 -> 960 lượt/ngày).
// [Gói M 13/12/2026] Gộp heartbeat vào claim (website cập nhật mốc
// online ngay ở lượt claim) và claim thích ứng: có lệnh -> nhịp nhanh
// 90 giây; hàng đợi trống/bị giữ/lỗi -> giãn dần 90 -> 150 -> 240 giây.
// Trần 240 giây giữ độ trễ lệnh tương tác học viên dưới ~5 phút (lệnh
// nhắc lớp 97 gửi trước mốc 1 giờ nên trễ vài phút không sao). Rảnh
// hoàn toàn 24 giờ: ~360 lượt/ngày thay vì ~1.248 (claim 960 +
// heartbeat 288). Heartbeat riêng chỉ còn dùng khi phiên Zalo đang
// rớt (không claim được vì lấy lệnh về cũng không gửi được) để website
// vẫn biết tiến trình bridge còn sống. Chỉ có hiệu lực khi cầu nối máy
// Windows cập nhật bản này và khởi động lại.
const CLAIM_STEPS_MS = [90_000, 150_000, 240_000]
const CLAIM_LIMIT = 5
const RECONNECT_BASE_MS = 15_000
const RECONNECT_MAX_MS = 5 * 60_000

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const randomGapMs = () => 10_000 + Math.floor(Math.random() * 15_001) // 10–25 giây

/* ---------- Danh sách khóa đã gửi (chống trùng phía client) ---------- */
function loadSentKeys() {
  try {
    const parsed = JSON.parse(fs.readFileSync(config.sentKeysPath, 'utf8'))
    return new Set(Array.isArray(parsed) ? parsed.filter((k) => typeof k === 'string') : [])
  } catch {
    return new Set()
  }
}
const sentKeys = loadSentKeys()
function rememberSentKey(key) {
  sentKeys.add(key)
  const trimmed = [...sentKeys].slice(-2000)
  try {
    fs.mkdirSync(config.dataDir, { recursive: true })
    fs.writeFileSync(config.sentKeysPath, JSON.stringify(trimmed), 'utf8')
  } catch (error) {
    console.warn('[care-bridge] Không lưu được sent-keys.json:', error?.message || error)
  }
}

/* ---------- Bộ đếm nhịp gửi: tối thiểu 3 giây/tin, tối đa 20 tin/phút ---------- */
const sendTimestamps = []
async function waitSendSlot() {
  const now = Date.now()
  const last = sendTimestamps[sendTimestamps.length - 1]
  if (last && now - last < 3000) await sleep(3000 - (now - last))
  while (sendTimestamps.length > 0 && sendTimestamps[0] <= Date.now() - 60_000) sendTimestamps.shift()
  if (sendTimestamps.length >= 20) {
    const waitMs = sendTimestamps[0] + 60_000 - Date.now()
    if (waitMs > 0) await sleep(waitMs)
  }
  sendTimestamps.push(Date.now())
}

/* ---------- Trạng thái chạy ---------- */
let zalo = null
let killSwitch = false
let sending = false
let reconnectAttempts = 0
let reconnecting = false

async function handleInbound(message) {
  if (!message.zaloMsgId || !message.zaloUserId) return
  try {
    const phone = zalo ? await zalo.lookupPhone(message.zaloUserId) : null
    const result = await bridgeApi.inbound({ ...message, phone })
    console.log(result?.duplicated
      ? `[care-bridge] Tin đến ${message.zaloMsgId} đã có trên website (trùng) — bỏ qua.`
      : `[care-bridge] Tin đến từ ${message.zaloUserId} đã thành yêu cầu CRM ${result?.crmRequestId || ''}.`)
  } catch (error) {
    console.error('[care-bridge] Không đẩy được tin đến về website:', error?.message || error)
  }
}

/** Tin nhắn trong nhóm được theo dõi (nhóm lớp): đẩy về website lưu trữ
 * để trợ lý đọc và xử lý; không tạo yêu cầu CRM như tin riêng. */
async function handleGroupInbound(message) {
  if (!message.zaloMsgId || !message.groupId || !message.senderZaloId) return
  try {
    const result = await bridgeApi.groupInbound(message)
    if (!result?.duplicated) {
      console.log(`[care-bridge] Tin nhóm từ ${message.senderName || message.senderZaloId} đã lưu về website${result?.studentId ? ` (khớp học viên #${result.studentId})` : ''}.`)
    }
  } catch (error) {
    console.error('[care-bridge] Không đẩy được tin nhóm về website:', error?.message || error)
  }
}

/** Heartbeat dự phòng: chỉ gọi khi phiên Zalo đang rớt (claimLoop
 * không claim được) hoặc 1 lần lúc khởi động để đăng ký phiên bản.
 * Bình thường mốc online đi kèm lượt claim. */
async function heartbeatOnce() {
  try {
    const state = await bridgeApi.heartbeat()
    if (typeof state?.killSwitch === 'boolean' && state.killSwitch !== killSwitch) {
      killSwitch = state.killSwitch
      console.log(killSwitch
        ? '[care-bridge] Website báo TẮT KHẨN CẤP — dừng lấy lệnh mới.'
        : '[care-bridge] Công tắc khẩn cấp đã tắt — tiếp tục lấy lệnh.')
    }
  } catch (error) {
    if (error?.status === 503) console.error('[care-bridge] Website chưa cấu hình CARE_BRIDGE_SECRET — bridge chưa hoạt động được.')
    else console.warn('[care-bridge] Nhịp tim thất bại:', error?.message || error)
  }
}

async function sendOne(command) {
  if (sentKeys.has(command.idempotencyKey)) {
    console.log(`[care-bridge] Lệnh #${command.id} đã từng gửi (khóa ${command.idempotencyKey}) — báo SENT, không gửi lại.`)
    await bridgeApi.report({ commandId: command.id, ok: true, zaloUserId: null }).catch(() => undefined)
    return
  }
  await waitSendSlot()
  try {
    const result = await zalo.sendText({
      phone: command.phone,
      uid: command.targetZaloUserId || null,
      body: command.body,
      imageUrl: command.imageUrl || null,
    })
    rememberSentKey(command.idempotencyKey)
    await bridgeApi.report({ commandId: command.id, ok: true, zaloUserId: result.zaloUserId })
    console.log(`[care-bridge] Đã gửi lệnh #${command.id} cho học viên #${command.studentId} (${command.studentName}).`)
  } catch (error) {
    const message = String(error?.message || error).slice(0, 480)
    console.error(`[care-bridge] Gửi lệnh #${command.id} thất bại:`, message)
    await bridgeApi.report({ commandId: command.id, ok: false, error: message }).catch(() => undefined)
  }
}

async function sendGroupPost(post) {
  if (sentKeys.has(post.idempotencyKey)) {
    console.log(`[care-bridge] Bài đăng nhóm #${post.id} đã từng đăng (khóa ${post.idempotencyKey}) — báo SENT, không đăng lại.`)
    await bridgeApi.report({ groupPostId: post.id, ok: true, zaloMsgId: null }).catch(() => undefined)
    return
  }
  await waitSendSlot()
  try {
    const result = await zalo.sendGroupMessage({ groupId: post.groupId, body: post.body, imageUrl: post.imageUrl || null })
    rememberSentKey(post.idempotencyKey)
    await bridgeApi.report({ groupPostId: post.id, ok: true, zaloMsgId: result.msgId })
    console.log(`[care-bridge] Đã đăng bài #${post.id} vào nhóm ${post.groupName || post.groupId}.`)
  } catch (error) {
    const message = String(error?.message || error).slice(0, 480)
    console.error(`[care-bridge] Đăng bài nhóm #${post.id} thất bại:`, message)
    await bridgeApi.report({ groupPostId: post.id, ok: false, error: message }).catch(() => undefined)
  }
}

async function claimLoop() {
  // Bậc nhịp hiện tại trong CLAIM_STEPS_MS: 0 = nhanh nhất (90 giây).
  let step = 0
  for (;;) {
    await sleep(CLAIM_STEPS_MS[step])
    if (sending) continue
    if (!zalo) {
      // Phiên Zalo chưa sẵn sàng (đang kết nối lần đầu): không claim
      // (lấy lệnh về cũng không gửi được, lệnh sẽ kẹt IN_FLIGHT) —
      // heartbeat dự phòng để website biết tiến trình còn sống và
      // bridge biết trạng thái tắt khẩn cấp.
      await heartbeatOnce()
      step = CLAIM_STEPS_MS.length - 1
      continue
    }
    // Kể cả khi killSwitch đang bật vẫn claim: website trả held và
    // bridge biết ngay khi công tắc được tắt (trước đây việc này do
    // vòng heartbeat riêng đảm nhiệm).
    let result
    try {
      result = await bridgeApi.claim(CLAIM_LIMIT)
    } catch (error) {
      console.warn('[care-bridge] Lấy lệnh thất bại:', error?.message || error)
      step = Math.min(step + 1, CLAIM_STEPS_MS.length - 1)
      continue
    }
    if (typeof result?.killSwitch === 'boolean' && result.killSwitch !== killSwitch) {
      killSwitch = result.killSwitch
      console.log(killSwitch
        ? '[care-bridge] Website báo TẮT KHẨN CẤP — dừng lấy lệnh mới.'
        : '[care-bridge] Công tắc khẩn cấp đã tắt — tiếp tục lấy lệnh.')
    }
    const commands = Array.isArray(result?.commands) ? result.commands : []
    const groupPosts = Array.isArray(result?.groupPosts) ? result.groupPosts : []
    if (result?.held || (commands.length === 0 && groupPosts.length === 0)) {
      step = Math.min(step + 1, CLAIM_STEPS_MS.length - 1)
      continue
    }
    step = 0
    sending = true
    try {
      const jobs = [
        ...commands.map((command) => () => sendOne(command)),
        ...groupPosts.map((post) => () => sendGroupPost(post)),
      ]
      for (let i = 0; i < jobs.length; i++) {
        if (killSwitch) break
        await jobs[i]()
        if (i < jobs.length - 1) await sleep(randomGapMs())
      }
    } finally {
      sending = false
    }
  }
}

/* ---------- Đồng bộ danh bạ nhóm về website (để khớp học viên ↔ Zalo ID) ---------- */
const DIRECTORY_SYNC_MS = 6 * 60 * 60 * 1000
let directorySyncing = false

async function syncDirectory() {
  if (!zalo || directorySyncing) return
  directorySyncing = true
  try {
    const groups = await zalo.listGroupsWithMembers()
    const result = await bridgeApi.directory({ groups })
    console.log(`[care-bridge] Đã đồng bộ danh bạ nhóm về website: ${result?.groups ?? groups.length} nhóm, ${result?.members ?? 0} thành viên.`)
  } catch (error) {
    console.warn('[care-bridge] Đồng bộ danh bạ nhóm thất bại:', error?.message || error)
  } finally {
    directorySyncing = false
  }
}

async function connectZalo() {
  zalo = new ZaloConnection({
    onMessage: (message) => { void handleInbound(message) },
    onGroupMessage: (message) => { void handleGroupInbound(message) },
    onDisconnected: () => { void scheduleReconnect() },
  })
  await zalo.connect()
  reconnectAttempts = 0
  void syncDirectory()
}

async function scheduleReconnect() {
  if (reconnecting) return
  reconnecting = true
  reconnectAttempts++
  const waitMs = Math.min(RECONNECT_BASE_MS * 2 ** (reconnectAttempts - 1), RECONNECT_MAX_MS)
  console.log(`[care-bridge] Sẽ thử kết nối lại Zalo sau ${Math.round(waitMs / 1000)} giây (lần ${reconnectAttempts})…`)
  await sleep(waitMs)
  try {
    await connectZalo()
    console.log('[care-bridge] Đã kết nối lại Zalo.')
  } catch (error) {
    console.error('[care-bridge] Kết nối lại thất bại:', error?.message || error)
    reconnecting = false
    void scheduleReconnect()
    return
  }
  reconnecting = false
}

async function main() {
  console.log(`[care-bridge] Khởi động ${config.version} · API: ${config.apiBase}`)
  fs.mkdirSync(config.dataDir, { recursive: true })
  void heartbeatOnce()
  void claimLoop()
  setInterval(() => { void syncDirectory() }, DIRECTORY_SYNC_MS)
  await connectZalo()
}

main().catch((error) => {
  console.error('[care-bridge] Lỗi khởi động:', error?.message || error)
  process.exit(1)
})
