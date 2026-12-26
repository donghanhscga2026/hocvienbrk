import 'server-only'
import { headers } from 'next/headers'
import prisma from '@/lib/prisma'
import { requestHostname } from '@/lib/website/domain-shared'
import type { B2Config } from './b2'
import { deleteB2Object } from './b2'
import {
    isAssignmentImageHost,
    isOwnerTeacherEmail,
    parseOwnerEmails,
    parseStoredMode,
    resolveEffectiveMode,
    type AssignmentImageMode,
} from './shared'

/**
 * Phần phía máy chủ của tính năng up ảnh nộp bài: đọc cấu hình môi trường,
 * kiểm tra chủ sở hữu/tên miền và đọc/ghi cài đặt bật tắt trong SystemConfig
 * (không cần thêm bảng hay cột dữ liệu).
 */

export function assignmentImagesOwnerEmails(): string[] {
    return parseOwnerEmails(process.env.ASSIGNMENT_IMAGES_OWNER_EMAIL)
}

/** Cấu hình kho Backblaze B2; thiếu bất kỳ biến nào thì tính năng tắt hẳn. */
export function assignmentImagesB2Config(): B2Config | null {
    const keyId = process.env.B2_KEY_ID?.trim()
    const applicationKey = process.env.B2_APPLICATION_KEY?.trim()
    const bucket = process.env.B2_BUCKET?.trim()
    const endpoint = process.env.B2_ENDPOINT?.trim()
    const region = process.env.B2_REGION?.trim()
    if (!keyId || !applicationKey || !bucket || !endpoint || !region) return null
    return { keyId, applicationKey, bucket, endpoint, region }
}

export function assignmentImagesStorageConfigured(): boolean {
    return assignmentImagesB2Config() != null
}

export async function currentHostname(): Promise<string> {
    return requestHostname((await headers()).get('host') || '')
}

export async function isOnAssignmentImageHost(): Promise<boolean> {
    return isAssignmentImageHost(await currentHostname())
}

/** Khóa học có thuộc chủ sở hữu được bật tính năng hay không. */
export async function isAssignmentImagesOwnerCourse(courseId: number): Promise<boolean> {
    const ownerEmails = assignmentImagesOwnerEmails()
    if (ownerEmails.length === 0) return false
    const course = await prisma.course.findUnique({
        where: { id: courseId },
        select: { teacher: { select: { email: true } } },
    })
    return isOwnerTeacherEmail(course?.teacher?.email, ownerEmails)
}

export function courseModeConfigKey(courseId: number): string {
    return `assignment-images:course:${courseId}`
}

export function lessonModeConfigKey(lessonId: string): string {
    return `assignment-images:lesson:${lessonId}`
}

export async function readCourseImageMode(
    courseId: number,
): Promise<AssignmentImageMode | null> {
    const row = await prisma.systemConfig.findUnique({
        where: { key: courseModeConfigKey(courseId) },
        select: { value: true },
    })
    return parseStoredMode(row?.value)
}

export async function readLessonImageMode(
    lessonId: string,
): Promise<AssignmentImageMode | null> {
    const row = await prisma.systemConfig.findUnique({
        where: { key: lessonModeConfigKey(lessonId) },
        select: { value: true },
    })
    return parseStoredMode(row?.value)
}

/** Mode hiệu lực của một bài học, chưa xét chủ sở hữu/tên miền/kho lưu trữ. */
export async function effectiveImageMode(params: {
    courseId: number
    lessonId: string
}): Promise<AssignmentImageMode> {
    const [courseMode, lessonMode] = await Promise.all([
        readCourseImageMode(params.courseId),
        readLessonImageMode(params.lessonId),
    ])
    return resolveEffectiveMode(courseMode, lessonMode)
}

/**
 * Tính năng có đang mở cho học viên ở yêu cầu hiện tại hay không: đúng khóa
 * của chủ sở hữu, đúng tên miền giautoandien và kho lưu trữ đã cấu hình.
 * Thiếu một điều kiện thì coi như tắt — kể cả yêu cầu bắt buộc nộp ảnh cũng
 * không chặn học viên ở nơi tính năng không hiện.
 */
export async function assignmentImagesActiveForStudent(courseId: number): Promise<boolean> {
    if (!assignmentImagesStorageConfigured()) return false
    if (!(await isOnAssignmentImageHost())) return false
    return isAssignmentImagesOwnerCourse(courseId)
}

/**
 * Mode hiệu lực của mọi bài trong khóa để trang học biết bài nào hiện mục
 * up ảnh. Trả về rỗng khi tính năng không mở cho học viên ở yêu cầu này.
 */
export async function studentImageModesForCourse(params: {
    courseId: number
    lessonIds: string[]
}): Promise<Record<string, AssignmentImageMode>> {
    if (!(await assignmentImagesActiveForStudent(params.courseId))) return {}
    const keys = [
        courseModeConfigKey(params.courseId),
        ...params.lessonIds.map(lessonModeConfigKey),
    ]
    const rows = await prisma.systemConfig.findMany({
        where: { key: { in: keys } },
        select: { key: true, value: true },
    })
    const byKey = new Map(rows.map(row => [row.key, parseStoredMode(row.value)]))
    const courseMode = byKey.get(courseModeConfigKey(params.courseId)) ?? null
    const modes: Record<string, AssignmentImageMode> = {}
    for (const lessonId of params.lessonIds) {
        const mode = resolveEffectiveMode(
            courseMode,
            byKey.get(lessonModeConfigKey(lessonId)) ?? null,
        )
        if (mode !== 'off') modes[lessonId] = mode
    }
    return modes
}

/** Xóa thật các file ảnh khỏi kho; lỗi từng file chỉ ghi log, không chặn nộp bài. */
export async function deleteAssignmentImageObjects(keys: string[]): Promise<void> {
    if (keys.length === 0) return
    const config = assignmentImagesB2Config()
    if (!config) return
    await Promise.all(
        keys.map(async key => {
            try {
                await deleteB2Object({ config, key })
            } catch (error) {
                console.error(`[ASSIGNMENT-IMAGES] Không xóa được ${key}:`, error)
            }
        }),
    )
}
