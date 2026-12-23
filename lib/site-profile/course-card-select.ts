import type { Prisma } from '@prisma/client'

/**
 * [Tối ưu Vercel 23/12/2026] Trường khóa học gửi xuống thẻ khóa/modal đăng ký
 * ở trang công khai. Không gồm mô tả dài, nội dung email quản trị và
 * teacherBankAccount — thông tin ngân hàng lấy riêng khi mở modal thanh toán
 * (getCoursePaymentBankAction) để không nằm trong HTML công khai.
 */
export const courseCardSelect = {
  id: true, id_khoa: true, name_lop: true, name_khoa: true, status: true,
  category: true, mo_ta_ngan: true, link_anh_bia: true, link_zalo: true,
  phi_coc: true, pin: true, createdAt: true, productGroup: true,
  teacherId: true, categoryId: true, feeType: true, voucherConfig: true,
  allowMbvDeduction: true, requiresReferralActivation: true,
  referralActivationThreshold: true,
  courseCategory: { select: { name: true, order: true } },
  teacher: { select: { name: true } },
  _count: { select: { enrollments: { where: { status: 'ACTIVE' as const } }, lessons: true } },
} satisfies Prisma.CourseSelect
