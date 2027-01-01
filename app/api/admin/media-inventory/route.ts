import { NextResponse } from 'next/server'
import { requireAdmin } from '@/lib/api-auth'
import { getMediaInventory } from '@/lib/media-inventory/server'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

/**
 * Kiểm kê chỉ đọc kho Supabase Storage `uploads` theo loại ảnh.
 * Chỉ Admin; kết quả đệm 5 phút, `?refresh=1` để quét lại ngay.
 * Không chuyển, không xóa, không đổi đường dẫn file nào.
 */
export async function GET(request: Request) {
  const denied = await requireAdmin(); if (denied) return denied
  try {
    const refresh = new URL(request.url).searchParams.get('refresh') === '1'
    return NextResponse.json(await getMediaInventory(refresh), { headers: { 'Cache-Control': 'no-store' } })
  } catch (error) {
    console.error('[Admin media inventory]', error)
    const configuration = error instanceof Error && error.message.startsWith('Cần cấu hình')
    return NextResponse.json(
      { error: configuration ? error.message : 'Không quét được kho ảnh. Kiểm tra cấu hình Storage hoặc thử lại.' },
      { status: configuration ? 503 : 500 },
    )
  }
}
