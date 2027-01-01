/**
 * Logic thuần cho nhãn đang dùng trong kho ảnh chung (chỉ quản trị):
 * lọc danh sách khóa cần quét và phân loại kết quả quét nơi đang dùng.
 * Không đọc env, không gọi mạng — phần quét dữ liệu nằm ở phía máy chủ.
 */
import { parsePublicMediaKey } from './shared'

/** Trần một lượt quét nhãn, khớp một trang danh sách ảnh đang hiện. */
export const PUBLIC_MEDIA_USAGE_MAX = 60

/** Trần một đợt quét dữ liệu, khớp trần của mediaUsageBatch. */
export const PUBLIC_MEDIA_USAGE_BATCH = 20

export interface PublicMediaUsageKeys {
    keys: string[]
    invalid: string[]
    tooMany: boolean
}

/** Chỉ khóa thuộc 4 thư mục công khai mới được quét, bỏ trùng, giữ thứ tự. */
export function parsePublicMediaUsageKeys(input: unknown): PublicMediaUsageKeys {
    const raw = Array.isArray(input) ? input : []
    const keys: string[] = []
    const invalid: string[] = []
    for (const value of raw) {
        const text = typeof value === 'string' ? value : String(value ?? '')
        const key = parsePublicMediaKey(text)
        if (!key) {
            if (text && !invalid.includes(text)) invalid.push(text)
            continue
        }
        if (!keys.includes(key)) keys.push(key)
    }
    return {
        keys: keys.slice(0, PUBLIC_MEDIA_USAGE_MAX),
        invalid,
        tooMany: keys.length > PUBLIC_MEDIA_USAGE_MAX,
    }
}

export type PublicMediaUsageStatus = 'used' | 'unused' | 'unknown'

export interface PublicMediaUsageLike {
    references: unknown[]
    unchecked: string[]
}

/**
 * Phân loại một ảnh sau khi quét:
 * - còn nơi dùng thì "đang dùng", kể cả khi quét chưa đủ mọi nguồn;
 * - quét chưa đủ mà chưa thấy nơi dùng thì "chưa kiểm tra được",
 *   không bao giờ gắn nhãn chưa dùng khi quét còn thiếu;
 * - quét đủ và không nơi nào dùng mới là "chưa thấy dùng".
 */
export function classifyPublicMediaUsage(
    usage: PublicMediaUsageLike,
): PublicMediaUsageStatus {
    if (usage.references.length > 0) return 'used'
    if (usage.unchecked.length > 0) return 'unknown'
    return 'unused'
}

/** Chia danh sách khóa thành từng đợt quét nhỏ, giữ thứ tự. */
export function chunkPublicMediaUsageKeys(
    keys: string[],
    size: number = PUBLIC_MEDIA_USAGE_BATCH,
): string[][] {
    const step = Math.max(1, Math.floor(size))
    const chunks: string[][] = []
    for (let index = 0; index < keys.length; index += step) {
        chunks.push(keys.slice(index, index + step))
    }
    return chunks
}
