import { NextResponse } from 'next/server'
import prisma from '@/lib/prisma'
import { requireAdmin } from '@/lib/api-auth'
import { DEFAULT_FOOTER_CONFIG, sanitizeFooterConfig } from '@/lib/footer-config'

const CONFIG_KEY = 'footer_buttons'

// Đọc công khai: cả hai footer (nhánh nền tảng + trang thương hiệu) đều cần
// cấu hình để hiển thị; khi chưa có cấu hình đã lưu thì trả mặc định.
export async function GET() {
  try {
    const row = await prisma.systemConfig.findUnique({ where: { key: CONFIG_KEY } })
    if (!row?.value) {
      return NextResponse.json({ success: true, data: DEFAULT_FOOTER_CONFIG })
    }
    return NextResponse.json({ success: true, data: sanitizeFooterConfig(row.value) })
  } catch (error) {
    console.error('Error fetching footer config:', error)
    return NextResponse.json({ success: false, error: 'Internal server error' }, { status: 500 })
  }
}

// Ghi: chỉ quản trị viên. Dữ liệu được làm sạch theo danh mục nút hợp lệ
// trước khi lưu (lib/footer-config).
export async function POST(request: Request) {
  const denied = await requireAdmin()
  if (denied) return denied
  try {
    const body = await request.json()
    const config = sanitizeFooterConfig(body)
    const value = JSON.parse(JSON.stringify(config))
    await prisma.systemConfig.upsert({
      where: { key: CONFIG_KEY },
      update: { value },
      create: { key: CONFIG_KEY, value },
    })
    return NextResponse.json({ success: true, data: config })
  } catch (error) {
    console.error('Error saving footer config:', error)
    return NextResponse.json({ success: false, error: 'Internal server error' }, { status: 500 })
  }
}
