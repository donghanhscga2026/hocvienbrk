import { NextRequest, NextResponse } from 'next/server'
import { readPublicMediaImage } from '@/lib/public-media/server'
import {
    contentTypeForPublicMediaKey,
    parsePublicMediaKey,
} from '@/lib/public-media/shared'

/**
 * Phát ảnh công khai từ kho chung Backblaze riêng tư. Chỉ phục vụ khóa
 * thuộc thư mục công khai (ảnh bìa, avatar, ảnh bài giảng, ảnh bình luận)
 * với tên file ảnh hợp lệ; không liệt kê, không đọc được thư mục khác.
 * Tên file duy nhất theo thời gian nên đệm dài hạn được.
 */
export async function GET(
    _request: NextRequest,
    { params }: { params: Promise<{ key: string[] }> },
) {
    const { key: segments } = await params
    const key = parsePublicMediaKey((segments ?? []).join('/'))
    if (!key) {
        return NextResponse.json({ error: 'Không tìm thấy ảnh' }, { status: 404 })
    }
    const image = await readPublicMediaImage(key)
    if (!image) {
        return NextResponse.json({ error: 'Không tìm thấy ảnh' }, { status: 404 })
    }
    const contentType =
        image.contentType && image.contentType.startsWith('image/')
            ? image.contentType
            : contentTypeForPublicMediaKey(key)
    return new NextResponse(image.body, {
        headers: {
            'Content-Type': contentType,
            'Cache-Control': 'public, max-age=31536000, immutable',
            'X-Content-Type-Options': 'nosniff',
        },
    })
}
