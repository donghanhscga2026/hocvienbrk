// Phan nhom khoa hoc trang chu dung chung cho app/page.tsx (nhanh nen
// tang) va components/website/ProfileHome.tsx (domain giang vien).
// File thuan (khong import prisma) de test bang scripts/test-homepage-sections.cjs.
import type { HomepageSectionsConfig } from './homepage-sections'

export interface HomepageEnrollmentInfo {
  status: string
  startedAt?: Date | string | null
  completedCount?: number
  totalLessons?: number
  lastStudiedAt?: Date | string | null
  hasAssignment?: boolean
  [key: string]: any
}

export interface HomepageGroupingResult<TCourse = any> {
  myActiveCourses: TCourse[]
  myCompletedCourses: TCourse[]
  giftCourses: TCourse[]
  latestCourses: TCourse[]
  groupedOtherCourses: { category: string; courses: TCourse[] }[]
}

function timeOf(value: Date | string | null | undefined): number {
  if (!value) return 0
  const t = value instanceof Date ? value.getTime() : new Date(value).getTime()
  return Number.isFinite(t) ? t : 0
}

// Hang uu tien trong nhom Cua toi: co bai hoc + bai tap truoc, chi co bai
// hoc tiep theo, chua co bai hoc nao xuong cuoi.
function mineTier(info: HomepageEnrollmentInfo): number {
  const totalLessons = info.totalLessons || 0
  if (totalLessons > 0 && info.hasAssignment) return 0
  if (totalLessons > 0) return 1
  return 2
}

function compareMine(a: any, b: any, enrollmentsMap: Record<number, HomepageEnrollmentInfo>, sort: string): number {
  const infoA = enrollmentsMap[a.id] || ({} as HomepageEnrollmentInfo)
  const infoB = enrollmentsMap[b.id] || ({} as HomepageEnrollmentInfo)
  const tierDiff = mineTier(infoA) - mineTier(infoB)
  if (tierDiff !== 0) return tierDiff
  const recentA = timeOf(infoA.lastStudiedAt) || timeOf(infoA.startedAt)
  const recentB = timeOf(infoB.lastStudiedAt) || timeOf(infoB.startedAt)
  if (sort === 'started') {
    return timeOf(infoB.startedAt) - timeOf(infoA.startedAt) || recentB - recentA
  }
  if (sort === 'progress') {
    const ratioA = infoA.totalLessons ? (infoA.completedCount || 0) / infoA.totalLessons : 0
    const ratioB = infoB.totalLessons ? (infoB.completedCount || 0) / infoB.totalLessons : 0
    return ratioB - ratioA || recentB - recentA
  }
  // 'recent': lan hoc gan day nhat (fallback ngay ghi danh) giam dan.
  return recentB - recentA
}

// Tom tat LessonProgress cua 1 enrollment: lan hoc gan nhat va co bai tap
// hay khong (assignment la Json — khac null va khong rong moi tinh la co).
export function summarizeLessonProgress(rows: { updatedAt?: Date | string | null; assignment?: unknown }[]): {
  lastStudiedAt: Date | string | null
  hasAssignment: boolean
} {
  let lastStudiedAt: Date | string | null = null
  let lastTime = 0
  let hasAssignment = false
  for (const row of Array.isArray(rows) ? rows : []) {
    const t = timeOf(row.updatedAt)
    if (t > lastTime) {
      lastTime = t
      lastStudiedAt = row.updatedAt ?? null
    }
    const a = row.assignment
    if (a != null) {
      if (typeof a === 'string') hasAssignment = hasAssignment || a.trim() !== ''
      else if (Array.isArray(a)) hasAssignment = hasAssignment || a.length > 0
      else if (typeof a === 'object') hasAssignment = hasAssignment || Object.keys(a as object).length > 0
      else hasAssignment = true
    }
  }
  return { lastStudiedAt, hasAssignment }
}

export function groupHomepageCourses<TCourse extends { id: number; [key: string]: any }>(
  courses: TCourse[],
  myCourseIds: Set<number>,
  enrollmentsMap: Record<number, HomepageEnrollmentInfo>,
  config: HomepageSectionsConfig,
): HomepageGroupingResult<TCourse> {
  const safeCourses = Array.isArray(courses) ? courses : []

  // --- Nhom Cua toi ---
  let myActiveCourses: TCourse[] = []
  let myCompletedCourses: TCourse[] = []
  if (config.mine.enabled) {
    const myCourses = safeCourses.filter(c => myCourseIds.has(c.id))
    myActiveCourses = myCourses
      .filter(c => enrollmentsMap[c.id]?.status === 'ACTIVE')
      .sort((a, b) => compareMine(a, b, enrollmentsMap, config.mine.sort))
    if (config.mine.showCompleted) {
      myCompletedCourses = myCourses.filter(c => enrollmentsMap[c.id]?.status === 'COMPLETED')
    }
  }

  // --- Cac nhom cong khai, di theo thu tu cau hinh ---
  const otherCourses = safeCourses.filter(c => !myCourseIds.has(c.id))
  const used = new Set<number>()
  let giftCourses: TCourse[] = []
  let latestCourses: TCourse[] = []
  let groupedOtherCourses: { category: string; courses: TCourse[] }[] = []

  for (const sectionId of config.order) {
    if (sectionId === 'mine') continue

    if (sectionId === 'gift') {
      if (!config.gift.enabled) continue // fall-through: khong tieu thu khoa
      const available = otherCourses.filter(c => !used.has(c.id))
      if (config.gift.picks.length > 0) {
        const byId = new Map(available.map(c => [c.id, c]))
        giftCourses = config.gift.picks
          .map(id => byId.get(id))
          .filter((c): c is TCourse => !!c)
          .slice(0, config.gift.limit)
      } else {
        giftCourses = available
          .filter(c => c.pin != null && c.pin > 0)
          .sort((a, b) => (a.pin || 0) - (b.pin || 0))
          .slice(0, config.gift.limit)
      }
      giftCourses.forEach(c => used.add(c.id))
      continue
    }

    if (sectionId === 'latest') {
      if (!config.latest.enabled) continue // fall-through
      const available = otherCourses.filter(c => !used.has(c.id))
      // Tieu chi 'lesson' (moi them bai hoc gan nhat): bang Lesson khong co
      // timestamp rieng o cap khoa hoc, nen tam tinh theo updatedAt cua khoa
      // (khoa vua sua/them bai gan day thuong co updatedAt moi) — xap xi tam.
      const field = config.latest.criteria === 'created' ? 'createdAt' : 'updatedAt'
      latestCourses = available
        .slice()
        .sort((a, b) => timeOf(b[field]) - timeOf(a[field]))
        .slice(0, config.latest.limit)
      latestCourses.forEach(c => used.add(c.id))
      continue
    }

    if (sectionId === 'all') {
      if (!config.all.enabled) continue
      const source = config.all.dedupe ? otherCourses.filter(c => !used.has(c.id)) : otherCourses.slice()
      groupedOtherCourses = source
        .reduce((acc: { category: string; courses: TCourse[] }[], course) => {
          const category = course.courseCategory?.name || course.category || 'Khác'
          const existing = acc.find(g => g.category === category)
          if (existing) existing.courses.push(course)
          else acc.push({ category, courses: [course] })
          return acc
        }, [])
        .sort((a, b) => {
          const orderA = a.courses[0]?.courseCategory?.order ?? 0
          const orderB = b.courses[0]?.courseCategory?.order ?? 0
          return orderA - orderB
        })
      groupedOtherCourses.forEach(g => {
        g.courses.sort((a, b) => {
          if ((a.pin || 0) !== (b.pin || 0)) return (a.pin || 0) - (b.pin || 0)
          return timeOf(b.createdAt) - timeOf(a.createdAt)
        })
      })
    }
  }

  return { myActiveCourses, myCompletedCourses, giftCourses, latestCourses, groupedOtherCourses }
}
