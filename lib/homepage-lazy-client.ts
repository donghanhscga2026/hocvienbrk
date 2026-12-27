'use client'

/**
 * [Tối ưu Vercel gói 3, 25/12/2026] Tải lười danh sách khóa đầy đủ của
 * trang chủ classic qua /api/homepage/courses, dùng chung một lần tải cho
 * mọi nhóm "xem thêm", link thanh toán sâu và bản đồ lộ trình.
 *
 * [Tối ưu Vercel gói 4, 27/12/2026] Máy chủ không còn gửi trùng dữ liệu
 * khóa trong nhóm: groupedCourseIds chỉ gồm mã khóa, ghép lại tại đây từ
 * courses để nơi dùng vẫn nhận groupedOtherCourses như cũ.
 */
export interface HomepageLazyData {
  courses: any[]
  groupedOtherCourses: { category: string; courses: any[] }[]
}

interface HomepageLazyPayload {
  courses: any[]
  groupedCourseIds: { category: string; courseIds: number[] }[]
}

let pending: Promise<HomepageLazyData> | null = null

export function loadHomepageCourses(): Promise<HomepageLazyData> {
  pending ??= fetch('/api/homepage/courses', { credentials: 'same-origin' })
    .then(async (res) => {
      if (!res.ok) throw new Error('Không tải được danh sách khóa học')
      const payload = await res.json() as HomepageLazyPayload
      const byId = new Map(payload.courses.map(course => [course.id, course]))
      return {
        courses: payload.courses,
        groupedOtherCourses: payload.groupedCourseIds.map(group => ({
          category: group.category,
          courses: group.courseIds
            .map(id => byId.get(id))
            .filter((course): course is any => course != null),
        })),
      }
    })
    .catch((error) => {
      pending = null
      throw error
    })
  return pending
}
