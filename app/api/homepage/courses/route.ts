import { NextResponse } from 'next/server'
import prisma from '@/lib/prisma'
import { getSession } from '@/lib/get-session'
import { getCoursesForProfile } from '@/app/actions/site-profile-actions'
import { getCurrentSiteProfile } from '@/lib/site-profile/runtime'
import { FALLBACK_PROFILE } from '@/lib/db-fallback'
import { getHomepageSectionsConfig } from '@/lib/homepage-sections-server'
import { groupHomepageCourses } from '@/lib/homepage-grouping'

export const dynamic = 'force-dynamic'

/**
 * [Tối ưu Vercel gói 3, 25/12/2026] Danh sách khóa đầy đủ của trang chủ
 * classic chỉ tải khi khách bấm xem thêm một nhóm, mở link thanh toán sâu
 * hoặc xem bản đồ lộ trình cá nhân — thay vì serialize cả ~95 khóa vào
 * HTML của mọi lượt xem trang chủ. Dữ liệu khóa là công khai
 * (courseCardSelect, không tài khoản ngân hàng); phần cá nhân duy nhất là
 * việc loại khóa của chính người xem khỏi nhóm công khai.
 *
 * [Tối ưu Vercel gói 4, 27/12/2026]
 * - Bỏ dữ liệu gửi trùng: trước đây mỗi khóa xuất hiện hai lần trong phản
 *   hồi (courses đầy đủ + groupedOtherCourses đầy đủ, khoảng 201KB). Nay
 *   groupedOtherCourses chỉ gồm mã khóa theo nhóm, phía trình duyệt tự
 *   ghép lại từ courses.
 * - Khách chưa đăng nhập: phản hồi không chứa dữ liệu cá nhân nào nên cho
 *   CDN cache ngắn (5 phút, dùng bản cũ thêm 10 phút khi làm mới), các
 *   lượt xem thêm của khách không còn chạm function. Người đã đăng nhập
 *   giữ private/no-store như cũ vì nhóm đã loại khóa của chính họ.
 */
export async function GET() {
  const [session, profile, sectionsConfig] = await Promise.all([
    getSession(),
    getCurrentSiteProfile(),
    getHomepageSectionsConfig(),
  ])
  const safeProfile = profile || FALLBACK_PROFILE
  const courses = await getCoursesForProfile(safeProfile as any)
  const safeCourses = Array.isArray(courses) ? courses : []

  const userIdNum = session?.user?.id != null ? parseInt(session.user.id) : null
  const myCourseIds = new Set<number>()
  const enrollmentsMap: Record<number, any> = {}
  if (userIdNum != null) {
    const enrollments = await prisma.enrollment.findMany({
      where: { userId: userIdNum },
      select: { courseId: true, status: true, hiddenFromGifts: true },
    }).catch(() => [])
    enrollments.forEach((e: any) => {
      if ((e.status === 'ACTIVE' || e.status === 'COMPLETED') && !e.hiddenFromGifts) {
        myCourseIds.add(e.courseId)
      }
      enrollmentsMap[e.courseId] = { status: e.status }
    })
  }

  const { groupedOtherCourses } = groupHomepageCourses(
    safeCourses, myCourseIds, enrollmentsMap, sectionsConfig,
  )
  const groupedCourseIds = groupedOtherCourses.map(group => ({
    category: group.category,
    courseIds: group.courses.map((course: any) => course.id),
  }))

  const headers: Record<string, string> = userIdNum != null
    ? { 'Cache-Control': 'private, no-store' }
    : {
        // Không đặt Vary: Cookie — Vercel CDN không cache phản hồi có
        // Vary khác ngoài các header nó tự quản, kiểm chứng sống
        // 27/12/2026 cho thấy MISS mọi lượt. Bản khách không chứa dữ
        // liệu cá nhân (chỉ khóa công khai + nhóm chưa loại khóa của
        // người xem) nên CDN phục vụ bản này cho cả người đã đăng nhập
        // cũng không lộ gì; khác biệt duy nhất là nhóm còn hiện khóa
        // của chính họ. Phản hồi người đã đăng nhập luôn private nên
        // không bao giờ vào cache dùng chung.
        'Cache-Control': 'public, max-age=0, must-revalidate',
        'CDN-Cache-Control': 'public, s-maxage=300, stale-while-revalidate=600',
      }

  return NextResponse.json(
    { courses: safeCourses, groupedCourseIds },
    { headers },
  )
}
