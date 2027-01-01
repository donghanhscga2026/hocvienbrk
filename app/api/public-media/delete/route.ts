import { NextRequest, NextResponse } from 'next/server'
import { auth } from '@/auth'
import { mediaUsageBatch, type MediaReference } from '@/lib/admin-media'
import {
    decidePublicMediaDelete,
    parsePublicMediaDeleteKeys,
    PUBLIC_MEDIA_DELETE_MAX,
} from '@/lib/public-media/delete'
import { canViewPublicMedia } from '@/lib/public-media/list'
import { deletePublicMediaImage, isPublicMediaConfigured } from '@/lib/public-media/server'
import { publicMediaUrl } from '@/lib/public-media/shared'

type DeleteResult = {
    key: string
    status: 'deleted' | 'blocked-used' | 'blocked-unchecked' | 'invalid' | 'error'
    message: string
    references?: MediaReference[]
}

const headers = { 'Cache-Control': 'private, no-store' }

/**
 * Xóa ảnh trong kho chung theo yêu cầu của quản trị, từng ảnh một hoặc
 * chọn nhiều ảnh một lượt (tối đa PUBLIC_MEDIA_DELETE_MAX). Chỉ ADMIN.
 * Trước khi xóa từng ảnh, máy chủ quét nơi đang dùng địa chỉ
 * /api/media/<key> trong dữ liệu chính (khóa học, bài học, bình luận,
 * ảnh đại diện, bài viết, website, trang/mẫu khóa học, cấu hình hệ
 * thống trừ bản đồ đối chiếu chuyển kho và metadata thư viện media):
 * còn nơi dùng thì chặn và báo dùng ở đâu; quét chưa đủ thì chặn,
 * không xóa mù. Xóa là mất hẳn file trong kho.
 */
export async function POST(request: NextRequest) {
    const session = await auth()
    if (!canViewPublicMedia(session?.user?.role)) {
        return NextResponse.json(
            { error: 'Chỉ quản trị mới xóa được ảnh trong kho chung.' },
            { status: 403, headers },
        )
    }
    if (!isPublicMediaConfigured()) {
        return NextResponse.json(
            { error: 'Chưa nối kho ảnh chung nên chưa xóa được.' },
            { status: 409, headers },
        )
    }
    const body = (await request.json().catch(() => null)) as { keys?: unknown } | null
    const { keys, invalid, tooMany } = parsePublicMediaDeleteKeys(body?.keys)
    if (!keys.length && !invalid.length) {
        return NextResponse.json(
            { error: 'Chưa chọn ảnh nào để xóa.' },
            { status: 400, headers },
        )
    }
    if (tooMany) {
        return NextResponse.json(
            {
                error: `Một lượt xóa tối đa ${PUBLIC_MEDIA_DELETE_MAX} ảnh, chọn ít lại rồi xóa tiếp.`,
            },
            { status: 400, headers },
        )
    }

    const results: DeleteResult[] = invalid.map(key => ({
        key,
        status: 'invalid',
        message: 'Ảnh không thuộc kho ảnh chung nên không xóa.',
    }))
    if (keys.length) {
        let usages
        try {
            usages = await mediaUsageBatch(
                keys.map(key => ({ path: key, url: publicMediaUrl(key) })),
            )
        } catch (error) {
            console.error('[PUBLIC-MEDIA] Không quét được nơi đang dùng ảnh:', error)
            return NextResponse.json(
                {
                    error: 'Chưa kiểm tra được ảnh đang dùng ở đâu nên chưa xóa ảnh nào, thử lại sau.',
                },
                { status: 502, headers },
            )
        }
        for (const usage of usages) {
            const key = usage.path
            const decision = decidePublicMediaDelete(usage)
            if (decision.action === 'blocked-used') {
                results.push({
                    key,
                    status: 'blocked-used',
                    message: 'Ảnh đang được dùng nên không xóa.',
                    references: usage.references,
                })
                continue
            }
            if (decision.action === 'blocked-unchecked') {
                results.push({
                    key,
                    status: 'blocked-unchecked',
                    message:
                        'Chưa kiểm tra đủ nơi đang dùng ảnh nên chưa xóa, thử lại sau.',
                })
                continue
            }
            try {
                await deletePublicMediaImage(key)
                results.push({ key, status: 'deleted', message: 'Đã xóa khỏi kho chung.' })
            } catch (error) {
                console.error('[PUBLIC-MEDIA] Không xóa được ảnh khỏi kho chung:', error)
                results.push({
                    key,
                    status: 'error',
                    message:
                        error instanceof Error
                            ? error.message
                            : 'Không xóa được ảnh, thử lại sau.',
                })
            }
        }
    }
    return NextResponse.json(
        {
            results,
            deleted: results.filter(result => result.status === 'deleted').length,
        },
        { headers },
    )
}
