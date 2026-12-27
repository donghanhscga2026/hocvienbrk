import 'server-only'
import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID } from 'node:crypto'
import prisma from '@/lib/prisma'
import type { B2Config } from '@/lib/assignment-images/b2'
import { deleteB2Object, presignB2GetUrl, putB2Object, signB2Request } from '@/lib/assignment-images/b2'
import { isOwnerTeacherEmail, parseOwnerEmails } from '@/lib/assignment-images/shared'
import {
    adjustStorageCounters,
    emptyTeacherStorageRecord,
    endpointForRegion,
    isStorageConnected,
    parseTeacherStorageRecord,
    teacherStorageId,
    type CounterImage,
    type StorageInput,
    type TeacherStorageRecord,
} from './shared'

/**
 * Phía máy chủ của cấu hình kho ảnh giảng viên + phân giải kho cho một khóa:
 * - Khóa của chủ sở hữu trong env ASSIGNMENT_IMAGES_OWNER_EMAIL dùng kho env
 *   B2_* như trước, không thay đổi gì.
 * - Khóa của giảng viên đã được quản trị bật tính năng và đã nối kho riêng
 *   dùng kho của chính giảng viên đó; mã khóa lưu mã hóa AES-256-GCM trong
 *   SystemConfig, không bao giờ trả về client hay ghi log.
 */

export function assignmentImagesOwnerEmails(): string[] {
    return parseOwnerEmails(process.env.ASSIGNMENT_IMAGES_OWNER_EMAIL)
}

/** Cấu hình kho Backblaze B2 của chủ sở hữu; thiếu biến nào thì không có kho env. */
export function assignmentImagesB2Config(): B2Config | null {
    const keyId = process.env.B2_KEY_ID?.trim()
    const applicationKey = process.env.B2_APPLICATION_KEY?.trim()
    const bucket = process.env.B2_BUCKET?.trim()
    const endpoint = process.env.B2_ENDPOINT?.trim()
    const region = process.env.B2_REGION?.trim()
    if (!keyId || !applicationKey || !bucket || !endpoint || !region) return null
    return { keyId, applicationKey, bucket, endpoint, region }
}

/** Khóa học có thuộc chủ sở hữu cấu hình trong env hay không. */
export async function isAssignmentImagesOwnerCourse(courseId: number): Promise<boolean> {
    const ownerEmails = assignmentImagesOwnerEmails()
    if (ownerEmails.length === 0) return false
    const course = await prisma.course.findUnique({
        where: { id: courseId },
        select: { teacher: { select: { email: true } } },
    })
    return isOwnerTeacherEmail(course?.teacher?.email, ownerEmails)
}

export function teacherStorageConfigKey(teacherId: number): string {
    return `assignment-storage:teacher:${teacherId}`
}

export async function readTeacherStorage(teacherId: number): Promise<TeacherStorageRecord> {
    const row = await prisma.systemConfig.findUnique({
        where: { key: teacherStorageConfigKey(teacherId) },
        select: { value: true },
    })
    return parseTeacherStorageRecord(row?.value)
}

export async function writeTeacherStorage(
    teacherId: number,
    record: TeacherStorageRecord,
): Promise<void> {
    const key = teacherStorageConfigKey(teacherId)
    const value = { ...record }
    await prisma.systemConfig.upsert({
        where: { key },
        create: { key, value },
        update: { value },
    })
}

/**
 * Khóa mã hóa mã khóa của giảng viên. Ưu tiên biến riêng
 * ASSIGNMENT_STORAGE_ENCRYPTION_KEY; chưa đặt thì dùng lại khóa mã hóa sẵn
 * có của hệ thống (cùng cách lib/mfa.ts dự phòng) để tính năng chạy ngay
 * không bắt cấu hình thêm. Đổi khóa mã hóa sau này sẽ làm mã khóa đã lưu
 * không giải được — giảng viên chỉ cần dán lại mã khóa.
 */
function storageEncryptionKey(): Buffer {
    const source =
        process.env.ASSIGNMENT_STORAGE_ENCRYPTION_KEY ||
        process.env.MFA_ENCRYPTION_KEY ||
        process.env.AUTH_SECRET ||
        process.env.NEXTAUTH_SECRET
    if (!source) throw new Error('Chưa cấu hình khóa mã hóa cho kho ảnh giảng viên.')
    return createHash('sha256').update(source).digest()
}

export function encryptStorageSecret(secret: string): string {
    const iv = randomBytes(12)
    const cipher = createCipheriv('aes-256-gcm', storageEncryptionKey(), iv)
    const ciphertext = Buffer.concat([cipher.update(secret, 'utf8'), cipher.final()])
    const tag = cipher.getAuthTag()
    return ['v1', iv.toString('base64url'), tag.toString('base64url'), ciphertext.toString('base64url')].join('.')
}

export function decryptStorageSecret(encrypted: string): string | null {
    try {
        const [version, ivPart, tagPart, dataPart] = encrypted.split('.')
        if (version !== 'v1' || !ivPart || !tagPart || !dataPart) return null
        const decipher = createDecipheriv(
            'aes-256-gcm',
            storageEncryptionKey(),
            Buffer.from(ivPart, 'base64url'),
        )
        decipher.setAuthTag(Buffer.from(tagPart, 'base64url'))
        return Buffer.concat([
            decipher.update(Buffer.from(dataPart, 'base64url')),
            decipher.final(),
        ]).toString('utf8')
    } catch {
        return null
    }
}

export interface ResolvedCourseStorage {
    config: B2Config
    source: 'env' | 'teacher'
    storageId: string
    teacherId: number
}

function teacherRecordToConfig(record: TeacherStorageRecord): B2Config | null {
    if (!isStorageConnected(record)) return null
    const endpoint = endpointForRegion(record.region!)
    const keyId = decryptStorageSecret(record.keyIdEncrypted!)
    const applicationKey = decryptStorageSecret(record.applicationKeyEncrypted!)
    if (!endpoint || !keyId || !applicationKey) return null
    return { keyId, applicationKey, bucket: record.bucket!, endpoint, region: record.region! }
}

/**
 * Phân giải kho ảnh cho một khóa theo giảng viên phụ trách.
 * - forView=false (tải ảnh/cài đặt): giảng viên phải đang được quản trị bật
 *   tính năng; quản trị tắt thì học viên không up thêm được.
 * - forView=true (xem/xóa ảnh đã nộp): vẫn phân giải kể cả khi quản trị đã
 *   tắt, để ảnh cũ không bị mồ côi.
 */
export async function resolveCourseStorage(
    courseId: number,
    options: { forView?: boolean } = {},
): Promise<ResolvedCourseStorage | null> {
    const course = await prisma.course.findUnique({
        where: { id: courseId },
        select: { teacherId: true, teacher: { select: { email: true } } },
    })
    if (!course || course.teacherId == null) return null

    if (isOwnerTeacherEmail(course.teacher?.email, assignmentImagesOwnerEmails())) {
        const config = assignmentImagesB2Config()
        if (config) {
            return { config, source: 'env', storageId: 'env', teacherId: course.teacherId }
        }
    }

    const record = await readTeacherStorage(course.teacherId)
    if (!options.forView && !record.enabledByAdmin) return null
    const config = teacherRecordToConfig(record)
    if (!config) return null
    return {
        config,
        source: 'teacher',
        storageId: teacherStorageId(course.teacherId),
        teacherId: course.teacherId,
    }
}

export interface CourseImageStorageStatus {
    /** Thẻ cài đặt up ảnh có hiện trong quản trị khóa hay không. */
    visible: boolean
    /** Kho đã sẵn sàng để học viên up ảnh hay chưa. */
    storageConfigured: boolean
    source: 'env' | 'teacher' | null
}

/**
 * Thẻ cài đặt hiện khi khóa thuộc chủ sở hữu env, hoặc giảng viên đã được
 * quản trị bật tính năng (kể cả chưa nối kho — thẻ nhắc nối kho). Khóa của
 * giảng viên chưa được bật thì không thấy gì, như trước.
 */
export async function courseImageStorageStatus(
    courseId: number,
): Promise<CourseImageStorageStatus> {
    const course = await prisma.course.findUnique({
        where: { id: courseId },
        select: { teacherId: true, teacher: { select: { email: true } } },
    })
    if (!course || course.teacherId == null) {
        return { visible: false, storageConfigured: false, source: null }
    }
    if (isOwnerTeacherEmail(course.teacher?.email, assignmentImagesOwnerEmails())) {
        return {
            visible: true,
            storageConfigured: assignmentImagesB2Config() != null,
            source: 'env',
        }
    }
    const record = await readTeacherStorage(course.teacherId)
    if (!record.enabledByAdmin) {
        return { visible: false, storageConfigured: false, source: null }
    }
    return {
        visible: true,
        storageConfigured: teacherRecordToConfig(record) != null,
        source: 'teacher',
    }
}

/** Cộng/trừ bộ đếm ảnh của giảng viên sau khi học viên nộp/gỡ ảnh. */
export async function adjustTeacherStorageCounters(params: {
    teacherId: number
    added: CounterImage[]
    removed: CounterImage[]
}): Promise<void> {
    if (params.added.length === 0 && params.removed.length === 0) return
    try {
        const record = await readTeacherStorage(params.teacherId)
        if (!isStorageConnected(record)) return
        await writeTeacherStorage(
            params.teacherId,
            adjustStorageCounters(record, params.added, params.removed),
        )
    } catch (error) {
        console.error('[ASSIGNMENT-STORAGE] Không cập nhật được bộ đếm ảnh:', error)
    }
}

export interface StorageConnectionStep {
    id: 'reach' | 'private' | 'write' | 'read'
    label: string
    ok: boolean
    message: string
}

/**
 * Kiểm tra kết nối kho của giảng viên: liên lạc được và đúng mã khóa, kho
 * để riêng tư (không liệt kê được khi chưa ký), ghi được file thử, đọc lại
 * được; file thử bị xóa ngay sau khi kiểm tra.
 */
export async function testB2Connection(
    input: StorageInput,
    endpoint: string,
): Promise<{ ok: boolean; steps: StorageConnectionStep[] }> {
    const config: B2Config = { ...input, endpoint }
    const steps: StorageConnectionStep[] = []
    const emptyHash = createHash('sha256').update('').digest('hex')

    // 1. Liên lạc + đúng mã khóa: liệt kê tối đa 1 file bằng yêu cầu đã ký.
    try {
        const signed = signB2Request({
            config,
            method: 'GET',
            key: '',
            query: { 'list-type': '2', 'max-keys': '1' },
            payloadHash: emptyHash,
        })
        const response = await fetch(signed.url, { method: 'GET', headers: signed.headers })
        if (!response.ok) {
            steps.push({
                id: 'reach',
                label: 'Liên lạc được với kho',
                ok: false,
                message:
                    response.status === 403
                        ? 'Mã khóa không đúng hoặc chưa được cấp quyền vào kho này.'
                        : response.status === 404
                          ? 'Không thấy kho này ở vùng đã chọn.'
                          : `Kho trả về mã ${response.status}.`,
            })
            return { ok: false, steps }
        }
        steps.push({ id: 'reach', label: 'Liên lạc được với kho', ok: true, message: 'Đã kết nối.' })
    } catch {
        steps.push({
            id: 'reach',
            label: 'Liên lạc được với kho',
            ok: false,
            message: 'Không liên lạc được với Backblaze, vui lòng thử lại.',
        })
        return { ok: false, steps }
    }

    // 2. Kho phải riêng tư: liệt kê không ký mà đọc được là kho công khai.
    try {
        const response = await fetch(
            `${endpoint}/${config.bucket}?list-type=2&max-keys=1`,
            { method: 'GET' },
        )
        if (response.ok) {
            steps.push({
                id: 'private',
                label: 'Kho để riêng tư',
                ok: false,
                message: 'Kho đang công khai. Hãy đổi kho về chế độ riêng tư (Private) rồi kiểm tra lại.',
            })
            return { ok: false, steps }
        }
        steps.push({ id: 'private', label: 'Kho để riêng tư', ok: true, message: 'Kho đang riêng tư.' })
    } catch {
        steps.push({
            id: 'private',
            label: 'Kho để riêng tư',
            ok: false,
            message: 'Không kiểm tra được chế độ riêng tư của kho.',
        })
        return { ok: false, steps }
    }

    // 3+4. Ghi file thử rồi đọc lại qua link đã ký, cuối cùng xóa file thử.
    const testKey = `assignments/.connection-test/${randomUUID()}.txt`
    try {
        await putB2Object({
            config,
            key: testKey,
            body: Buffer.from('kiem-tra-ket-noi-kho-anh'),
            contentType: 'text/plain',
        })
        steps.push({ id: 'write', label: 'Ghi được vào kho', ok: true, message: 'Đã ghi file thử.' })
    } catch {
        steps.push({
            id: 'write',
            label: 'Ghi được vào kho',
            ok: false,
            message: 'Mã khóa chưa có quyền ghi. Hãy tạo mã khóa quyền Read and Write cho đúng kho này.',
        })
        return { ok: false, steps }
    }
    try {
        const url = presignB2GetUrl({ config, key: testKey, expiresSeconds: 300 })
        const response = await fetch(url)
        if (!response.ok) throw new Error(String(response.status))
        steps.push({ id: 'read', label: 'Đọc lại được', ok: true, message: 'Đã đọc lại file thử.' })
    } catch {
        steps.push({
            id: 'read',
            label: 'Đọc lại được',
            ok: false,
            message: 'Ghi được nhưng không đọc lại được, mã khóa cần quyền Read and Write.',
        })
        return { ok: false, steps }
    } finally {
        await deleteB2Object({ config, key: testKey }).catch(() => undefined)
    }

    return { ok: true, steps }
}

export { emptyTeacherStorageRecord }
