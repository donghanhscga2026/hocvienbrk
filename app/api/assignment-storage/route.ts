import { NextRequest, NextResponse } from 'next/server'
import { auth } from '@/auth'
import { isTeachingRole } from '@/lib/auth/roles'
import {
    decryptStorageSecret,
    encryptStorageSecret,
    readTeacherStorage,
    testB2Connection,
    writeTeacherStorage,
} from '@/lib/assignment-storage/server'
import {
    canDisconnectStorage,
    formatBytes,
    isStorageConnected,
    maskKeyId,
    validateStorageInput,
    type TeacherStorageRecord,
} from '@/lib/assignment-storage/shared'

/**
 * Cấu hình kho ảnh riêng của giảng viên. Chỉ giảng viên đã được quản trị
 * bật tính năng mới thấy và dùng được. Mã khóa gửi lên chỉ để kiểm tra/lưu
 * dạng mã hóa, không bao giờ trả ngược về client.
 */

async function requireTeacher() {
    const session = await auth()
    if (session?.user?.id == null) return null
    const userId = Number(session.user.id)
    if (!Number.isSafeInteger(userId) || userId <= 0) return null
    if (!isTeachingRole(session.user.role) && session.user.role !== 'ADMIN') return null
    return { userId, isAdmin: session.user.role === 'ADMIN' }
}

function publicStatus(record: TeacherStorageRecord) {
    const connected = isStorageConnected(record)
    const keyId = connected ? decryptStorageSecret(record.keyIdEncrypted!) : null
    return {
        enabledByAdmin: record.enabledByAdmin,
        connected,
        bucket: connected ? record.bucket : null,
        region: connected ? record.region : null,
        keyIdMasked: keyId ? maskKeyId(keyId) : null,
        connectedAt: record.connectedAt ?? null,
        imageCount: record.imageCount,
        totalBytes: record.totalBytes,
        totalSizeLabel: formatBytes(record.totalBytes),
        canDisconnect: canDisconnectStorage(record),
    }
}

export async function GET() {
    try {
        const teacher = await requireTeacher()
        if (!teacher) {
            return NextResponse.json({ error: 'Vui lòng đăng nhập bằng tài khoản giảng viên.' }, { status: 401 })
        }
        const record = await readTeacherStorage(teacher.userId)
        return NextResponse.json({ ...publicStatus(record), isAdmin: teacher.isAdmin })
    } catch (error: any) {
        console.error('[ASSIGNMENT-STORAGE] Lỗi đọc cấu hình kho ảnh:', error)
        return NextResponse.json({ error: 'Không đọc được cấu hình kho ảnh.' }, { status: 500 })
    }
}

/** Kiểm tra kết nối với thông tin giảng viên vừa nhập, chưa lưu gì. */
export async function POST(request: NextRequest) {
    try {
        const teacher = await requireTeacher()
        if (!teacher) {
            return NextResponse.json({ error: 'Vui lòng đăng nhập bằng tài khoản giảng viên.' }, { status: 401 })
        }
        const record = await readTeacherStorage(teacher.userId)
        if (!record.enabledByAdmin && !teacher.isAdmin) {
            return NextResponse.json(
                { error: 'Tính năng kho ảnh chưa được quản trị mở cho tài khoản này.' },
                { status: 403 },
            )
        }
        const body = await request.json().catch(() => null)
        const validated = validateStorageInput(body)
        if (!validated.ok) {
            return NextResponse.json({ error: validated.message }, { status: 400 })
        }
        const result = await testB2Connection(validated.input, validated.endpoint)
        return NextResponse.json(result)
    } catch (error: any) {
        console.error('[ASSIGNMENT-STORAGE] Lỗi kiểm tra kết nối kho ảnh:', error)
        return NextResponse.json({ error: 'Không kiểm tra được kết nối, vui lòng thử lại.' }, { status: 500 })
    }
}

/** Lưu kết nối: kiểm tra lại phía máy chủ, xanh hết mới lưu mã khóa đã mã hóa. */
export async function PUT(request: NextRequest) {
    try {
        const teacher = await requireTeacher()
        if (!teacher) {
            return NextResponse.json({ error: 'Vui lòng đăng nhập bằng tài khoản giảng viên.' }, { status: 401 })
        }
        const record = await readTeacherStorage(teacher.userId)
        if (!record.enabledByAdmin && !teacher.isAdmin) {
            return NextResponse.json(
                { error: 'Tính năng kho ảnh chưa được quản trị mở cho tài khoản này.' },
                { status: 403 },
            )
        }
        const body = await request.json().catch(() => null)
        const validated = validateStorageInput(body)
        if (!validated.ok) {
            return NextResponse.json({ error: validated.message }, { status: 400 })
        }
        const result = await testB2Connection(validated.input, validated.endpoint)
        if (!result.ok) {
            return NextResponse.json(
                { error: 'Kết nối chưa đạt, chưa lưu được.', steps: result.steps },
                { status: 400 },
            )
        }
        const next: TeacherStorageRecord = {
            ...record,
            enabledByAdmin: record.enabledByAdmin || teacher.isAdmin,
            bucket: validated.input.bucket,
            region: validated.input.region,
            keyIdEncrypted: encryptStorageSecret(validated.input.keyId),
            applicationKeyEncrypted: encryptStorageSecret(validated.input.applicationKey),
            connectedAt: new Date().toISOString(),
        }
        await writeTeacherStorage(teacher.userId, next)
        return NextResponse.json({ success: true, ...publicStatus(next) })
    } catch (error: any) {
        console.error('[ASSIGNMENT-STORAGE] Lỗi lưu cấu hình kho ảnh:', error)
        return NextResponse.json({ error: 'Không lưu được cấu hình kho ảnh.' }, { status: 500 })
    }
}

/**
 * Ngắt kết nối kho. Còn ảnh học viên trong kho thì chặn — chỉ thay mã khóa
 * được; ngắt hẳn khi còn ảnh phải qua quản trị (admin route).
 */
export async function DELETE() {
    try {
        const teacher = await requireTeacher()
        if (!teacher) {
            return NextResponse.json({ error: 'Vui lòng đăng nhập bằng tài khoản giảng viên.' }, { status: 401 })
        }
        const record = await readTeacherStorage(teacher.userId)
        if (!canDisconnectStorage(record)) {
            return NextResponse.json(
                {
                    error: `Kho đang chứa ${record.imageCount} ảnh học viên đã nộp nên chưa ngắt kết nối được. Bạn vẫn thay mã khóa mới được; cần ngắt hẳn vui lòng liên hệ quản trị.`,
                },
                { status: 409 },
            )
        }
        const next: TeacherStorageRecord = {
            enabledByAdmin: record.enabledByAdmin,
            imageCount: 0,
            totalBytes: 0,
        }
        await writeTeacherStorage(teacher.userId, next)
        return NextResponse.json({ success: true, ...publicStatus(next) })
    } catch (error: any) {
        console.error('[ASSIGNMENT-STORAGE] Lỗi ngắt kết nối kho ảnh:', error)
        return NextResponse.json({ error: 'Không ngắt được kết nối kho ảnh.' }, { status: 500 })
    }
}
