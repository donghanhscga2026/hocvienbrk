import fs from 'node:fs'
import path from 'node:path'
import { exec } from 'node:child_process'
import { LoginQRCallbackEventType, ThreadType, Zalo } from 'zca-js'
import { config } from './config.js'

/**
 * Lớp bọc quanh zca-js (thư viện Zalo không chính thức):
 * - Đăng nhập bằng phiên đã lưu trong data/session.json; chưa có phiên
 *   thì đăng nhập bằng mã QR (ảnh data/qr.png do máy chủ Zalo tạo).
 * - Nghe tin nhắn đến + sự kiện rớt kết nối để tiến trình chính xử lý.
 * - Gửi tin tới 1 học viên theo số điện thoại hoặc theo uid đã biết
 *   (uid lấy từ danh sách thành viên nhóm lớp), có thể đính kèm ảnh.
 * - Đăng tin vào nhóm Zalo và đọc danh sách nhóm + thành viên để
 *   website lập bảng ánh xạ học viên ↔ Zalo ID (nâng cấp 01/12/2026).
 * Tuyệt đối không dùng file này với nick Zalo chính của giảng viên.
 *
 * Bản sửa 08/11/2026 (từ bản vá pilot đã chạy thật):
 * 1) zca-js 2.1.2 trả event.data.image là base64 THÔ (đã cắt tiền tố
 *    "data:image/png;base64,") nên bản cũ không lưu được data/qr.png.
 * 2) Mã QR vẽ từ event.data.code chỉ chứa chuỗi mã thô — Zalo quét vào
 *    chỉ thấy văn bản, không mở được màn hình đăng nhập. Nội dung đăng nhập
 *    đúng nằm trong ảnh máy chủ Zalo tạo (zaloapp.com/qr/...). Vì vậy
 *    bỏ hẳn QR vẽ bằng ký tự trong console; chỉ dùng data/qr.png và
 *    tự mở ảnh đó trên Windows mỗi khi có mã mới.
 */

export function loadSession() {
  try {
    if (!fs.existsSync(config.sessionPath)) return null
    const parsed = JSON.parse(fs.readFileSync(config.sessionPath, 'utf8'))
    return parsed && typeof parsed === 'object' ? parsed : null
  } catch {
    return null
  }
}

function saveSession(credentials) {
  fs.mkdirSync(config.dataDir, { recursive: true })
  fs.writeFileSync(config.sessionPath, JSON.stringify(credentials, null, 2), 'utf8')
  console.log('[care-bridge] Đã lưu phiên đăng nhập vào data/session.json — giữ file này bí mật như mật khẩu.')
}

function saveQrImage(image) {
  const raw = String(image || '').replace(/^data:image\/png;base64,/, '')
  if (!raw) return
  fs.mkdirSync(config.dataDir, { recursive: true })
  const qrPath = path.join(config.dataDir, 'qr.png')
  fs.writeFileSync(qrPath, Buffer.from(raw, 'base64'))
  console.log('[care-bridge] Đã lưu ảnh mã QR vào data/qr.png — mở file này và quét bằng ứng dụng Zalo của nick phụ.')
  if (process.platform === 'win32') {
    exec(`start "" "${qrPath}"`, () => {})
  }
}

export class ZaloConnection {
  constructor({ onMessage, onGroupMessage, onDisconnected }) {
    this.api = null
    this.ownId = null
    this.onMessage = onMessage
    this.onGroupMessage = onGroupMessage
    this.onDisconnected = onDisconnected
    this.userCache = new Map()
  }

  async connect() {
    const zalo = new Zalo({ selfListen: false, logging: false })
    const saved = loadSession()
    if (saved) {
      try {
        console.log('[care-bridge] Đang khôi phục phiên Zalo đã lưu…')
        this.api = await zalo.login(saved)
      } catch (error) {
        console.warn('[care-bridge] Phiên đã lưu không còn dùng được, chuyển sang đăng nhập QR:', error?.message || error)
        this.api = null
      }
    }
    if (!this.api) {
      console.log('[care-bridge] Bắt đầu đăng nhập bằng mã QR — hãy quét bằng nick Zalo PHỤ (nick trợ lý), không dùng nick chính.')
      this.api = await zalo.loginQR({}, async (event) => {
        switch (event.type) {
          case LoginQRCallbackEventType.QRCodeGenerated: {
            if (event.data?.image) saveQrImage(event.data.image)
            break
          }
          case LoginQRCallbackEventType.QRCodeScanned:
            console.log(`[care-bridge] Đã quét QR (${event.data?.display_name || 'nick phụ'}) — xác nhận đăng nhập trên điện thoại…`)
            break
          case LoginQRCallbackEventType.GotLoginInfo:
            saveSession(event.data)
            break
          case LoginQRCallbackEventType.QRCodeExpired:
            console.warn('[care-bridge] Mã QR hết hạn, đang tạo mã mới…')
            if (typeof event.actions?.retry === 'function') event.actions.retry()
            break
          default:
            break
        }
      })
    }
    try {
      const profile = await this.api.fetchAccountInfo()
      this.ownId = String(profile?.profile?.userId || profile?.userId || '')
    } catch {
      this.ownId = null
    }
    this.setupListener()
    this.api.listener.start()
    console.log('[care-bridge] Đã đăng nhập Zalo và bắt đầu nghe tin nhắn.')
    return this.api
  }

  setupListener() {
    const listener = this.api.listener
    listener.on('message', (message) => {
      try {
        if (message.isSelf) return
        if (message.type === ThreadType.Group) {
          // Bản 1.2.0: nghe thêm tin nhắn trong các nhóm được theo dõi
          // (mặc định là nhóm lớp) để trợ lý đọc và xử lý theo kịch bản.
          const groupId = String(message.threadId || '')
          if (!config.watchGroupIds.includes(groupId)) return
          const groupText = typeof message.data?.content === 'string' ? message.data.content : ''
          if (!groupText.trim()) return // tin nhóm không phải văn bản (ảnh/tệp) để đợt sau
          const mentions = Array.isArray(message.data?.mentions) ? message.data.mentions : []
          const mentionsNick = this.ownId != null && (
            mentions.some((mention) => String(mention?.uid || '') === this.ownId)
            || String(message.data?.quote?.ownerId || '') === this.ownId
          )
          this.onGroupMessage?.({
            groupId,
            zaloMsgId: String(message.data?.msgId || message.messageId || ''),
            senderZaloId: String(message.data?.uidFrom || ''),
            senderName: String(message.data?.dName || ''),
            text: groupText.slice(0, 4000),
            mentionsNick,
          })
          return
        }
        if (message.type !== ThreadType.User) return // Ngoài nhóm theo dõi: chỉ xử lý hội thoại 1-1 với học viên
        const text = typeof message.data?.content === 'string' ? message.data.content : ''
        if (!text.trim()) return // bản này chỉ chuyển tin văn bản về CRM; ảnh/tệp sẽ bổ sung sau
        this.onMessage({
          zaloMsgId: String(message.data?.msgId || message.messageId || ''),
          zaloUserId: String(message.data?.uidFrom || message.threadId || ''),
          text: text.slice(0, 4000),
        })
      } catch (error) {
        console.error('[care-bridge] Lỗi xử lý tin đến:', error?.message || error)
      }
    })
    listener.on('disconnected', (code, reason) => {
      console.warn(`[care-bridge] Mất kết nối Zalo (disconnected ${code}: ${reason || ''}).`)
      this.onDisconnected('disconnected')
    })
    listener.on('closed', (code, reason) => {
      console.warn(`[care-bridge] Kết nối Zalo đã đóng (closed ${code}: ${reason || ''}).`)
      this.onDisconnected('closed')
    })
    listener.on('error', (error) => {
      console.error('[care-bridge] Lỗi listener Zalo:', error?.message || error)
    })
  }

  /** Tìm uid Zalo của học viên theo số điện thoại (có cache trong phiên chạy). */
  async resolveUserId(phone) {
    if (!phone) return null
    if (this.userCache.has(phone)) return this.userCache.get(phone)
    const found = await this.api.findUser(phone)
    const uid = found?.uid ? String(found.uid) : null
    if (uid) this.userCache.set(phone, uid)
    return uid
  }

  /** Số điện thoại của 1 uid (nếu Zalo cho thấy) — giúp website khớp học viên khi nhận tin đến. */
  async lookupPhone(uid) {
    try {
      const info = await this.api.getUserInfo(String(uid))
      const profile = info?.changed_profiles?.[String(uid)] || info?.unchanged_profiles?.[String(uid)]
      return profile?.phoneNumber ? String(profile.phoneNumber) : null
    } catch {
      return null
    }
  }

  /** Tải ảnh đính kèm từ link công khai về dạng zca-js nhận được. */
  async downloadImageAttachment(imageUrl) {
    const response = await fetch(imageUrl, { signal: AbortSignal.timeout(30_000) })
    if (!response.ok) throw new Error(`Không tải được ảnh đính kèm (HTTP ${response.status}).`)
    const data = Buffer.from(await response.arrayBuffer())
    if (data.length === 0) throw new Error('Ảnh đính kèm rỗng.')
    if (data.length > 15 * 1024 * 1024) throw new Error('Ảnh đính kèm quá lớn (trên 15MB).')
    const type = (response.headers.get('content-type') || '').split(';')[0].trim()
    const ext = type === 'image/png' ? 'png' : type === 'image/webp' ? 'webp' : type === 'image/gif' ? 'gif' : 'jpg'
    return { data, filename: `care-bridge-image.${ext}`, metadata: { totalSize: data.length } }
  }

  /** Dựng nội dung gửi: chữ thuần, hoặc chữ + ảnh đính kèm khi lệnh có imageUrl. */
  async buildContent(body, imageUrl) {
    if (!imageUrl) return body
    const attachment = await this.downloadImageAttachment(imageUrl)
    return { msg: body, attachments: [attachment] }
  }

  /**
   * Gửi 1 tin cho học viên; trả { msgId, zaloUserId } để website ghi nhận.
   * Có uid đích (từ danh sách thành viên nhóm lớp) thì gửi thẳng theo uid,
   * không tra theo số điện thoại nữa — đường này mở được kênh cho học
   * viên chưa tra được theo SĐT hoặc bị chặn tin tra theo SĐT.
   */
  async sendText({ phone, uid, body, imageUrl }) {
    const targetUid = uid ? String(uid) : await this.resolveUserId(phone)
    if (!targetUid) throw new Error(`Không tìm thấy tài khoản Zalo cho số điện thoại ${phone || '(trống)'} — học viên có thể chưa dùng số này trên Zalo hoặc chưa từng kết bạn/hội thoại với nick trợ lý.`)
    const content = await this.buildContent(body, imageUrl)
    const result = await this.api.sendMessage(content, targetUid, ThreadType.User)
    const msgId = result?.message?.msgId || result?.msgId || null
    return { msgId: msgId ? String(msgId) : null, zaloUserId: targetUid }
  }

  /** Đăng 1 tin vào nhóm Zalo (tổng kết lớp); trả { msgId }. */
  async sendGroupMessage({ groupId, body, imageUrl }) {
    if (!groupId) throw new Error('Lệnh đăng nhóm thiếu mã nhóm Zalo.')
    const content = await this.buildContent(body, imageUrl)
    const result = await this.api.sendMessage(content, String(groupId), ThreadType.Group)
    const msgId = result?.message?.msgId || result?.msgId || null
    return { msgId: msgId ? String(msgId) : null }
  }

  /**
   * Đọc toàn bộ nhóm nick phụ đang tham gia + thành viên từng nhóm
   * (Zalo ID + tên hiển thị) để website lập bảng ánh xạ học viên ↔
   * Zalo ID. Lỗi ở 1 nhóm chỉ bỏ qua nhóm đó, không chặn các nhóm khác.
   */
  async listGroupsWithMembers() {
    const all = await this.api.getAllGroups()
    const groupIds = Object.keys(all?.gridVerMap || {})
    const groups = []
    for (const groupId of groupIds) {
      try {
        const info = await this.api.getGroupInfo(groupId)
        const g = info?.gridInfoMap?.[groupId]
        if (!g) continue
        const memberIds = Array.isArray(g.memberIds) && g.memberIds.length > 0
          ? g.memberIds.map(String)
          : (Array.isArray(g.memVerList) ? g.memVerList.map((v) => String(v).split('_')[0]) : [])
        const profiles = {}
        for (let i = 0; i < memberIds.length; i += 50) {
          try {
            const res = await this.api.getGroupMembersInfo(memberIds.slice(i, i + 50))
            Object.assign(profiles, res?.profiles || {})
          } catch {
            // Bỏ qua cụm thành viên lỗi — vẫn đồng bộ phần còn lại.
          }
        }
        groups.push({
          groupId: String(groupId),
          name: g.name || null,
          totalMember: typeof g.totalMember === 'number' ? g.totalMember : memberIds.length,
          members: memberIds.map((id) => ({
            zaloUserId: id,
            displayName: profiles[id]?.displayName || null,
            zaloName: profiles[id]?.zaloName || null,
          })),
        })
      } catch (error) {
        console.warn(`[care-bridge] Không đọc được thông tin nhóm ${groupId}:`, error?.message || error)
      }
    }
    return groups
  }
}
