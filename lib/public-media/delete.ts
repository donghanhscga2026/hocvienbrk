/**
 * Logic thuần cho xóa ảnh trong kho chung (chỉ quản trị): kiểm tra danh
 * sách khóa gửi lên và quyết định xóa/chặn dựa trên kết quả quét nơi
 * đang dùng. Không đọc env, không gọi mạng — phần quét dữ liệu và xóa
 * file thật nằm ở phía máy chủ.
 */
import { parsePublicMediaKey } from './shared'

/** Trần một lượt xóa, khớp trần quét nơi đang dùng theo đợt. */
export const PUBLIC_MEDIA_DELETE_MAX = 20

export interface PublicMediaDeleteKeys {
    /** Khóa hợp lệ, đã bỏ trùng, giữ thứ tự gửi lên. */
    keys: string[]
    /** Giá trị bị loại vì không phải khóa ảnh công khai hợp lệ. */
    invalid: string[]
    /** True khi danh sách vượt trần một lượt xóa. */
    tooMany: boolean
}

/**
 * Lọc danh sách khóa từ trình duyệt: chỉ khóa thuộc 4 thư mục công khai
 * và tên file ảnh hợp lệ mới qua được; khóa lạ, đường dẫn lồng, ".."
 * đều bị loại và báo lại, không bao giờ chạm tới kho.
 */
export function parsePublicMediaDeleteKeys(input: unknown): PublicMediaDeleteKeys {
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
        keys: keys.slice(0, PUBLIC_MEDIA_DELETE_MAX),
        invalid,
        tooMany: keys.length > PUBLIC_MEDIA_DELETE_MAX,
    }
}

export interface PublicMediaUsageLike {
    references: unknown[]
    unchecked: string[]
}

export type PublicMediaDeleteDecision =
    | { action: 'delete' }
    | { action: 'blocked-used' }
    | { action: 'blocked-unchecked' }

/**
 * Quyết định xóa một ảnh sau khi quét nơi đang dùng:
 * - còn nơi nào dùng ảnh thì chặn, không xóa;
 * - quét chưa đủ (nguồn lỗi hoặc hết giờ) thì chặn, không xóa mù;
 * - quét đủ và không nơi nào dùng mới cho xóa.
 */
export function decidePublicMediaDelete(
    usage: PublicMediaUsageLike,
): PublicMediaDeleteDecision {
    if (usage.references.length > 0) return { action: 'blocked-used' }
    if (usage.unchecked.length > 0) return { action: 'blocked-unchecked' }
    return { action: 'delete' }
}
