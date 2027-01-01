/**
 * Logic thuần cho màn hình xem kho ảnh chung (chỉ quản trị): phân tích kết
 * quả liệt kê của Backblaze, gom theo loại ảnh, lọc/tìm/sắp xếp/phân trang.
 * Không đọc env, không gọi mạng — phần gọi kho nằm ở server.ts.
 */
import { parsePublicMediaKey, publicMediaUrl, PUBLIC_MEDIA_PREFIXES } from './shared'

export interface PublicMediaItem {
    key: string
    filename: string
    prefix: string
    sizeBytes: number
    lastModified: string | null
    url: string
}

export interface PublicMediaTypeSummary {
    prefix: string
    label: string
    count: number
    sizeBytes: number
}

export const PUBLIC_MEDIA_TYPE_LABELS: Record<string, string> = {
    'course-covers': 'Ảnh bìa khóa học',
    avatars: 'Ảnh đại diện',
    lessons: 'Ảnh bài giảng',
    comments: 'Ảnh bình luận',
}

function decodeXml(value: string): string {
    return value
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/&apos;/g, "'")
        .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
        .replace(/&amp;/g, '&')
}

function tagValue(block: string, tag: string): string | null {
    const match = block.match(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`))
    return match ? decodeXml(match[1].trim()) : null
}

export interface PublicMediaListPage {
    items: PublicMediaItem[]
    isTruncated: boolean
    nextContinuationToken: string | null
}

/** Phân tích một trang kết quả ListObjectsV2 (XML) của kho tương thích S3. */
export function parsePublicMediaListXml(xml: string): PublicMediaListPage {
    const items: PublicMediaItem[] = []
    const blocks = xml.match(/<Contents>[\s\S]*?<\/Contents>/g) ?? []
    for (const block of blocks) {
        const rawKey = tagValue(block, 'Key')
        if (!rawKey) continue
        // Chỉ hiện đúng ảnh công khai hợp lệ; file lạ trong kho bị bỏ qua.
        const key = parsePublicMediaKey(rawKey)
        if (!key) continue
        const size = Number(tagValue(block, 'Size') ?? '0')
        items.push({
            key,
            filename: key.split('/')[1],
            prefix: key.split('/')[0],
            sizeBytes: Number.isFinite(size) && size > 0 ? size : 0,
            lastModified: tagValue(block, 'LastModified'),
            url: publicMediaUrl(key),
        })
    }
    const isTruncated = tagValue(xml, 'IsTruncated') === 'true'
    return {
        items,
        isTruncated,
        nextContinuationToken: isTruncated
            ? tagValue(xml, 'NextContinuationToken')
            : null,
    }
}

/** Tổng số ảnh và dung lượng theo từng loại, đủ cả loại đang trống. */
export function summarizePublicMedia(items: PublicMediaItem[]): PublicMediaTypeSummary[] {
    return PUBLIC_MEDIA_PREFIXES.map(prefix => {
        const ofType = items.filter(item => item.prefix === prefix)
        return {
            prefix,
            label: PUBLIC_MEDIA_TYPE_LABELS[prefix] ?? prefix,
            count: ofType.length,
            sizeBytes: ofType.reduce((sum, item) => sum + item.sizeBytes, 0),
        }
    })
}

export interface PublicMediaQuery {
    /** Thư mục loại ảnh, hoặc rỗng để xem tất cả. */
    prefix?: string
    search?: string
    offset?: number
    limit?: number
}

export interface PublicMediaQueryResult {
    items: PublicMediaItem[]
    total: number
    nextOffset: number | null
}

/** Lọc theo loại, tìm theo tên file, mới nhất trước, cắt một trang. */
export function queryPublicMedia(
    items: PublicMediaItem[],
    query: PublicMediaQuery,
): PublicMediaQueryResult {
    const prefix =
        query.prefix && PUBLIC_MEDIA_PREFIXES.includes(query.prefix)
            ? query.prefix
            : ''
    const search = (query.search ?? '').trim().toLowerCase()
    const filtered = items
        .filter(item => !prefix || item.prefix === prefix)
        .filter(item => !search || item.filename.toLowerCase().includes(search))
        .sort((a, b) => {
            const timeA = a.lastModified ? Date.parse(a.lastModified) : 0
            const timeB = b.lastModified ? Date.parse(b.lastModified) : 0
            if (timeB !== timeA) return timeB - timeA
            return a.key < b.key ? -1 : 1
        })
    const offset = Math.max(0, Math.floor(query.offset ?? 0))
    const limit = Math.min(10000, Math.max(1, Math.floor(query.limit ?? 60)))
    const page = filtered.slice(offset, offset + limit)
    return {
        items: page,
        total: filtered.length,
        nextOffset: offset + limit < filtered.length ? offset + limit : null,
    }
}

/** Chỉ quản trị mới xem được kho ảnh chung. */
export function canViewPublicMedia(role: string | null | undefined): boolean {
    return role === 'ADMIN'
}
