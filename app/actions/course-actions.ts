'use server'

import { auth } from "@/auth"
import prisma from "@/lib/prisma"
import { Role, Prisma, EnrollmentMode } from "@prisma/client"
import type { Enrollment } from "@prisma/client"
import { revalidatePath } from "next/cache"
import { after } from "next/server"
import { cookies, headers } from "next/headers"
import { createPaymentQR, generateTransferContent } from "@/lib/vietqr"
import { ensureDefaultAffiliateConfig } from "@/lib/affiliate/default-config"
import { resolveBankBin } from "@/lib/bank-bin"
import { resolveRefToUserId } from "@/lib/affiliate/resolve-ref-helper"
import { toTitleCase } from "@/lib/utils/text-format"
import { computeLessonDeadlineUTC, toVnMidnightUTC } from "@/lib/course/deadline"
import { getCourseAuthContext, requireCourseAccessAction, requireAdminAction } from "@/lib/course/permissions"
import { resolveCourseCategoryName } from "@/lib/course/category"
import { canPinAnotherCourse, PIN_LIMIT_ERROR } from "@/lib/course/pin-limit"
import { formatCourseSaveError } from "@/lib/course/errors"
import { resolveImageUrl } from "@/lib/image-utils"
import { requireDomainCourse, requireDomainEnrollment, domainContext } from '@/lib/website/domain-context'
import { getCurrentDeploymentBrand } from '@/lib/site-profile/deployment-runtime'
import { WI300_LEARNING_PREFIX, WI300_COURSE_PREFIX, ensureWi300CourseVisibility } from '@/lib/wi300/course-visibility'
import { saveOfferingDetails, readOfferingDetails, getEarlyBirdUsed } from '@/lib/offerings/server'
import { parseOfferingDetails, earlyBirdState } from '@/lib/offerings/shared'
import {
    parseStoredImages,
    removedImageKeys,
    stampSubmittedImages,
    validateSubmittedImages,
    type AssignmentImage,
    type SubmittedImageInput,
} from '@/lib/assignment-images/shared'
import {
    assignmentImagesActiveForStudent,
    deleteAssignmentImageObjects,
    effectiveImageMode,
} from '@/lib/assignment-images/server'
import {
    adjustTeacherStorageCounters,
    resolveCourseStorage,
} from '@/lib/assignment-storage/server'

/**
 * Đăng ký khóa học mới
 */
export async function enrollInCourseAction(
    courseId: number,
    clientRef?: number | string | null,
    useVoucher: boolean = false,
    voucherAmountToUse: number = 0,
    useVndWallet: boolean = false,
    useVoucherBenefit: boolean = false,
    benefitUserVoucherId: number = 0,
    attachCourseIds: number[] = []
) {
    try {
        await requireDomainCourse(courseId)
        const session = await auth()
        if (!session?.user?.id) throw new Error("Vui lòng đăng nhập để tiếp tục.")

        const userId = Number(session.user.id)

        // Tài khoản test không được phép tham gia hay kích hoạt khóa học
        const { isTestAccount } = await import('@/lib/test-account')
        if (isTestAccount(userId)) {
            throw new Error("Tài khoản test này không được phép tham gia hay kích hoạt khóa học.")
        }

        // [OPTIMIZE] 4 truy vấn độc lập (chỉ cần userId/courseId đã biết trước) —
        // chạy song song thay vì tuần tự để giảm độ trễ trên đường dẫn mua/đăng ký
        // khóa học, hành động được gọi nhiều nhất của toàn hệ thống.
        const [course, user, existing] = await Promise.all([
            prisma.course.findUnique({
                where: { id: courseId },
                select: {
                    phi_coc: true,
                    id_khoa: true,
                    name_lop: true,
                    noidung_email: true,
                    type: true,
                    productGroup: true,
                    teacherId: true,
                    requiresReferralActivation: true,
                    referralActivationThreshold: true,
                    feeType: true,
                    voucherConfig: true,
                    allowMbvDeduction: true,
                    teacherBankAccount: {
                        select: { id: true, accountNumber: true, accountHolder: true, bankName: true, qrCodeUrl: true }
                    }
                }
            }),
            // Lấy thông tin user
            prisma.user.findUnique({
                where: { id: userId },
                select: { id: true, name: true, phone: true, email: true, referrerId: true }
            }),
            // Kiểm tra quyền trước khi bắt đầu thanh toán.
            prisma.enrollment.findUnique({
                where: { userId_courseId: { userId, courseId } }, include: { payment: true }
            })
        ])

        if (!course) throw new Error("Khóa học không tồn tại.")
        const websiteDomain = await domainContext()
        if (existing && ['CANCELLED', 'REJECTED'].includes(existing.status)) throw new Error('Đăng ký đã hủy hoặc bị từ chối. Vui lòng liên hệ người phụ trách trước khi thanh toán lại.')
        const recordAutoPaidOrder = async (enrollmentId: number) => {
            if (course.type === 'SYS' || course.type === 'LIB') return
            return (await import('@/lib/affiliate/unified-commission')).settleEnrollmentOrder(enrollmentId)
        }
        // Đăng ký đã mở quyền không được trừ ví hoặc dùng lại quà tặng khi bấm lại.
        if (existing && ['ACTIVE', 'COMPLETED'].includes(existing.status)) {
            const item = await prisma.orderItem.findFirst({ where: { enrollmentId: existing.id }, select: { orderId: true } })
            let commissionPending = false
            if (item) {
                const order = await prisma.order.findUnique({ where: { id: item.orderId }, select: { status: true, commissionProcessed: true } })
                if (order?.status === 'PAID' && !order.commissionProcessed) {
                    const result = await (await import('@/lib/affiliate/unified-commission')).processOrderCommission(item.orderId)
                    commissionPending = !result.success || result.message === 'No campaign'
                }
            }
            if (course.productGroup === 'DIGITAL') await (await import('@/lib/offerings/combo')).syncComboPurchase(existing.id)
            await (await import('@/lib/offerings/attach')).settleAttachPurchases(existing.id).catch(() => {})
            const enrollment = await prisma.enrollment.findUnique({ where: { id: existing.id }, include: { payment: true } })
            return { success: true, status: existing.status, enrollment, commissionPending }
        }
        // Deployment academy chỉ bán khóa thuộc phạm vi SiteProfile của site;
        // học viên đã kích hoạt từ trước vẫn giữ quyền ở nhánh phía trên.
        if (process.env.SITE_VARIANT?.trim().toLowerCase() === 'academy') {
            const { canProfileAccessCourse, getCurrentSiteProfile } = await import('@/lib/site-profile/runtime')
            const profile = await getCurrentSiteProfile()
            if (!profile || !(await canProfileAccessCourse(profile, courseId))) {
                throw new Error('Khóa học không thuộc website này.')
            }
        }
        if (course.productGroup === 'SERVICE') {
            const details = await (await import('@/lib/offerings/server')).readOfferingDetails(courseId)
            if ((await import('@/lib/offerings/service')).isQuoteService(details)) throw new Error('Dịch vụ báo giá riêng. Vui lòng gửi yêu cầu tư vấn trước, chưa đăng ký thanh toán.')
        }
        if (existing && course.productGroup === 'DIGITAL') await (await import('@/lib/offerings/combo')).syncComboPurchase(existing.id)
        const { captureCheckout, capturePurchase, readPurchase } = await import('@/lib/offerings/purchase-snapshot')
        const savedPurchase = existing ? await readPurchase(prisma, existing.id) : null
        // Ưu đãi theo số suất đầu tiên chỉ áp cho người mua mới của sản phẩm/dịch vụ:
        // giá được chốt tại thời điểm bắt đầu thanh toán rồi giữ nguyên trong ảnh chụp mua hàng.
        let basePrice = course.phi_coc
        if (!existing && ['DIGITAL', 'SERVICE'].includes(course.productGroup) && course.phi_coc > 0) {
            const offerDetails = await readOfferingDetails(courseId)
            if (offerDetails.earlyBirdEnabled) {
                const usedSlots = await getEarlyBirdUsed(courseId)
                basePrice = earlyBirdState(offerDetails, course.phi_coc, usedSlots).price
            }
        }
        // Mua kèm ưu đãi (Đợt 2): chỉ chốt ở lượt mua mới của sản phẩm/dịch vụ.
        // Giá kèm lấy từ cấu hình của món chính, không lấy từ phía khách gửi lên.
        let attachItems: { courseId: number; price: number; name: string }[] = []
        if (!existing && attachCourseIds.length && ['DIGITAL', 'SERVICE'].includes(course.productGroup)) {
            attachItems = await (await import('@/lib/offerings/attach')).resolveAttachSelection({
                userId, mainCourseId: courseId, mainTeacherId: course.teacherId, selectedIds: attachCourseIds,
            })
        }
        const attachTotal = attachItems.reduce((sum, item) => sum + item.price, 0)
        const intent = savedPurchase?.bank ? savedPurchase : await prisma.$transaction(tx => captureCheckout(tx, userId, courseId, {
            price: savedPurchase?.price ?? (existing ? existing.phi_coc + (existing.payment?.discountAmount || 0) : basePrice),
            bank: course.teacherBankAccount, gratitudeId: savedPurchase ? savedPurchase.gratitudeId : websiteDomain && !websiteDomain.affiliate ? null : user?.referrerId ?? null,
        }), { timeout: 20000 })
        const checkout = savedPurchase ? { ...savedPurchase, bank: savedPurchase.bank ?? intent.bank } : intent
        course.phi_coc = checkout.price
        course.teacherBankAccount = checkout.bank

        // Xử lý riêng cho loại khóa học LIB
        let effectivePhiCoc = course.phi_coc
        let isLibAllowed = false
        let voucherDeducted = 0
        let cashDeducted = 0
        let voucherApplied = false
        let walletPaid = 0
        let benefitVoucherId: number | null = savedPurchase?.benefitVoucherId ?? existing?.payment?.voucherId ?? null
        let appliedBenefitUserVoucherId: number | null = savedPurchase?.benefitUserVoucherId ?? null
        let benefitAmountDue = savedPurchase?.benefitAmountDue ?? (benefitVoucherId != null ? existing?.phi_coc : undefined)

        if (course.type === 'LIB') {
            if (!user?.email) throw new Error("Chưa có email tài khoản. Vui lòng cập nhật email.")
            const libAccess = await prisma.courseLibAccess.findUnique({
                where: { courseId_email: { courseId, email: user.email } }
            })
            if (!libAccess) throw new Error("Bạn chưa được cấp quyền truy cập tài liệu này. Vui lòng liên hệ Admin.")

            // Bypass phi_coc, chuyển thẳng trạng thái ACTIVE
            effectivePhiCoc = 0
            isLibAllowed = true
        } else {
            if (useVoucherBenefit && (useVoucher || useVndWallet)) throw new Error('Không thể dùng đồng thời quà tặng và ví MBV/VNĐ. Vui lòng chỉ chọn một.')
            const paid = await (await import('@/lib/offerings/wallet-checkout')).debitCheckoutWallets(userId, courseId, { useVoucher, voucherAmount: voucherAmountToUse, useCash: useVndWallet })
            effectivePhiCoc = paid.remaining
            voucherDeducted = paid.voucherDeducted
            cashDeducted = paid.cashDeducted
            voucherApplied = voucherDeducted > 0
            walletPaid = paid.walletPaid
        }

        // 3. Áp quyền lợi voucher (quà tặng khóa học) — LOẠI TRỪ với ví MBV/VNĐ
        // Chỉ validate ở đây; đánh dấu USED sau khi enrollment được tạo/cập nhật thành công.
        let chosenBenefit: { userVoucherId: number; voucherId: number; benefitType: string; extraAmount: number } | null = null
        const markBenefitUsed = async () => {
            if (chosenBenefit) {
                const { markVoucherUsed } = await import('@/lib/voucher/voucher-service')
                await markVoucherUsed(chosenBenefit.userVoucherId, courseId)
            }
        }
        if (useVoucherBenefit) {
            if (useVoucher || useVndWallet) {
                throw new Error("Không thể dùng đồng thời quà tặng và ví MBV/VNĐ. Vui lòng chỉ chọn một.")
            }
            if (walletPaid > 0) throw new Error('Lượt thanh toán đã dùng ví, không đổi sang quà tặng.')
            if (benefitVoucherId != null && appliedBenefitUserVoucherId != null && appliedBenefitUserVoucherId !== benefitUserVoucherId) throw new Error('Lượt thanh toán đã áp dụng quà tặng khác.')
        }
        if (useVoucherBenefit && benefitVoucherId == null) {
            const { getApplicableVoucherBenefits } = await import('@/lib/voucher/voucher-service')
            const applicable = await getApplicableVoucherBenefits(userId, courseId)
            const chosen = applicable.find(a => a.userVoucherId === benefitUserVoucherId)
            if (!chosen) {
                throw new Error("Quà tặng không hợp lệ, đã hết hạn hoặc đã được sử dụng.")
            }
            chosenBenefit = chosen
            benefitVoucherId = chosen.voucherId
            appliedBenefitUserVoucherId = chosen.userVoucherId
            if (chosen.benefitType === 'FREE_100') {
                effectivePhiCoc = 0
            } else {
                effectivePhiCoc = Math.max(0, chosen.extraAmount)
            }
            benefitAmountDue = effectivePhiCoc
        }

        if (existing && existing.status !== 'REJECTED') {
            if (existing.status === 'PENDING') {
                // Món kèm đã chốt ở lượt mua đầu vẫn chờ kích hoạt cùng món chính:
                // số tiền còn phải chuyển gồm cả phần món kèm chưa thanh toán.
                const attachDue = await (await import('@/lib/offerings/attach')).getAttachPendingTotal(existing.id)
                const isAutoActiveExisting = effectivePhiCoc + attachDue === 0

                // Cập nhật số tiền cọc (phi_coc) mới và tự động ACTIVE nếu số tiền sau giảm = 0đ
                const updatedEnrollment = await prisma.$transaction(async tx => {
                    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'enrollment-order:' + existing.id}))`
                    const fresh = await tx.enrollment.findUnique({ where: { id: existing.id } })
                    if (fresh?.status !== 'PENDING') throw new Error('Đăng ký vừa thay đổi. Vui lòng tải lại.')
                    await tx.payment.deleteMany({ where: { enrollmentId: existing.id } })
                    const updated = await tx.enrollment.update({
                        where: { id: existing.id },
                        data: {
                            phi_coc: effectivePhiCoc,
                            status: isAutoActiveExisting ? 'ACTIVE' : 'PENDING',
                            ...(isAutoActiveExisting && course.productGroup && course.productGroup !== 'COURSE' ? { activatedAt: existing.activatedAt || new Date() } : {}),
                        }
                    })
                    await capturePurchase(tx, existing.id, { ...checkout, affiliateId: existing.referrerId, refCode: savedPurchase?.refCode ?? null, benefitVoucherId, benefitUserVoucherId: appliedBenefitUserVoucherId, benefitAmountDue })
                    if (isAutoActiveExisting && course.type !== 'SYS' && course.type !== 'LIB') {
                        const order = await (await import('@/lib/affiliate/unified-commission')).createOrderForEnrollment(existing.id, tx)
                        if (!order.success) throw new Error(order.error)
                    }
                    return updated
                }, { timeout: 20000 })
                await markBenefitUsed()

                if (course.productGroup === 'DIGITAL') await (await import('@/lib/offerings/combo')).syncComboPurchase(updatedEnrollment.id)
                if (isAutoActiveExisting) await (await import('@/lib/offerings/attach')).settleAttachPurchases(existing.id)

                if (isAutoActiveExisting) {
                    const settlement = await recordAutoPaidOrder(updatedEnrollment.id)
                    const { sendTelegram, sendActivationEmail } = await import("@/lib/notifications")
                    const msgAdmin = `🎁 <b>KÍCH HOẠT VÍ MBV 100%</b>\n\n` +
                        `👤 Thành viên: <b>${user?.name}</b> (#${user?.id})\n` +
                        `🎓 Khóa học: <b>${course.name_lop} (${course.id_khoa})</b>\n` +
                        `💳 Trừ ví MBV: ${voucherDeducted.toLocaleString('vi-VN')} VNĐ\n` +
                        (cashDeducted > 0 ? `💳 Trừ ví VNĐ: ${cashDeducted.toLocaleString('vi-VN')} VNĐ\n` : '') +
                        `📅 Thời gian: ${new Date().toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' })}`;
                    await sendTelegram(msgAdmin, 'ACTIVATE');

                    if (user?.email) {
                        await sendActivationEmail(user.email, user.name || '', user.id, course.name_lop || course.id_khoa, course.noidung_email);
                    }
                    // Tự động kích hoạt quyền lợi voucher (quà tặng các khóa B, C, D...)
                    try {
                        const { grantVoucherBenefits } = await import('@/lib/voucher/voucher-service')
                        await grantVoucherBenefits(userId)
                    } catch (e) {
                        console.error('[Enroll] grantVoucherBenefits error:', e)
                    }
                    return { success: true, status: 'ACTIVE', enrollment: updatedEnrollment, ...settlement }
                }

                // Sinh bản ghi payment mới với QR mới theo cấu hình giáo viên hiện tại
                const bankAcc = course.teacherBankAccount
                if (effectivePhiCoc + attachDue > 0 && bankAcc?.accountNumber && bankAcc?.accountHolder) {
                    let qrCodeUrl = null
                    let transferContent = null

                    try {
                        const qrResult = await createPaymentQR({
                            phone: user?.phone || '',
                            userId: userId,
                            courseId: courseId,
                            courseCode: course.id_khoa,
                            accountNo: bankAcc.accountNumber,
                            accountName: bankAcc.accountHolder,
                            acqId: bankAcc.bankName || 'SACOMBANK',
                            amount: effectivePhiCoc + attachDue
                        })
                        qrCodeUrl = qrResult.qrCodeUrl
                        transferContent = qrResult.transferContent
                    } catch (qrError) {
                        console.error("Failed to regenerate QR:", qrError)
                    }

                    if (!transferContent) {
                        transferContent = generateTransferContent({ phone: user?.phone || '', userId, courseCode: course.id_khoa, bankName: bankAcc.bankName })
                    }

                    if (!qrCodeUrl) {
                        const bankId = resolveBankBin(bankAcc.bankName)
                        qrCodeUrl = `https://img.vietqr.io/image/${bankId}-${bankAcc.accountNumber}-qr_only.png?amount=${effectivePhiCoc + attachDue}&addInfo=${encodeURIComponent(transferContent)}&accountName=${encodeURIComponent(bankAcc.accountHolder)}`
                    }

                    const newPayment = await prisma.payment.create({
                        data: {
                            enrollmentId: existing.id,
                            amount: effectivePhiCoc + attachDue,
                            status: 'PENDING',
                            transferContent: transferContent,
                            qrCodeUrl: qrCodeUrl,
                            bankName: bankAcc.bankName || 'Sacombank',
                            accountNumber: bankAcc.accountNumber,
                            phone: user?.phone,
                            voucherId: benefitVoucherId,
                            discountAmount: Math.max(0, course.phi_coc - effectivePhiCoc),
                            mbvDeducted: voucherDeducted
                        }
                    })

                    return {
                        success: true,
                        status: 'PENDING',
                        enrollment: {
                            ...updatedEnrollment,
                            payment: newPayment
                        }
                    }
                }

                return { success: true, status: 'PENDING', enrollment: updatedEnrollment }
            } else {
                const existingWithPayment = await prisma.enrollment.findUnique({
                    where: { id: existing.id },
                    select: {
                        id: true,
                        status: true,
                        payment: {
                            select: {
                                id: true, status: true, amount: true,
                                qrCodeUrl: true, transferContent: true,
                                bankName: true, accountNumber: true, proofImage: true
                            }
                        }
                    }
                })
                return { success: true, status: existing.status, enrollment: existingWithPayment }
            }
        }

        // [ENROLL-DEBUG] Đọc affiliate cookie
        let enrollmentReferrerId: number | null = null
        let enrollmentRawRefCode: string | null = null
        console.log('[ENROLL-DEBUG] clientRef provided:', clientRef ?? 'null')

        // Ưu tiên 1: clientRef từ client-side (document.cookie - ổn định nhất)
        const resolvedClientRef = clientRef != null ? await resolveRefToUserId(String(clientRef)) : 0
        if (resolvedClientRef > 0) {
            enrollmentReferrerId = resolvedClientRef
            enrollmentRawRefCode = String(clientRef)
            console.log('[ENROLL-DEBUG] Using clientRef:', clientRef)
        } else {
            console.log('[ENROLL-DEBUG] ===== START cookie read =====')
            console.log('[ENROLL-DEBUG] User ID:', userId, 'Course ID:', courseId)
            console.log('[ENROLL-DEBUG] user.referrerId from DB:', user?.referrerId)
            try {
                const cookieStore = await cookies()
                const refCookie = cookieStore.get('aff_ref')
                console.log('[ENROLL-DEBUG] refCookie found:', !!refCookie, 'value:', refCookie?.value)
                if (refCookie?.value) {
                    let rawRef = refCookie.value
                    try {
                        const decoded = decodeURIComponent(refCookie.value)
                        const affData = JSON.parse(decoded)
                        console.log('[ENROLL-DEBUG] Parsed affData:', JSON.stringify(affData))
                        if (affData?.r) {
                            rawRef = affData.r
                            enrollmentRawRefCode = affData.r
                        }
                    } catch (parseErr) {
                        console.log('[ENROLL-DEBUG] JSON parse error:', parseErr)
                    }

                    let refId = await resolveRefToUserId(rawRef)
                    console.log('[ENROLL-DEBUG] rawRef:', rawRef, 'parsedInt:', refId)
                    if (refId > 0) enrollmentReferrerId = refId
                }
            } catch (cookieErr) {
                console.log('[ENROLL-DEBUG] cookies() threw:', cookieErr)
            }
            console.log('[ENROLL-DEBUG] enrollmentReferrerId after cookie:', enrollmentReferrerId)

            // Fallback 1: nếu cookie ko đọc được → query DB AffiliateClick theo IP
            if (enrollmentReferrerId === null || enrollmentReferrerId === undefined) {
                try {
                    const hdrs = await headers()
                    const ip = hdrs.get('x-forwarded-for')?.split(',')[0]?.trim()
                    if (ip && ip !== 'unknown') {
                        console.log('[ENROLL-DEBUG] DB CLICK FALLBACK: querying IP:', ip)
                        const recentClick = await prisma.affiliateClick.findFirst({
                            where: { ipAddress: ip },
                            orderBy: { createdAt: 'desc' },
                            include: { link: true }
                        })
                        if (recentClick?.link?.userId) {
                            enrollmentReferrerId = recentClick.link.userId
                            console.log('[ENROLL-DEBUG] DB CLICK FALLBACK: found clickId', recentClick.id, 'referrer =', enrollmentReferrerId)
                        } else {
                            console.log('[ENROLL-DEBUG] DB CLICK FALLBACK: no recent click found for IP')
                        }
                    } else {
                        console.log('[ENROLL-DEBUG] DB CLICK FALLBACK: no valid IP from headers')
                    }
                } catch (ipErr) {
                    console.log('[ENROLL-DEBUG] DB CLICK FALLBACK error:', ipErr)
                }
            }

            // Fallback 2: nếu tất cả đều fail → dùng user.referrerId từ DB (chỉ khi user ko click bất kỳ link nào)
            if ((enrollmentReferrerId === null || enrollmentReferrerId === undefined) && user?.referrerId) {
                enrollmentReferrerId = user.referrerId
                console.log('[ENROLL-DEBUG] FALLBACK used: user.referrerId =', user.referrerId)
            }
        }
        console.log('[ENROLL-DEBUG] FINAL enrollmentReferrerId:', enrollmentReferrerId)
        console.log('[ENROLL-DEBUG] ===== END cookie read =====')

        // Khi module bị khóa, không ghi nhận ref mới từ domain này.
        if(websiteDomain && !websiteDomain.affiliate) { enrollmentReferrerId=null;enrollmentRawRefCode=null }
        // Chống self-referral: referrerId không được trùng userId (tránh vòng lặp cây chia sẻ)
        if (enrollmentReferrerId === userId) {
            enrollmentReferrerId = user?.referrerId ?? null
            console.log('[ENROLL-DEBUG] Self-referral detected, fallback to user.referrerId =', enrollmentReferrerId)
        }

        const isAutoActive = effectivePhiCoc + attachTotal === 0
        let studyMode: EnrollmentMode = course.feeType === 'MIEN_PHI' ? EnrollmentMode.FREE : EnrollmentMode.COMPANION

        if (course.requiresReferralActivation && course.referralActivationThreshold > 0 && course.feeType !== 'MIEN_PHI') {
            const referrerActiveCount = await prisma.enrollment.count({
                where: {
                    referrerId: userId,
                    courseId,
                    status: 'ACTIVE'
                }
            })
            studyMode = referrerActiveCount >= course.referralActivationThreshold ? EnrollmentMode.COMPANION : EnrollmentMode.AUDITOR
        }

        let newEnrollment: Enrollment | null = null
        try {
            newEnrollment = await prisma.$transaction(async tx => {
                const created = await tx.enrollment.create({
                    data: {
                        userId,
                        courseId,
                        status: isAutoActive ? "ACTIVE" : "PENDING",
                        ...(isAutoActive && course.productGroup && course.productGroup !== 'COURSE' ? { activatedAt: new Date() } : {}),
                        studyMode,
                        phi_coc: effectivePhiCoc,
                        referrerId: enrollmentReferrerId,
                    }
                })
                await capturePurchase(tx, created.id, { ...checkout, affiliateId: enrollmentReferrerId, refCode: enrollmentRawRefCode, benefitVoucherId, benefitUserVoucherId: appliedBenefitUserVoucherId, benefitAmountDue })
                if (attachItems.length) await (await import('@/lib/offerings/attach')).createAttachEnrollments(tx, {
                    userId, mainEnrollmentId: created.id, items: attachItems,
                    bank: checkout.bank, gratitudeId: checkout.gratitudeId,
                    referrerId: enrollmentReferrerId, refCode: enrollmentRawRefCode,
                })
                if (isAutoActive && course.type !== 'SYS' && course.type !== 'LIB') {
                    const order = await (await import('@/lib/affiliate/unified-commission')).createOrderForEnrollment(created.id, tx)
                    if (!order.success) throw new Error(order.error)
                }
                return created
            }, { timeout: 20000 })
        } catch (createErr: any) {
            if (createErr?.code === 'P2002') {
                const existingRace = await prisma.enrollment.findUnique({
                    where: { userId_courseId: { userId, courseId } },
                    include: { payment: true }
                })
                return { success: true, status: existingRace!.status, enrollment: existingRace }
            }
            throw createErr
        }

        // Award voucher từ course
        if (course.productGroup === 'DIGITAL' && newEnrollment) await (await import('@/lib/offerings/combo')).syncComboPurchase(newEnrollment.id)
        const { awardVoucher } = await import('@/lib/voucher/voucher-service')
        const awards = await prisma.courseVoucherAward.findMany({
            where: { courseId },
            include: { voucher: true }
        })
        for (const award of awards) {
            await awardVoucher(userId, award.voucherId, courseId)
        }
        await markBenefitUsed()

        // Track affiliate conversion for purchase
        if (enrollmentReferrerId) {
            try {
                const { trackAffiliateConversion } = await import('@/lib/affiliate/tracking')
                let finalRefCode = ""
                try {
                    const cookieStore = await cookies()
                    const refCookie = cookieStore.get('aff_ref')
                    if (refCookie?.value) {
                        try {
                            const decoded = decodeURIComponent(refCookie.value)
                            const affData = JSON.parse(decoded)
                            if (affData?.r) finalRefCode = affData.r
                        } catch {
                            finalRefCode = refCookie.value
                        }
                    }
                } catch {}

                if (!finalRefCode) {
                    const defaultLink = await prisma.affiliateLink.findFirst({
                        where: { userId: enrollmentReferrerId, name: "Default" }
                    })
                    finalRefCode = defaultLink?.code || `default-${enrollmentReferrerId}`
                }

                await trackAffiliateConversion({
                    refCode: finalRefCode,
                    userId,
                    type: 'PURCHASE',
                    enrollmentId: newEnrollment.id,
                    orderAmount: course.phi_coc
                })
                console.log(`[Enroll-Track] Tracked conversion for user #${userId} under refCode ${finalRefCode}`)
            } catch (trackErr) {
                console.error('[Enroll-Track] Failed to track conversion:', trackErr)
            }
        }

        // Auto-sync vào hệ thống YTB (onSystem=3) nếu là khóa của teacher 327 (không áp dụng SYS)
        if (course.teacherId === 327 && course.type !== 'SYS') {
            const { syncUserToYtbSystem } = await import("@/lib/system-closure-helpers")
            await syncUserToYtbSystem(userId, course.teacherId)
        }

        const { sendTelegram, sendActivationEmail } = await import("@/lib/notifications")

        let settlementResult: { orderId: number; commissionPending: boolean } | undefined
        if (isAutoActive) {
            settlementResult = await recordAutoPaidOrder(newEnrollment.id)
            // Gửi thông báo kích hoạt MIỄN PHÍ
            const appUrl = process.env.NEXT_PUBLIC_APP_URL || 'https://giautoandien.io.vn'
            const refLink = enrollmentRawRefCode ? `\n🔗 Link ref: ${appUrl}/khoa-hoc/${course.id_khoa}?ref=${enrollmentRawRefCode}` : ''
            const msgAdmin = `🎁 <b>KÍCH HOẠT MIỄN PHÍ</b>\n\n` +
                `👤 Thành viên: <b>${user?.name}</b> (#${user?.id})\n` +
                `🎓 Khóa học: <b>${course.name_lop} (${course.id_khoa})</b>${refLink}\n` +
                `📅 Thời gian: ${new Date().toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' })}`;
            await sendTelegram(msgAdmin, 'ACTIVATE');

            const { logActivity } = await import('@/lib/activity-logger')
            if (user?.id) await logActivity({
                userId: user.id,
                action: 'ENROLL_FREE',
                detail: `Kích hoạt miễn phí: ${course.name_lop} (${course.id_khoa})`,
                metadata: { courseId, idKhoa: course.id_khoa, studentName: user?.name || null, referrerId: enrollmentReferrerId || null }
            })

            if (user?.email) {
                await sendActivationEmail(user.email, user.name || '', user.id, course.name_lop || course.id_khoa, course.noidung_email);
            }

            // Tự động kích hoạt quyền lợi voucher (quà tặng các khóa B, C, D...)
            try {
                const { grantVoucherBenefits } = await import('@/lib/voucher/voucher-service')
                await grantVoucherBenefits(userId)
            } catch (e) {
                console.error('[Enroll] grantVoucherBenefits error:', e)
            }
        }

        const bankAcc = course.teacherBankAccount
        const combinedDue = effectivePhiCoc + attachTotal
        if (combinedDue > 0 && bankAcc?.accountNumber && bankAcc?.accountHolder) {
            let qrCodeUrl = null
            let transferContent = null

            if (bankAcc.accountNumber) {
                try {
                    const qrResult = await createPaymentQR({
                        phone: user?.phone || '',
                        userId: userId,
                        courseId: courseId,
                        courseCode: course.id_khoa,
                        accountNo: bankAcc.accountNumber,
                        accountName: bankAcc.accountHolder,
                        acqId: bankAcc.bankName || 'SACOMBANK',
                        amount: combinedDue
                    })
                    qrCodeUrl = qrResult.qrCodeUrl
                    transferContent = qrResult.transferContent
                } catch (qrError) {
                    console.error("Failed to generate QR:", qrError)
                }
            }

            if (!transferContent) {
                transferContent = generateTransferContent({ phone: user?.phone || '', userId, courseCode: course.id_khoa, bankName: bankAcc.bankName })
            }

            if (!qrCodeUrl) {
                const bankId = resolveBankBin(bankAcc.bankName)
                qrCodeUrl = `https://img.vietqr.io/image/${bankId}-${bankAcc.accountNumber}-qr_only.png?amount=${combinedDue}&addInfo=${encodeURIComponent(transferContent)}&accountName=${encodeURIComponent(bankAcc.accountHolder)}`
            }

            await prisma.payment.create({
                data: {
                    enrollmentId: newEnrollment.id,
                    amount: combinedDue,
                    status: 'PENDING',
                    transferContent: transferContent,
                    qrCodeUrl: qrCodeUrl,
                    bankName: bankAcc.bankName || 'Sacombank',
                    accountNumber: bankAcc.accountNumber,
                    phone: user?.phone,
                    voucherId: benefitVoucherId,
                    discountAmount: Math.max(0, course.phi_coc - effectivePhiCoc),
                    mbvDeducted: voucherDeducted
                }
            })
        }

        const missingBankAccount = combinedDue > 0 && !course.teacherBankAccount

        // Lấy enrollment + payment đầy đủ để trả về cho client
        const enrolledData = await prisma.enrollment.findUnique({
            where: { id: newEnrollment.id },
            select: {
                id: true,
                status: true,
                studyMode: true,
                payment: {
                    select: {
                        id: true,
                        status: true,
                        amount: true,
                        qrCodeUrl: true,
                        transferContent: true,
                        bankName: true,
                        accountNumber: true,
                        proofImage: true
                    }
                }
            }
        })

        revalidatePath('/')
        revalidatePath('/courses')
        return {
            success: true,
            status: newEnrollment.status,
            enrollment: enrolledData,
            warning: missingBankAccount ? "Khóa học chưa được cấu hình tài khoản ngân hàng. Vui lòng liên hệ Admin để được hỗ trợ." : undefined,
            voucherApplied,
            voucherAmount: voucherDeducted,
            studyMode,
            attachItems: attachItems.map(item => ({ courseId: item.courseId, name: item.name, price: item.price })),
            ...settlementResult
        }
    } catch (error: any) {
        console.error("Enroll Course Error:", error)
        return { success: false, message: error.message || "Không thể đăng ký khóa học." }
    }
}

/**
 * Xác nhận ngày bắt đầu hoặc Đặt lại lộ trình
 */
export async function confirmStartDateAction(courseId: number, date: string | Date) {
    const logId = `[RESET-COURSE-${courseId}-${Date.now()}]`
    try {
        await requireDomainCourse(courseId)
        const session = await auth()
        if (!session?.user?.id) return { success: false, message: "Unauthorized" }

        const rawDate = new Date(date)
        if (isNaN(rawDate.getTime())) return { success: false, message: "Ngày bắt đầu không hợp lệ." }
        // [FIX] Chuẩn hoá về đúng UTC-midnight của NGÀY VN — bắt buộc vì client
        // (StartDateModal) gửi lên nửa đêm theo GIỜ TRÌNH DUYỆT của người dùng,
        // không phải giờ VN. Nếu lưu thẳng giá trị client gửi, computeLessonDeadlineUTC
        // (vốn giả định startedAt luôn là 00:00:00.000Z của ngày VN) sẽ tính sai hạn
        // nộp bài cho bất kỳ ai có múi giờ máy/trình duyệt khác UTC+7.
        const startDate = new Date(toVnMidnightUTC(rawDate))

        const userId = Number(session.user.id)
        const now = new Date()

        const enrollment = await prisma.enrollment.findUnique({
            where: { userId_courseId: { userId, courseId } },
            select: { id: true }
        })

        if (!enrollment) throw new Error("Không tìm thấy thông tin đăng ký khóa học.")

        await prisma.$transaction([
            prisma.enrollment.update({
                where: { id: enrollment.id },
                data: { startedAt: startDate, resetAt: now, lastLessonId: null }
            }),
            prisma.lessonProgress.updateMany({
                where: { enrollmentId: enrollment.id, status: { not: 'RESET' } },
                data: { status: 'RESET' }
            })
        ])

        try {
            revalidatePath(`/courses`)
            revalidatePath(`/courses/${courseId}/learn`)
        } catch (e) { }

        return { success: true }
    } catch (error: any) {
        console.error(`${logId} LỖI KHI RESET LỘ TRÌNH:`, error)
        return { success: false, message: "Lỗi hệ thống khi đặt lại ngày bắt đầu." }
    }
}

/**
 * Nộp bài ghi nhận và tính điểm
 */
export async function submitAssignmentAction({
    enrollmentId, lessonId, reflection, links, supports,
    isUpdate = false, lessonOrder,
    currentMaxTime, currentDuration,
    images,
}: {
    enrollmentId: number, lessonId: string, reflection: string, links: string[], supports: boolean[],
    isUpdate?: boolean, lessonOrder?: number,
    currentMaxTime?: number, currentDuration?: number,
    images?: SubmittedImageInput[],
}) {
    const logId = `[SUBMIT-${lessonId}]`
    const __t0 = Date.now() // [PERF-TEST] tạm đo, sẽ xoá sau khi có số liệu
    console.log(`[PERF-TEST] SUBMIT_START t=${__t0}`)
    try {
        const session = await auth()
        if (!session?.user?.id) return { success: false, message: "Phiên đăng nhập hết hạn." }
        await requireDomainEnrollment(enrollmentId,Number(session.user.id),lessonId)

        const now = new Date()
        let timingScore = 0

        // 1. Lấy startedAt trực tiếp từ DB — không tin giá trị từ client
        //    để tránh lỗi sai lệch khi client gửi startedAt cũ (trước khi reset)
        //    hoặc bị giả mạo.
        if (lessonOrder) {
            const enrollmentForTiming = await prisma.enrollment.findUnique({
                where: { id: enrollmentId },
                select: { startedAt: true }
            })
            const startDate = enrollmentForTiming?.startedAt

            if (startDate) {
                // Công thức tính hạn dùng CHUNG với phần đọc/hiển thị trạng thái
                // đúng hạn (xem lib/course/deadline.ts) — không viết lại công
                // thức ở đây nữa để tránh lệch nhau (đã từng gây lỗi lệch múi
                // giờ 7 tiếng do có 2 nơi tính khác công thức).
                const deadlineUTC = computeLessonDeadlineUTC(startDate, lessonOrder)

                const isCurrentlyOnTime = now.getTime() <= deadlineUTC

                console.log(`${logId} TIMING: startDate=${startDate.toISOString()} lessonOrder=${lessonOrder} deadlineUTC=${new Date(deadlineUTC).toISOString()} nowUTC=${now.toISOString()} onTime=${isCurrentlyOnTime}`)

                let existingProgress = null
                if (isUpdate) {
                    existingProgress = await prisma.lessonProgress.findUnique({
                        where: { enrollmentId_lessonId: { enrollmentId, lessonId } },
                        select: { status: true, scores: true }
                    })
                }

                if (isCurrentlyOnTime) {
                    timingScore = 1
                } else if (isUpdate) {
                    if (existingProgress?.status === 'COMPLETED') {
                        return { success: false, message: "Bài học đã hết hạn cập nhật." }
                    }
                    timingScore = -1
                } else {
                    timingScore = -1
                }
            }
        }

        // 2. Lấy thông tin bài học + enrollment MỘT LẦN — dùng lại cho chấm điểm và thông báo Telegram bên dưới
        const [lesson, enrollmentInfo] = await Promise.all([
            prisma.lesson.findUnique({ where: { id: lessonId }, select: { videoUrl: true, title: true, order: true, courseId: true } }),
            prisma.enrollment.findUnique({
                where: { id: enrollmentId },
                select: { user: { select: { name: true, id: true } }, course: { select: { name_lop: true, type: true } } }
            })
        ])
        if (!lesson) return { success: false, message: "Không tìm thấy bài học." }

        // [FIX] Chặn nộp bài cho bài học CHƯA MỞ KHOÁ theo đúng thứ tự — trước
        // đây điều kiện này (isLessonUnlocked) chỉ được kiểm tra ở LessonSidebar.tsx
        // để disable nút bấm, không hề được xác minh lại ở server. Ai gọi thẳng
        // action này (bỏ qua UI) vẫn được chấm điểm bình thường cho bài chưa tới
        // lượt. Chỉ áp dụng cho khoá học loại CHALLENGE — khớp với logic mở khoá
        // hiện có (LIB/NORMAL/SYS luôn mở, không giới hạn thứ tự).
        if (enrollmentInfo?.course?.type === 'CHALLENGE' && lesson.order > 1) {
            const prevLesson = await prisma.lesson.findUnique({
                where: { courseId_order: { courseId: lesson.courseId, order: lesson.order - 1 } },
                select: { id: true }
            })
            if (prevLesson) {
                const prevProgress = await prisma.lessonProgress.findUnique({
                    where: { enrollmentId_lessonId: { enrollmentId, lessonId: prevLesson.id } },
                    select: { status: true, totalScore: true }
                })
                const prevUnlocked = prevProgress?.status === 'COMPLETED' && (prevProgress?.totalScore ?? 0) >= 5
                if (!prevUnlocked) {
                    return { success: false, message: "Bạn cần hoàn thành bài học trước đó (≥5đ) mới được nộp bài này." }
                }
            }
        }

        // 2b. Ảnh minh chứng nộp kèm (khóa có kho ảnh trên giautoandien:
        // kho env của chủ sở hữu hoặc kho riêng của giảng viên, xem
        // lib/assignment-images + lib/assignment-storage). Khi tính năng
        // không mở ở yêu cầu này (khác tên miền, chưa cấu hình kho) thì giữ
        // nguyên ảnh đã nộp trước đó, không chặn nộp bài và không xóa ảnh
        // của học viên.
        let finalImages: AssignmentImage[] | null = null
        let removedKeys: string[] = []
        let addedImages: AssignmentImage[] = []
        let removedImages: AssignmentImage[] = []
        {
            const previousProgress = await prisma.lessonProgress.findUnique({
                where: { enrollmentId_lessonId: { enrollmentId, lessonId } },
                select: { assignment: true }
            })
            const previousImages = parseStoredImages(previousProgress?.assignment)
            if (await assignmentImagesActiveForStudent(lesson.courseId)) {
                const mode = await effectiveImageMode({ courseId: lesson.courseId, lessonId })
                if (mode === 'off' && previousImages.length === 0 && (images == null || images.length === 0)) {
                    finalImages = null
                } else {
                    const validated = validateSubmittedImages({
                        input: images ?? previousImages.map(({ key, visibility, sizeBytes, storageId }) => ({ key, visibility, sizeBytes, storageId })),
                        mode,
                        courseId: lesson.courseId,
                        lessonId,
                        userId: Number(session.user.id),
                    })
                    if (!validated.ok) return { success: false, message: validated.message }
                    finalImages = stampSubmittedImages(validated.images, previousImages, now.toISOString())
                    removedKeys = removedImageKeys(previousImages, validated.images)
                    const previousKeys = new Set(previousImages.map(image => image.key))
                    const finalKeys = new Set(finalImages.map(image => image.key))
                    addedImages = finalImages.filter(image => !previousKeys.has(image.key))
                    removedImages = previousImages.filter(image => !finalKeys.has(image.key))
                }
            } else if (previousImages.length > 0) {
                finalImages = previousImages
            }
        }
        const assignmentData = finalImages != null
            ? { reflection, links, supports, images: finalImages }
            : { reflection, links, supports }

        // 3. Tính toán các đầu điểm
        const rawUrl = lesson.videoUrl ? String(lesson.videoUrl).trim() : ""
        const isYouTube = /youtu\.be\/|youtube\.com\/|v=|live\//.test(rawUrl)

        // [PERF] Điểm video được tính trực tiếp từ vị trí phát video ngay lúc bấm
        // "Ghi nhận kết quả" (client gửi kèm currentMaxTime/currentDuration) —
        // không còn đọc lại LessonProgress đã lưu từ trước.
        let videoScore = 2 // Không dùng video YouTube -> Auto +2
        if (rawUrl !== "" && rawUrl.toLowerCase() !== "null" && isYouTube) {
            const percent = currentDuration && currentDuration > 0 ? (currentMaxTime ?? 0) / currentDuration : 0
            videoScore = percent >= 0.95 ? 2 : percent >= 0.5 ? 1 : 0
            
            // [FIX] Khôi phục điểm video cũ nếu đang cập nhật mà client gửi currentMaxTime thấp do load lại trang
            if (isUpdate) {
                // Nếu chưa có existingProgress do chưa lấy ở trên (vd: không có lessonOrder), thì lấy tạm
                const oldScores = await prisma.lessonProgress.findUnique({
                    where: { enrollmentId_lessonId: { enrollmentId, lessonId } },
                    select: { scores: true }
                })
                const oldVideoScore = (oldScores?.scores as any)?.video ?? 0
                videoScore = Math.max(videoScore, oldVideoScore)
            }
        }

        const reflectionScore = reflection.trim().length >= 86 ? 2 : reflection.trim().length > 0 ? 1 : 0
        const linkScore = Math.min(links.filter(l => l && l.trim() !== "").length, 3)
        const supportScore = supports.filter(s => s === true).length

        const totalScore = Math.max(0, videoScore + reflectionScore + linkScore + supportScore + timingScore)

        console.log(`${logId} POINT: V:${videoScore} R:${reflectionScore} L:${linkScore} S:${supportScore} T:${timingScore} => TOTAL:${totalScore}`)

        // 4. Lưu Database
        const updatedProgress = await prisma.lessonProgress.upsert({
            where: { enrollmentId_lessonId: { enrollmentId, lessonId } },
            create: {
                enrollmentId, lessonId,
                assignment: assignmentData as any,
                scores: { video: videoScore, reflection: reflectionScore, link: linkScore, support: supportScore, timing: timingScore } as any,
                totalScore, status: totalScore >= 5 ? "COMPLETED" : "IN_PROGRESS", submittedAt: now
            },
            update: {
                assignment: assignmentData as any,
                scores: { video: videoScore, reflection: reflectionScore, link: linkScore, support: supportScore, timing: timingScore } as any,
                totalScore, status: totalScore >= 5 ? "COMPLETED" : "IN_PROGRESS", submittedAt: now
            }
        })

        // [PERF] Thông báo Telegram + ghi log hoạt động không cần chặn response
        // trả về cho client (client đã tự cập nhật UI optimistic) — chạy SAU khi
        // response đã gửi đi bằng after() của Next.js, thay vì await trực tiếp.
        console.log(`🔍 Kiểm tra trạng thái bài học: ${updatedProgress.status}, Điểm: ${totalScore}`);
        if (updatedProgress.status === 'COMPLETED') {
            after(async () => {
                const __tAfterStart = Date.now()
                console.log(`[PERF-TEST] AFTER_CALLBACK_START t=${__tAfterStart} (+${__tAfterStart - __t0}ms since SUBMIT_START)`)
                try {
                    const { sendTelegram } = await import("@/lib/notifications")

                    const msgAdmin = `📚 <b>HOÀN THÀNH BÀI HỌC</b>\n\n` +
                        `👤 Thành viên: <b>${enrollmentInfo?.user?.name}</b> (#${enrollmentInfo?.user?.id})\n` +
                        `🎓 Khóa học: ${enrollmentInfo?.course?.name_lop}\n` +
                        `📖 Bài học: <b>${lesson.title}</b>\n` +
                        `🏆 Điểm số: <b>${totalScore}đ</b>\n` +
                        `📅 Thời gian: ${now.toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' })}`;

                    console.log(`📡 Đang gửi thông báo Telegram LESSON đến ChatID: ${process.env.TELEGRAM_CHAT_ID_LESSON}`);
                    await sendTelegram(msgAdmin, 'LESSON');
                    console.log(`✅ Đã gửi thông báo Telegram LESSON thành công!`);

                    const { logActivity } = await import('@/lib/activity-logger')
                    if (enrollmentInfo?.user?.id) await logActivity({
                        userId: enrollmentInfo.user.id,
                        action: 'LESSON_COMPLETE',
                        detail: `Hoàn thành bài: ${lesson.title} (${totalScore}đ)`,
                        metadata: { enrollmentId, lessonTitle: lesson.title, score: totalScore, courseName: enrollmentInfo?.course?.name_lop || null, studentName: enrollmentInfo?.user?.name || null }
                    })
                } catch (teleError: any) {
                    console.error(`❌ Lỗi khi gửi thông báo Telegram LESSON:`, teleError.message);
                }
                console.log(`[PERF-TEST] AFTER_CALLBACK_DONE t=${Date.now()} (+${Date.now() - __t0}ms since SUBMIT_START)`)
            })
        }

        // Ảnh học viên đã gỡ khỏi bài nộp thì xóa file thật khỏi kho lưu trữ
        // sau khi lưu thành công — chạy nền, không chặn phản hồi nộp bài.
        // Bộ đếm dung lượng kho của giảng viên cũng cập nhật ở đây.
        if (removedKeys.length > 0 || addedImages.length > 0) {
            const courseIdForImages = lesson.courseId
            after(async () => {
                if (removedKeys.length > 0) {
                    await deleteAssignmentImageObjects(removedKeys, courseIdForImages)
                }
                const storage = await resolveCourseStorage(courseIdForImages, { forView: true })
                if (storage?.source === 'teacher') {
                    await adjustTeacherStorageCounters({
                        teacherId: storage.teacherId,
                        added: addedImages,
                        removed: removedImages,
                    })
                }
            })
        }

        console.log(`[PERF-TEST] SUBMIT_RETURN t=${Date.now()} (+${Date.now() - __t0}ms since SUBMIT_START)`)
        // [FIX] Trả thêm "scores" breakdown — client (CoursePlayer) cần ghi lại
        // đúng giá trị này vào progressMap cục bộ, nếu không lần "Cập nhật" kế
        // tiếp (chưa reload trang) sẽ đọc existingScores.timing CŨ (của lần nộp
        // trước) để tính điểm "bảo vệ đúng hạn" cho AssignmentForm.
        return {
            success: true,
            totalScore,
            scores: { video: videoScore, reflection: reflectionScore, link: linkScore, support: supportScore, timing: timingScore },
            images: finalImages ?? undefined
        }
    } catch (error: any) {
        console.error(`${logId} ERROR:`, error)
        return { success: false, message: "Lỗi hệ thống khi lưu kết quả." }
    }
}

/**
 * Lưu nháp bài ghi nhận
 */
export async function saveAssignmentDraftAction({
    enrollmentId, lessonId, reflection, links, supports
}: {
    enrollmentId: number, lessonId: string, reflection: string, links: string[], supports: boolean[]
}) {
    const __t0 = Date.now() // [PERF-TEST] tạm đo, sẽ xoá sau khi có số liệu
    console.log(`[PERF-TEST] DRAFT_SAVE_START t=${__t0}`)
    try {
        const session = await auth()
        if (!session?.user?.id) return { success: false }
        await requireDomainEnrollment(enrollmentId,Number(session.user.id),lessonId)

        const validLinks = links.filter((l: string) => l && l.trim().length > 0)

        // Lưu nháp không được làm mất ảnh minh chứng đã nộp trước đó — nháp
        // chỉ chứa phần chữ/link/hỗ trợ, ảnh chỉ thay đổi khi bấm nộp bài.
        let draftAssignment: Record<string, unknown> = { reflection, links: validLinks, supports }
        {
            const existing = await prisma.lessonProgress.findUnique({
                where: { enrollmentId_lessonId: { enrollmentId, lessonId } },
                select: { assignment: true }
            })
            const existingImages = parseStoredImages(existing?.assignment)
            if (existingImages.length > 0) {
                draftAssignment = { ...draftAssignment, images: existingImages }
            }
        }

        await prisma.lessonProgress.upsert({
            where: { enrollmentId_lessonId: { enrollmentId, lessonId } },
            create: {
                enrollmentId, lessonId,
                assignment: draftAssignment as any,
                status: "IN_PROGRESS"
            },
            update: {
                assignment: draftAssignment as any
            }
        })
        console.log(`[PERF-TEST] DRAFT_SAVE_END t=${Date.now()} (+${Date.now() - __t0}ms)`)
        return { success: true }
    } catch (error) {
        return { success: false }
    }
}

/**
 * Cập nhật bài học cuối cùng
 */
export async function updateLastLessonAction(enrollmentId: number, lessonId: string) {
    try {
        const session = await auth()
        if (!session?.user?.id) return
        await requireDomainEnrollment(enrollmentId,Number(session.user.id),lessonId)
        await prisma.enrollment.update({
            where: { id: enrollmentId },
            data: { lastLessonId: lessonId }
        })
    } catch (error) { }
}

// ==========================================
// CREATE COURSE - Tạo khóa học mới (ADMIN + TEACHER)
// ==========================================
export async function createCourseAction(formData: FormData) {
    const ctx = await getCourseAuthContext()
    if (!ctx) return { success: false, error: "Unauthorized" }
    if (!ctx.isAdmin && !ctx.isTeacher) return { success: false, error: "Bạn không có quyền tạo khóa học" }

    const { isAdmin, userId } = ctx

    // ✅ Validate required fields
    const id_khoa = formData.get('id_khoa') as string
    const name_lop = formData.get('name_lop') as string

    if (!id_khoa?.trim()) return { success: false, error: "Mã khóa học là bắt buộc" }
    if (!name_lop?.trim()) return { success: false, error: "Tên lớp học là bắt buộc" }

    // ✅ Xác định teacherId: Mặc định là chính mình, cho phép chọn người khác nếu là ADMIN/TEACHER
    let teacherId: number | null = userId
    const teacherIdFromForm = formData.get('teacherId') as string

    if (teacherIdFromForm) {
        teacherId = parseInt(teacherIdFromForm)
    }
    if (!Number.isSafeInteger(teacherId) || (!isAdmin && teacherId !== userId)) {
        return { success: false, error: 'Bạn chỉ được tạo khóa học cho chính mình.' }
    }

    try {
        // ✅ Check unique id_khoa
        const existing = await prisma.course.findUnique({ where: { id_khoa } })
        if (existing) return { success: false, error: `Mã khóa "${id_khoa}" đã tồn tại` }

        // ✅ Parse all 21 fields từ FormData
        const categoryIdStr = formData.get('categoryId') as string
        const categoryId = categoryIdStr ? parseInt(categoryIdStr) : null
        const categoryName = await resolveCourseCategoryName(categoryId)

        const pin = parseInt(formData.get('pin') as string) || 0
        const courseData: Record<string, unknown> = {
            id_khoa: id_khoa.toUpperCase(),
            name_lop: toTitleCase(name_lop),
            name_khoa: formData.get('name_khoa') ? toTitleCase(formData.get('name_khoa') as string) : null,
            category: categoryName,
            categoryId,
            type: (formData.get('type') as string) || 'NORMAL',
            productGroup: ['DIGITAL', 'SERVICE'].includes(formData.get('productGroup') as string) ? (formData.get('productGroup') as string) : 'COURSE',
            status: formData.get('status') === 'true',
            pin,
            date_join: formData.get('date_join') as string || null,
            mo_ta_ngan: formData.get('mo_ta_ngan') as string || null,
            mo_ta_dai: formData.get('mo_ta_dai') as string || null,
            link_anh_bia: await resolveImageUrl(formData.get('link_anh_bia') as string || null, 'courses'),
            phi_coc: parseInt(formData.get('phi_coc') as string) || 0,
            feeType: (formData.get('feeType') as string) || 'MIEN_PHI',
            requiresReferralActivation: formData.get('requiresReferralActivation') === 'true',
            referralActivationThreshold: parseInt(formData.get('referralActivationThreshold') as string) || 0,
            gieoHatEnabled: formData.get('gieoHatEnabled') === 'true',
            gieoHatRate: (() => { const v = parseInt(formData.get('gieoHatRate') as string); return Number.isFinite(v) && v >= 0 ? v : 50000 })(),
            gieoHatCountLate: formData.get('gieoHatCountLate') !== 'false',
            gieoHatCountMissing: formData.get('gieoHatCountMissing') !== 'false',
            gieoHatDailyOnly: formData.get('gieoHatDailyOnly') !== 'false',
            noidung_stk: formData.get('noidung_stk') as string || null,
            link_zalo: formData.get('link_zalo') as string || null,
            file_email: formData.get('file_email') as string || null,
            noidung_email: formData.get('noidung_email') as string || null,
            voucherConfig: (formData.get('voucherConfig') as string) || 'WALLET',
            allowMbvDeduction: formData.get('allowMbvDeduction') !== 'false',
        }
 
        // ✅ Enforce a maximum of 3 pinned courses on course creation
        if (pin > 0 && !(await canPinAnotherCourse())) {
            return { success: false, error: PIN_LIMIT_ERROR }
        }

            // ✅ Gán teacherId nếu có
            if (teacherId) {
                courseData.teacherId = teacherId
            }

            const teacherBankAccountIdStr = formData.get('teacherBankAccountId') as string
            if (teacherBankAccountIdStr) {
                courseData.teacherBankAccountId = parseInt(teacherBankAccountIdStr)
            }

        const detailsRaw = formData.get('offeringDetails')
        const details = detailsRaw ? parseOfferingDetails(JSON.parse(String(detailsRaw))) : undefined
        const wi300 = !!await getCurrentDeploymentBrand()
        if (wi300) await ensureWi300CourseVisibility(prisma)
        const newCourse = await prisma.$transaction(async tx => {
            const created = await tx.course.create({ data: courseData as Prisma.CourseCreateInput })
            if (details) await saveOfferingDetails(tx, created.id, created.productGroup, details, created.teacherId)
            if (wi300) await tx.systemConfig.upsert({ where: { key: WI300_COURSE_PREFIX + created.id }, create: { key: WI300_COURSE_PREFIX + created.id, value: created.status }, update: { value: created.status } })
            return created
        })

        // Tự tạo AutoVerifyConfig cho khóa học có phí (thanh toán tự động theo GV).
        // Chỉ bật ngay khi đã biết email người gửi của ngân hàng; ngân hàng khác
        // tạo ở trạng thái TẮT để admin điền email thật sau.
        try {
            const feeCoc = (courseData as any).phi_coc || 0
            const bankAccountId = (courseData as any).teacherBankAccountId
            if (feeCoc > 0 && bankAccountId) {
                const bankAcc = await prisma.userBankAccount.findUnique({ where: { id: bankAccountId } })
                const { getBankSenderDefaults } = await import('@/lib/bank-sender-defaults')
                const defaults = getBankSenderDefaults(bankAcc?.bankName)
                await prisma.autoVerifyConfig.upsert({
                    where: { courseId: newCourse.id },
                    create: {
                        courseId: newCourse.id,
                        emailFrom: defaults.emailFrom,
                        emailQuery: defaults.emailQuery,
                        bankName: defaults.bankName,
                        enabled: defaults.enabled,
                    },
                    update: {}
                })
            }
        } catch (cfgErr) {
            console.error('⚠️ Auto-create AutoVerifyConfig failed:', cfgErr)
        }

        // Tự sinh cấu hình affiliate mặc định (mức sàn) cho khóa thu phí —
        // tránh CTV quảng bá mà mất hoa hồng trực tiếp vì khóa chưa cấu hình.
        await ensureDefaultAffiliateConfig(newCourse.id, (courseData as any).phi_coc || 0, userId)

        // Create accepted voucher records
        const acceptedVoucherIdsRaw = formData.get('acceptedVoucherIds') as string
        if (acceptedVoucherIdsRaw) {
            try {
                const ids = JSON.parse(acceptedVoucherIdsRaw) as number[]
                if (ids.length > 0) {
                    await prisma.courseAcceptedVoucher.createMany({
                        data: ids.map(voucherId => ({ courseId: newCourse.id, voucherId }))
                    })
                }
            } catch {}
        }

        // Create award voucher records
        const awardVoucherIdsRaw = formData.get('awardVoucherIds') as string
        if (awardVoucherIdsRaw) {
            try {
                const ids = JSON.parse(awardVoucherIdsRaw) as number[]
                if (ids.length > 0) {
                    await prisma.courseVoucherAward.createMany({
                        data: ids.map(voucherId => ({ courseId: newCourse.id, voucherId }))
                    })
                }
            } catch {}
        }

        revalidatePath('/tools/courses')

        // ✅ Auto-create first lesson (TEXT type with course info template)
        if (newCourse.productGroup === 'COURSE') try {
            const defaultContent = `📌 THÔNG TIN KHAI GIẢNG & LƯU Ý

🗓 Ngày khai giảng: [Điền ngày]
⏰ Giờ học: [Điền giờ]
📍 Địa điểm: [Điền địa điểm]

⚠️ NHỮNG ĐIỂM CẦN CHÚ Ý TRƯỚC KHI HỌC:
1. Chuẩn bị [tài liệu/giấy bút...]
2. Đọc kỹ [quy định/hướng dẫn...]
3. Liên hệ [Zalo/Email] nếu có thắc mắc

📜 QUY TẮC HỌC:
- [Quy tắc 1]
- [Quy tắc 2]
- [Quy tắc 3]`

            await prisma.lesson.create({
                data: {
                    courseId: newCourse.id,
                    title: 'Bài 1: Thông tin khai giảng',
                    order: 1,
                    type: 'TEXT' as any,
                    content: defaultContent
                }
            })
            console.log('✅ Auto-created first lesson for course:', newCourse.id_khoa)
        } catch (lessonError: any) {
            console.error('Failed to create default lesson:', lessonError.message)
            // Don't fail course creation if lesson creation fails
        }

        return { success: true, course: newCourse, message: 'Đã tạo khóa học thành công!' }
    } catch (error: any) {
        return { success: false, error: formatCourseSaveError(error, id_khoa) }
    }
}

// ==========================================
// DELETE COURSE - Xóa khóa học (Chỉ ADMIN, chặn khi đã có học viên)
// ==========================================
/**
 * Số liệu tác động trước khi xóa khóa học, để hộp cảnh báo hiển thị đúng
 * số học viên sẽ mất ghi danh, tiến độ và thanh toán. Chỉ ADMIN.
 */
export async function getCourseDeleteImpactAction(courseId: number) {
    const { denied } = await requireAdminAction()
    if (denied) return { success: false as const, error: denied.error }
    const [activeStudents, pendingStudents, acceptedLinks, awardLinks] = await Promise.all([
        prisma.enrollment.count({ where: { courseId, status: 'ACTIVE' } }),
        prisma.enrollment.count({ where: { courseId, status: 'PENDING' } }),
        prisma.courseAcceptedVoucher.count({ where: { courseId } }),
        prisma.courseVoucherAward.count({ where: { courseId } }),
    ])
    return { success: true as const, impact: { activeStudents, pendingStudents, voucherLinks: acceptedLinks + awardLinks } }
}

export async function deleteCourseAction(courseId: number) {
    try {
        // 🔒 Chỉ ADMIN mới được xóa khóa học (giảng viên không được xóa, kể cả khóa của mình)
        const { denied } = await requireAdminAction()
        if (denied) return denied

        // ✅ Check course tồn tại
        const course = await prisma.course.findUnique({
            where: { id: courseId },
            select: { teacherId: true, name_lop: true }
        })

        if (!course) return { success: false, error: "Không tìm thấy khóa học" }

        // 🚫 Chặn xóa khi khóa đang gắn liên kết voucher — phải gỡ liên kết trước
        // (hai bảng liên kết voucher không cascade, xóa thẳng sẽ lỗi khóa ngoại)
        const acceptedLinks = await prisma.courseAcceptedVoucher.count({ where: { courseId } })
        const awardLinks = await prisma.courseVoucherAward.count({ where: { courseId } })
        if (acceptedLinks + awardLinks > 0) {
            return { success: false, error: `Khóa học đang có ${acceptedLinks + awardLinks} liên kết voucher. Hãy gỡ liên kết voucher trước khi xóa.` }
        }

        // ✅ Xóa course — cascade xóa luôn bài học, ghi danh, tiến độ và thanh toán.
        // Admin đã được cảnh báo và xác nhận ở hộp thoại trước khi gọi tới đây.
        await prisma.course.delete({ where: { id: courseId } })

        revalidatePath('/tools/courses')
        return { success: true, message: `Đã xóa khóa học "${course.name_lop}"` }
    } catch (error: any) {
        return { success: false, error: error.message || 'Lỗi khi xóa khóa học' }
    }
}

// ==========================================
// GET TEACHERS - Lấy danh sách TEACHER (cho ADMIN chọn)
// ==========================================
export async function getTeachersAction() {
    const ctx = await getCourseAuthContext()
    if (!ctx) return { success: false, error: "Unauthorized" }
    if (!ctx.isAdmin && !ctx.isTeacher) return { success: false, error: "Unauthorized" }

    try {
        const teachers = await prisma.user.findMany({
            where: { role: { in: [Role.TEACHER, Role.INSTRUCTOR, Role.ADMIN] } },
            select: { id: true, name: true, email: true }
        })
        return { success: true, teachers }
    } catch (error: any) {
        return { success: false, error: error.message }
    }
}

// ==========================================
// GET COURSE LESSONS - Lấy danh sách bài học của khóa học
// ==========================================
export async function getCourseLessonsAction(courseId: number) {
    await requireDomainCourse(courseId)
    return await prisma.lesson.findMany({
        where: { courseId },
        orderBy: { order: 'asc' },
        select: { id: true, title: true, order: true }
    })
}

// ==========================================
// CHECK ENROLLMENT STATUS - Kiểm tra trạng thái ghi danh (cho polling)
// ==========================================
export async function checkEnrollmentStatusAction(courseId: number) {
    try {
        await requireDomainCourse(courseId)
        const session = await auth()
        if (!session?.user?.id) return { status: null }
        const userId = Number(session.user.id)
        const enrollment = await prisma.enrollment.findUnique({
            where: { userId_courseId: { userId, courseId } },
            select: { status: true }
        })
        return { status: enrollment?.status ?? null }
    } catch {
        return { status: null }
    }
}

/**
 * [Tối ưu Vercel 23/12/2026] Tài khoản nhận chuyển khoản của đúng một khóa,
 * lấy khi mở modal thanh toán. Trước đây teacherBankAccount của mọi khóa nằm
 * trong payload trang chủ/danh mục công khai. Cần đăng nhập + khóa thuộc
 * phạm vi website hiện tại (requireDomainCourse); khách chưa đăng nhập
 * không nhận được thông tin này.
 */
export async function getCoursePaymentBankAction(courseId: number) {
    try {
        if (!Number.isSafeInteger(courseId) || courseId <= 0) return null
        await requireDomainCourse(courseId)
        const session = await auth()
        if (!session?.user?.id) return null
        const course = await prisma.course.findUnique({
            where: { id: courseId },
            select: {
                teacherBankAccount: {
                    select: { id: true, accountHolder: true, accountNumber: true, bankName: true, qrCodeUrl: true }
                }
            }
        })
        return course?.teacherBankAccount ?? null
    } catch {
        return null
    }
}

/**
 * Lấy số dư ví Voucher của User hiện tại
 */
export async function getBrkVoucherBalanceAction() {
    try {
        const session = await auth()
        if (!session?.user?.id) return 0
        const userId = Number(session.user.id)
        const wallet = await prisma.brkWallet.findUnique({
            where: { userId },
            select: { voucherBalance: true }
        })
        return Number(wallet?.voucherBalance || 0)
    } catch {
        return 0
    }
}

/**
 * Lấy số dư ví MBV (Merit Bank Voucher) của User hiện tại
 */
export async function getBrkMbvBalanceAction() {
    try {
        const session = await auth()
        if (!session?.user?.id) return 0
        const userId = Number(session.user.id)
        const wallet = await prisma.brkWallet.findUnique({
            where: { userId },
            select: { mbvBalance: true }
        })
        return Number(wallet?.mbvBalance || 0)
    } catch {
        return 0
    }
}

/**
 * Lấy số dư ví VNĐ (balance) của User hiện tại
 */
export async function getBrkVndWalletBalanceAction() {
    try {
        const session = await auth()
        if (!session?.user?.id) return 0
        const userId = Number(session.user.id)
        const wallet = await prisma.brkWallet.findUnique({
            where: { userId },
            select: { balance: true }
        })
        return Number(wallet?.balance || 0)
    } catch {
        return 0
    }
}

/**
 * Lấy các quà tặng (voucher quyền lợi khóa học) mà user hiện tại
 * có thể dùng cho khóa học — chỉ voucher đã gán sẵn, không nhập mã.
 */
export async function getApplicableVouchersAction(courseId: number) {
    try {
        const session = await auth()
        if (!session?.user?.id) return []
        const userId = Number(session.user.id)
        const { getApplicableVoucherBenefits } = await import('@/lib/voucher/voucher-service')
        return await getApplicableVoucherBenefits(userId, courseId)
    } catch {
        return []
    }
}

export async function toggleHiddenFromGifts(enrollmentId: number) {
  'use server'
  const session = await auth()
  if (session?.user?.id == null) return { success: false, error: 'Unauthorized' }

  const userId = parseInt(session.user.id)
  try {
    await requireDomainEnrollment(enrollmentId,userId)
    const enrollment = await prisma.enrollment.findUnique({
      where: { id: enrollmentId, userId },
      select: { id: true, hiddenFromGifts: true }
    })

    if (!enrollment) return { success: false, error: 'Enrollment not found' }

    if (await getCurrentDeploymentBrand()) {
      const key = WI300_LEARNING_PREFIX + userId + ':' + enrollment.id
      const hiddenFromGifts = await prisma.$transaction(async tx => {
        const previous = await tx.systemConfig.findUnique({ where: { key } })
        const hidden = previous?.value !== true
        await tx.systemConfig.upsert({ where: { key }, create: { key, value: hidden }, update: { value: hidden } })
        return hidden
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable })
      revalidatePath('/my-space')
      return { success: true, hiddenFromGifts }
    }

    const updated = await prisma.enrollment.update({
      where: { id: enrollmentId },
      data: { hiddenFromGifts: !enrollment.hiddenFromGifts }
    })

    revalidatePath('/')
    return { success: true, hiddenFromGifts: updated.hiddenFromGifts }
  } catch (error: any) {
    return { success: false, error: error.message }
  }
}

// ==========================================
// GIEO HẠT CAM KẾT - Tóm tắt đối chiếu cho học viên (GĐ1: chỉ xem)
// ==========================================
export async function getGieoHatSummaryAction(enrollmentId: number) {
    try {
        const session = await auth()
        if (!session?.user?.id) return { success: false as const, error: "Phiên đăng nhập hết hạn." }
        const userId = Number(session.user.id)

        // Enrollment phải thuộc về chính user đang đăng nhập + đúng domain.
        await requireDomainEnrollment(enrollmentId, userId)
        const enrollment = await prisma.enrollment.findUnique({
            where: { id: enrollmentId, userId },
            select: { id: true }
        })
        if (!enrollment) return { success: false as const, error: "Không tìm thấy ghi danh." }

        const { getGieoHatSummary } = await import("@/lib/course/gieo-hat")
        const summary = await getGieoHatSummary(enrollmentId)
        if (!summary) return { success: false as const, error: "Không tìm thấy ghi danh." }
        return { success: true as const, summary }
    } catch (error: any) {
        console.error("getGieoHatSummaryAction error:", error)
        return { success: false as const, error: error?.message || "Không tải được thông tin gieo hạt." }
    }
}

/** Số kỳ rút từ tên kỳ ("... K02") hoặc cuối mã khóa ("..._K02"); null nếu không có. */
function cohortNumberOf(nameKhoa: string | null, idKhoa: string): number | null {
    const fromName = nameKhoa?.match(/K\s*(\d+)\s*$/i)
    if (fromName) return parseInt(fromName[1], 10)
    const fromCode = idKhoa.match(/K(\d+)$/i)
    if (fromCode) return parseInt(fromCode[1], 10)
    return null
}

/**
 * Mở kỳ tiếp theo của một khóa học: sao chép toàn bộ thông tin và bài học
 * của khóa nguồn sang một khóa mới có cùng tên khóa học chung (name_lop),
 * tự sinh tên kỳ + mã kỳ tiếp theo. Kỳ mới ở trạng thái ẩn và chưa có ngày
 * khai giảng — người tạo chọn ngày rồi bật Hiển thị khi sẵn sàng.
 * Học viên, đơn hàng, thông báo, khảo sát của kỳ cũ KHÔNG được sao chép.
 */
export async function cloneCourseNextCohortAction(courseId: number) {
    try {
        const source = await prisma.course.findUnique({
            where: { id: courseId },
            include: {
                lessons: {
                    orderBy: { order: 'asc' },
                    include: {
                        segments: { orderBy: { order: 'asc' } },
                        transcriptCues: { orderBy: { id: 'asc' } },
                    },
                },
                acceptedVouchers: { select: { voucherId: true } },
                autoVerifyConfig: true,
            },
        })
        if (!source) return { success: false as const, error: 'Không tìm thấy khóa học nguồn' }
        if (source.productGroup !== 'COURSE') return { success: false as const, error: 'Chức năng mở kỳ chỉ dùng cho khóa học' }
        const { denied, ctx } = await requireCourseAccessAction(source.teacherId)
        if (denied) return denied
        if (!ctx) return { success: false as const, error: 'Unauthorized' }

        // Số kỳ tiếp theo = số kỳ lớn nhất trong các kỳ cùng tên chung + cùng giảng viên, cộng 1.
        const siblings = await prisma.course.findMany({
            where: { name_lop: source.name_lop, teacherId: source.teacherId },
            select: { name_khoa: true, id_khoa: true },
        })
        let next = Math.max(0, ...siblings.map(s => cohortNumberOf(s.name_khoa, s.id_khoa) ?? 0)) + 1
        if (next < 2) next = 2

        // Sinh mã kỳ mới, giữ nguyên độ dài phần số của mã nguồn (K02 -> K03).
        const codeMatch = source.id_khoa.match(/^(.*?)(_?)K(\d+)$/i)
        const buildCode = (n: number) => codeMatch
            ? `${codeMatch[1]}${codeMatch[2]}K${String(n).padStart(codeMatch[3].length, '0')}`
            : `${source.id_khoa}_K${String(n).padStart(2, '0')}`
        let newCode = buildCode(next)
        while (await prisma.course.findUnique({ where: { id_khoa: newCode }, select: { id: true } })) {
            next += 1
            newCode = buildCode(next)
        }
        const newNameKhoa = `${source.name_lop} K${String(next).padStart(2, '0')}`

        const { lessons, acceptedVouchers, autoVerifyConfig, id: _sourceId, createdAt: _createdAt, updatedAt: _updatedAt, ...scalars } = source
        const wi300 = !!await getCurrentDeploymentBrand()
        if (wi300) await ensureWi300CourseVisibility(prisma)
        const newCourse = await prisma.$transaction(async tx => {
            const created = await tx.course.create({
                data: {
                    ...scalars,
                    id_khoa: newCode,
                    name_khoa: newNameKhoa,
                    date_join: null,
                    status: false,
                } as Prisma.CourseCreateInput,
            })
            for (const lesson of lessons) {
                const { segments, transcriptCues, id: _lessonId, courseId: _lessonCourseId, ...lessonScalars } = lesson
                const newLesson = await tx.lesson.create({ data: { ...lessonScalars, courseId: created.id } })
                const segmentIdMap = new Map<string, string>()
                for (const seg of segments) {
                    const { id: _segId, lessonId: _segLessonId, createdAt: _segCreatedAt, updatedAt: _segUpdatedAt, ...segScalars } = seg
                    const newSeg = await tx.lessonSegment.create({ data: { ...segScalars, lessonId: newLesson.id } })
                    segmentIdMap.set(seg.id, newSeg.id)
                }
                if (transcriptCues.length) {
                    await tx.transcriptCue.createMany({
                        data: transcriptCues.map(cue => {
                            const { id: _cueId, lessonId: _cueLessonId, createdAt: _cueCreatedAt, segmentId, ...cueScalars } = cue
                            return { ...cueScalars, lessonId: newLesson.id, segmentId: segmentId ? (segmentIdMap.get(segmentId) ?? null) : null }
                        }),
                    })
                }
            }
            if (acceptedVouchers.length) {
                await tx.courseAcceptedVoucher.createMany({ data: acceptedVouchers.map(v => ({ courseId: created.id, voucherId: v.voucherId })) })
            }
            if (autoVerifyConfig) {
                const { id: _avId, courseId: _avCourseId, createdAt: _avCreatedAt, ...avScalars } = autoVerifyConfig
                await tx.autoVerifyConfig.create({ data: { ...avScalars, courseId: created.id } })
            }
            if (wi300) await tx.systemConfig.upsert({ where: { key: WI300_COURSE_PREFIX + created.id }, create: { key: WI300_COURSE_PREFIX + created.id, value: created.status }, update: { value: created.status } })
            return created
        })
        await ensureDefaultAffiliateConfig(newCourse.id, newCourse.phi_coc || 0, ctx.userId)
        revalidatePath('/tools/courses')
        return { success: true as const, course: newCourse, message: `Đã tạo kỳ mới ${newNameKhoa} (đang ẩn). Chọn ngày khai giảng rồi bật Hiển thị khi sẵn sàng.` }
    } catch (error: any) {
        console.error("cloneCourseNextCohortAction error:", error)
        return { success: false as const, error: error?.message || 'Không tạo được kỳ mới' }
    }
}
