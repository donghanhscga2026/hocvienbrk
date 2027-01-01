import { NextResponse } from 'next/server'
import { requireAdmin } from '@/lib/api-auth'
import { migrateMediaBatch, MigrationConfigError } from '@/lib/media-inventory/migration-server'

export const dynamic = 'force-dynamic'
// Đợt chuyển tự giới hạn 12 giây đầu; trần này chỉ là lưới dự phòng.
export const maxDuration = 60

/**
 * Chuyển một đợt nhỏ ảnh cũ Supabase sang kho Backblaze chung. Chỉ Admin.
 * Thân yêu cầu: { folders: string[], cursor?: string } để chuyển theo
 * loại, hoặc { paths: string[] } để chuyển riêng các ảnh đã tick chọn.
 * Máy chủ tự lọc loại/đường dẫn được phép chuyển, ảnh chứng từ thanh
 * toán/file hệ thống bị loại kể cả khi gửi thẳng. Giao diện gọi lặp với
 * nextCursor (theo loại) hoặc hàng đợi còn lại (từng ảnh) tới khi done.
 * Không xóa bản gốc trên Supabase.
 */
export async function POST(request: Request) {
  const denied = await requireAdmin(); if (denied) return denied
  try {
    const body = await request.json().catch(() => null) as { folders?: unknown; cursor?: unknown; paths?: unknown } | null
    const result = await migrateMediaBatch({ folders: body?.folders, cursor: body?.cursor, paths: body?.paths })
    return NextResponse.json(result, { headers: { 'Cache-Control': 'no-store' } })
  } catch (error) {
    if (error instanceof MigrationConfigError) {
      return NextResponse.json({ error: error.message }, { status: 400 })
    }
    console.error('[Admin media migration]', error)
    return NextResponse.json(
      { error: 'Đợt chuyển này chưa hoàn tất. Bấm chuyển tiếp để chạy lại, file đã chuyển sẽ được bỏ qua.' },
      { status: 500 },
    )
  }
}
