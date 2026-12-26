'use client'

import { useState, useEffect, useMemo, Suspense } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { isTeachingRole } from '@/lib/auth/roles'
import { createCourseAction, getTeachersAction, cloneCourseNextCohortAction } from '@/app/actions/course-actions'
import { getCourseSalesContentAction, saveCourseSalesContentAction } from '@/app/actions/course-sales-actions'
import { updateCourseAction, updateLessonAction, deleteLessonAction } from '@/app/actions/admin-actions'
import { BookOpen, DollarSign, Settings, Loader2, ArrowLeft, Upload, CheckCircle2, AlertCircle, List, ListVideo, Play, Edit2, X, FileSpreadsheet, Download, Save, Trash2, Plus, Mail, ArrowUp, ArrowDown, Bell } from 'lucide-react'
import Link from 'next/link'
import ManagementWorkspace from '@/components/layout/ManagementWorkspace'
import MainHeader from '@/components/layout/MainHeader'
import WiCourseProjects from '@/components/wi300/WiCourseProjects'
import CourseManagementActivity from '@/components/course/CourseManagementActivity'
import CourseSalesPagePanel from '@/components/course/CourseSalesPagePanel'
import CourseRosterWorkspace from '@/components/course/CourseRosterWorkspace'
import CourseActivityFeedTab from '@/components/course/CourseActivityFeedTab'
import OfferingFields from '@/components/offerings/OfferingFields'
import OfferingServiceOperations from '@/components/offerings/OfferingServiceOperations'
import { serviceSchema, isQuoteService } from '@/lib/offerings/service'
import OfferingCustomers from '@/components/offerings/OfferingCustomers'
import { emptyOfferingDetails, offeringDetailsSchema, groupInfo, offeringHref, offeringWorkspaceHref, productGroup as normalizeProductGroup, type OfferingDetails, type ProductGroup } from '@/lib/offerings/shared'

import { ImportLessonsModal } from '@/components/admin/courses/ImportLessonsModal'
import { LessonEditModal } from '@/components/admin/courses/LessonEditModal'
import { AddLessonModal } from '@/components/admin/courses/AddLessonModal'

import { LessonAnnouncementModal } from '@/components/admin/courses/LessonAnnouncementModal'
import { AssignmentImagesCourseSetting } from '@/components/admin/courses/AssignmentImagesSetting'
import { AssignmentDefaultCourseSetting, AssignmentDefaultLessonButton } from '@/components/admin/courses/AssignmentDefaultSetting'
import { AutoLessonCourseSetting } from '@/components/admin/courses/AutoLessonSetting'
import { AssignmentPreparedCourseSetting } from '@/components/admin/courses/AssignmentPreparedSetting'

function isValidDateFormat(str: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(str)
}
function CreateCourseContent() {
    const router = useRouter()
    const [loading, setLoading] = useState(false)
    const [message, setMessage] = useState<{ type: 'success' | 'error', text: string } | null>(null)
    const [isAdmin, setIsAdmin] = useState(false)
    const [isTeacher, setIsTeacher] = useState(false)
    const [teachers, setTeachers] = useState<any[]>([])
    
    // ✅ NEW: Edit mode states (Thêm mới, giữ nguyên 21 states cũ)
    const searchParams = useSearchParams()
    const courseId = searchParams.get('id')
    const isEditMode = !!courseId
    
    type ManagementTab = 'info' | 'lessons' | 'members' | 'stats' | 'feed' | 'activity' | 'sales' | 'resources' | 'pricing' | 'settings' | 'operations'
    const initialTab = searchParams.get('tab')
    const [requestedTab, setActiveTab] = useState<ManagementTab>((['info', 'lessons', 'members', 'stats', 'feed', 'activity', 'sales', 'resources', 'pricing', 'settings', 'operations'] as string[]).includes(initialTab || '') ? initialTab as ManagementTab : 'info')
    const [dirty, setDirty] = useState(false)
    const [operationsDirty, setOperationsDirty] = useState(false)
    const [visitedOperations, setVisitedOperations] = useState(initialTab === 'operations')
    const [infoGroup, setInfoGroup] = useState<'basic' | 'description' | 'payment' | 'voucher' | 'email'>('basic')
    const [visitedSales, setVisitedSales] = useState(initialTab === 'sales')
    const [visitedRoster, setVisitedRoster] = useState(initialTab === 'members' || initialTab === 'stats')
    const [initialStudentId, setInitialStudentId] = useState<number | undefined>()
    function selectTab(tab: ManagementTab) {
        if (tab === 'members' || tab === 'stats') setVisitedRoster(true)
        if (tab === 'sales') setVisitedSales(true)
        if (tab === 'operations') setVisitedOperations(true)
        setActiveTab(tab)
    }
    const [lessons, setLessons] = useState<any[]>([])
    // ✅ Sắp xếp danh sách bài giảng theo thứ tự — mặc định giảm dần (bài mới/thứ tự lớn nhất lên đầu)
    const [lessonSearch, setLessonSearch] = useState('')
    const [lessonSortDir, setLessonSortDir] = useState<'asc' | 'desc'>('desc')
    const sortedLessons = useMemo(() => {
        return lessons.filter(lesson => !lessonSearch.trim() || lesson.title.toLowerCase().includes(lessonSearch.toLowerCase()) || String(lesson.order) === lessonSearch.trim()).sort((a, b) => lessonSortDir === 'asc' ? a.order - b.order : b.order - a.order)
    }, [lessons, lessonSortDir, lessonSearch])
    const [showImport, setShowImport] = useState(false)
    const [selectedLesson, setSelectedLesson] = useState<any>(null)
    const [announcementLesson, setAnnouncementLesson] = useState<{ id: string; title: string } | null>(null)
    const [showAddLesson, setShowAddLesson] = useState(false)
    
    // Section1: Thông tin cơ bản
    const [idKhoa, setIdKhoa] = useState('')
    const [nameLop, setNameLop] = useState('')
    const [nameKhoa, setNameKhoa] = useState('')
    const [categoryId, setCategoryId] = useState<number | null>(null)
    const [type, setType] = useState('NORMAL')
    const [productGroup, setProductGroup] = useState<ProductGroup>(normalizeProductGroup(searchParams.get('group')))
    const activeTab = (productGroup === 'COURSE' ? ['info', 'lessons', 'members', 'stats', 'feed', 'activity', 'sales'] : ['info', 'sales', 'resources', 'pricing', 'settings', 'members', 'feed', ...(productGroup === 'SERVICE' ? ['operations'] : [])]).includes(requestedTab) ? requestedTab : 'info'
    const offeringForm = ['info', 'sales', 'resources', 'pricing', 'settings'].includes(activeTab)
    const showInfoGroup = (key: 'basic' | 'description' | 'payment' | 'voucher' | 'email') => productGroup === 'COURSE' ? !isEditMode || infoGroup === key : ({ basic: 'info', description: 'sales', payment: 'pricing', voucher: 'settings', email: 'settings' }[key] === activeTab)
    const [offeringDetails, setOfferingDetails] = useState<OfferingDetails>({ ...emptyOfferingDetails, ...(searchParams.get('group') === 'SERVICE' && !courseId ? { service: serviceSchema.parse({ saleMode: 'QUOTE', model: 'PROJECT' }) } : {}), ...(searchParams.get('kind') === 'COMBO' && searchParams.get('group') === 'DIGITAL' ? { kind: 'COMBO' as const } : {}) })
    useEffect(() => {
        if ((!dirty && !operationsDirty) || productGroup === 'COURSE') return
        const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = '' }
        window.addEventListener('beforeunload', warn)
        return () => window.removeEventListener('beforeunload', warn)
    }, [dirty, operationsDirty, productGroup])
    const group = groupInfo[productGroup]
    const [status, setStatus] = useState(true)
    const [pin, setPin] = useState(0)
    const [dateJoin, setDateJoin] = useState('')
    const [teacherId, setTeacherId] = useState<string>('')
    
    // Section2: Mô tả & Hình ảnh
    const [moTaNgan, setMoTaNgan] = useState('')
    const [moTaDai, setMoTaDai] = useState('')
    const [salesAudience, setSalesAudience] = useState('')
    const [salesOutcomes, setSalesOutcomes] = useState('')
    const [salesFaq, setSalesFaq] = useState('')
    const [linkAnhBia, setLinkAnhBia] = useState('')
    
    // Section3: Học phí & Thanh toán
    const [phiCoc, setPhiCoc] = useState(0)
    const [feeType, setFeeType] = useState('MIEN_PHI')
    const [voucherConfig, setVoucherConfig] = useState('WALLET')
    const [allowMbvDeduction, setAllowMbvDeduction] = useState(true)
    const [requiresReferralActivation, setRequiresReferralActivation] = useState(false)
    const [referralActivationThreshold, setReferralActivationThreshold] = useState(0)
    // Gieo hạt cam kết (GĐ1)
    const [gieoHatEnabled, setGieoHatEnabled] = useState(false)
    const [gieoHatRate, setGieoHatRate] = useState(50000)
    const [gieoHatCountLate, setGieoHatCountLate] = useState(true)
    const [gieoHatCountMissing, setGieoHatCountMissing] = useState(true)
    const [gieoHatDailyOnly, setGieoHatDailyOnly] = useState(true)
    const [acceptedVoucherIds, setAcceptedVoucherIds] = useState<number[]>([])
    const [awardVoucherIds, setAwardVoucherIds] = useState<number[]>([])
    const [allVouchers, setAllVouchers] = useState<any[]>([])
    const [noidungStk, setNoidungStk] = useState('')
    
    // Section4: Email & Zalo
    const [linkZalo, setLinkZalo] = useState('')
    const [fileEmail, setFileEmail] = useState('')
    const [noidungEmail, setNoidungEmail] = useState('')
    
    // ✅ NEW: Categories & Upload state
    const [categories, setCategories] = useState<any[]>([])
    const [uploadingImage, setUploadingImage] = useState(false)
    const [teacherBankAccounts, setTeacherBankAccounts] = useState<any[]>([])
    const [teacherBankAccountId, setTeacherBankAccountId] = useState<number | null>(null)
    const [showAwardDropdown, setShowAwardDropdown] = useState(false)
    const [showAcceptedDropdown, setShowAcceptedDropdown] = useState(false)
    
    // ✅ NEW: Handle image upload
    const handleImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0]
        if (!file) return
        
        setUploadingImage(true)
        try {
            const formData = new FormData()
            formData.append('file', file)
            
            const res = await fetch('/api/upload/course', {
                method: 'POST',
                body: formData
            })
            const data = await res.json()
            
            if (data.url) {
                setLinkAnhBia(data.url)
            } else {
                setMessage({ type: 'error', text: data.error || 'Lỗi upload ảnh' })
            }
        } catch (err: any) {
            setMessage({ type: 'error', text: 'Lỗi upload: ' + err.message })
        }
        setUploadingImage(false)
    }
    
    // ✅ NEW: Handle Enter key in textarea to insert <br>
    const handleTextareaKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>, setter: React.Dispatch<React.SetStateAction<string>>) => {
        if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault()
            const textarea = e.target as HTMLTextAreaElement
            const start = textarea.selectionStart
            const end = textarea.selectionEnd
            const value = textarea.value
            const newValue = value.substring(0, start) + '<br>' + value.substring(end)
            setter(newValue)
            // Restore cursor position
            setTimeout(() => {
                textarea.selectionStart = textarea.selectionEnd = start + 4
            }, 0)
        }
    }
    
    // ✅ Fetch categories (CourseCategory objects from API)
    useEffect(() => {
        const fetchCategories = async () => {
            try {
                const catRes = await fetch('/api/courses/categories').then(r => r.json())
                if (catRes.categories && Array.isArray(catRes.categories)) {
                    setCategories(catRes.categories)
                }
            } catch (err) {
                console.error("Fetch categories error:", err)
            }
        }
        fetchCategories()
    }, [])

    useEffect(() => {
        fetch('/api/vouchers')
            .then(r => r.json())
            .then(data => setAllVouchers(data.vouchers || []))
            .catch(() => {})
    }, [])

    useEffect(() => {
        if (phiCoc > 0 && allVouchers.length > 0 && !isEditMode) {
            if (!acceptedVoucherIds.includes(4)) {
                setAcceptedVoucherIds(prev => prev.includes(4) ? prev : [...prev, 4])
            }
        }
    }, [phiCoc, allVouchers, isEditMode])
    
    useEffect(() => {
        const fetchData = async () => {
            const res = await fetch('/api/auth/session').then(r => r.json())
            const isAdminUser = res?.user?.role === 'ADMIN'
            const isTeacherUser = isTeachingRole(res?.user?.role)
            setIsAdmin(isAdminUser)
            setIsTeacher(isTeacherUser)
             
            if (isAdminUser || isTeacherUser) {
                const teachersRes = await getTeachersAction()
                if (teachersRes.success) {
                    setTeachers(teachersRes.teachers || [])
                }
                
                // Mặc định là chính mình nếu đang tạo mới
                if (!courseId && res?.user?.id) {
                    setTeacherId(res.user.id.toString())
                }
            }
             
            // ✅ EDIT MODE: Fetch course data if courseId exists (THÊM MỚI)
            if (courseId) {
                setLoading(true)
                try {
                    const courseRes = await fetch(`/api/courses/${courseId}`).then(r => r.json())
                    if (courseRes && !courseRes.error) {
                         // Pre-fill 21 fields
                         setIdKhoa(courseRes.id_khoa || '')
                         setNameLop(courseRes.name_lop || '')
                         setNameKhoa(courseRes.name_khoa || '')
                          setCategoryId(courseRes.categoryId || null)
                          setType(courseRes.type || 'NORMAL')
                          setProductGroup(courseRes.productGroup || 'COURSE')
                          setOfferingDetails(courseRes.offeringDetails || { ...emptyOfferingDetails })
                        setStatus(courseRes.status ?? true)
                        setPin(courseRes.pin || 0)
                        setDateJoin(isValidDateFormat(courseRes.date_join || '') ? courseRes.date_join : '')
                        setTeacherId(courseRes.teacherId?.toString() || '')
                        
                        setMoTaNgan(courseRes.mo_ta_ngan || '')
                        setMoTaDai(courseRes.mo_ta_dai || '')
                        setLinkAnhBia(courseRes.link_anh_bia || '')
                        if ((courseRes.productGroup || 'COURSE') === 'COURSE' && courseId) {
                            getCourseSalesContentAction(parseInt(courseId)).then(saved => {
                                if (saved.success) {
                                    setSalesAudience(saved.content.audience)
                                    setSalesOutcomes(saved.content.outcomes)
                                    setSalesFaq(saved.content.faq)
                                }
                            }).catch(() => {})
                        }
                        
                        setPhiCoc(courseRes.phi_coc || 0)
                        setFeeType(courseRes.feeType || 'MIEN_PHI')
                        setVoucherConfig(courseRes.voucherConfig || 'WALLET')
                        setAllowMbvDeduction(courseRes.allowMbvDeduction !== false)
                        setRequiresReferralActivation(courseRes.requiresReferralActivation || false)
                        setReferralActivationThreshold(courseRes.referralActivationThreshold || 0)
                        setGieoHatEnabled(courseRes.gieoHatEnabled || false)
                        setGieoHatRate(courseRes.gieoHatRate ?? 50000)
                        setGieoHatCountLate(courseRes.gieoHatCountLate !== false)
                        setGieoHatCountMissing(courseRes.gieoHatCountMissing !== false)
                        setGieoHatDailyOnly(courseRes.gieoHatDailyOnly !== false)
                        setAcceptedVoucherIds(courseRes.acceptedVouchers?.map((v: any) => v.voucherId) || [])
                        setAwardVoucherIds(courseRes.voucherAwards?.map((v: any) => v.voucherId) || [])
                        setNoidungStk(courseRes.noidung_stk || '')
                        
                        setLinkZalo(courseRes.link_zalo || '')
                        setFileEmail(courseRes.file_email || '')
                        setNoidungEmail(courseRes.noidung_email || '')
                        setTeacherBankAccountId(courseRes.teacherBankAccountId || null)
                        
                        // Set lessons
                        setLessons(courseRes.lessons || [])
                    } else {
                        setMessage({ type: 'error', text: courseRes.error || 'Không tìm thấy khóa học' })
                    }
                } catch (err) {
                    console.error("Fetch course error:", err)
                    setMessage({ type: 'error', text: 'Lỗi khi tải thông tin khóa học' })
                } finally {
                    setLoading(false)
                }
            }
        }
        fetchData()
    }, [courseId])

    // ✅ Fetch teacher bank accounts when teacherId changes
    useEffect(() => {
        async function fetchTeacherAccounts() {
            if (!teacherId) {
                setTeacherBankAccounts([])
                return
            }
            try {
                const res = await fetch(`/api/user/bank-accounts?userId=${teacherId}`)
                const data = await res.json()
                if (data.accounts) setTeacherBankAccounts(data.accounts)
            } catch (err) {
                console.error("Fetch teacher bank accounts error:", err)
            }
        }
        fetchTeacherAccounts()
    }, [teacherId])

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault()
        if (productGroup !== 'COURSE') {
            const parsed = offeringDetailsSchema.safeParse(offeringDetails)
            if (!parsed.success) {
                const issue = parsed.error.issues[0], key = String(issue.path[0] || '')
                setActiveTab(['resources', 'bundleItems', 'accessUrl', 'instructions', 'modules', 'workspaceLayout'].includes(key) ? 'resources' : ['agenda', 'benefits', 'salesLayout', 'format', 'platform', 'language'].includes(key) ? 'sales' : 'pricing')
                setMessage({ type: 'error', text: issue.message }); return
            }
        }
        setLoading(true)
        setMessage(null)
        try {
            if (isEditMode && courseId) {
                // ✅ EDIT MODE: Gọi updateCourseAction (THÊM MỚI)
                const updateData: any = {
                    id_khoa: idKhoa,
                    teacherBankAccountId,
                name_lop: nameLop,
                name_khoa: nameKhoa || null,
                categoryId,
                type,
                productGroup,
                offeringDetails,
                status,
                pin,
                date_join: dateJoin || null,
                mo_ta_ngan: moTaNgan || null,
                mo_ta_dai: moTaDai || null,
                link_anh_bia: linkAnhBia || null,
                phi_coc: phiCoc,
                feeType,
                voucherConfig,
                allowMbvDeduction,
                requiresReferralActivation,
                referralActivationThreshold,
                gieoHatEnabled,
                gieoHatRate,
                gieoHatCountLate,
                gieoHatCountMissing,
                gieoHatDailyOnly,
                acceptedVoucherIds,
                awardVoucherIds,
                noidung_stk: noidungStk || null,
                link_zalo: linkZalo || null,
                file_email: fileEmail || null,
                noidung_email: noidungEmail || null,
            }

            // Cho phép Admin/Teacher thay đổi Giáo viên
            if (isAdmin || isTeacher) {
                updateData.teacherId = teacherId ? parseInt(teacherId) : null
            }

            const res = await updateCourseAction(parseInt(courseId), updateData)

            if (res.success) {
                if (productGroup === 'COURSE') {
                    await saveCourseSalesContentAction(parseInt(courseId), { audience: salesAudience, outcomes: salesOutcomes, faq: salesFaq }).catch(() => null)
                }
                setMessage({ type: 'success', text: 'Đã cập nhật ' + group.singular + ' thành công!' })
                setDirty(false)
                if (productGroup === 'COURSE') setTimeout(() => router.push(group.manager), 1500)
            } else {
                setMessage({ type: 'error', text: res.error || 'Lỗi khi cập nhật.' })
            }
        } else {
            // ✅ CREATE MODE: Giữ nguyên code cũ
            const formData = new FormData()
            formData.append('id_khoa', idKhoa)
            formData.append('name_lop', nameLop)
            if (nameKhoa) formData.append('name_khoa', nameKhoa)
            if (categoryId) formData.append('categoryId', categoryId.toString())
            formData.append('type', type)
            formData.append('productGroup', productGroup)
            formData.append('offeringDetails', JSON.stringify(offeringDetails))
            formData.append('status', status.toString())
            formData.append('pin', pin.toString())
            if (dateJoin) formData.append('date_join', dateJoin)
            if (moTaNgan) formData.append('mo_ta_ngan', moTaNgan)
            if (moTaDai) formData.append('mo_ta_dai', moTaDai)
            if (linkAnhBia) formData.append('link_anh_bia', linkAnhBia)
            formData.append('phi_coc', phiCoc.toString())
             formData.append('feeType', feeType)
             formData.append('voucherConfig', voucherConfig)
             formData.append('allowMbvDeduction', allowMbvDeduction ? 'true' : 'false')
             formData.append('requiresReferralActivation', requiresReferralActivation ? 'true' : 'false')
            formData.append('referralActivationThreshold', referralActivationThreshold.toString())
            formData.append('gieoHatEnabled', gieoHatEnabled ? 'true' : 'false')
            formData.append('gieoHatRate', gieoHatRate.toString())
            formData.append('gieoHatCountLate', gieoHatCountLate ? 'true' : 'false')
            formData.append('gieoHatCountMissing', gieoHatCountMissing ? 'true' : 'false')
            formData.append('gieoHatDailyOnly', gieoHatDailyOnly ? 'true' : 'false')
            formData.append('acceptedVoucherIds', JSON.stringify(acceptedVoucherIds))
            formData.append('awardVoucherIds', JSON.stringify(awardVoucherIds))
            if (teacherBankAccountId) formData.append('teacherBankAccountId', teacherBankAccountId.toString())
            if (noidungStk) formData.append('noidung_stk', noidungStk)
            if (linkZalo) formData.append('link_zalo', linkZalo)
            if (fileEmail) formData.append('file_email', fileEmail)
            if (noidungEmail) formData.append('noidung_email', noidungEmail)
            if ((isAdmin || isTeacher) && teacherId) formData.append('teacherId', teacherId)
            
            const res = await createCourseAction(formData)

            if (res.success) {
                if (productGroup === 'COURSE' && res.course?.id) {
                    await saveCourseSalesContentAction(res.course.id, { audience: salesAudience, outcomes: salesOutcomes, faq: salesFaq }).catch(() => null)
                }
                setMessage({ type: 'success', text: 'Đã tạo ' + group.singular + ' thành công!' })
                setDirty(false)
                if (productGroup !== 'COURSE' && res.course) router.replace(`/tools/courses/new?id=${res.course.id}&group=${productGroup}`)
                else setTimeout(() => router.push(group.manager), 1500)
            } else {
                setMessage({ type: 'error', text: res.error || 'Lỗi khi tạo khóa học' })
            }
        }
        
        } catch (error) { setMessage({ type: 'error', text: error instanceof Error ? error.message : 'Không lưu được dữ liệu. Vui lòng thử lại.' }) }
        finally { setLoading(false) }
    }

    const handleDeleteLesson = async (lessonId: string) => {
        // Cảnh báo rõ khi bài đã có học viên nộp: xóa bài là mất cả bài nộp.
        let submissions = 0
        try {
            const countRes = await fetch(`/api/auto-lesson/lesson-submissions?lessonId=${encodeURIComponent(lessonId)}`)
            if (countRes.ok) submissions = (await countRes.json())?.submissions || 0
        } catch { /* không đếm được thì vẫn hỏi xác nhận như cũ */ }
        const confirmText = submissions > 0
            ? `Bài học này đã có ${submissions} học viên nộp bài. Xóa bài sẽ mất luôn các bài nộp đó và không khôi phục được. Bạn có chắc chắn muốn xóa?`
            : 'Bạn có chắc chắn muốn xóa bài học này?'
        if (!window.confirm(confirmText)) return
        const res = await deleteLessonAction(lessonId)
        if (res.success) {
            setMessage({ type: 'success', text: 'Đã xóa bài học thành công!' })
            // Refresh lessons
            const courseRes = await fetch(`/api/courses/${courseId}`).then(r => r.json())
            if (courseRes && !courseRes.error) setLessons(courseRes.lessons || [])
        } else {
            setMessage({ type: 'error', text: res.error || 'Lỗi khi xóa bài học' })
        }
    }

    const [cloning, setCloning] = useState(false)
    const handleNextCohort = async () => {
        if (!courseId || cloning) return
        if (!window.confirm('Mở kỳ tiếp theo từ khóa này? Hệ thống sẽ sao chép toàn bộ thông tin và bài học sang kỳ mới (đang ẩn).')) return
        setCloning(true)
        try {
            const res = await cloneCourseNextCohortAction(Number(courseId))
            if (res.success && res.course) {
                router.push(`/tools/courses/new?id=${res.course.id}`)
            } else {
                window.alert(res.error || 'Không tạo được kỳ mới')
            }
        } finally {
            setCloning(false)
        }
    }

    return (
        <div className="min-h-screen bg-gray-50" onClickCapture={event => { if ((!dirty && !operationsDirty) || productGroup === 'COURSE') return; const anchor = (event.target as HTMLElement).closest('a'); if (anchor && anchor.target !== '_blank' && anchor.getAttribute('href')?.startsWith('/') && !window.confirm('Bạn có thay đổi chưa lưu. Rời trang này?')) { event.preventDefault(); event.stopPropagation() } }}>
            <MainHeader title={(isEditMode ? 'Quản lý ' : 'Tạo ') + group.singular} toolSlug="courses" />
            <ManagementWorkspace active={productGroup === 'DIGITAL' ? 'products' : productGroup === 'SERVICE' ? 'services' : 'courses'}>
            <nav aria-label="Nhóm nội dung" className="flex flex-wrap gap-2">{Object.entries(groupInfo).map(([key, item]) => <Link key={key} href={item.manager} className="inline-flex min-h-11 items-center rounded-xl border border-brk-outline bg-white px-4 text-base font-semibold text-brk-primary">{item.label}</Link>)}</nav>
            
            {(isEditMode || productGroup !== 'COURSE') && <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-4"><div className="flex min-w-0 items-center gap-4">{linkAnhBia && <img src={linkAnhBia} alt="" className="h-20 w-28 shrink-0 rounded-xl object-cover" />}<div><h1 className="text-2xl font-bold text-brk-primary">{nameLop || group.label}</h1><p className="mt-2 text-base text-gray-500">{idKhoa} · {group.label}{productGroup === 'COURSE' ? ` · ${lessons.length} bài giảng` : ''}</p></div></div><div className="flex flex-wrap gap-2">{isEditMode && <Link href={offeringHref(productGroup, idKhoa)} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center rounded-xl border border-brk-outline bg-white px-4 text-base font-semibold text-brk-primary">{productGroup === 'COURSE' ? 'Xem khóa học' : 'Xem trang giới thiệu'} ↗</Link>}{isEditMode && productGroup === 'COURSE' && <button type="button" onClick={handleNextCohort} disabled={cloning} className="inline-flex min-h-11 items-center rounded-xl border border-brk-outline bg-white px-4 text-base font-semibold text-brk-primary disabled:opacity-50">{cloning ? 'Đang tạo kỳ…' : 'Mở kỳ tiếp theo'}</button>}<button hidden={productGroup !== 'COURSE' || activeTab !== 'info'} type="submit" form="course-settings-form" disabled={loading || !idKhoa || !nameLop} className="min-h-11 rounded-xl bg-brk-primary px-4 text-base font-semibold text-white disabled:opacity-50">Lưu thay đổi</button></div></div>
                <nav aria-label={'Quản lý ' + group.singular} className="flex gap-2 overflow-x-auto pb-2">{(productGroup === 'COURSE' ? [{ id: 'info', label: 'Thông tin' }, { id: 'lessons', label: 'Bài giảng' }, { id: 'members', label: 'Học viên' }, { id: 'stats', label: 'Thống kê' }, { id: 'activity', label: 'Hoạt động học viên' }, { id: 'feed', label: 'Nhật ký' }, { id: 'sales', label: 'Trang bán khóa học' }] : [{ id: 'info', label: 'Thông tin' }, { id: 'sales', label: 'Trang giới thiệu' }, { id: 'resources', label: 'Nội dung sử dụng' }, { id: 'pricing', label: 'Giá & Quyền lợi' }, { id: 'members', label: 'Khách hàng' }, ...(productGroup === 'SERVICE' ? [{ id: 'operations', label: 'Vận hành' }] : []), { id: 'settings', label: 'Cài đặt thêm' }, { id: 'feed', label: 'Nhật ký' }]).map(tab => <button key={tab.id} type="button" disabled={!isEditMode && ['members', 'operations', 'feed'].includes(tab.id)} aria-current={activeTab === tab.id ? 'page' : undefined} onClick={() => selectTab(tab.id as ManagementTab)} className={`min-h-12 shrink-0 border-b-2 px-4 text-base font-semibold disabled:opacity-40 ${activeTab === tab.id ? 'border-brk-primary text-brk-primary' : 'border-transparent text-gray-500 hover:bg-white/60'}`}>{tab.label}</button>)}</nav>
                {productGroup !== 'COURSE' && <div className="flex flex-wrap items-center gap-3">{dirty && <span className="text-sm font-semibold text-amber-800">Có thay đổi chưa lưu</span>}{isEditMode && <Link href={offeringWorkspaceHref(productGroup, idKhoa)} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center rounded-xl border bg-white px-4 font-semibold text-brk-primary">Xem không gian sử dụng</Link>}{offeringForm && <button type="submit" form="course-settings-form" disabled={loading || !idKhoa || !nameLop} className="min-h-12 rounded-xl bg-brk-primary px-5 font-semibold text-white disabled:opacity-40">{loading ? 'Đang lưu…' : 'Lưu thay đổi'}</button>}</div>}
            </div>}
            
            <div className="space-y-6 pb-12">
                <Link href={group.manager} className="inline-flex items-center gap-2 text-base font-semibold text-brk-muted hover:text-brk-primary transition-colors">
                    <ArrowLeft className="w-4 h-4" /> Quay lại danh sách
                </Link>
                
                {isEditMode && activeTab === 'activity' && <CourseManagementActivity courseId={Number(courseId)} onOpenStudent={id => { setInitialStudentId(id); selectTab('members') }} />}
                {isEditMode && visitedRoster && <div hidden={activeTab !== 'members' && activeTab !== 'stats'}>{productGroup === 'COURSE' ? <CourseRosterWorkspace key={courseId} courseId={Number(courseId)} courseName={nameLop} tab={activeTab === 'stats' ? 'stats' : 'members'} initialStudentId={initialStudentId} onActivity={() => selectTab('activity')} /> : <OfferingCustomers key={courseId} slug={idKhoa} legacyPanel={<CourseRosterWorkspace courseId={Number(courseId)} courseName={nameLop} tab="members" />} />}</div>}
                {isEditMode && activeTab === 'feed' && <div className="rounded-2xl border bg-white"><CourseActivityFeedTab courseId={Number(courseId)} showAllActivity /></div>}
                {isEditMode && productGroup !== 'COURSE' && <div hidden={activeTab !== 'info'}><WiCourseProjects key={courseId} courseId={courseId!} subjectLabel={group.singular} /></div>}
                {isEditMode && visitedSales && idKhoa && <div hidden={activeTab !== 'sales'}><CourseSalesPagePanel publicHref={offeringHref(productGroup, idKhoa)} onPublished={() => { if(productGroup !== 'COURSE') setOfferingDetails(current => ({...current,salesLayout:'TEMPLATE'})) }} slug={idKhoa} courseName={nameLop} courseId={courseId ? Number(courseId) : undefined} canEdit={isAdmin || isTeacher} /></div>}
                {productGroup !== 'COURSE' && message && <p role={message.type === 'error' ? 'alert' : 'status'} className={`rounded-xl border p-4 ${message.type === 'error' ? 'bg-red-50 text-red-900' : 'bg-green-50 text-green-950'}`}>{message.text}</p>}
                {isEditMode && productGroup === 'SERVICE' && visitedOperations && <div hidden={activeTab !== 'operations'}><OfferingServiceOperations slug={idKhoa} courseId={Number(courseId)} onDirtyChange={setOperationsDirty} preferBookings={['COACHING', 'CONSULTING'].includes(offeringDetails.kind) || offeringDetails.workspaceLayout === 'SESSIONS'} /></div>}
                <div hidden={productGroup === 'COURSE' ? isEditMode && activeTab !== 'info' : !offeringForm} className={isEditMode && productGroup === 'COURSE' ? "grid grid-cols-1 items-start gap-4 xl:grid-cols-[160px_minmax(0,1fr)_260px]" : "space-y-5"}>
                {isEditMode && productGroup === 'COURSE' && <nav aria-label="Nhóm thông tin khóa học" className="flex gap-1 overflow-x-auto rounded-2xl border border-brk-outline bg-white p-2 xl:flex-col">{([{ id: 'basic', label: 'Thông tin cơ bản' }, { id: 'description', label: 'Mô tả & hình ảnh' }, { id: 'payment', label: 'Thanh toán & kích hoạt' }, { id: 'voucher', label: 'Voucher' }, { id: 'email', label: 'Email & Zalo' }] as const).map(group => <button key={group.id} type="button" aria-pressed={infoGroup === group.id} onClick={() => setInfoGroup(group.id)} className={`min-h-11 shrink-0 rounded-xl px-3 text-left text-sm ${infoGroup === group.id ? 'bg-brk-background font-bold text-brk-primary' : 'text-gray-500 hover:bg-gray-50'}`}>{group.label}</button>)}</nav>}
                <form id="course-settings-form" onChangeCapture={event => { if (productGroup !== 'COURSE' && (event.target as unknown as HTMLInputElement).type !== 'search') setDirty(true) }} onSubmit={handleSubmit} onInvalid={event => { if (productGroup !== 'COURSE') { const part = (event.target as HTMLElement).closest<HTMLElement>('[data-offering-section]')?.dataset.offeringSection; const key = (event.target as HTMLElement).closest<HTMLElement>('[data-info-group]')?.dataset.infoGroup; setActiveTab((part || ({ basic: 'info', description: 'sales', payment: 'pricing', voucher: 'settings', email: 'settings' }[key || ''] || 'info')) as ManagementTab); return } const group = (event.target as HTMLElement).closest<HTMLElement>('[data-info-group]')?.dataset.infoGroup; if (group === 'offering') { setInfoGroup('basic'); setActiveTab('info') } else if (group === 'basic' || group === 'description' || group === 'payment' || group === 'voucher' || group === 'email') { setInfoGroup(group); setActiveTab('info') } }} className="space-y-8">
                {/* Giữ form được mount để không mất dữ liệu khi chuyển nhóm / tab. */}
                <div data-info-group="basic" hidden={!showInfoGroup('basic')} className="space-y-5">
                {/* SECTION 1: THÔNG TIN CƠ BẢN */}
                <div className="bg-white rounded-2xl p-4 sm:p-6 shadow-sm border border-brk-outline">
                    <h2 className="text-lg font-black text-gray-900 mb-6 uppercase tracking-tight flex items-center gap-2">
                        <BookOpen className="w-5 h-5 text-blue-500" /> Thông tin cơ bản *
                    </h2>
                    
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                        <div className="space-y-1.5">
                            <label className="text-sm font-semibold text-gray-600 ml-1">{productGroup === 'COURSE' ? 'Tên khóa học chung — các kỳ dùng chung' : `Tên ${group.singular}`} *</label>
                            <input
                                data-help-id="input-class-name"
                                type="text"
                                value={nameLop}
                                onChange={(e) => setNameLop(e.target.value)}
                                className="w-full bg-gray-50 border border-gray-100 rounded-2xl px-4 py-3 text-sm font-bold outline-none"
                                placeholder={productGroup === 'COURSE' ? 'Ví dụ: Kích Hoạt Dòng Tiền' : 'Tên lớp...'}
                                required
                            />
                            {productGroup === 'COURSE' && <p className="text-xs text-gray-500 ml-1">Các kỳ K01, K02, K03… của cùng một khóa học ghi giống hệt nhau ở ô này — hệ thống dựa vào ô này để gom các kỳ lại với nhau.</p>}
                        </div>
                        <div className="space-y-1.5">
                            <label className="text-sm font-semibold text-gray-600 ml-1">Mã {group.singular} *</label>
                            <input 
                                type="text" 
                                value={idKhoa} 
                                onChange={(e) => setIdKhoa(e.target.value.toUpperCase())} 
                                className="w-full bg-gray-50 border border-gray-100 rounded-2xl px-4 py-3 text-sm font-bold outline-none" 
                                placeholder="VD: SK_NP5" 
                                required 
                            />
                        </div>
                    </div>
                    
                    <div hidden={productGroup !== 'COURSE'} className="space-y-1.5 mt-4">
                        <label className="text-[10px] font-black uppercase text-gray-400 ml-1">Tên kỳ này</label>
                        <input 
                            type="text" 
                            value={nameKhoa} 
                            onChange={(e) => setNameKhoa(e.target.value)} 
                            className="w-full bg-gray-50 border border-gray-100 rounded-2xl px-4 py-3 text-sm font-bold outline-none" 
                            placeholder="Ví dụ: Kích Hoạt Dòng Tiền K02" 
                        />
                        <p className="text-xs text-gray-500 ml-1">Tên riêng của kỳ này, có số kỳ ở cuối. Mỗi kỳ một tên khác nhau.</p>
                    </div>
                    
                        <div className="space-y-1.5 mt-4">
                            <label className="text-[10px] font-black uppercase text-gray-400 ml-1">Danh mục</label>
                            <select
                                value={categoryId ?? ''}
                                onChange={(e) => setCategoryId(e.target.value ? parseInt(e.target.value) : null)}
                                className="w-full bg-gray-50 border border-gray-100 rounded-2xl px-4 py-3 text-sm font-bold outline-none"
                            >
                                <option value="">Khác</option>
                                {categories.map((cat: any) => (
                                    <option key={cat.id} value={cat.id}>{cat.name}</option>
                                ))}
                            </select>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mt-4">
                            <div hidden={productGroup !== 'COURSE'} className="space-y-1.5">
                                <label className="text-[10px] font-black uppercase text-gray-400 ml-1">Loại khóa học</label>
                                <select
                                    value={type}
                                    onChange={(e) => setType(e.target.value)}
                                    className="w-full bg-gray-50 border border-gray-100 rounded-2xl px-4 py-3 text-sm font-bold outline-none"
                                >
                                    <option value="NORMAL">Bình thường</option>
                                    <option value="CHALLENGE">Thử thách</option>
                                    <option value="LIB">Tài liệu (LIB)</option>
                                    <option value="SYS">Hệ thống (SYS)</option>
                                </select>
                                {isEditMode && type === 'LIB' && (
                                    <Link
                                        href={`/tools/courses/${courseId}/lib-access`}
                                        className="inline-flex items-center gap-1.5 mt-1 text-[11px] font-bold text-purple-600 hover:text-purple-700 hover:underline"
                                    >
                                        <Mail className="w-3 h-3" /> Quản lý Whitelist Email
                                    </Link>
                                )}
                            </div>
                            <div className="space-y-1.5">
                                <label className="text-[10px] font-black uppercase text-gray-400 ml-1">Nhóm sản phẩm</label>
                                <select
                                    value={productGroup}
                                    onChange={(e) => { const next = normalizeProductGroup(e.target.value); setProductGroup(next); setOfferingDetails(value => ({ ...value, kind: 'OTHER', ...(next === 'SERVICE' && !value.service && !isEditMode ? { service: serviceSchema.parse({ saleMode: 'QUOTE', model: 'PROJECT' }) } : {}) })) }}
                                    className="w-full bg-gray-50 border border-gray-100 rounded-2xl px-4 py-3 text-sm font-bold outline-none"
                                >
                                    <option value="COURSE">Khóa học</option>
                                    <option value="DIGITAL">Sản phẩm số (App / Ebook / Công cụ)</option>
                                    <option value="SERVICE">Dịch vụ (Coaching / Tư vấn)</option>
                                </select>
                                <p className="text-[11px] text-gray-400 ml-1">Khóa học hiện ở trang Khóa học; Sản phẩm số hiện ở trang Sản phẩm; Dịch vụ hiện ở trang Dịch vụ.</p>
                            </div>
                            <div hidden={isEditMode} className="space-y-1.5">
                                <label className="text-[10px] font-black uppercase text-gray-400 ml-1">Trạng thái</label>
                                <div className="flex items-center gap-3 bg-gray-50 border border-gray-100 rounded-2xl px-4 py-3">
                                    <label className="flex items-center gap-2 cursor-pointer">
                                        <input
                                            type="checkbox"
                                            checked={status}
                                            onChange={(e) => setStatus(e.target.checked)}
                                            className="w-5 h-5 rounded"
                                        />
                                        <span className="text-sm font-bold">{status ? 'Hiển thị' : 'Ẩn'}</span>
                                    </label>
                                </div>
                            </div>
                            <div className="space-y-1.5">
                                <label className="text-[10px] font-black uppercase text-gray-400 ml-1">Ghim (0=không)</label>
                                <input
                                    type="number"
                                    value={pin}
                                    onChange={(e) => setPin(parseInt(e.target.value) || 0)}
                                    className="w-full bg-gray-50 border border-gray-100 rounded-2xl px-4 py-3 text-sm font-bold outline-none"
                                />
                            </div>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 mt-4">
                            <div hidden={productGroup !== 'COURSE'} className="space-y-1.5">
                                <label className="text-[10px] font-black uppercase text-gray-400 ml-1">Ngày khai giảng</label>
                                <input
                                    type="date"
                                    value={dateJoin}
                                    onChange={(e) => setDateJoin(e.target.value)}
                                    className="w-full bg-gray-50 border border-gray-100 rounded-2xl px-4 py-3 text-sm font-bold outline-none"
                                />
                            </div>
                            {(isAdmin || isTeacher) && (
                                <div className="space-y-1.5">
                                    <label className="text-sm font-semibold text-gray-600 ml-1">{productGroup === 'COURSE' ? 'Giảng viên' : 'Người phụ trách / chuyên gia'}</label>
                                    <select
                                        value={teacherId}
                                        onChange={(e) => setTeacherId(e.target.value)}
                                        className="w-full bg-gray-50 border border-gray-100 rounded-2xl px-4 py-3 text-sm font-bold outline-none"
                                    >
                                        <option value="">Tự động (session)</option>
                                        {teachers.map((t: any) => (
                                            <option key={t.id} value={t.id}>[#{t.id}] {t.name || t.email}</option>
                                        ))}
                                    </select>
                                </div>
                            )}
                        </div>

                </div>
                </div><div data-info-group="offering" hidden={productGroup !== 'COURSE' && !['info', 'sales', 'resources', 'pricing'].includes(activeTab)}><OfferingFields canManageDomains={isAdmin} group={productGroup} value={offeringDetails} onChange={value => { setOfferingDetails(value); setDirty(true) }} courseId={courseId || undefined} teacherId={teacherId} section={productGroup === 'COURSE' ? 'all' : (['info', 'sales', 'resources', 'pricing'].includes(activeTab) ? activeTab as 'info' | 'sales' | 'resources' | 'pricing' : 'info')} existing={lessons} onEditExisting={item => setSelectedLesson(item)} /></div><div data-info-group="voucher" hidden={!showInfoGroup('voucher')} className="rounded-2xl border border-brk-outline bg-white p-5"><h2 className="text-lg font-bold">Voucher</h2>
                        <div className="space-y-4 mt-4">
                            <div>
                                <label className="text-[10px] font-black uppercase text-gray-400 ml-1">Voucher áp dụng cho khóa này</label>
                                <div className="mt-2">
                                    {acceptedVoucherIds.length > 0 && (
                                        <div className="flex flex-wrap gap-1.5 mb-2">
                                            {acceptedVoucherIds.map(vId => {
                                                const v = allVouchers.find((x: any) => x.id === vId)
                                                if (!v) return null
                                                return (
                                                    <span key={vId} className="inline-flex items-center gap-1 px-2.5 py-1 bg-blue-50 text-blue-700 border border-blue-200 rounded-lg text-xs font-bold">
                                                        {v.name} <span className="text-blue-400 text-[10px]">({v.type})</span>
                                                        <button type="button" onClick={() => setAcceptedVoucherIds(acceptedVoucherIds.filter(id => id !== vId))} className="ml-0.5 text-blue-400 hover:text-blue-700"><X className="w-3 h-3" /></button>
                                                    </span>
                                                )
                                            })}
                                        </div>
                                    )}
                                    <div className="relative">
                                        <button type="button" onClick={() => setShowAcceptedDropdown(!showAcceptedDropdown)} className="inline-flex items-center gap-1 px-3 py-1.5 bg-gray-50 border border-dashed border-gray-300 rounded-lg text-xs font-bold text-gray-500 hover:bg-gray-100 hover:border-gray-400 transition-all">
                                            <Plus className="w-3.5 h-3.5" /> Thêm voucher
                                        </button>
                                        {showAcceptedDropdown && (
                                            <div className="absolute z-50 mt-1 w-64 bg-white border border-gray-200 rounded-xl shadow-lg max-h-48 overflow-y-auto">
                                                {allVouchers.filter((v: any) => !acceptedVoucherIds.includes(v.id)).length === 0 ? (
                                                    <p className="px-3 py-2 text-xs text-gray-400">Đã thêm tất cả</p>
                                                ) : (
                                                    allVouchers.filter((v: any) => !acceptedVoucherIds.includes(v.id)).map((v: any) => (
                                                        <button key={v.id} type="button" onClick={() => { setAcceptedVoucherIds([...acceptedVoucherIds, v.id]); setShowAcceptedDropdown(false) }} className="w-full text-left px-3 py-2 hover:bg-blue-50 flex items-center gap-2 text-xs font-bold text-gray-700 transition-colors">
                                                            <Plus className="w-3 h-3 text-blue-500" />
                                                            <span>{v.name}</span>
                                                            <span className="text-[10px] text-gray-400 ml-auto">({v.type})</span>
                                                        </button>
                                                    ))
                                                )}
                                            </div>
                                        )}
                                    </div>
                                </div>
                            </div>
                            <div>
                                <label className="text-[10px] font-black uppercase text-gray-400 ml-1">Voucher thưởng khi kích hoạt</label>
                                <div className="mt-2">
                                    {awardVoucherIds.length > 0 && (
                                        <div className="flex flex-wrap gap-1.5 mb-2">
                                            {awardVoucherIds.map(vId => {
                                                const v = allVouchers.find((x: any) => x.id === vId)
                                                if (!v) return null
                                                return (
                                                    <span key={vId} className="inline-flex items-center gap-1 px-2.5 py-1 bg-purple-50 text-purple-700 border border-purple-200 rounded-lg text-xs font-bold">
                                                        {v.name} <span className="text-purple-400 text-[10px]">({v.type})</span>
                                                        <button type="button" onClick={() => setAwardVoucherIds(awardVoucherIds.filter(id => id !== vId))} className="ml-0.5 text-purple-400 hover:text-purple-700"><X className="w-3 h-3" /></button>
                                                    </span>
                                                )
                                            })}
                                        </div>
                                    )}
                                    <div className="relative">
                                        <button type="button" onClick={() => setShowAwardDropdown(!showAwardDropdown)} className="inline-flex items-center gap-1 px-3 py-1.5 bg-gray-50 border border-dashed border-gray-300 rounded-lg text-xs font-bold text-gray-500 hover:bg-gray-100 hover:border-gray-400 transition-all">
                                            <Plus className="w-3.5 h-3.5" /> Thêm voucher
                                        </button>
                                        {showAwardDropdown && (
                                            <div className="absolute z-50 mt-1 w-64 bg-white border border-gray-200 rounded-xl shadow-lg max-h-48 overflow-y-auto">
                                                {allVouchers.filter((v: any) => !awardVoucherIds.includes(v.id)).length === 0 ? (
                                                    <p className="px-3 py-2 text-xs text-gray-400">Đã thêm tất cả</p>
                                                ) : (
                                                    allVouchers.filter((v: any) => !awardVoucherIds.includes(v.id)).map((v: any) => (
                                                        <button key={v.id} type="button" onClick={() => { setAwardVoucherIds([...awardVoucherIds, v.id]); setShowAwardDropdown(false) }} className="w-full text-left px-3 py-2 hover:bg-purple-50 flex items-center gap-2 text-xs font-bold text-gray-700 transition-colors">
                                                            <Plus className="w-3 h-3 text-purple-500" />
                                                            <span>{v.name}</span>
                                                            <span className="text-[10px] text-gray-400 ml-auto">({v.type})</span>
                                                        </button>
                                                    ))
                                                )}
                                            </div>
                                        )}
                                    </div>
                                </div>
                            </div>
                        </div>

                </div><div data-info-group="description" hidden={!showInfoGroup('description')} className="space-y-5">
                {/* SECTION 2: MÔ TẢ & HÌNH ẢNH */}
                <div className="bg-white rounded-2xl p-4 sm:p-6 shadow-sm border border-brk-outline">
                    <h2 className="text-lg font-black text-gray-900 mb-6 uppercase tracking-tight flex items-center gap-2">
                        <Settings className="w-5 h-5 text-green-500" /> Mô tả & Hình ảnh
                    </h2>
                    
                    <div className="space-y-1.5">
                        <label className="text-[10px] font-black uppercase text-gray-400 ml-1">Mô tả ngắn (Enter để xuống dòng)</label>
                        <textarea 
                            value={moTaNgan} 
                            onChange={(e) => setMoTaNgan(e.target.value)}
                            onKeyDown={(e) => handleTextareaKeyDown(e, setMoTaNgan)}
                            rows={3}
                            className="w-full bg-gray-50 border border-gray-100 rounded-2xl px-4 py-3 text-sm outline-none resize-y" 
                            placeholder="Mô tả ngắn gọn... (Enter để xuống dòng sẽ tự thêm <br>)" 
                        />
                    </div>
                    
                    <div className="space-y-1.5 mt-4">
                        <label className="text-[10px] font-black uppercase text-gray-400 ml-1">Mô tả dài (Enter để xuống dòng)</label>
                        <textarea
                            value={moTaDai}
                            onChange={(e) => setMoTaDai(e.target.value)}
                            onKeyDown={(e) => handleTextareaKeyDown(e, setMoTaDai)}
                            rows={5}
                            className="w-full bg-gray-50 border border-gray-100 rounded-2xl px-4 py-3 text-sm outline-none resize-y"
                            placeholder="Mô tả chi tiết khóa học... (Enter để xuống dòng sẽ tự thêm <br>)"
                        />
                    </div>

                    {productGroup === 'COURSE' && (
                    <div className="mt-6 space-y-4 rounded-2xl border border-dashed border-gray-200 bg-gray-50/60 p-4">
                        <div>
                            <h3 className="text-sm font-black text-gray-900">Nội dung trang bán hàng (không bắt buộc)</h3>
                            <p className="mt-1 text-xs leading-5 text-gray-500">Ba ô này giúp trang bán khóa học mặc định đầy đủ hơn mà không cần dựng trang riêng. Ô nào để trống thì mục đó không hiện trên trang.</p>
                        </div>
                        <div className="space-y-1.5">
                            <label className="text-[10px] font-black uppercase text-gray-400 ml-1">Khóa học dành cho ai (mỗi dòng một ý)</label>
                            <textarea
                                value={salesAudience}
                                onChange={(e) => setSalesAudience(e.target.value)}
                                rows={4}
                                className="w-full bg-white border border-gray-100 rounded-2xl px-4 py-3 text-sm outline-none resize-y"
                                placeholder={'Người mới bắt đầu, chưa có nền tảng\nChủ shop muốn tự chạy quảng cáo\n…'}
                            />
                        </div>
                        <div className="space-y-1.5">
                            <label className="text-[10px] font-black uppercase text-gray-400 ml-1">Học xong làm được gì (mỗi dòng một ý)</label>
                            <textarea
                                value={salesOutcomes}
                                onChange={(e) => setSalesOutcomes(e.target.value)}
                                rows={4}
                                className="w-full bg-white border border-gray-100 rounded-2xl px-4 py-3 text-sm outline-none resize-y"
                                placeholder={'Tự dựng được trang bán hàng hoàn chỉnh\nBiết cách viết nội dung thu hút khách\n…'}
                            />
                        </div>
                        <div className="space-y-1.5">
                            <label className="text-[10px] font-black uppercase text-gray-400 ml-1">Câu hỏi thường gặp (mỗi câu một đoạn: dòng đầu là câu hỏi, các dòng sau là câu trả lời, cách nhau một dòng trống)</label>
                            <textarea
                                value={salesFaq}
                                onChange={(e) => setSalesFaq(e.target.value)}
                                rows={5}
                                className="w-full bg-white border border-gray-100 rounded-2xl px-4 py-3 text-sm outline-none resize-y"
                                placeholder={'Học trong bao lâu?\nBạn học online và xem lại bài không giới hạn thời gian.\n\nChưa có kinh nghiệm có học được không?\nĐược, khóa học đi từ cơ bản dành cho người mới.'}
                            />
                        </div>
                    </div>
                    )}
                    
                    <div className="space-y-1.5 mt-4">
                        <label className="text-[10px] font-black uppercase text-gray-400 ml-1">Link ảnh bìa</label>
                        <div className="flex gap-2">
                            <input 
                                 type="text" 
                                 value={linkAnhBia} 
                                 onChange={(e) => setLinkAnhBia(e.target.value)} 
                                 className="flex-1 bg-gray-50 border border-gray-100 rounded-2xl px-4 py-3 text-sm font-bold outline-none" 
                                 placeholder="https://... hoặc /uploads/courses/..." 
                             />
                            <label className="flex items-center gap-2 px-4 py-3 bg-blue-50 text-blue-600 rounded-2xl cursor-pointer hover:bg-blue-100 transition-all text-sm font-bold whitespace-nowrap">
                                <Upload className="w-4 h-4" />
                                {uploadingImage ? 'Đang tải...' : 'Upload'}
                                <input 
                                    type="file" 
                                    accept="image/*" 
                                    onChange={handleImageUpload} 
                                    className="hidden" 
                                    disabled={uploadingImage}
                                />
                            </label>
                        </div>
                        {linkAnhBia && (
                            <div className="mt-2 bg-gray-50 rounded-2xl p-4 flex justify-center">
                                <img src={linkAnhBia} alt="Preview" className="max-w-full max-h-96 object-contain rounded-xl" />
                            </div>
                        )}
                    </div>
                </div>
                
                </div><div data-info-group="payment" hidden={!showInfoGroup('payment')}>
                {/* SECTION 3: HỌC PHÍ & THANH TOÁN */}
                <div className="bg-white rounded-2xl p-4 sm:p-6 shadow-sm border border-brk-outline">
                    <h2 className="text-lg font-black text-gray-900 mb-6 uppercase tracking-tight flex items-center gap-2">
                        <DollarSign className="w-5 h-5 text-yellow-500" /> {productGroup === 'COURSE' ? 'Học phí & Thanh toán' : productGroup === 'SERVICE' && isQuoteService(offeringDetails) ? 'Tài khoản nhận tiền báo giá' : 'Giá & Thanh toán'}
                    </h2>
                    
                    {teacherBankAccounts.length > 0 && (
                        <div className="space-y-1.5 mb-4">
                            <label className="text-[10px] font-black uppercase text-gray-400 ml-1">Chọn từ tài khoản đã lưu</label>
                            <select
                                value={teacherBankAccountId ?? ''}
                                onChange={(e) => {
                                    const id = e.target.value ? parseInt(e.target.value) : null
                                    setTeacherBankAccountId(id)
                                }}
                                className="w-full bg-gray-50 border border-gray-100 rounded-2xl px-4 py-3 text-sm font-bold outline-none"
                            >
                                <option value="">Chọn tài khoản...</option>
                                {teacherBankAccounts.map((acc: any) => (
                                    <option key={acc.id} value={acc.id}>
                                        {acc.accountHolder} - {acc.accountNumber} {acc.bankName ? `(${acc.bankName})` : ''} {acc.isDefault ? '(Mặc định)' : ''}
                                    </option>
                                ))}
                            </select>
                        </div>
                    )}
                    {teacherBankAccounts.length === 0 && teacherId && (
                        <div className="mb-4 p-4 bg-yellow-50 border border-yellow-200 rounded-2xl text-xs text-yellow-700 font-bold">
                            ⚠️ Giáo viên này chưa cấu hình tài khoản ngân hàng nào trên hệ thống.
                            Vui lòng cấu hình tài khoản ngân hàng cho giáo viên này tại mục quản lý User hoặc Bank Accounts trước.
                        </div>
                    )}
                    {productGroup === 'SERVICE' && isQuoteService(offeringDetails) && <p className="rounded-xl bg-green-50 p-4 text-sm">Chọn tài khoản ngân hàng nhận tiền. Giá và các đợt thanh toán được nhập riêng khi lập báo giá từ yêu cầu CRM, không nhập giá cố định ở đây.</p>}
                    <div hidden={productGroup === 'SERVICE' && isQuoteService(offeringDetails)}>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                        <div className="space-y-1.5">
                            <label className="text-sm font-semibold text-gray-600 ml-1">{productGroup === 'COURSE' ? 'Học phí' : 'Giá bán'} (VND)</label>
                            <input
                                data-help-id="input-course-fee"
                                type="number"
                                value={phiCoc}
                                onChange={(e) => setPhiCoc(parseInt(e.target.value) || 0)}
                                className="w-full bg-gray-50 border border-gray-100 rounded-2xl px-4 py-3 text-sm font-bold outline-none"
                            />
                        </div>
                        <div className="space-y-1.5">
                            <label className="text-[10px] font-black uppercase text-gray-400 ml-1">Dạng phí</label>
                            <select value={feeType} onChange={(e) => setFeeType(e.target.value)} className="w-full bg-gray-50 border border-gray-100 rounded-2xl px-4 py-3 text-sm font-bold outline-none">
                                <option value="MIEN_PHI">Miễn phí</option>
                                <option value="PHI_TUY_TINH">Phí tùy tâm</option>
                                <option value="PHI_CAM_KET">Phí cam kết</option>
                                <option value="PHI_DONG_HANH">Phí đồng hành</option>
                                <option value="PHI_TOI_THIEU">Phí tối thiểu</option>
                            </select>
                        </div>
                        <div className="space-y-1.5">
                            <label className="text-[10px] font-black uppercase text-gray-400 ml-1">Áp dụng Voucher</label>
                            <select value={voucherConfig} onChange={(e) => setVoucherConfig(e.target.value)} className="w-full bg-gray-50 border border-gray-100 rounded-2xl px-4 py-3 text-sm font-bold outline-none">
                                <option value="NONE">Không áp dụng</option>
                                <option value="WALLET">Áp dụng - ví MBV</option>
                                <option value="SPECIAL">Áp dụng các Voucher đặc biệt (ví dụ: MB1, ...)</option>
                            </select>
                        </div>
                        <div className="space-y-1.5 mt-3">
                            <label className="text-[10px] font-black uppercase text-gray-400 ml-1">Trừ MBV khi thanh toán</label>
                            <label className="inline-flex items-center gap-2 mt-1 cursor-pointer">
                                <input type="checkbox" checked={allowMbvDeduction} onChange={(e) => setAllowMbvDeduction(e.target.checked)} className="w-4 h-4 rounded" />
                                <span className="text-sm font-bold text-gray-600">Cho phép trừ MBV</span>
                            </label>
                        </div>
                        <div className="space-y-1.5">
                            <label className="text-[10px] font-black uppercase text-gray-400 ml-1">Yêu cầu kích hoạt referral</label>
                            <label className="inline-flex items-center gap-2 mt-1 cursor-pointer">
                                <input type="checkbox" checked={requiresReferralActivation} onChange={(e) => setRequiresReferralActivation(e.target.checked)} className="w-4 h-4 rounded" />
                                <span className="text-sm font-bold text-gray-600">Bật điều kiện giới thiệu</span>
                            </label>
                        </div>
                    </div>
                    
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 mt-4">
                        <div className="space-y-1.5">
                            <label className="text-[10px] font-black uppercase text-gray-400 ml-1">Số lượng thành viên kích hoạt cần thiết</label>
                            <input type="number" value={referralActivationThreshold} onChange={(e) => setReferralActivationThreshold(parseInt(e.target.value) || 0)} className="w-full bg-gray-50 border border-gray-100 rounded-2xl px-4 py-3 text-sm font-bold outline-none" min={0} />
                        </div>
                    </div>
                    
                    <div className="space-y-1.5 mt-4">
                        <label className="text-[10px] font-black uppercase text-gray-400 ml-1">Nội dung chuyển khoản</label>
                        <input 
                            type="text" 
                            value={noidungStk} 
                            onChange={(e) => setNoidungStk(e.target.value)} 
                            className="w-full bg-gray-50 border border-gray-100 rounded-2xl px-4 py-3 text-sm font-bold outline-none" 
                            placeholder="Nội dung..." 
                        />
                    </div>

                    {/* GIEO HẠT CAM KẾT (GĐ1) — chỉ áp dụng cho khóa học */}
                    <div hidden={productGroup !== 'COURSE'} className="mt-6 rounded-2xl border border-green-200 bg-green-50/60 p-4">
                        <div className="flex items-center justify-between gap-3 flex-wrap">
                            <label className="text-sm font-black text-gray-800 flex items-center gap-2">🌱 Gieo hạt cam kết</label>
                            <label className="inline-flex items-center gap-2 cursor-pointer">
                                <input type="checkbox" checked={gieoHatEnabled} onChange={(e) => setGieoHatEnabled(e.target.checked)} className="w-4 h-4 rounded" />
                                <span className="text-sm font-bold text-gray-600">Bật gieo hạt cho khóa này</span>
                            </label>
                        </div>
                        <p className="text-[11px] text-gray-500 mt-1.5">Khi bật, học viên thấy biểu tượng gieo hạt trong giao diện học: hệ thống tự tính số buổi nộp muộn / chưa nộp tính đến hết hôm qua và số tiền tương ứng để học viên đối chiếu.</p>
                        {feeType === 'PHI_CAM_KET' && !gieoHatEnabled && (
                            <p className="text-[11px] font-bold text-amber-600 mt-1.5">Khóa đang chọn dạng phí “Phí cam kết” — nên bật gieo hạt.</p>
                        )}
                        {gieoHatEnabled && (
                            <div className="mt-4 space-y-4">
                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                                    <div className="space-y-1.5">
                                        <label className="text-[10px] font-black uppercase text-gray-400 ml-1">Mức gieo hạt mỗi buổi phạm (VND)</label>
                                        <input type="number" min={0} step={1000} value={gieoHatRate} onChange={(e) => setGieoHatRate(parseInt(e.target.value) || 0)} className="w-full bg-white border border-gray-200 rounded-2xl px-4 py-3 text-sm font-bold outline-none" />
                                    </div>
                                </div>
                                <div className="flex flex-wrap gap-x-6 gap-y-2">
                                    <label className="inline-flex items-center gap-2 cursor-pointer">
                                        <input type="checkbox" checked={gieoHatCountLate} onChange={(e) => setGieoHatCountLate(e.target.checked)} className="w-4 h-4 rounded" />
                                        <span className="text-sm font-bold text-gray-600">Tính buổi nộp muộn</span>
                                    </label>
                                    <label className="inline-flex items-center gap-2 cursor-pointer">
                                        <input type="checkbox" checked={gieoHatCountMissing} onChange={(e) => setGieoHatCountMissing(e.target.checked)} className="w-4 h-4 rounded" />
                                        <span className="text-sm font-bold text-gray-600">Tính buổi chưa nộp</span>
                                    </label>
                                    <label className="inline-flex items-center gap-2 cursor-pointer">
                                        <input type="checkbox" checked={gieoHatDailyOnly} onChange={(e) => setGieoHatDailyOnly(e.target.checked)} className="w-4 h-4 rounded" />
                                        <span className="text-sm font-bold text-gray-600">Chỉ tính bài thử thách hằng ngày</span>
                                    </label>
                                </div>
                            </div>
                        )}
                    </div>
                    </div>
                </div>
                
                </div><div data-info-group="email" hidden={!showInfoGroup('email')}>
                {/* SECTION 4: EMAIL & ZALO */}
                <div className="bg-white rounded-2xl p-4 sm:p-6 shadow-sm border border-brk-outline">
                    <h2 className="text-lg font-black text-gray-900 mb-6 uppercase tracking-tight flex items-center gap-2">
                        <Upload className="w-5 h-5 text-purple-500" /> Email & Zalo
                    </h2>
                    
                    <div className="space-y-1.5">
                        <label className="text-[10px] font-black uppercase text-gray-400 ml-1">Link nhóm Zalo</label>
                        <input 
                            type="url" 
                            value={linkZalo} 
                            onChange={(e) => setLinkZalo(e.target.value)} 
                            className="w-full bg-gray-50 border border-gray-100 rounded-2xl px-4 py-3 text-sm font-bold outline-none" 
                            placeholder="https://zalo.me/..." 
                        />
                    </div>
                    
                    <div className="space-y-1.5 mt-4">
                        <label className="text-[10px] font-black uppercase text-gray-400 ml-1">File email đính kèm</label>
                        <input 
                            type="text" 
                            value={fileEmail} 
                            onChange={(e) => setFileEmail(e.target.value)} 
                            className="w-full bg-gray-50 border border-gray-100 rounded-2xl px-4 py-3 text-sm font-bold outline-none" 
                            placeholder="Path to file..." 
                        />
                    </div>
                    
                    <div className="space-y-1.5 mt-4">
                        <label className="text-[10px] font-black uppercase text-gray-400 ml-1">Nội dung email kích hoạt</label>
                        <textarea 
                            value={noidungEmail} 
                            onChange={(e) => setNoidungEmail(e.target.value)} 
                            rows={4}
                            className="w-full bg-gray-50 border border-gray-100 rounded-2xl px-4 py-3 text-sm outline-none" 
                            placeholder="Nội dung email..." 
                        />
                    </div>
                </div>
                
                </div>
                {message && (
                    <div className={`p-4 rounded-2xl flex items-center gap-3 text-xs font-bold ${message.type === 'success' ? 'bg-green-50 text-green-700' : 'bg-red-50 text-red-700'}`}>
                        {message.type === 'success' ? <CheckCircle2 className="w-4 h-4" /> : <AlertCircle className="w-4 h-4" />}
                        {message.text}
                    </div>
                )}
                
                <button
                    data-help-id="btn-create-course"
                    type="submit"
                    disabled={loading || !idKhoa || !nameLop}
                    className="w-full bg-brk-primary text-white py-4 rounded-2xl font-black uppercase tracking-widest flex items-center justify-center gap-2 shadow-lg active:scale-95 transition-all disabled:opacity-50 disabled:cursor-not-allowed"
                >
                    {loading ? <Loader2 className="w-5 h-5 animate-spin" /> : <BookOpen className="w-5 h-5" />}
                    {isEditMode ? 'Lưu ' + group.singular : 'Tạo ' + group.singular}
                </button>
                </form>
                {isEditMode && (productGroup === 'COURSE' || ['info', 'sales'].includes(activeTab)) && <aside className="space-y-4"><section className="rounded-2xl border border-brk-outline bg-white p-5"><h2 className="font-bold">Hiển thị {group.singular}</h2><label className="mt-4 flex min-h-11 items-center justify-between gap-3 text-base"><span>{status ? 'Đang hiển thị công khai' : 'Đang ẩn'}</span><input type="checkbox" aria-label={'Hiển thị ' + group.singular} checked={status} onChange={event => { setStatus(event.target.checked); if (productGroup !== 'COURSE') setDirty(true) }} className="h-5 w-5 accent-green-700" /></label><p className="mt-2 text-sm leading-5 text-gray-500">Bấm Lưu thay đổi để áp dụng.</p>{productGroup === 'COURSE' && <button type="button" onClick={() => selectTab('sales')} className="mt-4 min-h-11 text-sm font-semibold text-brk-primary">Thiết lập trang bán khóa học →</button>}</section>{productGroup === 'COURSE' && <><WiCourseProjects key={courseId} courseId={courseId!} compact /><CourseSalesPagePanel slug={idKhoa} courseName={nameLop} courseId={Number(courseId)} canEdit={isAdmin || isTeacher} compact active={activeTab === 'info'} onOpen={() => selectTab('sales')} /></>}</aside>}
                </div>

                {isEditMode && activeTab === 'lessons' && (
                    <div className="space-y-4">
                        <AssignmentImagesCourseSetting courseId={Number(courseId)} />
                        <AssignmentDefaultCourseSetting courseId={Number(courseId)} />
                        <AutoLessonCourseSetting courseId={Number(courseId)} />
                        <AssignmentPreparedCourseSetting courseId={Number(courseId)} />
                        <div className="flex flex-wrap justify-between items-center gap-2">
                            <h2 className="text-lg font-black text-gray-900 flex items-center gap-2 px-2 uppercase tracking-tight">
                                <List className="w-5 h-5 text-indigo-500" /> Bài giảng ({lessons.length})
                            </h2>
                        <div className="flex flex-wrap gap-2">
                            <button
                                onClick={() => setLessonSortDir(prev => prev === 'asc' ? 'desc' : 'asc')}
                                title={lessonSortDir === 'desc' ? 'Đang sắp xếp: Mới nhất lên đầu (bấm để đổi)' : 'Đang sắp xếp: Cũ nhất lên đầu (bấm để đổi)'}
                                className="flex items-center gap-2 px-4 py-2 bg-gray-100 text-gray-700 text-xs font-black uppercase rounded-xl hover:bg-gray-200 transition-all"
                            >
                                {lessonSortDir === 'desc' ? <ArrowDown className="w-4 h-4" /> : <ArrowUp className="w-4 h-4" />}
                                {lessonSortDir === 'desc' ? 'Mới nhất' : 'Cũ nhất'}
                            </button>
                            <button
                                onClick={() => setShowImport(true)}
                                className="flex items-center gap-2 px-4 py-2 bg-green-600 text-white text-xs font-black uppercase rounded-xl hover:bg-green-700 transition-all"
                            >
                                <Upload className="w-4 h-4" /> Import
                            </button>
                            <button
                                onClick={() => setShowAddLesson(true)}
                                className="flex items-center gap-2 px-4 py-2 bg-blue-600 text-white text-xs font-black uppercase rounded-xl hover:bg-blue-700 transition-all"
                            >
                                + Thêm bài học
                            </button>
                        </div>
                    </div>
                        <input aria-label="Tìm bài giảng" value={lessonSearch} onChange={event => setLessonSearch(event.target.value)} placeholder="Tìm theo tên hoặc thứ tự bài giảng…" className="min-h-11 w-full rounded-xl border border-brk-outline bg-white px-4 text-sm" />
                        <div className="rounded-2xl border border-brk-outline bg-white"><div><div className="hidden lg:grid grid-cols-[64px_minmax(0,1fr)_250px] gap-3 bg-gray-50 p-4 text-xs font-semibold text-gray-500"><span>Thứ tự</span><span>Bài giảng / Loại nội dung</span><span>Thao tác</span></div><div className="divide-y divide-brk-outline">
                            {sortedLessons.map((lesson: any) => (
                                <div key={lesson.id} className="grid grid-cols-[40px_minmax(0,1fr)] items-start gap-3 p-4 lg:grid-cols-[64px_minmax(0,1fr)_250px] lg:items-center">
                                        <div className="w-10 h-10 rounded-xl bg-gray-100 flex items-center justify-center text-xs font-black font-mono">
                                            #{lesson.order}
                                        </div>
                                        <div className="space-y-0.5 min-w-0 break-words">
                                            <h4 className="text-sm font-black text-gray-800 leading-tight">{lesson.title}</h4>
                                            <div className="flex items-center gap-2 text-[10px] font-bold text-gray-400 uppercase">
                                                <Play className="w-3 h-3" /> {lesson.videoUrl ? 'Đã có Video' : 'Chưa có Video'}
                                            </div>
                                        </div>
                                    <div className="col-span-2 flex flex-wrap items-center gap-2 shrink-0 lg:col-span-1">
                                        <Link href={`/tools/courses/${courseId}/segments?lesson=${lesson.id}`} className="min-h-11 px-3 rounded-xl bg-teal-50 text-teal-700 flex items-center gap-2 text-xs font-semibold">
                                            <ListVideo className="w-4 h-4" /> Đoạn bài giảng
                                        </Link>
                                        <button type="button" onClick={() => setAnnouncementLesson({ id: lesson.id, title: lesson.title })} className="min-h-11 px-3 rounded-xl bg-indigo-50 text-indigo-700 flex items-center gap-2 text-xs font-semibold">
                                            <Bell className="w-4 h-4" /> Thông báo học viên
                                        </button>
                                        <AssignmentDefaultLessonButton courseId={Number(courseId)} lessonId={lesson.id} lessonTitle={lesson.title} />
                                        <button
                                            onClick={() => setSelectedLesson(lesson)}
                                            className="w-10 h-10 rounded-xl bg-gray-50 flex items-center justify-center hover:bg-gray-900 hover:text-white transition-all active:scale-90"
                                        >
                                            <Settings className="w-4 h-4" />
                                        </button>
                                        <button
                                            onClick={() => handleDeleteLesson(lesson.id)}
                                            className="w-10 h-10 rounded-xl bg-red-50 text-red-500 flex items-center justify-center hover:bg-red-600 hover:text-white transition-all active:scale-90"
                                        >
                                            <Trash2 className="w-4 h-4" />
                                        </button>
                                    </div>
                                </div>
                            ))}
                            {sortedLessons.length === 0 && (
                                <div className="text-center py-8 text-gray-400 text-xs font-black uppercase">
                                    {lessons.length ? 'Không tìm thấy bài giảng phù hợp.' : 'Chưa có bài giảng nào. Hãy thêm hoặc nhập bài học.'}
                                </div>
                            )}
                        </div></div></div>
                    </div>
                )}
            </div>
            </ManagementWorkspace>

            {/* MODALS */}
            {announcementLesson && courseId && <LessonAnnouncementModal courseId={courseId} lesson={announcementLesson} onClose={() => setAnnouncementLesson(null)} />}
            {selectedLesson && (
                <LessonEditModal
                    presentation="drawer"
                    lesson={selectedLesson}
                    onClose={() => setSelectedLesson(null)}
                    onSave={async (data: any) => {
                        const res = await updateLessonAction(data.id, {
                            title: data.title, videoUrl: data.videoUrl, order: data.order, type: data.type, content: data.content, imageUrl: data.imageUrl, isDailyChallenge: data.isDailyChallenge
                        })
                        if (res.success) {
                            setMessage({ type: 'success', text: 'Đã cập nhật bài học thành công!' })
                            // Refresh data
                            const courseRes = await fetch(`/api/courses/${courseId}`).then(r => r.json())
                            if (courseRes && !courseRes.error) setLessons(courseRes.lessons || [])
                        } else { throw new Error(res.error || 'Không lưu được bài học.') }
                    }}
                    onDelete={handleDeleteLesson}
                />
            )}

            {showImport && (
                <ImportLessonsModal
                    courseId={courseId || ''}
                    onClose={() => setShowImport(false)}
                    onComplete={async () => {
                        const courseRes = await fetch(`/api/courses/${courseId}`).then(r => r.json())
                        if (courseRes && !courseRes.error) setLessons(courseRes.lessons || [])
                        setShowImport(false)
                    }}
                />
            )}

            {/* ✅ THÊM MỚI: AddLessonModal */}
            {showAddLesson && (
                <AddLessonModal
                    courseId={courseId || ''}
                    defaultOrder={(lessons?.reduce((m: number, l: any) => Math.max(m, Number(l.order) || 0), 0) || 0) + 1}
                    onClose={() => setShowAddLesson(false)}
                    onComplete={async () => {
                        const courseRes = await fetch(`/api/courses/${courseId}`).then(r => r.json())
                        if (courseRes && !courseRes.error) setLessons(courseRes.lessons || [])
                        setShowAddLesson(false)
                    }}
                />
            )}
        </div>
    )
}

export default function CreateCoursePage() {
    return (
        <Suspense fallback={<div className="min-h-screen bg-gray-50 flex items-center justify-center"><Loader2 className="w-8 h-8 animate-spin text-purple-500" /></div>}>
            <CreateCourseContent />
        </Suspense>
    )
}
