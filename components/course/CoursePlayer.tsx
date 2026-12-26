'use client'

import { useState, useCallback, useEffect, useRef, useMemo } from 'react'
import { useRouter } from 'next/navigation'
import NotificationBell from '@/components/notifications/NotificationBell'
import dynamic from 'next/dynamic'
import {
    ArrowLeft, ListVideo, FileText, X, ClipboardCheck,
    Loader2, CheckCircle2, PlayCircle, Lock, CalendarDays, RefreshCw, ArrowUpDown
} from "lucide-react"
import { cn } from "@/lib/utils"
import { useAttentionCycle } from "@/hooks/useAttentionCycle"
import { AttentionHighlight } from "@/components/ui/attention-highlight"
import { useAttentionHighlightSettings } from "@/app/contexts/AttentionHighlightContext"

import { useDomainBrand } from '@/components/website/DomainShell'
import LessonSidebar from "./LessonSidebar"
import VideoPlayer, { VideoPlayerHandle } from "./VideoPlayer"
import SegmentPanel, { SegmentPanelItem } from "./SegmentPanel"
import AssignmentForm from "./AssignmentForm"
import ChatSection from "./ChatSection"
import CrmRequestButton from "@/components/crm/CrmRequestButton"
import LessonContentBox from "./LessonContentBox"
// [OPTIMIZE] StartDateModal kéo theo react-day-picker + CSS riêng, nhưng chỉ
// hiện với học viên CHƯA chọn ngày bắt đầu học (thiểu số) — dynamic-import để
// không tải thư viện này cho mọi học viên vào trang học.
const StartDateModal = dynamic(() => import("./StartDateModal"), { ssr: false })
import {
    confirmStartDateAction,
    submitAssignmentAction,
    updateLastLessonAction,
    getGieoHatSummaryAction
} from "@/app/actions/course-actions"
import GieoHatPanel from "./GieoHatPanel"
import type { GieoHatSummary } from "@/lib/course/gieo-hat"
import { hasUserCommentedOnLesson } from "@/app/actions/comment-actions"
import { updateLessonAction } from "@/app/actions/admin-actions"

interface CoursePlayerProps {
    course: any
    enrollment: any
    session: any
}

type MobileTab = 'list' | 'content' | 'record'

export default function CoursePlayer({ course, enrollment: initialEnrollment, session }: CoursePlayerProps) {
    const router = useRouter()
    const website = useDomainBrand()
    const [enrollment, setEnrollment] = useState(initialEnrollment)
    const isSubmittingRef = useRef(false)
    const [isMounted, setIsMounted] = useState(false)

    // Lọc progress chỉ lấy các bài học không bị reset
    const filteredLessonProgress = enrollment.lessonProgress.filter((p: any) => p.status !== 'RESET')

    const [currentLessonId, setCurrentLessonId] = useState<string>(course.lessons[0]?.id)
    const [videoPercent, setVideoPercent] = useState(0)
    // [FIX] Mặc định mở tab "Danh sách" trước — học viên thấy toàn bộ lộ
    // trình ngay khi vào trang, thay vì nhảy thẳng vào "Nội dung" của bài học
    // gần nhất. Chọn 1 bài trong danh sách vẫn tự chuyển sang tab "Nội dung"
    // như cũ (xem handleLessonSelect).
    const [mobileTab, setMobileTab] = useState<MobileTab>('list')
    const [progressMap, setProgressMap] = useState<Record<string, any>>(() =>
        filteredLessonProgress.reduce((acc: any, p: any) => {
            acc[p.lessonId] = p
            return acc
        }, {})
    )
    const [showContentModal, setShowContentModal] = useState(false)
    const [statusMsg, setStatusMsg] = useState<{ text: string; type: 'loading' | 'success' | 'error' } | null>(null)
    const assignmentFormRef = useRef<(() => Promise<void>) | undefined>(undefined)
    const videoPlayerRef = useRef<VideoPlayerHandle>(null)
    const prevMobileTabRef = useRef(mobileTab)
    const [showCommentReminder, setShowCommentReminder] = useState(false)
    const [showDailyChallengeReminder, setShowDailyChallengeReminder] = useState(false)
    // Gieo hạt cam kết (GĐ1): panel đối chiếu + huy hiệu số tiền trên header
    const [showGieoHat, setShowGieoHat] = useState(false)
    const [gieoHatSummary, setGieoHatSummary] = useState<GieoHatSummary | null>(null)
    const [gieoHatLoading, setGieoHatLoading] = useState(false)
    const gieoHatVisible = !!course.gieoHatEnabled && enrollment.status === 'ACTIVE'
    // GĐ2: đang có đợt đã duyệt chưa trả thì huy hiệu hiện số cuối của đợt
    // đó (số tiền học viên thật sự phải chuyển), còn lại hiện số máy tính kỳ này.
    const gieoHatBadgeAmount =
        gieoHatSummary?.activeSettlement?.status === 'APPROVED'
            ? (gieoHatSummary.activeSettlement.finalAmount ?? gieoHatSummary.computedAmount)
            : (gieoHatSummary?.computedAmount ?? 0)
    const loadGieoHat = useCallback(async () => {
        if (!course.gieoHatEnabled) return
        setGieoHatLoading(true)
        try {
            const res = await getGieoHatSummaryAction(enrollment.id)
            if (res.success) setGieoHatSummary(res.summary)
        } catch { /* panel tự hiện trạng thái không tải được */ }
        setGieoHatLoading(false)
    }, [course.gieoHatEnabled, enrollment.id])
    useEffect(() => {
        if (gieoHatVisible) loadGieoHat()
        // Chỉ nạp 1 lần lúc vào trang để hiện huy hiệu; mở panel sẽ nạp lại.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [gieoHatVisible])
    const [pendingLessonId, setPendingLessonId] = useState<string | null>(null)
    const [videoHidden, setVideoHidden] = useState(false)
    // [HOVER-HIDE] Desktop: hover vào khung bình luận sẽ tạm thu gọn video (không unmount)
    // để nhường chỗ cho khung chat, rời chuột ra thì video hiện lại. Chỉ ảnh hưởng hiển
    // thị (CSS), không đụng tới trạng thái mount của VideoPlayer — nút Ẩn/Hiện vẫn hoạt
    // động độc lập như cũ (unmount thật khi bấm).
    const [chatHovered, setChatHovered] = useState(false)

    // [HYDRATION FIX] Đảm bảo component đã mount trên client mới thực hiện các tính toán logic và render giao diện chính
    useEffect(() => {
        setIsMounted(true)

        const requestedLesson = new URLSearchParams(window.location.search).get('lesson')
        if (requestedLesson && course.lessons.some((lesson: { id: string }) => lesson.id === requestedLesson)) {
            setCurrentLessonId(requestedLesson)
            setMobileTab('content')
            return
        }
        // Chỉ tìm bài học cũ khi đã ở client
        if (enrollment.lastLessonId) {
            setCurrentLessonId(enrollment.lastLessonId)
        } else {
            const incomplete = filteredLessonProgress
                .filter((p: any) => p.status !== 'COMPLETED')
                .sort((a: any, b: any) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime())
            if (incomplete[0]?.lessonId) {
                setCurrentLessonId(incomplete[0].lessonId)
            }
        }
    }, [])

    const notify = useCallback((text: string, type: 'loading' | 'success' | 'error' = 'success', duration = 3000) => {
        setStatusMsg({ text, type })
        if (type !== 'loading') {
            setTimeout(() => setStatusMsg(null), duration)
        }
    }, [])

    const [isMobile, setIsMobile] = useState(false)
    useEffect(() => {
        const mq = window.matchMedia('(max-width: 767px)')
        setIsMobile(mq.matches)
        const handler = (e: MediaQueryListEvent) => setIsMobile(e.matches)
        mq.addEventListener('change', handler)
        return () => mq.removeEventListener('change', handler)
    }, [])

    useEffect(() => {
        const handleTabChange = async () => {
            const prevTab = prevMobileTabRef.current
            const currentTab = mobileTab
            if (currentTab !== prevTab) {
                if (prevTab === 'record' && currentTab === 'content' && assignmentFormRef.current && !isSubmittingRef.current) {
                    await assignmentFormRef.current().catch(() => { })
                }
            }
            prevMobileTabRef.current = mobileTab
        }
        handleTabChange()
    }, [mobileTab])

    const handleLessonSelect = useCallback(async (lessonId: string, skipCommentCheck = false) => {
        if (isSubmittingRef.current) return

        const currentLessonData = course.lessons.find((l: any) => l.id === currentLessonId)

        // isDailyChallenge check — mandatory assignment before switching (đồng bộ, không cần chờ mạng)
        if (course.type !== 'LIB' && course.type !== 'SYS' && currentLessonData?.isDailyChallenge && currentLessonId && currentLessonId !== lessonId) {
            const currentProg = progressMap[currentLessonId]
            if (!currentProg || currentProg.status !== 'COMPLETED') {
                setPendingLessonId(lessonId)
                setShowDailyChallengeReminder(true)
                return
            }
        }

        const needsCommentCheck = course.type !== 'LIB' && !skipCommentCheck && !!currentLessonId && currentLessonId !== lessonId

        // [PERF] Lưu draft bài tập + kiểm tra bình luận là 2 việc độc lập — chạy
        // song song thay vì tuần tự để UI không phải đợi tổng thời gian của cả 2.
        const [, hasComment] = await Promise.all([
            assignmentFormRef.current ? assignmentFormRef.current().catch(() => { }) : Promise.resolve(),
            needsCommentCheck ? hasUserCommentedOnLesson(currentLessonId!) : Promise.resolve(true)
        ])

        if (needsCommentCheck && !hasComment) {
            setPendingLessonId(lessonId)
            setShowCommentReminder(true)
            return
        }

        setCurrentLessonId(lessonId)
        setVideoPercent(0)
        setMobileTab('content')
        setShowContentModal(false)
        updateLastLessonAction(enrollment.id, lessonId).catch(() => { })
    }, [course, currentLessonId, progressMap, enrollment.id])

    const handleVideoProgress = useCallback((maxTime: number, duration: number) => {
        if (!currentLessonId || duration === 0) return
        const pct = Math.min(100, Math.round((maxTime / duration) * 100))
        setVideoPercent(pct)
    }, [currentLessonId])

    // ── Thư viện bài giảng thông minh (GĐ1): đoạn trong video đang phát ──
    // Bài không có đoạn PUBLISHED thì segments rỗng → panel không render,
    // giao diện và hành vi giữ nguyên như trước.
    const [lessonSegments, setLessonSegments] = useState<SegmentPanelItem[]>([])
    const [segmentProgressMap, setSegmentProgressMap] = useState<Record<string, { watchedSec: number; completed: boolean }>>({})
    const [currentVideoIndex, setCurrentVideoIndex] = useState(0)
    const [activeSegmentId, setActiveSegmentId] = useState<string | null>(null)
    const segmentMaxRef = useRef<Record<string, number>>({})

    useEffect(() => {
        let cancelled = false
        setLessonSegments([])
        setSegmentProgressMap({})
        setActiveSegmentId(null)
        setCurrentVideoIndex(0)
        segmentMaxRef.current = {}
        if (!currentLessonId) return
        fetch(`/api/courses/${course.id}/lessons/${currentLessonId}/segments`)
            .then(res => (res.ok ? res.json() : null))
            .then(data => {
                if (cancelled || !data?.success) return
                setLessonSegments(data.segments || [])
                const map: Record<string, { watchedSec: number; completed: boolean }> = {}
                for (const p of data.segmentProgress || []) {
                    map[p.segmentId] = { watchedSec: p.watchedSec, completed: p.completed }
                }
                setSegmentProgressMap(map)
            })
            .catch(() => { })
        return () => { cancelled = true }
    }, [course.id, currentLessonId])

    const visibleSegments = useMemo(
        () => lessonSegments.filter(s => s.videoIndex === currentVideoIndex && s.status === 'PUBLISHED'),
        [lessonSegments, currentVideoIndex]
    )
    const visibleSegmentsRef = useRef<SegmentPanelItem[]>([])
    visibleSegmentsRef.current = visibleSegments

    // [Tối ưu Vercel 11/12/2026] Bỏ hẳn gửi tiến độ đoạn video lên máy chủ
    // theo lệnh ní Cương: trước đây gửi tối đa 15s/lần/đoạn (240 lượt/giờ/
    // người xem). Tiến độ đoạn chỉ còn hiển thị cục bộ trong phiên xem;
    // điểm/hoàn thành bài vẫn tính từ vị trí phát trực tiếp lúc bấm
    // "Ghi nhận kết quả" (getLiveProgress) nên không bị ảnh hưởng.
    const handlePlaybackTick = useCallback((videoIndex: number, currentTime: number) => {
        const segs = visibleSegmentsRef.current
        if (segs.length === 0) return
        // Đoạn đang phát = đoạn cuối cùng có startSec ≤ vị trí hiện tại của đúng video này
        let active: SegmentPanelItem | null = null
        for (const seg of segs) {
            if (seg.videoIndex === videoIndex && currentTime >= seg.startSec) active = seg
        }
        if (!active) return
        setActiveSegmentId(prev => (prev === active!.id ? prev : active!.id))

        // Tiến độ trong đoạn: vị trí xa nhất đã chạm tới bên trong đoạn
        const covered = Math.min(currentTime, active.endSec) - active.startSec
        if (covered <= 0) return
        const prevMax = segmentMaxRef.current[active.id] || 0
        if (covered <= prevMax) return
        segmentMaxRef.current[active.id] = covered

        const length = Math.max(1, active.endSec - active.startSec)
        const alreadyCompleted = segmentProgressMap[active.id]?.completed
        if (!alreadyCompleted && covered >= length * 0.8) {
            setSegmentProgressMap(prev => ({ ...prev, [active!.id]: { watchedSec: covered, completed: true } }))
        }
    }, [segmentProgressMap])

    const handleSeekSegment = useCallback((segment: SegmentPanelItem) => {
        setActiveSegmentId(segment.id)
        videoPlayerRef.current?.seekToSegment(segment.videoIndex, segment.startSec)
    }, [])

    const handleSubmitAssignment = useCallback(async (data: any, isUpdate: boolean = false) => {
        if (isSubmittingRef.current) return

        isSubmittingRef.current = true
        notify(isUpdate ? 'Đang cập nhật bài học...' : 'Đang chấm điểm...', 'loading')

        try {
            const currentProg = progressMap[currentLessonId!]
            const currentLessonData = course.lessons.find((l: any) => l.id === currentLessonId)

            // Đọc vị trí phát video NGAY LÚC bấm "Ghi nhận kết quả" — điểm video
            // được tính trực tiếp từ đây, không cần lưu tiến độ liên tục nữa.
            const liveProgress = videoPlayerRef.current?.getLiveProgress()

            const result = await submitAssignmentAction({
                enrollmentId: enrollment.id,
                lessonId: currentLessonId!,
                reflection: data.reflection,
                links: data.links,
                supports: data.supports,
                isUpdate,
                lessonOrder: currentLessonData?.order,
                currentMaxTime: liveProgress?.maxTime,
                currentDuration: liveProgress?.duration,
                images: data.images,
            })

            if (!(result as any)?.success) {
                notify((result as any)?.message || 'Lỗi xử lý dữ liệu!', 'error')
                return result as any
            }

            const res = result as any
            notify(res.totalScore >= 5 ? `✅ Hoàn thành! Điểm: ${res.totalScore}/10` : `📊 Đã ghi nhận: ${res.totalScore}/10đ`, 'success')

            const updatedProgress = {
                ...(progressMap[currentLessonId!] || {}),
                assignment: {
                    reflection: data.reflection,
                    links: data.links,
                    supports: data.supports,
                    // Ảnh minh chứng máy chủ đã lưu — giữ để form hiện đúng
                    // khi cập nhật tiếp mà chưa tải lại trang.
                    ...(res.images ? { images: res.images } : {}),
                },
                status: res.totalScore >= 5 ? 'COMPLETED' : 'IN_PROGRESS',
                totalScore: res.totalScore,
                // [FIX] Đồng bộ luôn breakdown điểm mới nhất — thiếu dòng này khiến
                // AssignmentForm đọc existingScores.timing CŨ (lần nộp trước) khi
                // "Cập nhật" nhiều lần liên tiếp mà chưa tải lại trang.
                scores: res.scores ?? progressMap[currentLessonId!]?.scores
            }
            setProgressMap(prev => ({ ...prev, [currentLessonId!]: updatedProgress }))

            if (res.totalScore >= 5 && !isUpdate) {
                const currentIndex = course.lessons.findIndex((l: any) => l.id === currentLessonId)
                if (currentIndex < course.lessons.length - 1) {
                    setTimeout(() => handleLessonSelect(course.lessons[currentIndex + 1].id, true), 2000)
                }
            }
            return res
        } catch (error: any) {
            console.error("[SUBMIT-ERROR]", error)
            notify('Lỗi kết nối máy chủ!', 'error')
        } finally {
            isSubmittingRef.current = false
            setStatusMsg(null)
        }
    }, [progressMap, course, currentLessonId, enrollment.id, enrollment.startedAt, notify, handleLessonSelect])

    const currentLesson = course.lessons.find((l: any) => l.id === currentLessonId)
    const currentProgress = progressMap[currentLessonId]

    // [EDIT] ADMIN hoặc TEACHER của chính khóa học này được sửa nội dung bài
    // học ngay tại giao diện học — kiểm tra lại y hệt phía server trong
    // updateLessonAction (course.teacherId === userId), đây chỉ là gate hiển thị UI.
    const currentUserId = session?.user?.id ? parseInt(session.user.id) : null
    const canEditLessonContent = session?.user?.role === 'ADMIN' || (currentUserId != null && course.teacherId === currentUserId)

    const handleSaveLessonContent = useCallback(async (content: string, imageUrl: string | null) => {
        if (!currentLessonId) return { success: false, message: 'Không tìm thấy bài học' }
        const result = await updateLessonAction(currentLessonId, { content, imageUrl })
        if (result.success) {
            router.refresh()
            return { success: true }
        }
        return { success: false, message: result.error || 'Lưu thất bại' }
    }, [currentLessonId, router])

    const initialPercent = !currentLesson?.videoUrl ? 100 : (
        currentProgress?.duration ? (currentProgress.maxTime / currentProgress.duration) * 100 : 0
    )

    // [PERF] Memo hóa để LessonSidebar (React.memo) không render lại mỗi khi
    // component cha đổi state không liên quan (ví dụ videoPercent mỗi ~5s).
    const startedAt = useMemo(() => enrollment.startedAt ? new Date(enrollment.startedAt) : null, [enrollment.startedAt])
    const isAuditor = enrollment.studyMode === 'AUDITOR'

    const handleResetStartDate = useCallback(async (d: Date) => {
        await confirmStartDateAction(course.id, d)
        window.location.reload()
    }, [course.id])

    const handleDraftSaved = useCallback((draftData: any) => {
        setProgressMap(prev => ({
            ...prev,
            [currentLessonId!]: { ...prev[currentLessonId!], assignment: { ...prev[currentLessonId!]?.assignment, ...draftData } }
        }))
    }, [currentLessonId])

    const assignmentInitialData = useMemo(() => ({ ...currentProgress, enrollmentId: enrollment.id }), [currentProgress, enrollment.id])

    // Chu trình lóe sáng + tooltip tự động (giống MainHeader) cho nút Thoát ra
    // và 3 tab dưới cùng trên mobile — chỉ nhấp nháy các tab CHƯA được chọn.
    // Nội dung tooltip + tốc độ/thời gian đọc từ AttentionHighlightContext (DB,
    // chỉnh trong /tools/settings/attention-tooltip).
    const { config: attnConfig, getItem: getAttnItem } = useAttentionHighlightSettings()
    const backAttn = getAttnItem('courseplayer.back', 'Về trang khóa học')
    const listTabAttn = getAttnItem('courseplayer.tab.list', 'Danh sách toàn bộ bài học')
    const contentTabAttn = getAttnItem('courseplayer.tab.content', 'Xem video & tương tác')
    const recordTabAttn = getAttnItem('courseplayer.tab.record', 'Nộp bài & xem điểm')

    const cycleOptions = { idleDelayMs: attnConfig.idleDelayMs, cycleIntervalMs: attnConfig.cycleIntervalMs }
    const { getStatus: getBackAttention } = useAttentionCycle([
        { id: 'back', tooltip: backAttn.tooltip, visible: backAttn.enabled }
    ], cycleOptions)
    const { getStatus: getMobileTabAttention } = useAttentionCycle([
        { id: 'list', tooltip: listTabAttn.tooltip, visible: mobileTab !== 'list' && listTabAttn.enabled },
        { id: 'content', tooltip: contentTabAttn.tooltip, visible: mobileTab !== 'content' && contentTabAttn.enabled },
        { id: 'record', tooltip: recordTabAttn.tooltip, visible: mobileTab !== 'record' && course.type !== 'LIB' && recordTabAttn.enabled },
    ], cycleOptions)

    // [HYDRATION SAFEGUARD] Trả về giao diện trống tối giản trên server.
    // [FIX] Dùng cả h-dvh (thắng h-screen nhờ thứ tự utility của Tailwind) để
    // khớp chiều cao thật với layout chính thức bên dưới (page.tsx cũng dùng
    // h-screen h-dvh) — trước đây khung loading dùng riêng h-screen (100vh
    // tĩnh) nên trên mobile (Safari/Chrome ẩn/hiện thanh địa chỉ) xảy ra lệch
    // chiều cao ngay lúc chuyển từ khung loading sang layout thật, gây cảm
    // giác trang "nhảy" và bị cuộn dở khi vừa tải xong.
    if (!isMounted) {
        return <div className="h-full w-full bg-black website:bg-brk-background flex items-center justify-center text-zinc-700 font-mono text-xs">Đang tải ứng dụng...</div>
    }

    return (
        <div className="flex flex-col h-full bg-black website:bg-brk-background text-zinc-300 website:text-brk-on-surface">
            {/* Header */}
            {/* [FIX] z-[60] (thay vì z-50 trước đây) — cao hơn mọi overlay NỘI DUNG
                trong trang (danh sách học phần, ô soạn thảo mở rộng, các modal nhỏ...
                đều đang z-50), để tooltip lóe sáng của nút trên header/nav không còn
                bị các overlay đó đè lên. Vẫn thấp hơn các modal xác nhận thật sự
                (z-[100] trở lên) — những modal đó vẫn cần che cả header khi hiện. */}
            <header className={`h-14 shrink-0 border-b border-zinc-800 website:border-brk-outline flex items-center justify-between gap-1 px-2 sm:gap-3 sm:px-4 bg-zinc-900 website:bg-brk-surface z-[60] ${website ? 'relative' : 'fixed top-[env(safe-area-inset-top)] left-0 right-0'}`}>
                <AttentionHighlight {...getBackAttention('back')} tooltipPosition="bottom" className="shrink-0">
                    <button
                        onClick={() => router.replace(`/khoa-hoc/${encodeURIComponent(course.id_khoa)}`)}
                        aria-label="Về khóa học"
                        className="shrink-0 flex items-center gap-1.5 pl-2.5 pr-3.5 h-10 rounded-full bg-white/10 hover:bg-white/20 active:scale-95 text-white website:text-brk-on-surface transition-all"
                    >
                        <ArrowLeft className="w-5 h-5" strokeWidth={2.75} />
                        <span className="hidden text-xs font-black tracking-wide sm:inline">Về khóa học</span>
                    </button>
                </AttentionHighlight>

                {statusMsg && (
                    <div className={`absolute left-1/2 -translate-x-1/2 top-16 px-4 py-1.5 rounded-full text-xs font-bold shadow-lg flex items-center gap-2 transition-all duration-300 z-[100] ${statusMsg.type === 'loading' ? 'bg-brk-accent text-brk-on-surface' :
                        statusMsg.type === 'success' ? 'bg-brk-accent text-brk-on-primary' : 'bg-brk-accent text-brk-on-primary'
                        }`}>
                        {statusMsg.type === 'loading' && <Loader2 className="w-3 h-3 animate-spin" />}
                        {statusMsg.text}
                    </div>
                )}

                <h1 className="min-w-0 flex-1 font-bold text-white website:text-brk-on-surface truncate text-sm sm:text-base text-right">{course.name_lop}</h1>
                {gieoHatVisible && (
                    <button
                        onClick={() => { setShowGieoHat(true); loadGieoHat() }}
                        title="Gieo hạt cam kết"
                        aria-label="Gieo hạt cam kết"
                        className="animate-gieo-hat-zoom relative flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-green-500 bg-green-900/70 text-lg"
                    >
                        🌱
                        {gieoHatSummary && gieoHatBadgeAmount > 0 && (
                            <span className="absolute -right-2.5 -top-2 whitespace-nowrap rounded-full border-2 border-zinc-900 bg-red-600 px-1.5 py-px text-[9.5px] font-bold leading-tight text-white">
                                {gieoHatBadgeAmount.toLocaleString("vi-VN")}đ
                            </span>
                        )}
                    </button>
                )}
                <NotificationBell />
                <CrmRequestButton key={currentLessonId} courseId={course.id} courseTitle={course.name_lop} lessonId={currentLessonId} lessonTitle={currentLesson?.title} signedIn={!!session?.user} learning compact />
            </header>

            <div className={`flex flex-1 min-h-0 ${website ? '' : 'pt-[calc(3.5rem_+_env(safe-area-inset-top))]'} ${isMobile ? 'pb-[calc(3.5rem_+_env(safe-area-inset-bottom))] platform:pb-[calc(6.75rem_+_2*env(safe-area-inset-bottom))]' : ''}`}>
                {!isMobile && (
                    <LessonSidebar
                        lessons={course.lessons}
                        currentLessonId={currentLessonId}
                        onLessonSelect={handleLessonSelect}
                        progress={progressMap}
                        startedAt={startedAt}
                        resetAt={enrollment.resetAt}
                        courseType={course.type}
                        onResetStartDate={handleResetStartDate}
                    />
                )}

                {/* [FIX] overflow-y-auto (thay vì overflow-hidden trước đây) — bình
                    thường layout luôn vừa khít nên không có gì để cuộn, nhưng khi
                    khung video cao hơn (panel "Danh sách học phần" hiện ra, đẩy nội
                    dung bên dưới xuống) thì overflow-hidden sẽ ép các khối flex-1 bên
                    dưới (mô tả/Tương tác) co lại thay vì thực sự "đẩy xuống" — nhìn
                    như panel đè phủ lên chứ không đẩy nội dung xuống đúng nghĩa. Cho
                    phép cuộn thì phần bị đẩy xuống vẫn xem được bằng cách cuộn main. */}
                <main className="flex-1 flex flex-col min-h-0 overflow-y-auto items-center bg-zinc-950 website:bg-brk-background">
                    {/* Thông báo ở trong vùng đã chừa header; chỉ mở chi tiết khi cần. */}
                    {isAuditor && (
                        <details className="w-full shrink-0 border-b border-amber-500/20 bg-amber-500/10 px-4 text-amber-200">
                            <summary className="flex min-h-9 cursor-pointer items-center gap-2 py-1 text-xs font-medium">
                                Học dự thính <span className="text-amber-200/70">· Xem quyền lợi</span>
                            </summary>
                            <p className="pb-3 text-xs leading-relaxed">Bạn vẫn xem được video, nhưng không được nhận link Zoom/live trực tiếp và quyền lợi đồng hành đầy đủ.</p>
                        </details>
                    )}
                    {/* [FIX] Trên mobile, khung video/nội dung chỉ hiện ở tab "Nội dung" —
                        trước đây hiện cố định phía trên cả 3 tab, chiếm chỗ và lẫn cả vào
                        tab "Danh sách" bài học. Desktop không có khái niệm tab nên luôn hiện. */}
                    {(!isMobile || mobileTab === 'content') && (
                        <div className={isMobile ? 'shrink-0 w-full' : 'p-5 pb-0 shrink-0 w-full max-w-5xl'}>
                            <div
                                className={isMobile ? '' : 'grid transition-[grid-template-rows] duration-300 ease-in-out'}
                                style={!isMobile ? { gridTemplateRows: chatHovered ? '0fr' : '1fr' } : undefined}
                            >
                                <div className={isMobile ? (videoHidden ? 'hidden' : '') : 'overflow-hidden border-2 border-white shadow-2xl bg-black min-h-0'}>
                                    {/* Mobile chỉ thu gọn bằng CSS để giữ vị trí phát và nội dung đang học. */}
                                    {(!videoHidden || isMobile) && (
                                        <VideoPlayer
                                            key={currentLessonId}
                                            ref={videoPlayerRef}
                                            videoUrl={currentLesson?.videoUrl || null}
                                            lessonContent={currentLesson?.content || null}
                                            initialMaxTime={currentProgress?.maxTime || 0}
                                            playlistData={currentProgress?.scores?.playlist}
                                            lastVideoIndex={currentProgress?.scores?.lastVideoIndex}
                                            onProgress={handleVideoProgress}
                                            onPlaybackTick={handlePlaybackTick}
                                            onVideoIndexChange={setCurrentVideoIndex}
                                            onPercentChange={setVideoPercent}
                                            courseType={course.type}
                                            lessonType={currentLesson?.type}
                                            serverPlaylist={
                                                currentLesson?.type === 'TEXT'
                                                    ? [{ type: 'text', title: currentLesson.title, url: '', content: currentLesson.content || '' }]
                                                    : undefined
                                            }
                                            contentImageUrl={currentLesson?.imageUrl || null}
                                            canEditContent={canEditLessonContent}
                                            onSaveContent={handleSaveLessonContent}
                                        />
                                    )}
                                </div>
                            </div>
                            {visibleSegments.length > 0 && (
                                <div className={isMobile ? 'mt-0' : 'mt-4 border-2 border-white shadow-2xl'}>
                                    <SegmentPanel
                                        segments={visibleSegments}
                                        activeSegmentId={activeSegmentId}
                                        progressMap={segmentProgressMap}
                                        onSeekSegment={handleSeekSegment}
                                    />
                                </div>
                            )}
                        </div>
                    )}

                    {!isMobile && (
                        // [FIX] min-h-[300px] (thay vì min-h-0) — trước đây "min-h-0" cho
                        // phép khối này (mô tả + Tương tác) co lại tới gần bằng 0 khi khung
                        // video phía trên cao hơn (panel học phần hiện ra), tạo cảm giác
                        // panel "đè phủ lên" thay vì đẩy nội dung xuống. Có sàn tối thiểu +
                        // main đã overflow-y-auto ở trên nên phần vượt quá sẽ cuộn được
                        // thay vì bị ép biến mất.
                        <div className="p-5 flex-1 flex flex-col gap-4 min-h-[300px] w-full max-w-5xl">
                            <div className="shrink-0 flex flex-col gap-1">
                                <div className="flex items-center justify-between gap-3">
                                    <h2 className="text-lg font-bold text-white website:text-brk-on-surface truncate">{currentLesson?.title}</h2>
                                    <button
                                        onClick={() => setVideoHidden(v => !v)}
                                        className="shrink-0 flex items-center gap-1.5 text-xs font-semibold px-3 py-1.5 rounded-lg border transition-all"
                                        style={videoHidden
                                            ? { backgroundColor: 'rgba(249,115,22,0.15)', color: '#f97316', borderColor: 'rgba(249,115,22,0.4)' }
                                            : { backgroundColor: 'rgba(255,255,255,0.05)', color: '#a1a1aa', borderColor: 'rgba(255,255,255,0.1)' }
                                        }
                                        title={videoHidden ? 'Hiện khung video' : 'Ẩn khung video'}
                                    >
                                        {videoHidden ? '▶ Hiện video' : '⊟ Ẩn video'}
                                    </button>
                                </div>
                                {/* [FIX] Ẩn HOÀN TOÀN mô tả bên dưới khi là bài TEXT (đã hiển thị trong Player) */}
                                {currentLesson?.type === 'ALL' ? (
                                    <div className="text-zinc-300 website:text-brk-on-surface text-sm leading-relaxed transition-all italic">Xem hết các học phần của bài học</div>
                                ) : currentLesson?.type !== 'TEXT' && currentLesson?.videoUrl
                                    && !(currentLesson?.content || '').includes('docs.google.com')
                                    && (currentLesson?.content || canEditLessonContent) && (
                                    <LessonContentBox
                                        key={currentLessonId}
                                        variant="inline"
                                        content={currentLesson?.content || null}
                                        imageUrl={currentLesson?.imageUrl || null}
                                        canEdit={canEditLessonContent}
                                        onSave={handleSaveLessonContent}
                                    />
                                )}
                            </div>
                            <div
                                className="flex-1 min-h-0 border border-zinc-800 website:border-brk-outline rounded-xl bg-zinc-900/30 website:bg-brk-surface/30 overflow-hidden"
                                onMouseEnter={() => setChatHovered(true)}
                                onMouseLeave={() => setChatHovered(false)}
                            >
                                <ChatSection courseId={course.id} lessonId={currentLessonId!} session={session} />
                            </div>
                        </div>
                    )}

                    {/* [HYDRATION FIX] Chỉ render Mobile logic khi đã Mounted và là Mobile */}
                    {isMounted && isMobile && (
                        <>
                            {/* Sàn chiều cao cho phần đọc bình luận; nội dung dài cuộn trong main. */}
                            <div className={`w-full flex flex-col ${mobileTab === 'content' ? 'flex-1 shrink-0 min-h-[max(360px,50dvh)]' : 'flex-1 min-h-0'}`}>
                                {mobileTab === 'list' && (
                                    <div className="flex-1 overflow-y-auto">
                                        <LessonSidebarMobile
                                            lessons={course.lessons}
                                            currentLessonId={currentLessonId}
                                            onLessonSelect={handleLessonSelect}
                                            progress={progressMap}
                                            startedAt={startedAt}
                                            courseType={course.type}
                                            onResetStartDate={handleResetStartDate}
                                        />
                                    </div>
                                )}
                                {mobileTab === 'content' && (
                                    <div className="flex-1 flex flex-col min-h-0">
                                        <div className="px-4 py-2 bg-zinc-900 website:bg-brk-surface border-b border-zinc-800 website:border-brk-outline shrink-0">
                                            <div className="flex items-center justify-between gap-2">
                                                <p title={currentLesson?.title} className="min-w-0 truncate text-sm font-bold text-white website:text-brk-on-surface">{currentLesson?.title}</p>
                                                <button type="button" aria-expanded={!videoHidden} onClick={() => setVideoHidden(value => !value)} className="min-h-11 shrink-0 rounded-lg px-2 text-xs font-semibold text-orange-400 hover:bg-white/5">
                                                    {videoHidden ? 'Hiện bài học' : 'Thu gọn bài học'}
                                                </button>
                                            </div>
                                            {currentLesson?.type !== 'TEXT' && currentLesson?.type !== 'ALL' && (
                                                <button onClick={() => setShowContentModal(true)} className="text-xs text-orange-400 mt-2">Xem chi tiết nội dung &rarr;</button>
                                            )}
                                            {currentLesson?.type === 'ALL' && (
                                                <p className="text-xs text-zinc-300 website:text-brk-on-surface mt-2 italic">H&atilde;y xem c&aacute;c ph&acirc;̀n trong playlist b&agrave;i h&ocirc;̣c.</p>
                                            )}
                                        </div>
                                        <div className="flex-1 min-h-0">
                                            <ChatSection courseId={course.id} lessonId={currentLessonId!} session={session} />
                                        </div>
                                    </div>
                                )}
                                {mobileTab === 'record' && course.type !== 'LIB' && (
                                    <div className="flex-1 overflow-hidden">
                                        <AssignmentForm
                                            key={currentLessonId}
                                            lessonId={currentLessonId!}
                                            lessonOrder={currentLesson?.order ?? 1}
                                            startedAt={startedAt}
                                            videoPercent={videoPercent}
                                            videoUrl={currentLesson?.videoUrl || null}
                                            onSubmit={handleSubmitAssignment}
                                            initialData={assignmentInitialData}
                                            onSaveDraft={assignmentFormRef}
                                            onDraftSaved={handleDraftSaved}
                                            courseId={course.id}
                                            imageMode={course.assignmentImageModes?.[currentLessonId!]}
                                            assignmentContent={course.assignmentContents?.[currentLessonId!]}
                                        />
                                    </div>
                                )}
                            </div>

                            <nav className="h-[calc(3.5rem_+_env(safe-area-inset-bottom))] pb-[env(safe-area-inset-bottom)] bg-zinc-900 website:bg-brk-surface border-t border-zinc-800 website:border-brk-outline flex fixed bottom-0 domain:bottom-[calc(3.25rem_+_env(safe-area-inset-bottom))] platform:bottom-[calc(3.25rem_+_env(safe-area-inset-bottom))] left-0 right-0 z-[60]">
                                {[
                                    { id: 'list', icon: ListVideo, label: 'Danh sách' },
                                    { id: 'content', icon: FileText, label: 'Nội dung' },
                                    ...(course.type !== 'LIB' ? [{ id: 'record', icon: ClipboardCheck, label: 'Ghi nhận' }] : []),
                                ].map(tab => {
                                    const isActive = mobileTab === tab.id
                                    return (
                                        <AttentionHighlight key={tab.id} {...getMobileTabAttention(tab.id)} tooltipPosition="top" className="flex-1 h-full">
                                            <button
                                                onClick={() => setMobileTab(tab.id as MobileTab)}
                                                className={`w-full h-full flex flex-col items-center justify-center gap-0.5 text-[10px] font-semibold transition-colors ${isActive ? 'text-orange-400 website:text-brk-accent bg-orange-400/5 website:bg-brk-primary/10 border-t-2 border-orange-400 website:border-brk-accent' : 'text-white/90 website:text-brk-on-surface/90'}`}
                                            >
                                                <tab.icon className="w-5 h-5" />
                                                {tab.label}
                                            </button>
                                        </AttentionHighlight>
                                    )
                                })}
                            </nav>
                        </>
                    )}
                </main>

                {!isMobile && course.type !== 'LIB' && (
                    <div className="w-[400px] shrink-0 border-l border-zinc-800 website:border-brk-outline flex flex-col">
                        <AssignmentForm
                            key={currentLessonId}
                            lessonId={currentLessonId!}
                            lessonOrder={currentLesson?.order ?? 1}
                            startedAt={startedAt}
                            videoPercent={videoPercent}
                            videoUrl={currentLesson?.videoUrl || null}
                            onSubmit={handleSubmitAssignment}
                            initialData={assignmentInitialData}
                            onSaveDraft={assignmentFormRef}
                            onDraftSaved={handleDraftSaved}
                            courseId={course.id}
                            imageMode={course.assignmentImageModes?.[currentLessonId!]}
                            assignmentContent={course.assignmentContents?.[currentLessonId!]}
                        />
                    </div>
                )}
            </div>

            {/* Content Modal */}
            {showContentModal && (
                <div className="fixed inset-0 z-[100] bg-black/80 flex items-center justify-center p-4" onClick={() => setShowContentModal(false)}>
                    <div className="bg-zinc-900 website:bg-brk-surface rounded-2xl border border-zinc-700 website:border-brk-outline max-w-lg w-full max-h-[80vh] flex flex-col shadow-2xl" onClick={e => e.stopPropagation()}>
                        <div className="flex items-center justify-between px-5 py-4 border-b border-zinc-800 website:border-brk-outline">
                            <h2 className="text-white website:text-brk-on-surface font-bold text-sm truncate pr-4">{currentLesson?.title}</h2>
                            <button onClick={() => setShowContentModal(false)}><X className="w-5 h-5 text-zinc-300 website:text-brk-on-surface" /></button>
                        </div>
                        {/* [FIX] Ẩn content trong modal khi là TEXT (đã hiển thị trong Player) */}
                        {currentLesson?.type !== 'TEXT' && (
                            <div className="overflow-y-auto p-4">
                                <LessonContentBox
                                    key={currentLessonId}
                                    variant="inline"
                                    content={currentLesson?.content || null}
                                    imageUrl={currentLesson?.imageUrl || null}
                                    canEdit={canEditLessonContent}
                                    onSave={handleSaveLessonContent}
                                />
                            </div>
                        )}
                    </div>
                </div>
            )}

            {showCommentReminder && (
                <div className="fixed inset-0 z-[200] flex items-center justify-center bg-black/60 backdrop-blur-sm" onClick={() => { setShowCommentReminder(false); setPendingLessonId(null) }}>
                    <div className="bg-zinc-900 border border-zinc-700 rounded-2xl p-6 max-w-md w-full mx-4 shadow-2xl" onClick={e => e.stopPropagation()}>
                        <div className="text-center mb-2 text-3xl">🙏</div>
                        <p className="text-white text-sm leading-relaxed text-center">
                            Rất là biết ơn tương tác của <span className="font-bold text-orange-400">{session?.user?.name || 'bạn'}</span> với ít nhất 1 bình luận chia sẻ cảm nhận hoặc bài học của bạn cho nội dung vừa học trước khi sang bài học khác
                        </p>
                        <div className="flex gap-3 mt-5">
                            <button
                                onClick={() => { setShowCommentReminder(false); setPendingLessonId(null) }}
                                className="flex-1 py-2.5 rounded-xl bg-orange-500 hover:bg-orange-600 text-white font-bold text-sm transition-colors"
                            >
                                ✍️ Viết bình luận
                            </button>
                            <button
                                onClick={async () => { setShowCommentReminder(false); if (pendingLessonId) await handleLessonSelect(pendingLessonId, true) }}
                                className="flex-1 py-2.5 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-zinc-300 font-bold text-sm transition-colors"
                            >
                                Bỏ qua
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {showDailyChallengeReminder && (
                <div className="fixed inset-0 z-[200] flex items-center justify-center bg-black/60 backdrop-blur-sm" onClick={() => { setShowDailyChallengeReminder(false); setPendingLessonId(null) }}>
                    <div className="bg-zinc-900 border border-zinc-700 rounded-2xl p-6 max-w-md w-full mx-4 shadow-2xl" onClick={e => e.stopPropagation()}>
                        <div className="text-center mb-2 text-3xl">📝</div>
                        <p className="text-white text-sm leading-relaxed text-center">
                            Bài <span className="font-bold text-orange-400">{currentLesson?.title}</span> yêu cầu hoàn thành bài tập trước khi chuyển sang bài học khác
                        </p>
                        <div className="flex gap-3 mt-5">
                            <button
                                onClick={() => { setShowDailyChallengeReminder(false); setPendingLessonId(null); if (isMobile) setMobileTab('record') }}
                                className="flex-1 py-2.5 rounded-xl bg-orange-500 hover:bg-orange-600 text-white font-bold text-sm transition-colors"
                            >
                                📝 Làm bài tập
                            </button>
                        </div>
                    </div>
                </div>
            )}

            <StartDateModal isOpen={!enrollment.startedAt} onConfirm={async (d) => { await confirmStartDateAction(course.id, d); window.location.reload(); }} />
            <GieoHatPanel open={showGieoHat} onClose={() => setShowGieoHat(false)} summary={gieoHatSummary} loading={gieoHatLoading} enrollmentId={enrollment.id} onChanged={loadGieoHat} />
        </div>
    )
}

function LessonSidebarMobile({ lessons, currentLessonId, onLessonSelect, progress, startedAt, onResetStartDate, courseType }: any) {
    const [showDatePicker, setShowDatePicker] = useState(false)
    const [dateInput, setDateInput] = useState(startedAt ? new Date(startedAt).toISOString().slice(0, 10) : '')
    const [saving, setSaving] = useState(false)
    const [showWarning, setShowWarning] = useState(false)
    const [sortDesc, setSortDesc] = useState(true)

    const filteredProgress = Object.entries(progress).reduce((acc: any, [id, p]: [string, any]) => {
        if (p.status !== 'RESET') acc[id] = p
        return acc
    }, {})

    const displayLessons = useMemo(() => sortDesc ? [...lessons].reverse() : lessons, [lessons, sortDesc])

    // [FIX] Trước đây tự cuộn tới bài học hiện tại ngay khi vào tab "Danh
    // sách" — với khóa học nhiều bài, bài hiện tại thường nằm giữa/cuối danh
    // sách nên vừa mở tab là bị nhảy xuống giữa trang, che mất phần đầu
    // (Ngày bắt đầu / nút sắp xếp), học viên phải tự cuộn lên mới thấy đủ.
    // Bỏ hẳn auto-scroll — tab "Danh sách" luôn hiện từ đầu danh sách.

    // Ngày hôm nay VN (UTC+7)
    const today = (() => {
        const now = new Date()
        const vnNow = new Date(now.getTime() + 7 * 60 * 60 * 1000)
        return vnNow.toISOString().slice(0, 10)
    })()

    const isPastDate = dateInput < today

    const completedLessons = lessons.filter((l: any) => filteredProgress[l.id]?.status === 'COMPLETED')
    const completedCount = completedLessons.length

    const handleConfirmReset = async () => {
        setShowWarning(false)
        setSaving(true)
        try {
            await onResetStartDate(new Date(dateInput))
            setShowDatePicker(false)
        } finally {
            setSaving(false)
        }
    }

    return (
        <div className="flex flex-col h-full w-full bg-zinc-900 website:bg-brk-surface overflow-hidden">
            {/* ─ Cố định: ngày bắt đầu ─ */}
            <div className="shrink-0 bg-zinc-900 website:bg-brk-surface border-b border-zinc-800 website:border-brk-outline p-4 space-y-3">
                <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2.5">
                        <CalendarDays className="w-4 h-4 text-orange-400 shrink-0" />
                        <div>
                            <p className="text-[10px] text-zinc-300 website:text-brk-on-surface uppercase tracking-wider font-bold">Ngày bắt đầu</p>
                            <p className="text-sm font-bold text-white website:text-brk-on-surface leading-tight">
                                {startedAt ? new Date(startedAt).toLocaleDateString('vi-VN') : '-- / -- / ----'}
                            </p>
                        </div>
                    </div>
                    <button
                        onClick={() => setShowDatePicker(!showDatePicker)}
                        className="flex items-center gap-1 text-[11px] text-orange-400 border border-orange-500/30 rounded-lg px-2.5 py-1 font-bold active:scale-95 transition-all"
                    >
                        <RefreshCw className="w-3 h-3" /> Đặt lại
                    </button>
                </div>

                {showDatePicker && (
                    <div className="bg-zinc-800 website:bg-brk-surface rounded-xl p-3 space-y-2.5 border border-zinc-700 website:border-brk-outline shadow-xl">
                        <p className="text-[10px] text-zinc-300 website:text-brk-on-surface font-medium">Chọn ngày mới (từ hôm nay trở đi):</p>
                        <input
                            type="date"
                            value={dateInput}
                            min={today}
                            onChange={e => setDateInput(e.target.value)}
                            className="w-full bg-zinc-700 website:bg-brk-surface text-white website:text-brk-on-surface text-sm rounded-lg px-3 py-2 border border-zinc-600 website:border-brk-outline focus:outline-none focus:ring-1 focus:ring-orange-500"
                        />
                        {isPastDate && dateInput && (
                            <p className="text-[10px] text-red-400 font-semibold flex items-center gap-1">
                                ⚠ Không được chọn ngày trong quá khứ
                            </p>
                        )}
                        <div className="flex gap-2">
                            <button
                                onClick={() => { if (!isPastDate && dateInput) setShowWarning(true) }}
                                disabled={!dateInput || saving || isPastDate}
                                className="flex-1 text-xs font-black bg-red-600 hover:bg-red-700 text-white rounded-lg py-2 disabled:opacity-40 transition-colors"
                            >
                                {saving ? 'Đang lưu...' : 'Đặt lại lộ trình'}
                            </button>
                            <button
                                onClick={() => { setShowDatePicker(false); setShowWarning(false) }}
                                className="flex-1 text-xs font-bold text-zinc-100 website:text-brk-on-surface border border-zinc-700 website:border-brk-outline rounded-lg py-2"
                            >
                                Hủy
                            </button>
                        </div>
                    </div>
                )}
            </div>

            {/* ─ Tiêu đề danh sách ─ */}
            <div className="shrink-0 px-4 py-3 border-b border-brk-outline flex items-center justify-between bg-brk-background/50">
                <span className="text-[10px] font-black text-white/90 website:text-brk-on-surface/90 uppercase tracking-widest">Lộ trình học tập</span>
                <div className="flex items-center gap-2">
                    <button
                        onClick={() => setSortDesc(v => !v)}
                        title={sortDesc ? 'Đang sắp xếp: Cuối → Đầu' : 'Đang sắp xếp: Đầu → Cuối'}
                        className="flex items-center gap-1 text-[10px] font-bold text-white/80 website:text-brk-on-surface/80 hover:text-white website:hover:text-brk-on-surface bg-white/5 hover:bg-white/10 border border-white/10 rounded-full px-2 py-1 transition-colors"
                    >
                        <ArrowUpDown className="w-3 h-3" />
                        {sortDesc ? 'Cuối → Đầu' : 'Đầu → Cuối'}
                    </button>
                    <span className="text-[10px] font-black text-brk-accent bg-brk-accent-10 px-2.5 py-0.5 rounded-full border border-brk-accent/20">
                        {completedCount}/{lessons.length} BÀI
                    </span>
                </div>
            </div>

            {/* ─ Danh sách cuộn ─ */}
            <div className="flex-1 overflow-y-auto overscroll-contain">
                {displayLessons.map((lesson: any) => {
                    const prog = filteredProgress[lesson.id]
                    const isActive = currentLessonId === lesson.id
                    const prevProg = filteredProgress[lessons.find((l: any) => l.order === lesson.order - 1)?.id]
                    const unlocked = courseType === 'LIB' || courseType === 'NORMAL' || courseType === 'SYS' || lesson.order === 1 || (prevProg?.status === 'COMPLETED' && (prevProg?.totalScore ?? 0) >= 5)
                    return (
                        <button
                            key={lesson.id}
                            data-lesson-id={lesson.id}
                            onClick={() => unlocked && onLessonSelect(lesson.id)}
                            className={cn(
                                'w-full flex items-center gap-3 px-4 py-4 text-left border-b transition-all',
                                'border-brk-outline/50',
                                isActive ? 'bg-white website:bg-brk-primary/10 border-l-4 border-l-orange-500' : 'active:bg-white/5',
                                !unlocked && 'opacity-40 grayscale'
                            )}
                        >
                            <div className="shrink-0">
                                {prog?.status === 'COMPLETED' ? <CheckCircle2 className={cn('w-5 h-5', isActive ? 'text-emerald-600' : 'text-emerald-500')} /> : isActive ? <PlayCircle className="w-5 h-5 text-orange-500 animate-pulse" /> : !unlocked ? <Lock className="w-4 h-4 text-zinc-400 website:text-brk-muted" /> : <div className="w-4 h-4 rounded-full border border-zinc-500 flex items-center justify-center text-[8px] text-zinc-200 website:text-brk-on-surface">{lesson.order}</div>}
                            </div>
                            <div className="flex-1 min-w-0">
                                <p className={cn('text-sm leading-snug', isActive ? 'text-black website:text-brk-on-surface font-black' : 'text-white website:text-brk-on-surface font-medium')}>{lesson.title}
                                    {lesson.isDailyChallenge && (
                                        <span className="ml-1.5 text-[9px] font-bold text-orange-400 bg-orange-500/10 px-1.5 py-0.5 rounded-full align-middle">📝 Bài tập</span>
                                    )}
                                </p>
                                {prog?.totalScore !== undefined && <p className={cn('text-[10px] mt-1 font-bold', isActive ? 'text-blue-950' : 'text-orange-400')}>{prog.totalScore >= 5 ? '✓' : '✗'} Kết quả: {prog.totalScore}/10đ</p>}
                            </div>
                        </button>
                    )
                })}
            </div>

            {/* ─ Modal cảnh báo reset ─ */}
            {showWarning && (
                <div className="fixed inset-0 z-[300] flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
                    <div className="bg-zinc-900 border-2 border-red-500/60 rounded-2xl max-w-sm w-full shadow-2xl overflow-hidden">
                        <div className="bg-red-600 px-4 py-3 flex items-center justify-between">
                            <div className="flex items-center gap-2">
                                <span className="text-white font-black text-sm">⚠️ Cảnh báo — Đặt lại lộ trình</span>
                            </div>
                            <button onClick={() => setShowWarning(false)} className="text-white/70 hover:text-white">
                                <X className="w-4 h-4" />
                            </button>
                        </div>

                        <div className="p-4 space-y-3">
                            <p className="text-white text-sm">
                                Đặt lại về ngày{' '}
                                <span className="font-black text-orange-400">
                                    {new Date(dateInput + 'T00:00:00').toLocaleDateString('vi-VN')}
                                </span>
                            </p>

                            <div className="bg-red-500/10 border border-red-500/30 rounded-xl p-3 space-y-1.5">
                                <p className="text-red-400 font-bold text-xs">Hành động này có nghĩa là:</p>
                                <ul className="text-red-300 text-xs space-y-1 ml-1">
                                    <li>• Toàn bộ tiến trình và điểm số hiện tại <strong>sẽ bị hủy</strong></li>
                                    <li>• Bạn <strong>phải làm lại tất cả từ Bài 1</strong></li>
                                    <li>• Deadline tính lại từ ngày mới — <strong>không thể hoàn tác</strong></li>
                                </ul>
                            </div>

                            {completedLessons.length > 0 && (
                                <div className="bg-zinc-800 border border-zinc-700 rounded-xl p-3">
                                    <p className="text-zinc-300 text-xs font-semibold mb-1.5">
                                        🗑 {completedLessons.length} bài sẽ bị reset:
                                    </p>
                                    <div className="flex flex-col gap-1 max-h-24 overflow-y-auto">
                                        {completedLessons.map((l: any) => (
                                            <div key={l.id} className="flex items-center gap-1.5 text-xs text-zinc-300">
                                                <CheckCircle2 className="w-3 h-3 text-emerald-500/50 shrink-0" />
                                                <span className="truncate">{l.title}</span>
                                                <span className="shrink-0 text-zinc-400 ml-auto">({filteredProgress[l.id]?.totalScore}/10đ)</span>
                                            </div>
                                        ))}
                                    </div>
                                </div>
                            )}
                        </div>

                        <div className="px-4 pb-4 flex gap-2">
                            <button
                                onClick={() => setShowWarning(false)}
                                className="flex-1 py-2.5 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-zinc-300 font-bold text-xs transition-colors"
                            >
                                Hủy bỏ
                            </button>
                            <button
                                onClick={handleConfirmReset}
                                className="flex-1 py-2.5 rounded-xl bg-red-600 hover:bg-red-700 text-white font-black text-xs transition-all active:scale-95"
                            >
                                Tôi hiểu, xác nhận
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    )
}
