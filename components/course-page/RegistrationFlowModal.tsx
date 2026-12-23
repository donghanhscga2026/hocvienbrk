'use client'

import React, { useState, useEffect, useCallback, useRef } from 'react'
import Image from 'next/image'
import Link from 'next/link'
import { X, CheckCircle2, ExternalLink, Loader2 } from 'lucide-react'
import { useSession } from 'next-auth/react'
import AccountAssistantModal from '@/components/auth/AccountAssistantModal'
import { useAccountAssistant } from '@/components/auth/AccountAssistantContext'
import { enrollInCourseAction, checkEnrollmentStatusAction, getBrkMbvBalanceAction, getBrkVndWalletBalanceAction, getApplicableVouchersAction, getCoursePaymentBankAction } from '@/app/actions/course-actions'
import { resolveBankBin } from '@/lib/bank-bin'
import { generateTransferContent } from '@/lib/vietqr'
import { getClientRef } from '@/lib/affiliate/get-client-ref'
import { offeringWorkspaceHref } from '@/lib/offerings/shared'

type FlowStep = 'auth' | 'voucher_confirm' | 'payment' | 'thankyou'

interface RegistrationFlowModalProps {
  course: any
  session?: any
  userPhone: string | null
  userId: number | null
  initialEnrollment?: any
  // Thông tin khách đã điền trên form của trang bán nhập ngoài (không lưu DB).
  // Modal hiện không có ô nhập họ tên/SĐT/email riêng: bước auth uỷ quyền cho
  // AccountAssistantModal/trang đăng nhập, các bước sau dùng tài khoản đã đăng
  // nhập. Vì vậy initialContact chỉ được hiển thị lại ở hộp thoại auth dự phòng
  // để khách đối chiếu, không ghi đè dữ liệu tài khoản.
  initialContact?: { fullName?: string; phone?: string; email?: string }
  onClose: () => void
  onEnrolled?: (enrollment: any) => void
}

export default function RegistrationFlowModal({
  course,
  session,
  userPhone,
  userId,
  initialEnrollment,
  initialContact,
  onClose,
  onEnrolled,
}: RegistrationFlowModalProps) {
  const { data: liveSession } = useSession()
  const { enabled: accountAssistantEnabled } = useAccountAssistant()

  // Determine initial step
  const getInitialStep = (): FlowStep => {
    if (!session && !liveSession) return 'auth'
    if (initialEnrollment?.status === 'ACTIVE') return 'thankyou'
    return 'voucher_confirm'
  }

  const [step, setStep] = useState<FlowStep>(getInitialStep)
  const [enrollment, setEnrollment] = useState<any>(initialEnrollment || null)
  // Mua kèm ưu đãi (Đợt 2): chỉ ở lượt mua mới; danh sách món kèm do trang chi
  // tiết chốt sẵn trong course.attachOffers, giá không lấy từ phía khách.
  const attachOffers: any[] = !initialEnrollment && Array.isArray(course.attachOffers) ? course.attachOffers : []
  const [selectedAttach, setSelectedAttach] = useState<number[]>([])
  const [attachedItems, setAttachedItems] = useState<any[]>([])
  const attachTotal = attachOffers
    .filter((offer: any) => selectedAttach.includes(offer.courseId))
    .reduce((sum: number, offer: any) => sum + (offer.attachPrice || 0), 0)
  const [enrolling, setEnrolling] = useState(false)
  const [enrollError, setEnrollError] = useState<string | null>(null)
  const [showFullQR, setShowFullQR] = useState(false)
  const [pollingActive, setPollingActive] = useState(false)
  const [hasActivated, setHasActivated] = useState(false)
  const pollingRef = useRef<NodeJS.Timeout | null>(null)

  // ── Voucher configurations ────────────────────────────────────────────────
  const [voucherBalance, setVoucherBalance] = useState<number>(0)
  const [loadingVoucher, setLoadingVoucher] = useState<boolean>(false)
  const [useVoucher, setUseVoucher] = useState<boolean>(false)
  const [voucherAmountToUse, setVoucherAmountToUse] = useState<number>(0)
  const [vndBalance, setVndBalance] = useState<number>(0)
  const [useVndWallet, setUseVndWallet] = useState<boolean>(false)

  // ── Quà tặng voucher (quyền lợi khóa học đã gán sẵn — KHÔNG nhập mã) ──────
  // Loại trừ lẫn nhau với ví MBV/VNĐ: dùng quà tặng thì thôi ví.
  const [applicableVouchers, setApplicableVouchers] = useState<any[]>([])
  const [loadingBenefits, setLoadingBenefits] = useState<boolean>(false)
  const [useVoucherBenefit, setUseVoucherBenefit] = useState<boolean>(false)
  const [selectedVoucherId, setSelectedVoucherId] = useState<number>(0)
  const selectedBenefit = applicableVouchers.find(v => v.userVoucherId === selectedVoucherId)
  const benefitDue = useVoucherBenefit && selectedBenefit
    ? (selectedBenefit.benefitType === 'FREE_100' ? 0 : Math.max(0, selectedBenefit.extraAmount || 0))
    : null

  // Effective session = server-passed OR live from hook
  const effectiveSession = session || liveSession
  const effectiveUserId = effectiveSession?.user?.id ? parseInt(effectiveSession.user.id as string) : userId

  // Watch: when liveSession appears (user just logged in), advance to voucher_confirm
  useEffect(() => {
    if (step === 'auth' && liveSession?.user) {
      setStep('voucher_confirm')
    }
  }, [liveSession, step])

  // [Tối ưu Vercel 23/12/2026] Payload danh mục không còn kèm tài khoản ngân
  // hàng; lấy riêng của đúng khóa này khi đã đăng nhập.
  const [fetchedBank, setFetchedBank] = useState<any>(null)
  useEffect(() => {
    if (course.teacherBankAccount || !course?.id || !effectiveUserId) return
    let cancelled = false
    getCoursePaymentBankAction(course.id)
      .then(bank => { if (!cancelled) setFetchedBank(bank) })
      .catch(() => { if (!cancelled) setFetchedBank(null) })
    return () => { cancelled = true }
  }, [course.id, course.teacherBankAccount, effectiveUserId])

  // Quà tặng voucher: luôn tải khi vào bước xác nhận (không phụ thuộc cấu hình ví)
  useEffect(() => {
    if (step === 'voucher_confirm' && effectiveSession && course?.id) {
      setLoadingBenefits(true)
      getApplicableVouchersAction(course.id)
        .then((list: any[]) => {
          setApplicableVouchers(Array.isArray(list) ? list : [])
          setUseVoucherBenefit(false)
          setSelectedVoucherId(0)
        })
        .catch(() => setApplicableVouchers([]))
        .finally(() => setLoadingBenefits(false))
    }
  }, [step, effectiveSession, course?.id])

  useEffect(() => {
    if (step === 'voucher_confirm' && effectiveSession && course.voucherConfig === 'WALLET' && course.allowMbvDeduction) {
      setLoadingVoucher(true)
      Promise.all([
        getBrkMbvBalanceAction(),
        getBrkVndWalletBalanceAction()
      ]).then(([mbvBal, vndBal]) => {
        setVoucherBalance(mbvBal)
        setVndBalance(vndBal)
        // Default check if they have balance
        if (mbvBal > 0) {
          setUseVoucher(true)
          setVoucherAmountToUse(Math.min(mbvBal, course.phi_coc || 0))
        }
        if (vndBal > 0) {
          setUseVndWallet(true)
        }
        setLoadingVoucher(false)
      }).catch(() => setLoadingVoucher(false))
    }
  }, [step, effectiveSession, course.phi_coc, course.voucherConfig])

  // ──────────────────────────────────────────────────────────────────────────
  // Enroll & get payment QR
  // ──────────────────────────────────────────────────────────────────────────
  const doEnroll = useCallback(async () => {
    if ((enrollment && enrollment.status === 'ACTIVE') || enrolling) return
    setEnrolling(true)
    setEnrollError(null)
    try {
      const res: any = await enrollInCourseAction(
        course.id,
        getClientRef(),
        useVoucherBenefit ? false : useVoucher,
        useVoucherBenefit ? 0 : voucherAmountToUse,
        useVoucherBenefit ? false : useVndWallet,
        useVoucherBenefit,
        selectedVoucherId,
        selectedAttach
      )
      if (res.success) {
        setEnrollment(res.enrollment)
        if (Array.isArray(res.attachItems)) setAttachedItems(res.attachItems)
        if (onEnrolled) onEnrolled(res.enrollment)

        // Calculate final effective amount that client expected
        const finalDue = (benefitDue !== null
          ? benefitDue
          : Math.max(0, (course.phi_coc || 0) - (useVoucher ? voucherAmountToUse : 0) - (useVndWallet ? Math.min(vndBalance, Math.max(0, (course.phi_coc || 0) - (useVoucher ? voucherAmountToUse : 0))) : 0))) + attachTotal

        if (finalDue === 0) {
          setStep('thankyou')
        } else {
          setStep('payment')
          setPollingActive(true)
        }
      } else {
        setEnrollError(res.message || 'Có lỗi xảy ra khi đăng ký')
      }
    } catch (err: any) {
      setEnrollError(err.message || 'Có lỗi xảy ra khi đăng ký')
    } finally {
      setEnrolling(false)
    }
  }, [enrollment, enrolling, course.id, course.phi_coc, useVoucher, voucherAmountToUse, useVndWallet, vndBalance, onEnrolled, useVoucherBenefit, selectedVoucherId, benefitDue, selectedAttach, attachTotal])

  // Poll every 20s for payment verification (only when active)
  // [Tối ưu Vercel] 20 giây thay vì 10 giây + bỏ qua khi tab ẩn (đồng bộ PR #198).
  useEffect(() => {
    if (!pollingActive || hasActivated) return

    pollingRef.current = setInterval(async () => {
      if (document.hidden) return
      try {
        const res = await checkEnrollmentStatusAction(course.id)
        if (res.status === 'ACTIVE') {
          setHasActivated(true)
          setPollingActive(false)
          setEnrollment((prev: any) => ({ ...(prev || {}), status: 'ACTIVE' }))
          if (onEnrolled) onEnrolled({ status: 'ACTIVE' })
          setStep('thankyou')
        }
      } catch {}
    }, 20_000)

    // Stop after 30 minutes
    const timeout = setTimeout(() => {
      if (pollingRef.current) clearInterval(pollingRef.current)
    }, 30 * 60 * 1000)

    return () => {
      if (pollingRef.current) clearInterval(pollingRef.current)
      clearTimeout(timeout)
    }
  }, [pollingActive, hasActivated, course.id, onEnrolled])

  // ──────────────────────────────────────────────────────────────────────────
  // QR data
  // ──────────────────────────────────────────────────────────────────────────
  const payment = enrollment?.payment
  const finalPaidWithVoucher = useVoucher ? Math.min(voucherBalance, voucherAmountToUse, course.phi_coc || 0) : 0
  const finalPaidWithVnd = useVndWallet ? Math.min(vndBalance, Math.max(0, (course.phi_coc || 0) - finalPaidWithVoucher)) : 0
  const effectiveAmount = payment?.amount ?? Math.max(0, (course.phi_coc || 0) - finalPaidWithVoucher - finalPaidWithVnd)
  const bankAcc = course.teacherBankAccount || fetchedBank
  const effectiveContent = payment?.transferContent || generateTransferContent({ phone: userPhone || '', userId: effectiveUserId, courseCode: course.id_khoa, bankName: payment?.bankName || bankAcc?.bankName })
  const bankId = bankAcc ? resolveBankBin(bankAcc.bankName) : ''
  const qrCodeUrl = payment?.qrCodeUrl
    || (bankAcc ? `https://img.vietqr.io/image/${bankId}-${bankAcc.accountNumber}-qr_only.png?amount=${effectiveAmount}&addInfo=${encodeURIComponent(effectiveContent)}&accountName=${encodeURIComponent(bankAcc.accountHolder || '')}` : '')

  // ──────────────────────────────────────────────────────────────────────────
  // Backdrop close
  // ──────────────────────────────────────────────────────────────────────────
  const handleBackdrop = (e: React.MouseEvent<HTMLDivElement>) => {
    if (e.target === e.currentTarget) onClose()
  }

  // ══════════════════════════════════════════════════════════════════════════
  // RENDER
  // ══════════════════════════════════════════════════════════════════════════
  return (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center p-4"
      style={{ background: 'color-mix(in srgb, var(--color-on-surface) 80%, transparent)', backdropFilter: 'blur(10px)' }}
      onClick={handleBackdrop}
    >
      {/* ── STEP: auth ─────────────────────────────────────────────────────── */}
      {step === 'auth' && (
        <div onClick={e => e.stopPropagation()}>
          {accountAssistantEnabled ? <AccountAssistantModal
            onClose={onClose}
          /> : <div role="dialog" aria-modal="true" aria-labelledby="wi300-registration-auth" className="w-full max-w-md rounded-2xl bg-brk-surface p-6 text-brk-on-surface">
            <div className="flex items-center justify-between gap-3"><h2 id="wi300-registration-auth" className="text-xl font-bold">Đăng nhập để tiếp tục</h2><button type="button" onClick={onClose} aria-label="Đóng" className="flex h-11 w-11 shrink-0 items-center justify-center"><X className="h-5 w-5" /></button></div>
            <p className="mt-3 text-sm leading-6 text-brk-muted">Đăng nhập hoặc tạo tài khoản để tiếp tục đăng ký {course.name_lop}.</p>
            {initialContact && (initialContact.fullName || initialContact.phone || initialContact.email) && (
              <div className="mt-3 rounded-xl bg-brk-background p-3 text-sm leading-6">
                <p className="font-semibold">Thông tin bạn vừa điền trên trang:</p>
                {initialContact.fullName && <p>Họ tên: {initialContact.fullName}</p>}
                {initialContact.phone && <p>Số điện thoại: {initialContact.phone}</p>}
                {initialContact.email && <p>Email: {initialContact.email}</p>}
              </div>
            )}
            <Link href={`/login?callbackUrl=${encodeURIComponent(`/khoa-hoc/${encodeURIComponent(course.id_khoa)}`)}`} className="mt-5 flex min-h-12 items-center justify-center rounded-xl bg-brk-primary px-4 font-semibold text-brk-on-primary">Đăng nhập</Link>
            <Link href={`/register?redirect=${encodeURIComponent(`khoa-hoc/${course.id_khoa}`)}`} className="mt-3 flex min-h-12 items-center justify-center rounded-xl border border-brk-outline px-4 font-semibold">Tạo tài khoản</Link>
          </div>}
        </div>
      )}

      {/* ── STEP: voucher_confirm ──────────────────────────────────────────── */}
      {step === 'voucher_confirm' && (
        <>
        {/* [FIX] Điện thoại tính `vh` theo chiều cao khi thanh địa chỉ trình
            duyệt ẩn đi — lúc thanh địa chỉ đang hiện, 92vh có thể CAO HƠN
            vùng màn hình thực sự nhìn thấy, đẩy phần dưới modal (kể cả nút
            xác nhận) ra ngoài mà không cuộn tới được. `dvh` (dynamic
            viewport height) tính đúng theo vùng hiển thị thực tế — giữ vh
            làm dự phòng cho trình duyệt cũ không hỗ trợ dvh. */}
        <style jsx>{`
          .voucher-confirm-card { max-height: 92vh; }
          @supports (height: 100dvh) {
            .voucher-confirm-card { max-height: 92dvh; }
          }
        `}</style>
        <div
          className="voucher-confirm-card"
          style={{
            background: 'var(--color-surface)',
            border: '1px solid color-mix(in srgb, var(--color-outline) 8%, transparent)',
            borderRadius: '16px',
            width: '100%',
            maxWidth: '500px',
            boxShadow: '0 18px 50px color-mix(in srgb, var(--color-on-surface) 50%, transparent)',
            overflow: 'hidden',
            display: 'flex',
            flexDirection: 'column',
          }}
          onClick={e => e.stopPropagation()}
        >
          {/* Header */}
          <div style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: '8px 12px',
            borderBottom: '1px solid color-mix(in srgb, var(--color-outline) 6%, transparent)',
            flexShrink: 0,
          }}>
            <div style={{ minWidth: 0 }}>
              <h3 style={{ fontFamily: 'Cormorant Garamond, Georgia, serif', fontSize: '14px', fontWeight: 700, color: 'var(--color-on-surface)', margin: 0, lineHeight: 1.2 }}>
                Xác nhận đăng ký
              </h3>
              <p style={{ fontFamily: 'Inter, sans-serif', fontSize: '10px', color: 'var(--color-muted)', margin: '1px 0 0', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {course.name_lop || course.name_khoa}
              </p>
            </div>
            <button
              onClick={onClose}
              style={{
                width: '24px', height: '24px', borderRadius: '7px',
                border: '1px solid color-mix(in srgb, var(--color-outline) 10%, transparent)',
                background: 'transparent', cursor: 'pointer',
                display: 'flex', alignItems: 'center', justifyContent: 'center',
                color: 'var(--color-muted)',
                flexShrink: 0,
              }}
            >
              <X size={13} />
            </button>
          </div>

          <div style={{ padding: '10px 12px', overflowY: 'auto' }}>
            {loadingVoucher ? (
              <div style={{ padding: '22px', textAlign: 'center' }}>
                <Loader2 size={24} color="var(--color-accent)" className="animate-spin mx-auto mb-2" />
                <p style={{ fontFamily: 'Inter, sans-serif', fontSize: '12px', color: 'var(--color-muted)' }}>Đang tải số dư ví MBV...</p>
              </div>
            ) : (
              <>
                {/* Course fee summary */}
                <div style={{
                  background: 'var(--color-background)',
                  borderRadius: '9px',
                  padding: '9px 11px',
                  marginBottom: '8px',
                  border: '1px solid color-mix(in srgb, var(--color-outline) 6%, transparent)',
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                }}>
                  <span style={{ fontFamily: 'Inter, sans-serif', fontSize: '12px', color: 'var(--color-muted)' }}>Phí cọc:</span>
                  <span style={{ fontFamily: 'Cormorant Garamond, Georgia, serif', fontSize: '17px', fontWeight: 700, color: 'var(--color-on-surface)' }}>
                    {(course.phi_coc || 0).toLocaleString('vi-VN')} VND
                  </span>
                </div>

                {/* Quà tặng voucher (quyền lợi khóa học đã gán sẵn — không nhập mã) */}
                {/* Loại trừ lẫn nhau với ví MBV/VNĐ: dùng quà tặng thì thôi ví */}
                {loadingBenefits ? (
                  <div style={{ padding: '10px', textAlign: 'center' }}>
                    <p style={{ fontFamily: 'Inter, sans-serif', fontSize: '11px', color: 'var(--color-muted)' }}>Đang kiểm tra quà tặng...</p>
                  </div>
                ) : applicableVouchers.length > 0 && (
                  <div style={{
                    background: 'color-mix(in srgb, var(--color-primary) 6%, transparent)',
                    border: '1px solid color-mix(in srgb, var(--color-primary) 25%, transparent)',
                    borderRadius: '9px',
                    padding: '9px 11px',
                    marginBottom: '10px',
                  }}>
                    <p style={{ fontFamily: 'Inter, sans-serif', fontSize: '12px', fontWeight: 700, color: 'var(--color-on-surface)', margin: '0 0 6px' }}>
                      🎁 Quà tặng của bạn
                    </p>
                    {applicableVouchers.map((v: any) => {
                      const checked = useVoucherBenefit && selectedVoucherId === v.userVoucherId
                      const benefitText = v.benefitType === 'FREE_100'
                        ? 'Miễn phí 100%'
                        : `Chỉ trả thêm ${(v.extraAmount || 0).toLocaleString('vi-VN')}đ`
                      return (
                        <label key={v.userVoucherId} style={{ display: 'flex', alignItems: 'flex-start', gap: '8px', padding: '6px 0', cursor: 'pointer' }}>
                          <input
                            type="radio"
                            name="voucherBenefit"
                            checked={checked}
                            onChange={() => {
                              setSelectedVoucherId(v.userVoucherId)
                              setUseVoucherBenefit(true)
                              // Loại trừ lẫn nhau: dùng quà tặng thì tắt ví
                              setUseVoucher(false)
                              setVoucherAmountToUse(0)
                              setUseVndWallet(false)
                            }}
                            style={{ width: '15px', height: '15px', flexShrink: 0, marginTop: '2px', cursor: 'pointer' }}
                          />
                          <span style={{ fontSize: '12px', color: 'var(--color-on-surface)', lineHeight: 1.5 }}>
                            <strong>{v.voucherName}</strong>
                            <span style={{ color: 'var(--color-primary)' }}> — {benefitText}</span>
                            {v.expiresAt && (
                              <span style={{ color: 'var(--color-muted)', fontSize: '11px' }}> (HSD: {new Date(v.expiresAt).toLocaleDateString('vi-VN')})</span>
                            )}
                          </span>
                        </label>
                      )
                    })}
                    {useVoucherBenefit && (
                      <button
                        type="button"
                        onClick={() => { setUseVoucherBenefit(false); setSelectedVoucherId(0) }}
                        style={{ background: 'transparent', border: 'none', color: 'var(--color-muted)', fontSize: '11px', cursor: 'pointer', padding: '4px 0 0', textDecoration: 'underline' }}
                      >
                        Bỏ chọn quà tặng (dùng ví thay thế)
                      </button>
                    )}
                    <p style={{ fontFamily: 'Inter, sans-serif', fontSize: '10px', color: 'var(--color-muted)', margin: '6px 0 0' }}>
                      * Dùng quà tặng thì không áp dụng đồng thời điểm MBV / ví VNĐ.
                    </p>
                  </div>
                )}

                {/* Voucher select box */}
                {course.voucherConfig === 'WALLET' && course.allowMbvDeduction && (
                  <div style={{
                    background: 'color-mix(in srgb, var(--color-accent) 4%, transparent)',
                    border: '1px solid color-mix(in srgb, var(--color-accent) 15%, transparent)',
                    borderRadius: '9px',
                    padding: '9px 11px',
                    marginBottom: '10px',
                  }}>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '7px', minWidth: 0 }}>
                        <input
                          type="checkbox"
                          id="useVoucherCheckbox"
                          checked={useVoucher}
                          onChange={(e) => {
                            const active = e.target.checked
                            setUseVoucher(active)
                            if (active) {
                              // Loại trừ lẫn nhau: dùng ví thì thôi quà tặng
                              setUseVoucherBenefit(false)
                              setVoucherAmountToUse(Math.min(voucherBalance, course.phi_coc || 0))
                            } else {
                              setVoucherAmountToUse(0)
                            }
                          }}
                          disabled={voucherBalance === 0 || useVoucherBenefit}
                          style={{ width: '15px', height: '15px', flexShrink: 0, cursor: voucherBalance > 0 ? 'pointer' : 'not-allowed' }}
                        />
                        <label
                          htmlFor="useVoucherCheckbox"
                          style={{
                            fontFamily: 'Inter, sans-serif',
                            fontSize: '12px',
                            fontWeight: 600,
                            color: voucherBalance > 0 ? 'var(--color-on-surface)' : 'var(--color-muted)',
                            cursor: voucherBalance > 0 ? 'pointer' : 'not-allowed',
                          }}
                        >
                          Dùng điểm MBV
                        </label>
                      </div>
                      <span style={{ fontSize: '11px', color: 'var(--color-muted)', flexShrink: 0 }}>
                        Còn <strong>{voucherBalance.toLocaleString('vi-VN')}</strong>
                      </span>
                    </div>

                    {useVoucher && (
                      <div style={{ borderTop: '1px solid color-mix(in srgb, var(--color-accent) 10%, transparent)', marginTop: '8px', paddingTop: '8px' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                          <span style={{ fontFamily: 'Inter, sans-serif', fontSize: '11px', color: 'var(--color-muted)', flexShrink: 0 }}>Số tiền trừ:</span>
                          <input
                            type="number"
                            value={voucherAmountToUse || ''}
                            onChange={(e) => {
                              const val = Math.max(0, parseInt(e.target.value) || 0)
                              const maxAllowed = Math.min(voucherBalance, course.phi_coc || 0)
                              setVoucherAmountToUse(Math.min(val, maxAllowed))
                            }}
                            style={{
                              flex: 1,
                              minWidth: 0,
                              background: 'var(--color-background)',
                              border: '1px solid color-mix(in srgb, var(--color-outline) 8%, transparent)',
                              borderRadius: '7px',
                              color: 'var(--color-on-surface)',
                              padding: '6px 10px',
                              fontSize: '12px',
                              fontWeight: 700,
                              fontFamily: 'Inter, sans-serif',
                              outline: 'none',
                            }}
                          />
                          <span style={{ fontSize: '12px', color: 'var(--color-muted)', fontWeight: 600, flexShrink: 0 }}>VND</span>
                        </div>
                      </div>
                    )}

                    {/* VNĐ wallet select box */}
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', marginTop: '8px', paddingTop: '8px', borderTop: '1px solid color-mix(in srgb, var(--color-accent) 10%, transparent)' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '7px', minWidth: 0 }}>
                        <input
                          type="checkbox"
                          id="useVndWalletCheckbox"
                          checked={useVndWallet}
                          onChange={(e) => {
                            if (e.target.checked) {
                              // Loại trừ lẫn nhau: dùng ví thì thôi quà tặng
                              setUseVoucherBenefit(false)
                            }
                            setUseVndWallet(e.target.checked)
                          }}
                          disabled={vndBalance === 0 || useVoucherBenefit}
                          style={{ width: '15px', height: '15px', flexShrink: 0, cursor: vndBalance > 0 ? 'pointer' : 'not-allowed' }}
                        />
                        <label
                          htmlFor="useVndWalletCheckbox"
                          style={{
                            fontFamily: 'Inter, sans-serif',
                            fontSize: '12px',
                            fontWeight: 600,
                            color: vndBalance > 0 ? 'var(--color-on-surface)' : 'var(--color-muted)',
                            cursor: vndBalance > 0 ? 'pointer' : 'not-allowed',
                          }}
                        >
                          Dùng ví VNĐ
                        </label>
                      </div>
                      <span style={{ fontSize: '11px', color: 'var(--color-muted)', flexShrink: 0 }}>
                        Còn <strong>{vndBalance.toLocaleString('vi-VN')}</strong>
                      </span>
                    </div>
                  </div>
                )}

                {/* Mua kèm ưu đãi — giá riêng chỉ cho lần mua này, cộng vào cùng một lần chuyển khoản */}
                {attachOffers.length > 0 && (
                  <div style={{
                    background: 'color-mix(in srgb, var(--color-accent) 5%, transparent)',
                    border: '1px solid color-mix(in srgb, var(--color-accent) 28%, transparent)',
                    borderRadius: '9px',
                    padding: '9px 11px',
                    marginBottom: '10px',
                  }}>
                    <p style={{ fontFamily: 'Inter, sans-serif', fontSize: '12px', fontWeight: 700, color: 'var(--color-on-surface)', margin: '0 0 2px' }}>
                      🛒 Mua kèm ưu đãi
                    </p>
                    <p style={{ fontFamily: 'Inter, sans-serif', fontSize: '10px', color: 'var(--color-muted)', margin: '0 0 6px' }}>
                      Giá kèm chỉ áp dụng cho lần mua này. Tất cả thanh toán chung một lần chuyển khoản.
                    </p>
                    {attachOffers.map((offer: any) => {
                      const checked = selectedAttach.includes(offer.courseId)
                      return (
                        <label key={offer.courseId} style={{ display: 'flex', alignItems: 'flex-start', gap: '8px', padding: '6px 0', cursor: 'pointer' }}>
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => setSelectedAttach(prev => checked ? prev.filter(id => id !== offer.courseId) : [...prev, offer.courseId])}
                            style={{ width: '15px', height: '15px', flexShrink: 0, marginTop: '2px', cursor: 'pointer' }}
                          />
                          <span style={{ fontSize: '12px', color: 'var(--color-on-surface)', lineHeight: 1.5, flex: 1, minWidth: 0 }}>
                            <strong>{offer.name}</strong>
                          </span>
                          <span style={{ fontSize: '12px', flexShrink: 0 }}>
                            <span style={{ color: 'var(--color-muted)', textDecoration: 'line-through', marginRight: '6px' }}>{(offer.regularPrice || 0).toLocaleString('vi-VN')}đ</span>
                            <strong style={{ color: 'var(--color-accent)' }}>{(offer.attachPrice || 0).toLocaleString('vi-VN')}đ</strong>
                          </span>
                        </label>
                      )
                    })}
                  </div>
                )}

                {/* Final calculation preview */}
                <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', marginBottom: '10px', fontSize: '12px' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', color: 'var(--color-muted)' }}>
                    <span>Học phí gốc:</span>
                    <span>{(course.phi_coc || 0).toLocaleString('vi-VN')} VND</span>
                  </div>
                  {useVoucherBenefit && selectedBenefit && (
                    <div style={{ display: 'flex', justifyContent: 'space-between', color: 'var(--color-primary)', fontWeight: 500 }}>
                      <span>Quà tặng ({selectedBenefit.voucherName}):</span>
                      <span>-{((course.phi_coc || 0) - (benefitDue ?? 0)).toLocaleString('vi-VN')} VND</span>
                    </div>
                  )}
                  {course.voucherConfig === 'WALLET' && course.allowMbvDeduction && useVoucher && (
                    <div style={{ display: 'flex', justifyContent: 'space-between', color: 'var(--color-primary)', fontWeight: 500 }}>
                      <span>Trừ điểm MBV:</span>
                      <span>-{voucherAmountToUse.toLocaleString('vi-VN')} VND</span>
                    </div>
                  )}
                  {course.voucherConfig === 'WALLET' && course.allowMbvDeduction && useVndWallet && finalPaidWithVnd > 0 && (
                    <div style={{ display: 'flex', justifyContent: 'space-between', color: 'var(--color-primary)', fontWeight: 500 }}>
                      <span>Trừ VNĐ:</span>
                      <span>-{finalPaidWithVnd.toLocaleString('vi-VN')} VND</span>
                    </div>
                  )}
                  {attachOffers.filter((offer: any) => selectedAttach.includes(offer.courseId)).map((offer: any) => (
                    <div key={offer.courseId} style={{ display: 'flex', justifyContent: 'space-between', color: 'var(--color-accent)', fontWeight: 500 }}>
                      <span>Mua kèm: {offer.name}</span>
                      <span>+{(offer.attachPrice || 0).toLocaleString('vi-VN')} VND</span>
                    </div>
                  ))}
                  <div style={{ height: '1px', background: 'color-mix(in srgb, var(--color-outline) 6%, transparent)', margin: '1px 0' }} />
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '13px', fontWeight: 700 }}>
                    <span style={{ color: 'var(--color-on-surface)' }}>Cần chuyển:</span>
                    <span style={{ color: 'var(--color-accent)' }}>
                      {((benefitDue !== null ? benefitDue : Math.max(0, (course.phi_coc || 0) - (useVoucher ? voucherAmountToUse : 0) - finalPaidWithVnd)) + attachTotal).toLocaleString('vi-VN')} VND
                    </span>
                  </div>
                </div>

                {/* Error message */}
                {enrollError && (
                  <div style={{
                    background: 'color-mix(in srgb, var(--color-accent) 8%, transparent)',
                    border: '1px solid color-mix(in srgb, var(--color-accent) 25%, transparent)',
                    borderRadius: '9px',
                    padding: '9px 11px',
                    marginBottom: '10px',
                  }}>
                    <p style={{ fontFamily: 'Inter, sans-serif', fontSize: '12px', color: 'var(--color-accent)', margin: 0, lineHeight: 1.5 }}>
                      ⚠️ {enrollError}
                    </p>
                  </div>
                )}

                {/* Confirm button */}
                <button
                  onClick={doEnroll}
                  disabled={enrolling}
                  style={{
                    width: '100%',
                    background: 'var(--color-accent)',
                    color: 'var(--color-on-accent)',
                    fontFamily: 'Inter, sans-serif',
                    fontSize: '13px',
                    fontWeight: 700,
                    padding: '10px 16px',
                    borderRadius: '8px',
                    border: 'none',
                    cursor: 'pointer',
                    transition: 'all .2s ease',
                    boxShadow: '0 12px 30px color-mix(in srgb, var(--color-accent) 30%, transparent)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: '8px',
                  }}
                  onMouseEnter={e => {
                    if (!enrolling) e.currentTarget.style.background = 'color-mix(in srgb, var(--color-accent) 85%, var(--color-on-surface))'
                  }}
                  onMouseLeave={e => {
                    if (!enrolling) e.currentTarget.style.background = 'var(--color-accent)'
                  }}
                >
                  {enrolling ? (
                    <>
                      <Loader2 size={15} className="animate-spin" />
                      Đang xử lý...
                    </>
                  ) : (
                    'Xác nhận & Thanh toán'
                  )}
                </button>
              </>
            )}
          </div>
        </div>
        </>
      )}

      {/* ── STEP: payment ──────────────────────────────────────────────────── */}
      {step === 'payment' && (
        <div
          style={{
            background: 'var(--color-surface)',
            border: '1px solid color-mix(in srgb, var(--color-outline) 8%, transparent)',
            borderRadius: '16px',
            width: '100%',
            maxWidth: '600px',
            maxHeight: '90vh',
            overflowY: 'auto',
            boxShadow: '0 18px 50px color-mix(in srgb, var(--color-on-surface) 50%, transparent)',
          }}
          onClick={e => e.stopPropagation()}
        >
          {/* Header */}
          <div style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: '24px 28px',
            borderBottom: '1px solid color-mix(in srgb, var(--color-outline) 6%, transparent)',
          }}>
            <div>
              <h3 style={{ fontFamily: 'Cormorant Garamond, Georgia, serif', fontSize: '22px', fontWeight: 700, color: 'var(--color-on-surface)', margin: 0 }}>
                {course.productGroup === 'DIGITAL' ? 'Kích hoạt sản phẩm' : course.productGroup === 'SERVICE' ? 'Kích hoạt dịch vụ' : 'Kích hoạt khóa học'}
              </h3>
              <p style={{ fontFamily: 'Inter, sans-serif', fontSize: '13px', color: 'var(--color-muted)', margin: '4px 0 0' }}>
                {course.name_lop || course.name_khoa}
              </p>
            </div>
            <button
              onClick={onClose}
              style={{
                width: '32px', height: '32px', borderRadius: '8px',
                border: '1px solid color-mix(in srgb, var(--color-outline) 10%, transparent)',
                background: 'transparent', cursor: 'pointer',
                display: 'flex', alignItems: 'center', justifyContent: 'center',
                color: 'var(--color-muted)',
              }}
            >
              <X size={16} />
            </button>
          </div>

          {/* Enrolling state */}
          {enrolling && (
            <div style={{ padding: '60px 28px', textAlign: 'center' }}>
              <Loader2 size={40} color="var(--color-accent)" className="animate-spin mx-auto mb-4" />
              <p style={{ fontFamily: 'Inter, sans-serif', fontSize: '15px', color: 'var(--color-muted)' }}>
                Đang tạo thông tin đăng ký...
              </p>
            </div>
          )}

          {/* Error */}
          {enrollError && !enrolling && (
            <div style={{ padding: '28px', textAlign: 'center' }}>
              <div style={{ fontSize: '40px', marginBottom: '16px' }}>⚠️</div>
              <p style={{ fontFamily: 'Inter, sans-serif', fontSize: '15px', color: 'var(--color-accent)', marginBottom: '20px' }}>
                {enrollError}
              </p>
              <button
                onClick={doEnroll}
                style={{
                  background: 'var(--color-accent)', color: 'var(--color-on-accent)',
                  fontFamily: 'Inter, sans-serif', fontSize: '14px', fontWeight: 700,
                  padding: '12px 28px', borderRadius: '8px', border: 'none', cursor: 'pointer',
                }}
              >
                Thử lại
              </button>
            </div>
          )}

          {/* QR Payment */}
          {!enrolling && !enrollError && enrollment && (
            <div style={{ padding: '28px' }}>
              {/* Polling indicator */}
              <div style={{
                display: 'flex', alignItems: 'center', gap: '8px',
                padding: '10px 16px', borderRadius: '8px',
                background: 'color-mix(in srgb, var(--color-accent) 8%, transparent)',
                border: '1px solid color-mix(in srgb, var(--color-accent) 20%, transparent)',
                marginBottom: '24px',
              }}>
                <div style={{
                  width: '8px', height: '8px', borderRadius: '50%',
                  background: 'var(--color-accent)',
                  animation: 'pulse 2s infinite',
                }} />
                <p style={{ fontFamily: 'Inter, sans-serif', fontSize: '13px', color: 'var(--color-accent)', margin: 0, fontWeight: 500 }}>
                  Hệ thống đang theo dõi thanh toán — tự động kích hoạt sau khi xác nhận
                </p>
              </div>

              {/* Amount */}
              <div style={{
                textAlign: 'center', marginBottom: '24px',
                padding: '20px', borderRadius: '12px',
                background: 'var(--color-background)', border: '1px solid color-mix(in srgb, var(--color-outline) 6%, transparent)',
              }}>
                <div style={{ fontFamily: 'Inter, sans-serif', fontSize: '12px', color: 'var(--color-muted)', textTransform: 'uppercase', letterSpacing: '0.08em', marginBottom: '6px' }}>
                  Số tiền cần chuyển thực tế
                </div>
                <div style={{ fontFamily: 'Cormorant Garamond, Georgia, serif', fontSize: '44px', fontWeight: 700, color: 'var(--color-accent)', lineHeight: 1 }}>
                  {effectiveAmount.toLocaleString('vi-VN')}
                </div>
                <div style={{ fontFamily: 'Inter, sans-serif', fontSize: '14px', color: 'var(--color-muted)', marginTop: '4px' }}>VNĐ</div>
                {finalPaidWithVoucher > 0 && (
                  <div style={{ fontFamily: 'Inter, sans-serif', fontSize: '11px', color: 'var(--color-primary)', fontWeight: 'bold', marginTop: '6px' }}>
                    * Đã giảm trừ {finalPaidWithVoucher.toLocaleString('vi-VN')} VND bằng điểm MBV
                  </div>
                )}
              </div>

              {/* Đơn gồm món chính + các món mua kèm */}
              {attachedItems.length > 0 && (
                <div style={{
                  marginBottom: '24px', padding: '14px 16px', borderRadius: '10px',
                  background: 'color-mix(in srgb, var(--color-outline) 3%, transparent)', border: '1px solid color-mix(in srgb, var(--color-outline) 6%, transparent)',
                }}>
                  <p style={{ fontFamily: 'Inter, sans-serif', fontSize: '12px', fontWeight: 700, color: 'var(--color-on-surface)', margin: '0 0 6px' }}>Đơn này gồm:</p>
                  <p style={{ fontFamily: 'Inter, sans-serif', fontSize: '13px', color: 'var(--color-muted)', margin: '0 0 4px', lineHeight: 1.6 }}>• {course.name_lop || course.name_khoa}</p>
                  {attachedItems.map((item: any) => (
                    <p key={item.courseId} style={{ fontFamily: 'Inter, sans-serif', fontSize: '13px', color: 'var(--color-muted)', margin: '0 0 4px', lineHeight: 1.6 }}>
                      • {item.name} <span style={{ color: 'var(--color-accent)' }}>(mua kèm {(item.price || 0).toLocaleString('vi-VN')}đ)</span>
                    </p>
                  ))}
                  <p style={{ fontFamily: 'Inter, sans-serif', fontSize: '11px', color: 'var(--color-muted)', margin: '6px 0 0' }}>
                    Chuyển khoản một lần cho cả đơn — các món kèm được mở quyền cùng lúc với món chính.
                  </p>
                </div>
              )}

              {/* Grid: QR + bank info */}
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '20px', marginBottom: '24px' }}>
                {/* QR */}
                {qrCodeUrl && (
                  <div style={{ textAlign: 'center' }}>
                    <div
                      onClick={() => setShowFullQR(true)}
                      style={{
                        background: 'var(--color-surface)', padding: '12px', borderRadius: '12px',
                        cursor: 'zoom-in', display: 'inline-block',
                        boxShadow: '0 12px 30px color-mix(in srgb, var(--color-on-surface) 25%, transparent)',
                      }}
                    >
                      <Image
                        src={qrCodeUrl}
                        alt="QR Code thanh toán"
                        width={160} height={160}
                        style={{ display: 'block' }}
                      />
                    </div>
                    <p style={{ fontFamily: 'Inter, sans-serif', fontSize: '11px', color: 'var(--color-muted)', marginTop: '8px' }}>
                      Nhấn để phóng to
                    </p>
                  </div>
                )}

                {/* Bank Info */}
                <div style={{ display: 'flex', flexDirection: 'column', gap: '12px', justifyContent: 'center' }}>
                  {[
                    { label: 'Ngân hàng', value: payment?.bankName || bankAcc?.bankName || 'N/A' },
                    { label: 'Số tài khoản', value: payment?.accountNumber || bankAcc?.accountNumber || 'N/A' },
                    { label: 'Chủ tài khoản', value: bankAcc?.accountHolder || 'N/A' },
                  ].map(({ label, value }) => (
                    <div key={label}>
                      <div style={{ fontFamily: 'Inter, sans-serif', fontSize: '11px', fontWeight: 700, color: 'var(--color-muted)', textTransform: 'uppercase', letterSpacing: '0.06em', marginBottom: '2px' }}>
                        {label}
                      </div>
                      <div style={{ fontFamily: 'Inter, sans-serif', fontSize: '14px', fontWeight: 600, color: 'var(--color-on-surface)' }}>
                        {value}
                      </div>
                    </div>
                  ))}

                  {/* Transfer content */}
                  <div>
                    <div style={{ fontFamily: 'Inter, sans-serif', fontSize: '11px', fontWeight: 700, color: 'var(--color-muted)', textTransform: 'uppercase', letterSpacing: '0.06em', marginBottom: '4px' }}>
                      Nội dung chuyển khoản
                    </div>
                    <div style={{
                      fontFamily: 'Inter, monospace',
                      fontSize: '12px', fontWeight: 700, color: 'var(--color-accent)',
                      background: 'color-mix(in srgb, var(--color-accent) 10%, transparent)',
                      border: '1px solid color-mix(in srgb, var(--color-accent) 25%, transparent)',
                      padding: '6px 10px', borderRadius: '6px',
                      wordBreak: 'break-all',
                    }}>
                      {effectiveContent}
                    </div>
                  </div>
                </div>
              </div>

              {/* Warning */}
              <div style={{
                padding: '14px 16px', borderRadius: '10px',
                background: 'color-mix(in srgb, var(--color-outline) 3%, transparent)',
                border: '1px solid color-mix(in srgb, var(--color-outline) 6%, transparent)',
              }}>
                <p style={{ fontFamily: 'Inter, sans-serif', fontSize: '13px', color: 'var(--color-muted)', margin: 0, lineHeight: 1.6 }}>
                  🚀 Sau khi chuyển khoản đúng nội dung, hệ thống sẽ <strong style={{ color: 'var(--color-on-surface)' }}>tự động kích hoạt trong 10–15 phút</strong>. Bạn có thể đóng cửa sổ này và chờ thông báo.
                </p>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ── STEP: thankyou ─────────────────────────────────────────────────── */}
      {step === 'thankyou' && (
        <div
          style={{
            background: 'var(--color-surface)',
            border: '1px solid color-mix(in srgb, var(--color-primary) 40%, transparent)',
            borderRadius: '16px',
            width: '100%',
            maxWidth: '480px',
            boxShadow: '0 18px 50px color-mix(in srgb, var(--color-on-surface) 50%, transparent)',
            overflow: 'hidden',
          }}
          onClick={e => e.stopPropagation()}
        >
          {/* Success header */}
          <div style={{
            background: 'var(--color-primary)',
            padding: '36px 32px',
            textAlign: 'center',
          }}>
            <CheckCircle2 size={56} color="var(--color-on-primary)" style={{ margin: '0 auto 16px' }} />
            <h3 style={{
              fontFamily: 'Cormorant Garamond, Georgia, serif',
              fontSize: '32px', fontWeight: 700,
              color: 'var(--color-on-primary)', margin: '0 0 8px', lineHeight: 1.15,
            }}>
              Chào mừng bạn!
            </h3>
            <p style={{ fontFamily: 'Inter, sans-serif', fontSize: '15px', color: 'color-mix(in srgb, var(--color-on-primary) 85%, transparent)', margin: 0 }}>
              Đăng ký thành công.
            </p>
          </div>

          {/* Body */}
          <div style={{ padding: '32px' }}>
            {/* Zalo CTA */}
            {course.link_zalo && (
              <>
                <div style={{ textAlign: 'center', marginBottom: '24px' }}>
                  <div style={{ fontFamily: 'Inter, sans-serif', fontSize: '13px', color: 'var(--color-muted)', marginBottom: '16px', lineHeight: 1.6 }}>
                    Tham gia nhóm Zalo để nhận hỗ trợ trực tiếp từ giảng viên và cộng đồng thành viên.
                  </div>
                  <a
                    href={course.link_zalo}
                    target="_blank"
                    rel="noopener noreferrer"
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '10px',
                      background: 'var(--color-primary)',
                      color: 'var(--color-on-primary)',
                      fontFamily: 'Inter, sans-serif',
                      fontSize: '16px',
                      fontWeight: 700,
                      padding: '16px 32px',
                      borderRadius: '8px',
                      textDecoration: 'none',
                      boxShadow: '0 12px 30px color-mix(in srgb, var(--color-primary) 30%, transparent)',
                      transition: 'all .3s ease',
                      letterSpacing: '0.02em',
                    }}
                  >
                    <svg width="22" height="22" viewBox="0 0 48 48" fill="currentColor">
                      <path d="M24 4C13 4 4 12.1 4 22.2c0 5.4 2.6 10.3 6.8 13.7L9 40l7.2-2.1C18.5 39.3 21.2 40 24 40c11 0 20-8.1 20-17.8S35 4 24 4z"/>
                    </svg>
                    Vào nhóm Zalo ngay
                    <ExternalLink size={15} />
                  </a>
                </div>

                <div style={{ height: '1px', background: 'color-mix(in srgb, var(--color-outline) 6%, transparent)', marginBottom: '20px' }} />
              </>
            )}

            {/* Learn CTA */}
            <div style={{ display: 'flex', gap: '12px' }}>
              <a
                href={course.productGroup && course.productGroup !== 'COURSE' ? offeringWorkspaceHref(course.productGroup, course.id_khoa) : `/courses/${course.id_khoa}/learn`}
                style={{
                  flex: 1,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: '8px',
                  background: 'var(--color-accent)',
                  color: 'var(--color-on-accent)',
                  fontFamily: 'Inter, sans-serif',
                  fontSize: '14px',
                  fontWeight: 700,
                  padding: '14px 20px',
                  borderRadius: '8px',
                  textDecoration: 'none',
                  letterSpacing: '0.02em',
                }}
              >
                {course.productGroup === 'DIGITAL' ? 'Mở sản phẩm →' : course.productGroup === 'SERVICE' ? 'Sử dụng dịch vụ →' : 'Vào học ngay →'}
              </a>
              <button
                onClick={onClose}
                style={{
                  padding: '14px 18px',
                  borderRadius: '8px',
                  border: '1px solid color-mix(in srgb, var(--color-outline) 10%, transparent)',
                  background: 'transparent',
                  color: 'var(--color-muted)',
                  fontFamily: 'Inter, sans-serif',
                  fontSize: '14px',
                  cursor: 'pointer',
                }}
              >
                Đóng
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Full QR overlay ─────────────────────────────────────────────────── */}
      {showFullQR && qrCodeUrl && (
        <div
          className="fixed inset-0 z-[200] flex flex-col items-center justify-center p-4"
          style={{ background: 'color-mix(in srgb, var(--color-on-surface) 95%, transparent)' }}
          onClick={() => setShowFullQR(false)}
        >
          <div
            style={{ maxWidth: '360px', width: '100%', background: 'var(--color-surface)', borderRadius: '16px', padding: '16px' }}
            onClick={e => e.stopPropagation()}
          >
            <Image
              src={qrCodeUrl}
              alt="QR Code lớn"
              width={330} height={330}
              style={{ display: 'block', width: '100%', height: 'auto' }}
            />
          </div>
          <div style={{ display: 'flex', gap: '12px', marginTop: '20px' }}>
            <a
              href={qrCodeUrl}
              download={`QR_${course.id_khoa}.png`}
              style={{
                background: 'var(--color-surface)', color: 'var(--color-on-surface)',
                fontFamily: 'Inter, sans-serif', fontSize: '14px', fontWeight: 700,
                padding: '12px 24px', borderRadius: '8px', textDecoration: 'none',
              }}
            >
              📥 Tải ảnh QR
            </a>
            <button
              onClick={() => setShowFullQR(false)}
              style={{
                background: 'color-mix(in srgb, var(--color-outline) 15%, transparent)', color: 'var(--color-on-primary)',
                fontFamily: 'Inter, sans-serif', fontSize: '14px',
                padding: '12px 24px', borderRadius: '8px',
                border: '1px solid color-mix(in srgb, var(--color-outline) 20%, transparent)', cursor: 'pointer',
              }}
            >
              Đóng
            </button>
          </div>
        </div>
      )}

      <style>{`
        @keyframes pulse {
          0%, 100% { opacity: 1; }
          50% { opacity: 0.4; }
        }
      `}</style>
    </div>
  )
}
