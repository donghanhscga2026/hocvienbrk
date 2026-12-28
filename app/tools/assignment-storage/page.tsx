'use client'

import { useCallback, useEffect, useState } from 'react'
import { CheckCircle2, HardDrive, Loader2, XCircle } from 'lucide-react'
import ManagementWorkspace from '@/components/layout/ManagementWorkspace'
import { B2_REGIONS } from '@/lib/assignment-storage/shared'

/**
 * Màn hình cấu hình kho ảnh riêng của giảng viên (Backblaze B2). Chỉ hiện
 * khi quản trị đã bật tính năng cho tài khoản. Mã khóa dán vào chỉ gửi lên
 * máy chủ để kiểm tra và lưu dạng mã hóa, không hiện lại sau khi lưu.
 */

interface TeacherStatus {
    enabledByAdmin: boolean
    connected: boolean
    bucket: string | null
    region: string | null
    keyIdMasked: string | null
    connectedAt: string | null
    imageCount: number
    totalSizeLabel: string
    canDisconnect: boolean
    isAdmin: boolean
}

interface ConnectionStep {
    id: string
    label: string
    ok: boolean
    message: string
}

interface AdminTeacher {
    id: number
    name: string | null
    email: string | null
    role: string
    envOwner: boolean
    enabledByAdmin: boolean
    timelineEnabled: boolean
    connected: boolean
    bucket: string | null
    region: string | null
    imageCount: number
    totalSizeLabel: string
}

const fieldClass = 'mt-1.5 min-h-11 w-full rounded-xl border border-brk-outline bg-white px-3 py-2 text-sm'

export default function AssignmentStoragePage() {
    const [status, setStatus] = useState<TeacherStatus | null>(null)
    const [loading, setLoading] = useState(true)
    const [form, setForm] = useState({ bucket: '', region: 'us-west-004', keyId: '', applicationKey: '' })
    const [steps, setSteps] = useState<ConnectionStep[] | null>(null)
    const [testedOk, setTestedOk] = useState(false)
    const [busy, setBusy] = useState('')
    const [message, setMessage] = useState('')
    const [error, setError] = useState('')
    const [adminTeachers, setAdminTeachers] = useState<AdminTeacher[] | null>(null)
    const [adminQuery, setAdminQuery] = useState('')
    const [adminFilter, setAdminFilter] = useState<'all' | 'enabled' | 'disabled' | 'connected'>('all')
    const [selectedIds, setSelectedIds] = useState<number[]>([])

    const loadStatus = useCallback(async () => {
        try {
            const response = await fetch('/api/assignment-storage')
            const data = await response.json().catch(() => null)
            if (!response.ok) throw new Error(data?.error || 'Không đọc được cấu hình kho ảnh.')
            setStatus(data)
            if (data.bucket) {
                setForm(prev => ({ ...prev, bucket: data.bucket, region: data.region || prev.region }))
            }
            if (data.isAdmin) {
                const adminResponse = await fetch('/api/assignment-storage/admin')
                const adminData = await adminResponse.json().catch(() => null)
                if (adminResponse.ok) setAdminTeachers(adminData.teachers)
            }
        } catch (loadError: any) {
            setError(loadError.message)
        } finally {
            setLoading(false)
        }
    }, [])

    useEffect(() => { loadStatus() }, [loadStatus])

    const updateForm = (patch: Partial<typeof form>) => {
        setForm(prev => ({ ...prev, ...patch }))
        setTestedOk(false)
        setSteps(null)
    }

    async function testConnection() {
        setBusy('test')
        setError('')
        setMessage('')
        try {
            const response = await fetch('/api/assignment-storage', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(form),
            })
            const data = await response.json().catch(() => null)
            if (!response.ok) throw new Error(data?.error || 'Không kiểm tra được kết nối.')
            setSteps(data.steps)
            setTestedOk(!!data.ok)
            if (data.ok) setMessage('Kết nối đạt cả 4 kiểm tra. Bấm lưu để hoàn tất.')
        } catch (testError: any) {
            setError(testError.message)
        } finally {
            setBusy('')
        }
    }

    async function saveConnection() {
        setBusy('save')
        setError('')
        setMessage('')
        try {
            const response = await fetch('/api/assignment-storage', {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(form),
            })
            const data = await response.json().catch(() => null)
            if (!response.ok) {
                if (data?.steps) setSteps(data.steps)
                throw new Error(data?.error || 'Không lưu được cấu hình kho ảnh.')
            }
            setForm(prev => ({ ...prev, keyId: '', applicationKey: '' }))
            setTestedOk(false)
            setSteps(null)
            setMessage('Đã lưu kết nối kho ảnh. Vào tab Bài giảng của khóa để bật mục up ảnh.')
            await loadStatus()
        } catch (saveError: any) {
            setError(saveError.message)
        } finally {
            setBusy('')
        }
    }

    async function disconnect() {
        if (!window.confirm('Ngắt kết nối kho ảnh? Học viên sẽ không up thêm ảnh được cho tới khi nối lại.')) return
        setBusy('disconnect')
        setError('')
        setMessage('')
        try {
            const response = await fetch('/api/assignment-storage', { method: 'DELETE' })
            const data = await response.json().catch(() => null)
            if (!response.ok) throw new Error(data?.error || 'Không ngắt được kết nối.')
            setMessage('Đã ngắt kết nối kho ảnh.')
            await loadStatus()
        } catch (disconnectError: any) {
            setError(disconnectError.message)
        } finally {
            setBusy('')
        }
    }

    async function toggleTeacher(teacher: AdminTeacher) {
        setBusy(`teacher-${teacher.id}`)
        setError('')
        try {
            const response = await fetch('/api/assignment-storage/admin', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ teacherId: teacher.id, enabled: !teacher.enabledByAdmin }),
            })
            const data = await response.json().catch(() => null)
            if (!response.ok) throw new Error(data?.error || 'Không cập nhật được.')
            setAdminTeachers(prev => prev?.map(item =>
                item.id === teacher.id ? { ...item, enabledByAdmin: !teacher.enabledByAdmin } : item,
            ) ?? prev)
        } catch (toggleError: any) {
            setError(toggleError.message)
        } finally {
            setBusy('')
        }
    }

    async function toggleTimeline(teacher: AdminTeacher) {
        setBusy(`teacher-${teacher.id}`)
        setError('')
        try {
            const response = await fetch('/api/assignment-storage/admin', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    teacherId: teacher.id,
                    action: 'timeline',
                    enabled: !teacher.timelineEnabled,
                }),
            })
            const data = await response.json().catch(() => null)
            if (!response.ok) throw new Error(data?.error || 'Không cập nhật được.')
            setAdminTeachers(prev => prev?.map(item =>
                item.id === teacher.id ? { ...item, timelineEnabled: !teacher.timelineEnabled } : item,
            ) ?? prev)
        } catch (toggleError: any) {
            setError(toggleError.message)
        } finally {
            setBusy('')
        }
    }

    type BulkFeature = 'storage' | 'timeline' | 'both'
    const bulkFeatureLabel: Record<BulkFeature, string> = {
        storage: 'kho ảnh',
        timeline: 'lịch buổi học',
        both: 'cả hai tính năng',
    }

    async function bulkToggle(feature: BulkFeature, enabled: boolean) {
        if (selectedIds.length === 0) return
        if (!enabled && !window.confirm(
            `Tắt ${bulkFeatureLabel[feature]} cho ${selectedIds.length} tài khoản đã chọn? `
            + 'Học viên sẽ không up thêm ảnh được và tự tạo bài sẽ dừng ở các khóa liên quan; '
            + 'cấu hình kho đã nối, bài đã tạo và nội dung đã soạn vẫn giữ nguyên.',
        )) return
        setBusy('bulk')
        setError('')
        setMessage('')
        try {
            const response = await fetch('/api/assignment-storage/admin', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ action: 'bulk', teacherIds: selectedIds, feature, enabled }),
            })
            const data = await response.json().catch(() => null)
            if (!response.ok) throw new Error(data?.error || 'Không cập nhật được.')
            const selected = new Set(selectedIds)
            setAdminTeachers(prev => prev?.map(item => {
                if (item.envOwner || !selected.has(item.id)) return item
                return {
                    ...item,
                    enabledByAdmin: feature === 'timeline' ? item.enabledByAdmin : enabled,
                    timelineEnabled: feature === 'storage' ? item.timelineEnabled : enabled,
                }
            }) ?? prev)
            const changedParts = [
                feature !== 'timeline' ? `kho ảnh thay đổi ${data.changedStorage} người` : '',
                feature !== 'storage' ? `lịch buổi học thay đổi ${data.changedTimeline} người` : '',
            ].filter(Boolean).join(', ')
            setMessage(
                `Đã ${enabled ? 'bật' : 'tắt'} ${bulkFeatureLabel[feature]} cho nhóm ${data.total} tài khoản đã chọn `
                + `(${changedParts}). Giảng viên mới vào sau vẫn cần bật riêng từng người.`,
            )
            setSelectedIds([])
        } catch (bulkError: any) {
            setError(bulkError.message)
        } finally {
            setBusy('')
        }
    }

    async function adminDisconnect(teacher: AdminTeacher) {
        if (!window.confirm(`Ngắt hẳn kết nối kho của ${teacher.name || teacher.email}? Ảnh học viên đã nộp trong kho này sẽ không xem lại được nữa.`)) return
        setBusy(`teacher-${teacher.id}`)
        setError('')
        try {
            const response = await fetch('/api/assignment-storage/admin', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ teacherId: teacher.id, action: 'disconnect' }),
            })
            const data = await response.json().catch(() => null)
            if (!response.ok) throw new Error(data?.error || 'Không ngắt được kết nối.')
            await loadStatus()
        } catch (disconnectError: any) {
            setError(disconnectError.message)
        } finally {
            setBusy('')
        }
    }

    const adminCounts = {
        total: adminTeachers?.length ?? 0,
        enabled: adminTeachers?.filter(teacher => teacher.enabledByAdmin || teacher.envOwner).length ?? 0,
        disabled: adminTeachers?.filter(teacher => !teacher.enabledByAdmin && !teacher.envOwner).length ?? 0,
        connected: adminTeachers?.filter(teacher => teacher.connected || teacher.envOwner).length ?? 0,
    }
    const normalizeSearch = (value: string) => value.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd')
    const adminNeedle = normalizeSearch(adminQuery.trim())
    const visibleAdminTeachers = (adminTeachers ?? []).filter(teacher => {
        if (adminFilter === 'enabled' && !teacher.enabledByAdmin && !teacher.envOwner) return false
        if (adminFilter === 'disabled' && (teacher.enabledByAdmin || teacher.envOwner)) return false
        if (adminFilter === 'connected' && !teacher.connected && !teacher.envOwner) return false
        if (!adminNeedle) return true
        return normalizeSearch(`${teacher.name || ''} ${teacher.email || ''}`).includes(adminNeedle)
    })
    const selectableVisible = visibleAdminTeachers.filter(teacher => !teacher.envOwner)
    const selectedVisibleCount = selectableVisible.filter(teacher => selectedIds.includes(teacher.id)).length
    const allVisibleSelected = selectableVisible.length > 0 && selectedVisibleCount === selectableVisible.length
    const toggleSelect = (teacherId: number) => setSelectedIds(prev =>
        prev.includes(teacherId) ? prev.filter(id => id !== teacherId) : [...prev, teacherId])
    const toggleSelectVisible = () => setSelectedIds(prev => {
        const visibleIds = selectableVisible.map(teacher => teacher.id)
        return allVisibleSelected
            ? prev.filter(id => !visibleIds.includes(id))
            : [...new Set([...prev, ...visibleIds])]
    })
    const adminFilterChips: Array<{ id: typeof adminFilter, label: string, count: number }> = [
        { id: 'all', label: 'Tất cả', count: adminCounts.total },
        { id: 'enabled', label: 'Đã bật', count: adminCounts.enabled },
        { id: 'disabled', label: 'Chưa bật', count: adminCounts.disabled },
        { id: 'connected', label: 'Đã nối kho', count: adminCounts.connected },
    ]

    return (
        <ManagementWorkspace active="courses">
            <div className="mx-auto max-w-3xl space-y-5">
                <div>
                    <h1 className="flex items-center gap-2 text-2xl font-bold">
                        <HardDrive className="h-6 w-6 text-indigo-500" /> Kho ảnh nộp bài của bạn
                    </h1>
                    <p className="mt-1 text-sm text-brk-muted">
                        Ảnh học viên nộp vào khóa của bạn sẽ lưu trong kho Backblaze B2 riêng của bạn.
                        Mỗi giảng viên một kho, chi phí và dung lượng là của bạn.
                    </p>
                </div>

                {error && <p role="alert" className="rounded-xl bg-red-50 p-4 text-sm text-red-800">{error}</p>}
                {message && <p role="status" className="rounded-xl bg-green-50 p-4 text-sm text-green-800">{message}</p>}

                {loading ? (
                    <p className="flex items-center gap-2 text-sm text-brk-muted">
                        <Loader2 className="h-4 w-4 animate-spin" /> Đang đọc cấu hình…
                    </p>
                ) : status && !status.enabledByAdmin && !status.isAdmin ? (
                    <section className="rounded-2xl border border-brk-outline bg-white p-5 text-sm leading-6">
                        Tính năng kho ảnh chưa được quản trị mở cho tài khoản của bạn.
                        Khi được mở, bạn sẽ tự nối kho Backblaze riêng tại đây rồi bật mục up ảnh trong khóa của mình.
                    </section>
                ) : status && (
                    <>
                        {status.connected && (
                            <section className="rounded-2xl border border-green-200 bg-green-50 p-5 text-sm leading-6">
                                <p className="flex items-center gap-2 font-bold text-green-800">
                                    <CheckCircle2 className="h-5 w-5" /> Đã kết nối kho {status.bucket}
                                </p>
                                <p className="mt-1 text-green-900">
                                    Vùng {status.region} · Key ID {status.keyIdMasked} · Đang chứa {status.imageCount} ảnh
                                    học viên đã nộp, khoảng {status.totalSizeLabel}.
                                </p>
                                <p className="mt-1 text-xs text-green-800">
                                    Dung lượng là ước tính theo ảnh đã nộp qua hệ thống. Muốn đổi mã khóa,
                                    dán mã mới ở form dưới rồi kiểm tra và lưu lại.
                                </p>
                                <button
                                    type="button"
                                    onClick={disconnect}
                                    disabled={busy !== '' || !status.canDisconnect}
                                    className="mt-3 min-h-10 rounded-xl border border-red-200 bg-white px-4 text-sm font-semibold text-red-600 disabled:opacity-50"
                                >
                                    Ngắt kết nối
                                </button>
                                {!status.canDisconnect && (
                                    <p className="mt-2 text-xs text-green-800">
                                        Kho còn ảnh học viên đã nộp nên chưa ngắt được, để ảnh không bị mất.
                                        Cần ngắt hẳn vui lòng liên hệ quản trị.
                                    </p>
                                )}
                            </section>
                        )}

                        <section className="rounded-2xl border border-brk-outline bg-white p-5">
                            <h2 className="text-base font-bold">Chuẩn bị kho trên Backblaze (4 bước)</h2>
                            <ol className="mt-2 list-decimal space-y-1.5 pl-5 text-sm leading-6 text-gray-700">
                                <li>Tạo tài khoản Backblaze B2 của riêng bạn.</li>
                                <li>Tạo một kho (bucket) mới, để chế độ <b>Private</b> (riêng tư), tắt Object Lock.</li>
                                <li>Trong phần Lifecycle của kho, chọn giữ chỉ phiên bản cuối của file (Keep only the last version).</li>
                                <li>Tạo Application Key giới hạn đúng kho đó, quyền <b>Read and Write</b>, rồi dán Key ID và Application Key vào form dưới.</li>
                            </ol>
                            <p className="mt-2 text-xs leading-5 text-brk-muted">
                                Mã khóa được mã hóa khi lưu trên hệ thống và không hiện lại sau khi lưu.
                                Đừng dùng mã khóa chính của tài khoản, chỉ dùng mã khóa giới hạn một kho.
                            </p>
                        </section>

                        <section className="rounded-2xl border border-brk-outline bg-white p-5">
                            <h2 className="text-base font-bold">{status.connected ? 'Thay mã khóa / nối kho khác' : 'Thông tin kết nối'}</h2>
                            <div className="mt-3 grid gap-4 sm:grid-cols-2">
                                <label className="block text-sm font-semibold">
                                    Tên kho (bucket)
                                    <input
                                        className={fieldClass}
                                        value={form.bucket}
                                        onChange={event => updateForm({ bucket: event.target.value })}
                                        placeholder="vd: anh-nop-bai-cua-toi"
                                        autoComplete="off"
                                    />
                                </label>
                                <label className="block text-sm font-semibold">
                                    Vùng của kho
                                    <select
                                        className={fieldClass}
                                        value={form.region}
                                        onChange={event => updateForm({ region: event.target.value })}
                                    >
                                        {B2_REGIONS.map(region => (
                                            <option key={region.id} value={region.id}>{region.label} ({region.id})</option>
                                        ))}
                                    </select>
                                </label>
                                <label className="block text-sm font-semibold">
                                    Key ID
                                    <input
                                        className={fieldClass}
                                        value={form.keyId}
                                        onChange={event => updateForm({ keyId: event.target.value })}
                                        autoComplete="off"
                                    />
                                </label>
                                <label className="block text-sm font-semibold">
                                    Application Key
                                    <input
                                        type="password"
                                        className={fieldClass}
                                        value={form.applicationKey}
                                        onChange={event => updateForm({ applicationKey: event.target.value })}
                                        autoComplete="new-password"
                                    />
                                </label>
                            </div>

                            {steps && (
                                <ul className="mt-4 space-y-2 text-sm">
                                    {steps.map(step => (
                                        <li key={step.id} className="flex items-start gap-2">
                                            {step.ok
                                                ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-green-600" />
                                                : <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-500" />}
                                            <span><b>{step.label}:</b> {step.message}</span>
                                        </li>
                                    ))}
                                </ul>
                            )}

                            <div className="mt-4 flex flex-wrap gap-3">
                                <button
                                    type="button"
                                    onClick={testConnection}
                                    disabled={busy !== ''}
                                    className="min-h-11 rounded-xl border border-indigo-200 bg-indigo-50 px-5 text-sm font-semibold text-indigo-700 disabled:opacity-50"
                                >
                                    {busy === 'test' ? 'Đang kiểm tra…' : 'Kiểm tra kết nối'}
                                </button>
                                <button
                                    type="button"
                                    onClick={saveConnection}
                                    disabled={busy !== '' || !testedOk}
                                    className="min-h-11 rounded-xl bg-brk-primary px-5 text-sm font-semibold text-white disabled:opacity-50"
                                >
                                    {busy === 'save' ? 'Đang lưu…' : 'Lưu kết nối'}
                                </button>
                            </div>
                            {!testedOk && (
                                <p className="mt-2 text-xs text-brk-muted">
                                    Nút lưu chỉ mở khi kiểm tra kết nối đạt cả 4 mục.
                                </p>
                            )}
                        </section>
                    </>
                )}

                {status?.isAdmin && adminTeachers && (
                    <section className="rounded-2xl border border-brk-outline bg-white p-5">
                        <h2 className="text-base font-bold">Quản trị: mở tính năng cho giảng viên</h2>
                        <p className="mt-1 text-xs leading-5 text-brk-muted">
                            Mỗi người có hai công tắc: kho ảnh nộp bài và lịch buổi học (khung lịch, tự tạo
                            bài, bài tập mặc định, soạn trước trong tab Bài giảng của khóa người đó). Bật kho
                            ảnh cho ai thì người đó mới nối kho riêng được; tắt kho ảnh thì học viên không up
                            thêm được, ảnh đã nộp vẫn xem được. Tắt lịch buổi học thì tự tạo bài dừng và khung
                            lịch ẩn đi, bài đã tạo và nội dung đã soạn giữ nguyên.
                        </p>
                        <p className="mt-2 text-xs font-semibold text-brk-muted">
                            Tổng {adminCounts.total} tài khoản · Đã bật kho ảnh {adminCounts.enabled} · Chưa bật {adminCounts.disabled} · Đã nối kho {adminCounts.connected}
                        </p>
                        <p className="mt-2 text-xs text-brk-muted">
                            Tick chọn nhiều người rồi bật/tắt một lượt cho cả nhóm bằng thanh thao tác hiện ra.
                        </p>
                        <input
                            type="search"
                            value={adminQuery}
                            onChange={event => setAdminQuery(event.target.value)}
                            placeholder="Tìm theo tên hoặc email…"
                            aria-label="Tìm giảng viên theo tên hoặc email"
                            className="mt-3 min-h-11 w-full rounded-xl border border-brk-outline bg-white px-3 py-2 text-sm"
                        />
                        <div className="mt-2 flex flex-wrap gap-1.5">
                            {adminFilterChips.map(chip => (
                                <button
                                    key={chip.id}
                                    type="button"
                                    onClick={() => setAdminFilter(chip.id)}
                                    aria-pressed={adminFilter === chip.id}
                                    className={`min-h-9 rounded-full px-3 text-xs font-semibold ${adminFilter === chip.id ? 'bg-brk-primary text-white' : 'bg-gray-100 text-gray-600'}`}
                                >
                                    {chip.label} ({chip.count})
                                </button>
                            ))}
                        </div>
                        {selectedIds.length > 0 && (
                            <div className="mt-3 flex flex-wrap items-center gap-1.5 rounded-xl bg-indigo-50 p-2.5">
                                <span className="text-xs font-bold text-indigo-800">
                                    Đã chọn {selectedIds.length} người:
                                </span>
                                {([
                                    ['timeline', true, 'Bật lịch buổi học'],
                                    ['timeline', false, 'Tắt lịch buổi học'],
                                    ['storage', true, 'Bật kho ảnh'],
                                    ['storage', false, 'Tắt kho ảnh'],
                                    ['both', true, 'Bật cả hai'],
                                    ['both', false, 'Tắt cả hai'],
                                ] as Array<['storage' | 'timeline' | 'both', boolean, string]>).map(([feature, enabled, label]) => (
                                    <button
                                        key={label}
                                        type="button"
                                        onClick={() => bulkToggle(feature, enabled)}
                                        disabled={busy !== ''}
                                        className={`min-h-9 rounded-full px-3 text-xs font-bold disabled:opacity-50 ${
                                            enabled
                                                ? 'bg-green-600 text-white'
                                                : 'border border-red-200 bg-white text-red-600'
                                        }`}
                                    >
                                        {busy === 'bulk' ? 'Đang xử lý…' : label}
                                    </button>
                                ))}
                                <button
                                    type="button"
                                    onClick={() => setSelectedIds([])}
                                    disabled={busy !== ''}
                                    className="min-h-9 rounded-full bg-white px-3 text-xs font-semibold text-gray-600 disabled:opacity-50"
                                >
                                    Bỏ chọn
                                </button>
                            </div>
                        )}
                        <label className="mt-2 flex min-h-9 cursor-pointer items-center gap-2 text-xs font-semibold text-gray-600">
                            <input
                                type="checkbox"
                                checked={allVisibleSelected}
                                ref={element => {
                                    if (element) element.indeterminate = selectedVisibleCount > 0 && !allVisibleSelected
                                }}
                                onChange={toggleSelectVisible}
                                disabled={selectableVisible.length === 0}
                                className="h-4 w-4 shrink-0 accent-indigo-600"
                            />
                            Chọn tất cả đang hiển thị ({selectableVisible.length} người)
                            {selectedIds.length > 0 && (
                                <span className="font-normal text-brk-muted">
                                    · đang chọn {selectedIds.length}
                                </span>
                            )}
                        </label>
                        <ul className="mt-1 max-h-[420px] divide-y divide-gray-100 overflow-y-auto pr-1">
                            {visibleAdminTeachers.map(teacher => (
                                <li key={teacher.id} className="flex items-center justify-between gap-2 py-2 text-sm">
                                    <input
                                        type="checkbox"
                                        checked={selectedIds.includes(teacher.id)}
                                        onChange={() => toggleSelect(teacher.id)}
                                        disabled={teacher.envOwner}
                                        aria-label={`Chọn ${teacher.name || teacher.email} để bật/tắt hàng loạt`}
                                        title={teacher.envOwner ? 'Tài khoản đã cấu hình sẵn, không cần chọn' : undefined}
                                        className="h-4 w-4 shrink-0 accent-indigo-600 disabled:opacity-30"
                                    />
                                    <div className="min-w-0 flex-1">
                                        <p className="truncate font-semibold">
                                            {teacher.name || teacher.email}
                                            <span className="ml-2 rounded-full bg-gray-100 px-2 py-0.5 text-[11px] font-semibold text-gray-500">
                                                {teacher.role === 'ADMIN' ? 'Quản trị' : 'Giảng viên'}
                                            </span>
                                        </p>
                                        <p className="truncate text-xs text-brk-muted">
                                            {teacher.email} · {teacher.envOwner
                                                ? 'Đã cấu hình sẵn kho hệ thống'
                                                : teacher.connected
                                                    ? `Đã nối kho ${teacher.bucket} (${teacher.region}), ${teacher.imageCount} ảnh, khoảng ${teacher.totalSizeLabel}`
                                                    : 'Chưa nối kho'}
                                        </p>
                                    </div>
                                    <div className="flex flex-wrap items-center justify-end gap-1.5">
                                        {teacher.envOwner ? (
                                            <span className="min-h-9 rounded-full bg-teal-50 px-3.5 py-2 text-xs font-bold text-teal-700">
                                                Đã cấu hình sẵn cả hai tính năng
                                            </span>
                                        ) : (<>
                                        {teacher.connected && (
                                            <button
                                                type="button"
                                                onClick={() => adminDisconnect(teacher)}
                                                disabled={busy !== ''}
                                                className="min-h-9 rounded-full border border-red-200 px-3 text-xs font-semibold text-red-600 disabled:opacity-50"
                                            >
                                                Ngắt hẳn
                                            </button>
                                        )}
                                        <button
                                            type="button"
                                            role="switch"
                                            aria-checked={teacher.enabledByAdmin}
                                            aria-label={`Kho ảnh của ${teacher.name || teacher.email}`}
                                            onClick={() => toggleTeacher(teacher)}
                                            disabled={busy !== ''}
                                            className={`min-h-9 rounded-full px-3 text-xs font-bold disabled:opacity-50 ${
                                                teacher.enabledByAdmin
                                                    ? 'bg-green-600 text-white'
                                                    : 'bg-gray-100 text-gray-500'
                                            }`}
                                        >
                                            Kho ảnh: {teacher.enabledByAdmin ? 'bật' : 'tắt'}
                                        </button>
                                        <button
                                            type="button"
                                            role="switch"
                                            aria-checked={teacher.timelineEnabled}
                                            aria-label={`Lịch buổi học của ${teacher.name || teacher.email}`}
                                            onClick={() => toggleTimeline(teacher)}
                                            disabled={busy !== ''}
                                            className={`min-h-9 rounded-full px-3 text-xs font-bold disabled:opacity-50 ${
                                                teacher.timelineEnabled
                                                    ? 'bg-green-600 text-white'
                                                    : 'bg-gray-100 text-gray-500'
                                            }`}
                                        >
                                            Lịch buổi học: {teacher.timelineEnabled ? 'bật' : 'tắt'}
                                        </button>
                                        </>)}
                                    </div>
                                </li>
                            ))}
                        </ul>
                        {adminTeachers.length === 0 && (
                            <p className="mt-3 text-sm text-brk-muted">Chưa có tài khoản giảng viên nào.</p>
                        )}
                        {adminTeachers.length > 0 && visibleAdminTeachers.length === 0 && (
                            <p className="mt-3 text-sm text-brk-muted">Không có tài khoản nào khớp tìm kiếm hoặc bộ lọc này.</p>
                        )}
                    </section>
                )}
            </div>
        </ManagementWorkspace>
    )
}
