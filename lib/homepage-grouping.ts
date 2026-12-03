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
  lastSubmissionAt?: Date | string | null
  [key: string]: any
}

export interface HomepageGroupingResult<TCourse = any> {
  myActiveCourses: TCourse[]
  myCompletedCourses: TCourse[]
  giftCourses: TCourse[]
  groupedOtherCourses: { category: string; courses: TCourse[] }[]
}

function timeOf(value: Date | string | null | undefined): number {
  if (!value) return 0
  const t = value instanceof Date ? value.getTime() : new Date(value).getTime()
  return Number.isFinite(t) ? t : 0
}

// Sap xep trong nhom Cua toi (user chot 03/12, thay co che hang cu):
// (a) khoa hoc vien CO bai nop len truoc, trong nhom nay sap theo lan nop
// bai MOI NHAT giam dan; (b) cac khoa con lai sap theo moc cap nhat khoa
// gan nhat (Course.updatedAt) giam dan; (c) hoa thi Course.updatedAt giam
// dan roi ngay ghi danh (startedAt) giam dan.
// Luu y ve Course.updatedAt: bang Lesson khong co createdAt/updatedAt,
// nhung cac duong them/sua/xoa bai hoc chinh (route lessons, import,
// admin-actions) deu cham Course.updatedAt = now, nen day la moc "bai hoc
// duoc cap nhat moi nhat" tinh o cap khoa. Sua thong tin khoa hoc cung
// cham moc nay (gioi han da biet, ghi ro trong PR).
function compareMine(a: any, b: any, enrollmentsMap: Record<number, HomepageEnrollmentInfo>): number {
  const infoA = enrollmentsMap[a.id] || ({} as HomepageEnrollmentInfo)
  const infoB = enrollmentsMap[b.id] || ({} as HomepageEnrollmentInfo)
  const subA = infoA.hasAssignment ? 1 : 0
  const subB = infoB.hasAssignment ? 1 : 0
  if (subA !== subB) return subB - subA
  if (subA === 1) {
    const subDiff = timeOf(infoB.lastSubmissionAt) - timeOf(infoA.lastSubmissionAt)
    if (subDiff !== 0) return subDiff
  }
  const updDiff = timeOf(b.updatedAt) - timeOf(a.updatedAt)
  if (updDiff !== 0) return updDiff
  return timeOf(infoB.startedAt) - timeOf(infoA.startedAt)
}

function hasAssignmentValue(a: unknown): boolean {
  if (a == null) return false
  if (typeof a === 'string') return a.trim() !== ''
  if (Array.isArray(a)) return a.length > 0
  if (typeof a === 'object') return Object.keys(a as object).length > 0
  return true
}

// Tom tat LessonProgress cua 1 enrollment: lan hoc gan nhat, co bai nop
// hay khong va lan nop bai moi nhat (assignment la Json — khac null va
// khong rong moi tinh la co; moc nop lay submittedAt, thieu thi updatedAt).
export function summarizeLessonProgress(
  rows: { updatedAt?: Date | string | null; submittedAt?: Date | string | null; assignment?: unknown }[],
): {
  lastStudiedAt: Date | string | null
  hasAssignment: boolean
  lastSubmissionAt: Date | string | null
} {
  let lastStudiedAt: Date | string | null = null
  let lastTime = 0
  let hasAssignment = false
  let lastSubmissionAt: Date | string | null = null
  let lastSubmissionTime = 0
  for (const row of Array.isArray(rows) ? rows : []) {
    const t = timeOf(row.updatedAt)
    if (t > lastTime) {
      lastTime = t
      lastStudiedAt = row.updatedAt ?? null
    }
    if (hasAssignmentValue(row.assignment)) {
      hasAssignment = true
      const st = timeOf(row.submittedAt) || timeOf(row.updatedAt)
      if (st > lastSubmissionTime) {
        lastSubmissionTime = st
        lastSubmissionAt = row.submittedAt ?? row.updatedAt ?? null
      }
    }
  }
  return { lastStudiedAt, hasAssignment, lastSubmissionAt }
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
      .sort((a, b) => compareMine(a, b, enrollmentsMap))
    if (config.mine.showCompleted) {
      myCompletedCourses = myCourses.filter(c => enrollmentsMap[c.id]?.status === 'COMPLETED')
    }
  }

  // --- Cac nhom cong khai, di theo thu tu cau hinh ---
  const otherCourses = safeCourses.filter(c => !myCourseIds.has(c.id))
  const used = new Set<number>()
  let giftCourses: TCourse[] = []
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

  return { myActiveCourses, myCompletedCourses, giftCourses, groupedOtherCourses }
}
