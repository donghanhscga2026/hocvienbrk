import { createHash } from 'node:crypto'
import {
    deleteB2Object,
    putB2Object,
    signB2Request,
    type B2Config,
} from '@/lib/assignment-images/b2'
import {
    buildPublicMediaKey,
    parsePublicMediaKey,
    parsePublicMediaUrl,
    publicMediaUrl,
} from './shared'
import {
    parsePublicMediaListXml,
    type PublicMediaItem,
} from './list'

/**
 * Kho ảnh công khai chung: cấu hình bằng biến môi trường B2_PUBLIC_*,
 * hoàn toàn độc lập với kho ảnh nộp bài (B2_*) nên nối được tài khoản
 * Backblaze khác. Chưa cấu hình đủ thì trả null và nơi gọi giữ nguyên
 * cách lưu Supabase Storage như cũ.
 */
export function publicMediaConfig(): B2Config | null {
    const keyId = process.env.B2_PUBLIC_KEY_ID?.trim()
    const applicationKey = process.env.B2_PUBLIC_APPLICATION_KEY?.trim()
    const bucket = process.env.B2_PUBLIC_BUCKET?.trim()
    const region = process.env.B2_PUBLIC_REGION?.trim()
    if (!keyId || !applicationKey || !bucket || !region) return null
    if (!/^[a-z]{2}-[a-z]+-\d{3}$/.test(region)) return null
    const endpoint =
        process.env.B2_PUBLIC_ENDPOINT?.trim() ||
        `https://s3.${region}.backblazeb2.com`
    try {
        const parsed = new URL(endpoint)
        if (parsed.protocol !== 'https:') return null
    } catch {
        return null
    }
    return { keyId, applicationKey, bucket, endpoint, region }
}

export function isPublicMediaConfigured(): boolean {
    return publicMediaConfig() != null
}

/**
 * Lưu ảnh công khai vào kho chung, trả địa chỉ /api/media/... để ghi vào
 * dữ liệu. Trả null khi chưa cấu hình kho, loại ảnh không thuộc kho chung,
 * hoặc tải lên thất bại — nơi gọi dự phòng cách lưu cũ, không chặn người dùng.
 */
export async function savePublicMediaImage(params: {
    buffer: Buffer
    filename: string
    subDir: string
    contentType: string
}): Promise<string | null> {
    const config = publicMediaConfig()
    if (!config) return null
    const key = buildPublicMediaKey(params.subDir, params.filename)
    if (!key) return null
    try {
        await putB2Object({
            config,
            key,
            body: params.buffer,
            contentType: params.contentType,
        })
        return publicMediaUrl(key)
    } catch (error) {
        console.error('[PUBLIC-MEDIA] Không tải được ảnh lên kho chung:', error)
        return null
    }
}

/** Đọc một ảnh từ kho chung cho route phát ảnh. Null khi không có/không hợp lệ. */
export async function readPublicMediaImage(
    key: string,
): Promise<{ body: ArrayBuffer; contentType: string | null } | null> {
    const config = publicMediaConfig()
    if (!config) return null
    const validKey = parsePublicMediaKey(key)
    if (!validKey) return null
    const signed = signB2Request({
        config,
        method: 'GET',
        key: validKey,
        payloadHash: createHash('sha256').update('').digest('hex'),
    })
    const response = await fetch(signed.url, { headers: signed.headers })
    if (!response.ok) return null
    return {
        body: await response.arrayBuffer(),
        contentType: response.headers.get('content-type'),
    }
}

/**
 * Xóa ảnh cũ trong kho chung khi ảnh bìa/avatar được thay. Chỉ xóa khi địa
 * chỉ cũ đúng là ảnh của kho chung; lỗi xóa chỉ ghi log, không chặn lưu.
 */
export async function deletePublicMediaUrl(
    url: string | null | undefined,
): Promise<void> {
    const key = parsePublicMediaUrl(url)
    if (!key) return
    const config = publicMediaConfig()
    if (!config) return
    try {
        await deleteB2Object({ config, key })
    } catch (error) {
        console.error('[PUBLIC-MEDIA] Không xóa được ảnh cũ khỏi kho chung:', error)
    }
}

/**
 * Xóa hẳn một ảnh khỏi kho chung theo yêu cầu của quản trị. Chỉ khóa
 * thuộc 4 thư mục công khai; nơi gọi phải kiểm tra quyền quản trị và
 * quét nơi đang dùng trước. Ném lỗi khi chưa nối kho hoặc khóa không
 * hợp lệ để giao diện báo rõ, không xóa mù.
 */
export async function deletePublicMediaImage(key: string): Promise<void> {
    const validKey = parsePublicMediaKey(key)
    if (!validKey) throw new Error('Ảnh không thuộc kho ảnh chung.')
    const config = publicMediaConfig()
    if (!config) throw new Error('Chưa nối kho ảnh chung.')
    await deleteB2Object({ config, key: validKey })
}

/** Trần quét một lượt xem kho, tránh liệt kê không giới hạn. */
export const PUBLIC_MEDIA_LIST_MAX_ITEMS = 10000
const PUBLIC_MEDIA_LIST_PAGE_SIZE = 1000

export interface PublicMediaListing {
    configured: boolean
    bucket: string | null
    items: PublicMediaItem[]
    /** True khi kho còn ảnh vượt trần quét của một lượt xem. */
    truncated: boolean
}

/**
 * Liệt kê ảnh trong kho chung cho màn hình xem của quản trị (chỉ đọc).
 * Đi theo continuation token của ListObjectsV2, dừng ở trần
 * PUBLIC_MEDIA_LIST_MAX_ITEMS và báo truncated để giao diện nói rõ.
 * Chưa cấu hình B2_PUBLIC_* thì configured=false, không ném lỗi.
 */
export async function listPublicMediaImages(): Promise<PublicMediaListing> {
    const config = publicMediaConfig()
    if (!config) {
        return { configured: false, bucket: null, items: [], truncated: false }
    }
    const items: PublicMediaItem[] = []
    let continuationToken: string | null = null
    let truncated = false
    do {
        const query: Record<string, string> = {
            'list-type': '2',
            'max-keys': String(PUBLIC_MEDIA_LIST_PAGE_SIZE),
        }
        if (continuationToken) query['continuation-token'] = continuationToken
        const signed = signB2Request({
            config,
            method: 'GET',
            key: '',
            query,
            payloadHash: createHash('sha256').update('').digest('hex'),
        })
        const response = await fetch(signed.url, { headers: signed.headers })
        if (!response.ok) {
            throw new Error(
                `Không đọc được danh sách ảnh trong kho chung (mã ${response.status}).`,
            )
        }
        const page = parsePublicMediaListXml(await response.text())
        items.push(...page.items)
        continuationToken = page.nextContinuationToken
        if (items.length >= PUBLIC_MEDIA_LIST_MAX_ITEMS && continuationToken) {
            truncated = true
            break
        }
    } while (continuationToken)
    return {
        configured: true,
        bucket: config.bucket,
        items: items.slice(0, PUBLIC_MEDIA_LIST_MAX_ITEMS),
        truncated,
    }
}
