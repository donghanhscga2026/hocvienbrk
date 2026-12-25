'use client'

/**
 * [Tối ưu Vercel gói 3, 25/12/2026] Tải lười danh sách khóa đầy đủ của
 * trang chủ classic qua /api/homepage/courses, dùng chung một lần tải cho
 * mọi nhóm "xem thêm", link thanh toán sâu và khảo sát lộ trình.
 */
export interface HomepageLazyData {
  courses: any[]
  groupedOtherCourses: { category: string; courses: any[] }[]
}

let pending: Promise<HomepageLazyData> | null = null

export function loadHomepageCourses(): Promise<HomepageLazyData> {
  pending ??= fetch('/api/homepage/courses', { credentials: 'same-origin' })
    .then(async (res) => {
      if (!res.ok) throw new Error('Không tải được danh sách khóa học')
      return res.json() as Promise<HomepageLazyData>
    })
    .catch((error) => {
      pending = null
      throw error
    })
  return pending
}
