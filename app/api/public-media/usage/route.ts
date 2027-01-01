import { NextRequest, NextResponse } from 'next/server'
import { auth } from '@/auth'
import { mediaUsageBatch, type MediaReference } from '@/lib/admin-media'
import { canViewPublicMedia } from '@/lib/public-media/list'
import { publicMediaUrl } from '@/lib/public-media/shared'
import {
    chunkPublicMediaUsageKeys,
    classifyPublicMediaUsage,
    parsePublicMediaUsageKeys,
    PUBLIC_MEDIA_USAGE_MAX,
    type PublicMediaUsageStatus,
} from '@/lib/public-media/usage'

type UsageResult = {
    key: string
    status: PublicMediaUsageStatus
    references: MediaReference[]
}

const headers = { 'Cache-Control': 'private, no-store' }

/**
 * Nhớ kết quả quét trong thời gian ngắn để mở lại trang hay lọc qua lại
 * không quét nặng liên tục. Chỉ giữ trong bộ nhớ máy chủ, hết hạn tự quét
 * lại; nhãn có thể chậm hơn thực tế tối đa khoảng thời gian này.
 */
const CACHE_MS = 60_000
const cache = new Map<string, { expiresAt: number; result: UsageResult }>()

/**
 * Nhãn đang dùng cho một trang ảnh trong kho chung. Chỉ ADMIN.
 * Quét theo đợt nhỏ bằng cùng nguồn với kiểm tra trước khi xóa
 * (khóa học, bài học, bình luận, ảnh đại diện, bài viết, website,
 * trang/mẫu khóa học, cấu hình hệ thống trừ bản đồ đối chiếu chuyển
 * kho và metadata thư viện media). Quét chưa đủ thì trả "chưa kiểm tra
 * được", không bao giờ gắn nhãn chưa dùng khi quét còn thiếu.
 */
export async function POST(request: NextRequest) {
    const session = await auth()
    if (!canViewPublicMedia(session?.user?.role)) {
        return NextResponse.json(
            { error: 'Chỉ quản trị mới xem được kho ảnh chung.' },
            { status: 403, headers },
        )
    }
    const body = (await request.json().catch(() => null)) as { keys?: unknown } | null
    const { keys, tooMany } = parsePublicMediaUsageKeys(body?.keys)
    if (!keys.length) {
        return NextResponse.json(
            { error: 'Chưa có ảnh nào để kiểm tra nơi đang dùng.' },
            { status: 400, headers },
        )
    }
    if (tooMany) {
        return NextResponse.json(
            {
                error: `Một lượt kiểm tra tối đa ${PUBLIC_MEDIA_USAGE_MAX} ảnh.`,
            },
            { status: 400, headers },
        )
    }

    const now = Date.now()
    const results = new Map<string, UsageResult>()
    const missing: string[] = []
    for (const key of keys) {
        const hit = cache.get(key)
        if (hit && hit.expiresAt > now) results.set(key, hit.result)
        else missing.push(key)
    }

    for (const chunk of chunkPublicMediaUsageKeys(missing)) {
        try {
            const usages = await mediaUsageBatch(
                chunk.map(key => ({ path: key, url: publicMediaUrl(key) })),
            )
            for (const usage of usages) {
                const result: UsageResult = {
                    key: usage.path,
                    status: classifyPublicMediaUsage(usage),
                    references: usage.references,
                }
                results.set(result.key, result)
                // Chỉ nhớ kết quả quét đủ; kết quả chưa kiểm tra được để
                // lượt sau quét lại ngay thay vì giữ nhãn thiếu.
                if (result.status !== 'unknown') {
                    cache.set(result.key, { expiresAt: now + CACHE_MS, result })
                }
            }
        } catch (error) {
            console.error('[PUBLIC-MEDIA] Không quét được nơi đang dùng ảnh:', error)
            for (const key of chunk) {
                results.set(key, { key, status: 'unknown', references: [] })
            }
        }
    }

    return NextResponse.json(
        { results: keys.map(key => results.get(key) ?? { key, status: 'unknown', references: [] }) },
        { headers },
    )
}
