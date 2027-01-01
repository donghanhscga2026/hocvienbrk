import { NextResponse } from 'next/server'
import { auth } from '@/auth'
import { requireAdmin } from '@/lib/api-auth'
import { deleteSelectedOriginals, DeleteOriginalsError } from '@/lib/media-inventory/delete-server'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

/**
 * Xóa bản gốc trên Supabase của các ảnh đã tick chọn trong kiểm kê.
 * Chỉ Admin. Thân yêu cầu: { paths: string[], confirm: 'DELETE' }.
 * Máy chủ tự kiểm tra từng đường dẫn (chỉ 4 loại ảnh chuyển được; ảnh
 * chứng từ thanh toán/file hệ thống bị loại), quét nơi đang dùng trước
 * khi xóa và trả kết quả từng ảnh. Xóa là mất hẳn bản gốc.
 */
export async function POST(request: Request) {
  const denied = await requireAdmin(); if (denied) return denied
  try {
    const body = await request.json().catch(() => null) as { paths?: unknown; confirm?: unknown } | null
    if (body?.confirm !== 'DELETE') {
      return NextResponse.json({ error: 'Cần xác nhận xóa vĩnh viễn.' }, { status: 400 })
    }
    const session = await auth()
    const result = await deleteSelectedOriginals({
      paths: body?.paths,
      actorId: session?.user?.id || 'admin',
    })
    return NextResponse.json(result, { headers: { 'Cache-Control': 'no-store' } })
  } catch (error) {
    if (error instanceof DeleteOriginalsError) {
      return NextResponse.json({ error: error.message }, { status: 400 })
    }
    console.error('[Admin media inventory delete]', error)
    return NextResponse.json(
      { error: 'Chưa xóa được các ảnh đã chọn. Quét lại để kiểm tra rồi thử lại.' },
      { status: 500 },
    )
  }
}
