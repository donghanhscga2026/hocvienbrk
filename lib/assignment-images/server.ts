import 'server-only'
import { headers } from 'next/headers'
import prisma from '@/lib/prisma'
import { requestHostname } from '@/lib/website/domain-shared'
import { deleteB2Object } from './b2'
import {
    assignmentImagesB2Config,
    resolveCourseStorage,
} from '@/lib/assignment-storage/server'
import {
    isAssignmentImageHost,
    parseStoredMode,
    resolveEffectiveMode,
    type AssignmentImageMode,
} from './shared'

/**
 * Phần phía máy chủ của tính năng up ảnh nộp bài: kiểm tra tên miền và
 * đọc/ghi cài đặt bật tắt trong SystemConfig (không cần thêm bảng hay cột
 * dữ liệu). Kho chứa ảnh phân giải theo giảng viên phụ trách khóa: khóa của
 * chủ sở hữu env dùng kho B2_* như trước, khóa của giảng viên đã được quản
 * trị bật tính năng dùng kho riêng của giảng viên (lib/assignment-storage).
 */

export {
    assignmentImagesB2Config,
    assignmentImagesOwnerEmails,
    isAssignmentImagesOwnerCourse,
} from '@/lib/assignment-storage/server'

export function assignmentImagesStorageConfigured(): boolean {
    return assignmentImagesB2Config() != null
}

export async function currentHostname(): Promise<string> {
    return requestHostname((await headers()).get('host') || '')
}

export async function isOnAssignmentImageHost(): Promise<boolean> {
    return isAssignmentImageHost(await currentHostname())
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
 * Tính năng có đang mở cho học viên ở yêu cầu hiện tại hay không: đúng tên
 * miền giautoandien và khóa có kho ảnh sẵn sàng (kho env của chủ sở hữu
 * hoặc kho riêng của giảng viên đã được quản trị bật tính năng). Thiếu một
 * điều kiện thì coi như tắt — kể cả yêu cầu bắt buộc nộp ảnh cũng không
 * chặn học viên ở nơi tính năng không hiện.
 */
export async function assignmentImagesActiveForStudent(courseId: number): Promise<boolean> {
    if (!(await isOnAssignmentImageHost())) return false
    return (await resolveCourseStorage(courseId)) != null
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

/**
 * Xóa thật các file ảnh khỏi kho của khóa; lỗi từng file chỉ ghi log, không
 * chặn nộp bài. Phân giải kho theo chế độ xem để quản trị tắt tính năng
 * vẫn xóa được ảnh học viên đã gỡ.
 */
export async function deleteAssignmentImageObjects(
    keys: string[],
    courseId?: number,
): Promise<void> {
    if (keys.length === 0) return
    const resolved = courseId != null
        ? await resolveCourseStorage(courseId, { forView: true })
        : null
    const config = resolved?.config ?? assignmentImagesB2Config()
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
