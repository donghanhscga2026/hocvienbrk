import { NextRequest, NextResponse } from 'next/server'
import { auth } from '@/auth'
import { canViewPublicMedia, queryPublicMedia, summarizePublicMedia } from '@/lib/public-media/list'
import { listPublicMediaImages } from '@/lib/public-media/server'

/**
 * Danh sách ảnh trong kho chung cho màn hình xem của quản trị.
 * Chỉ ADMIN: giảng viên và học viên không gọi được, kể cả gọi thẳng địa chỉ.
 * Chỉ đọc — không có thao tác xóa, tải lên hay di chuyển ở đây.
 */
export async function GET(request: NextRequest) {
    const session = await auth()
    if (!canViewPublicMedia(session?.user?.role)) {
        return NextResponse.json(
            { error: 'Chỉ quản trị mới xem được kho ảnh chung.' },
            { status: 403, headers: { 'Cache-Control': 'private, no-store' } },
        )
    }
    const params = request.nextUrl.searchParams
    try {
        const listing = await listPublicMediaImages()
        if (!listing.configured) {
            return NextResponse.json(
                {
                    configured: false,
                    message:
                        'Chưa nối kho ảnh chung. Cấu hình B2_PUBLIC_BUCKET, B2_PUBLIC_KEY_ID, B2_PUBLIC_APPLICATION_KEY và B2_PUBLIC_REGION trên Vercel rồi deploy lại.',
                },
                { headers: { 'Cache-Control': 'private, no-store' } },
            )
        }
        const offset = Number(params.get('offset') ?? '0')
        const limit = Number(params.get('limit') ?? '60')
        const result = queryPublicMedia(listing.items, {
            prefix: params.get('type') ?? '',
            search: params.get('search') ?? '',
            offset: Number.isFinite(offset) ? offset : 0,
            limit: Number.isFinite(limit) ? limit : 60,
        })
        return NextResponse.json(
            {
                configured: true,
                bucket: listing.bucket,
                truncated: listing.truncated,
                summary: summarizePublicMedia(listing.items),
                totalAll: listing.items.length,
                total: result.total,
                nextOffset: result.nextOffset,
                items: result.items,
            },
            { headers: { 'Cache-Control': 'private, no-store' } },
        )
    } catch (error) {
        console.error('[PUBLIC-MEDIA] Không liệt kê được kho chung:', error)
        return NextResponse.json(
            {
                error:
                    error instanceof Error
                        ? error.message
                        : 'Không đọc được kho ảnh chung, thử lại sau.',
            },
            { status: 502, headers: { 'Cache-Control': 'private, no-store' } },
        )
    }
}
