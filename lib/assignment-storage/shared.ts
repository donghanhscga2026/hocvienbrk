/**
 * Cấu hình kho ảnh ngoài cho giảng viên — logic thuần dùng chung client/server.
 *
 * Giai đoạn 1 chỉ Backblaze B2 (giao diện tương thích S3, ký SigV4 như kho
 * của chủ sở hữu). Mỗi giảng viên một kho; bản ghi cấu hình có id riêng
 * (storageId) để sau này thêm kho thứ hai không phải đổi dữ liệu ảnh đã nộp.
 * Quản trị bật tính năng cho từng giảng viên trước, giảng viên mới thấy màn
 * hình cấu hình và tự nối kho của mình.
 */

export interface B2Region {
    id: string
    label: string
}

/** Các vùng Backblaze B2 có giao diện S3; endpoint suy ra từ vùng, không cho nhập tay. */
export const B2_REGIONS: B2Region[] = [
    { id: 'us-west-004', label: 'US West (California) — gần Việt Nam nhất' },
    { id: 'us-west-001', label: 'US West 001' },
    { id: 'us-west-002', label: 'US West 002' },
    { id: 'us-east-005', label: 'US East' },
    { id: 'eu-central-003', label: 'EU Central (Hà Lan)' },
    { id: 'ca-east-006', label: 'Canada East' },
]

export function isB2Region(value: unknown): value is string {
    return typeof value === 'string' && B2_REGIONS.some(region => region.id === value)
}

/** Endpoint luôn suy ra từ vùng trong danh sách — chặn SSRF qua endpoint tự nhập. */
export function endpointForRegion(region: string): string | null {
    if (!isB2Region(region)) return null
    return `https://s3.${region}.backblazeb2.com`
}

/** Tên kho B2: 6–50 ký tự, chữ thường/số/gạch ngang, bắt đầu và kết thúc bằng chữ hoặc số. */
export function isValidBucketName(value: unknown): value is string {
    return (
        typeof value === 'string' &&
        /^[a-z0-9][a-z0-9-]{4,48}[a-z0-9]$/.test(value) &&
        !value.includes('--')
    )
}

export interface StorageInput {
    bucket: string
    region: string
    keyId: string
    applicationKey: string
}

export type ValidateStorageInputResult =
    | { ok: true; input: StorageInput; endpoint: string }
    | { ok: false; message: string }

export function validateStorageInput(raw: unknown): ValidateStorageInputResult {
    if (raw == null || typeof raw !== 'object') {
        return { ok: false, message: 'Thiếu thông tin kết nối kho ảnh.' }
    }
    const { bucket, region, keyId, applicationKey } = raw as Record<string, unknown>
    const bucketName = typeof bucket === 'string' ? bucket.trim().toLowerCase() : ''
    if (!isValidBucketName(bucketName)) {
        return {
            ok: false,
            message: 'Tên kho không hợp lệ: 6–50 ký tự chữ thường, số hoặc gạch ngang.',
        }
    }
    const endpoint = typeof region === 'string' ? endpointForRegion(region.trim()) : null
    if (!endpoint || typeof region !== 'string') {
        return { ok: false, message: 'Vui lòng chọn vùng của kho Backblaze.' }
    }
    const cleanKeyId = typeof keyId === 'string' ? keyId.trim() : ''
    if (!/^[A-Za-z0-9]{10,64}$/.test(cleanKeyId)) {
        return { ok: false, message: 'Key ID không hợp lệ, vui lòng kiểm tra lại.' }
    }
    const cleanApplicationKey = typeof applicationKey === 'string' ? applicationKey.trim() : ''
    if (cleanApplicationKey.length < 10 || cleanApplicationKey.length > 128) {
        return { ok: false, message: 'Application Key không hợp lệ, vui lòng kiểm tra lại.' }
    }
    return {
        ok: true,
        input: {
            bucket: bucketName,
            region: region.trim(),
            keyId: cleanKeyId,
            applicationKey: cleanApplicationKey,
        },
        endpoint,
    }
}

/**
 * Bản ghi cấu hình kho của một giảng viên, lưu trong SystemConfig
 * assignment-storage:teacher:<userId>. Mã khóa chỉ lưu dạng đã mã hóa.
 * imageCount/totalBytes là bộ đếm duy trì khi học viên nộp/gỡ ảnh để hiện
 * dung lượng ước tính và chặn ngắt kết nối khi còn ảnh của học viên.
 */
export interface TeacherStorageRecord {
    enabledByAdmin: boolean
    bucket?: string
    region?: string
    keyIdEncrypted?: string
    applicationKeyEncrypted?: string
    connectedAt?: string
    imageCount: number
    totalBytes: number
}

export function emptyTeacherStorageRecord(): TeacherStorageRecord {
    return { enabledByAdmin: false, imageCount: 0, totalBytes: 0 }
}

export function parseTeacherStorageRecord(value: unknown): TeacherStorageRecord {
    const record = emptyTeacherStorageRecord()
    if (value == null || typeof value !== 'object') return record
    const raw = value as Record<string, unknown>
    record.enabledByAdmin = raw.enabledByAdmin === true
    if (typeof raw.bucket === 'string' && isValidBucketName(raw.bucket)) record.bucket = raw.bucket
    if (typeof raw.region === 'string' && isB2Region(raw.region)) record.region = raw.region
    if (typeof raw.keyIdEncrypted === 'string' && raw.keyIdEncrypted) {
        record.keyIdEncrypted = raw.keyIdEncrypted
    }
    if (typeof raw.applicationKeyEncrypted === 'string' && raw.applicationKeyEncrypted) {
        record.applicationKeyEncrypted = raw.applicationKeyEncrypted
    }
    if (typeof raw.connectedAt === 'string' && raw.connectedAt) record.connectedAt = raw.connectedAt
    if (typeof raw.imageCount === 'number' && Number.isFinite(raw.imageCount)) {
        record.imageCount = Math.max(0, Math.floor(raw.imageCount))
    }
    if (typeof raw.totalBytes === 'number' && Number.isFinite(raw.totalBytes)) {
        record.totalBytes = Math.max(0, Math.floor(raw.totalBytes))
    }
    return record
}

export function isStorageConnected(record: TeacherStorageRecord): boolean {
    return Boolean(
        record.bucket && record.region && record.keyIdEncrypted && record.applicationKeyEncrypted,
    )
}

/** Định danh kho gắn vào từng ảnh đã nộp; kho env của chủ sở hữu là 'env'. */
export function teacherStorageId(teacherId: number): string {
    return `teacher:${teacherId}`
}

export function isValidStorageId(value: unknown): value is string {
    return value === 'env' || (typeof value === 'string' && /^teacher:\d+$/.test(value))
}

/**
 * Ngắt kết nối chỉ khi không còn ảnh học viên trong kho — ngắt lúc còn ảnh
 * sẽ làm ảnh đã nộp không xem lại được. Còn ảnh thì chỉ thay mã khóa,
 * ngắt hẳn phải qua quản trị.
 */
export function canDisconnectStorage(record: TeacherStorageRecord): boolean {
    return record.imageCount <= 0
}

export interface CounterImage {
    sizeBytes?: number
}

function sumBytes(images: CounterImage[]): number {
    return images.reduce((total, image) => {
        const size = image.sizeBytes
        return total + (typeof size === 'number' && Number.isFinite(size) && size > 0 ? size : 0)
    }, 0)
}

/** Cập nhật bộ đếm sau một lần nộp bài: ảnh mới cộng, ảnh gỡ trừ, không âm. */
export function adjustStorageCounters(
    record: TeacherStorageRecord,
    added: CounterImage[],
    removed: CounterImage[],
): TeacherStorageRecord {
    return {
        ...record,
        imageCount: Math.max(0, record.imageCount + added.length - removed.length),
        totalBytes: Math.max(0, record.totalBytes + sumBytes(added) - sumBytes(removed)),
    }
}

/** Che Key ID khi hiện lại: chỉ giữ 4 ký tự đầu và cuối. */
export function maskKeyId(keyId: string): string {
    if (keyId.length <= 8) return '••••••••'
    return `${keyId.slice(0, 4)}••••${keyId.slice(-4)}`
}

export function formatBytes(bytes: number): string {
    if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB'
    if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`
    if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
    return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`
}
