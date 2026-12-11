import 'server-only'

import { unstable_cache } from 'next/cache'
import type { Prisma } from '@prisma/client'
import prisma from '@/lib/prisma'
import { getCourseWhereForProfile, getSiteRuntimeConfig, type RuntimeSiteProfile } from '@/lib/site-profile/runtime'
import { courseSalesContentKey, parseCourseSalesContent } from '@/lib/course-sales-content'
import { teacherProfileKey, teacherProfileSchema } from '@/lib/wi300/teacher-profile'
import type { AcademyConfig } from './config'

export interface AcademyCourseCardData {
  id: number
  id_khoa: string
  name_lop: string
  name_khoa: string | null
  mo_ta_ngan: string | null
  link_anh_bia: string | null
  phi_coc: number
  feeType: string
  voucherConfig: string
  allowMbvDeduction: boolean
  category: string
  categoryId: number | null
  categoryName: string | null
  categorySlug: string | null
  teacherId: number | null
  teacherName: string | null
  teacherImage: string | null
  lessonCount: number
  activeStudentCount: number
  rating: number | null
  ratingCount: number
  createdAt: string
  teacherBankAccount: {
    bankName: string | null
    accountNumber: string | null
    accountHolder: string | null
  } | null
}

export interface AcademyCategoryData {
  id: number
  name: string
  slug: string
  order: number
  courseCount: number
}

export interface AcademyTeacherData {
  id: number
  name: string
  image: string | null
  headline: string
  courseCount: number
}

export interface AcademyPostData {
  id: string
  title: string
  image: string | null
  createdAt: string
  categoryName: string | null
}

export interface AcademyViewer {
  userId: number | null
  userPhone: string | null
  enrollments: Record<number, { status: string; enrollmentId: number }>
}

const courseSelect = {
  id: true, id_khoa: true, name_lop: true, name_khoa: true, mo_ta_ngan: true,
  link_anh_bia: true, phi_coc: true, feeType: true, voucherConfig: true,
  allowMbvDeduction: true, category: true, categoryId: true, teacherId: true,
  createdAt: true,
  courseCategory: { select: { id: true, name: true, slug: true } },
  teacher: { select: { id: true, name: true, image: true } },
  teacherBankAccount: { select: { bankName: true, accountNumber: true, accountHolder: true } },
  _count: { select: { lessons: true, enrollments: { where: { status: 'ACTIVE' as const } } } },
} satisfies Prisma.CourseSelect

type CourseRow = Prisma.CourseGetPayload<{ select: typeof courseSelect }>

function scopedCourseWhere(profile: RuntimeSiteProfile): Prisma.CourseWhereInput {
  return { AND: [getCourseWhereForProfile(profile), { productGroup: 'COURSE' }] }
}

async function ratingsFor(courseIds: number[]) {
  if (!courseIds.length) return new Map<number, { rating: number; count: number }>()
  const rows = await prisma.courseTestimonial.groupBy({
    by: ['courseId'],
    where: { courseId: { in: courseIds }, isActive: true },
    _avg: { rating: true },
    _count: { _all: true },
  })
  return new Map(rows.map(row => [row.courseId, {
    rating: row._avg.rating ?? 0,
    count: row._count._all,
  }]))
}

function toCard(course: CourseRow, ratings: Map<number, { rating: number; count: number }>): AcademyCourseCardData {
  const rating = ratings.get(course.id)
  return {
    id: course.id,
    id_khoa: course.id_khoa,
    name_lop: course.name_lop,
    name_khoa: course.name_khoa,
    mo_ta_ngan: course.mo_ta_ngan,
    link_anh_bia: course.link_anh_bia,
    phi_coc: course.phi_coc,
    feeType: course.feeType,
    voucherConfig: course.voucherConfig,
    allowMbvDeduction: course.allowMbvDeduction,
    category: course.category,
    categoryId: course.categoryId,
    categoryName: course.courseCategory?.name || null,
    categorySlug: course.courseCategory?.slug || null,
    teacherId: course.teacherId,
    teacherName: course.teacher?.name || null,
    teacherImage: course.teacher?.image || null,
    lessonCount: course._count.lessons,
    activeStudentCount: course._count.enrollments,
    rating: rating && rating.count > 0 ? Math.round(rating.rating * 10) / 10 : null,
    ratingCount: rating?.count || 0,
    createdAt: course.createdAt.toISOString(),
    teacherBankAccount: course.teacherBankAccount,
  }
}

async function loadCards(where: Prisma.CourseWhereInput, orderBy: Prisma.CourseOrderByWithRelationInput[], take?: number, skip?: number) {
  const courses = await prisma.course.findMany({ where, select: courseSelect, orderBy, take, skip })
  return { courses, ratings: await ratingsFor(courses.map(course => course.id)) }
}

export interface AcademyHomeData {
  categories: AcademyCategoryData[]
  hot: AcademyCourseCardData[]
  newest: AcademyCourseCardData[]
  categoryRows: { category: AcademyCategoryData; courses: AcademyCourseCardData[] }[]
  teachers: AcademyTeacherData[]
  posts: AcademyPostData[]
  totalCourses: number
}

async function loadHome(profile: RuntimeSiteProfile, config: AcademyConfig): Promise<AcademyHomeData> {
  const where = scopedCourseWhere(profile)
  const runtime = getSiteRuntimeConfig(profile)
  const [all, categoryRowsRaw, posts] = await Promise.all([
    loadCards(where, [{ pin: 'asc' }, { createdAt: 'desc' }]),
    prisma.courseCategory.findMany({ orderBy: [{ order: 'asc' }, { name: 'asc' }], select: { id: true, name: true, slug: true, order: true } }),
    loadPosts(profile, runtime.modules.community),
  ])
  const cards = all.courses.map(course => toCard(course, all.ratings))
  const counts = new Map<number, number>()
  for (const card of cards) if (card.categoryId != null) counts.set(card.categoryId, (counts.get(card.categoryId) || 0) + 1)
  const categories = categoryRowsRaw
    .map(category => ({ ...category, courseCount: counts.get(category.id) || 0 }))
    .filter(category => category.courseCount > 0)

  const sectionLimit = (type: string, fallback: number) =>
    config.sections.find(section => section.type === type)?.limit || fallback
  const hot = [...cards]
    .sort((a, b) => b.activeStudentCount - a.activeStudentCount || b.ratingCount - a.ratingCount || b.createdAt.localeCompare(a.createdAt))
    .slice(0, sectionLimit('hot', 8))
  const newest = [...cards]
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .slice(0, sectionLimit('new', 8))

  const configuredCategoryIds = config.sections
    .filter(section => section.type === 'category' && section.enabled && section.categoryId != null)
    .map(section => section.categoryId!)
  const rowCategoryIds = configuredCategoryIds.length
    ? configuredCategoryIds
    : categories.slice(0, 4).map(category => category.id)
  const categoryRows = rowCategoryIds.flatMap(categoryId => {
    const category = categories.find(item => item.id === categoryId)
    if (!category) return []
    const section = config.sections.find(item => item.type === 'category' && item.categoryId === categoryId)
    return [{
      category: section?.title ? { ...category, name: section.title } : category,
      courses: cards.filter(card => card.categoryId === categoryId).slice(0, section?.limit || sectionLimit('category', 8)),
    }]
  }).filter(row => row.courses.length > 0)

  const teacherCounts = new Map<number, { name: string; image: string | null; count: number }>()
  for (const card of cards) {
    if (card.teacherId == null || !card.teacherName) continue
    const current = teacherCounts.get(card.teacherId) || { name: card.teacherName, image: card.teacherImage, count: 0 }
    current.count += 1
    teacherCounts.set(card.teacherId, current)
  }
  const teacherIds = [...teacherCounts.keys()].slice(0, sectionLimit('teachers', 8))
  const profiles = teacherIds.length
    ? await prisma.systemConfig.findMany({
        where: { key: { in: teacherIds.map(id => teacherProfileKey(id)) } },
        select: { key: true, value: true },
      })
    : []
  const headlineById = new Map(profiles.map(row => {
    const parsed = teacherProfileSchema.safeParse(row.value || {})
    return [Number(row.key.split(':').pop()), parsed.success ? parsed.data.headline : ''] as const
  }))
  const teachers = teacherIds.map(id => ({
    id,
    name: teacherCounts.get(id)!.name,
    image: teacherCounts.get(id)!.image,
    headline: headlineById.get(id) || '',
    courseCount: teacherCounts.get(id)!.count,
  }))

  return { categories, hot, newest, categoryRows, teachers, posts, totalCourses: cards.length }
}

async function loadPosts(profile: RuntimeSiteProfile, enabled: boolean): Promise<AcademyPostData[]> {
  if (!enabled) return []
  const where: Prisma.PostWhereInput = { published: true }
  if (profile.communityCategoryId) where.categoryId = profile.communityCategoryId
  if (profile.userId != null && profile.userId !== 0) {
    where.authorId = { in: [profile.userId, ...profile.members.map(member => member.userId)] }
  }
  const posts = await prisma.post.findMany({
    where,
    orderBy: [{ pin: 'desc' }, { createdAt: 'desc' }],
    take: Math.min(Math.max(profile.communityLimit || 6, 1), 12),
    select: {
      id: true, title: true, image: true, createdAt: true,
      category: { select: { name: true } },
    },
  })
  return posts.map(post => ({
    id: post.id, title: post.title, image: post.image,
    createdAt: post.createdAt.toISOString(), categoryName: post.category?.name || null,
  }))
}

const homeCache = unstable_cache(
  async (profileJson: string, configJson: string) => loadHome(
    JSON.parse(profileJson) as RuntimeSiteProfile,
    JSON.parse(configJson) as AcademyConfig,
  ),
  ['academy-home-v1'],
  { revalidate: 300, tags: ['academy-config', 'site-profile'] },
)

export async function getAcademyHomeData(profile: RuntimeSiteProfile, config: AcademyConfig) {
  const stableProfile: Record<string, unknown> = { ...profile }
  delete stableProfile.viewCount
  delete stableProfile.updatedAt
  return homeCache(JSON.stringify(stableProfile), JSON.stringify(config))
}

export type AcademyCatalogSort = 'newest' | 'hot' | 'price-asc' | 'price-desc' | 'rating' | 'name'
export interface AcademyCatalogQuery {
  q: string
  category: string
  price: 'all' | 'free' | 'paid'
  minPrice: number | null
  maxPrice: number | null
  sort: AcademyCatalogSort
  page: number
  pageSize: number
}

export function parseCatalogQuery(params: Record<string, string | string[] | undefined>): AcademyCatalogQuery {
  const one = (key: string) => {
    const value = params[key]
    return (Array.isArray(value) ? value[0] : value || '').trim()
  }
  const money = (key: string) => {
    const value = Number(one(key).replace(/[^\d]/g, ''))
    return Number.isSafeInteger(value) && value > 0 ? value : null
  }
  const sort = one('sort')
  const page = Number(one('page'))
  return {
    q: one('q').slice(0, 120),
    category: one('category').slice(0, 120),
    price: one('price') === 'free' || one('price') === 'paid' ? one('price') as 'free' | 'paid' : 'all',
    minPrice: money('min'),
    maxPrice: money('max'),
    sort: (['newest', 'hot', 'price-asc', 'price-desc', 'rating', 'name'] as const).includes(sort as AcademyCatalogSort)
      ? sort as AcademyCatalogSort : 'newest',
    page: Number.isSafeInteger(page) && page > 0 ? Math.min(page, 10000) : 1,
    pageSize: 12,
  }
}

export interface AcademyCatalogData {
  courses: AcademyCourseCardData[]
  categories: AcademyCategoryData[]
  total: number
  page: number
  totalPages: number
}

export async function getAcademyCatalog(
  profile: RuntimeSiteProfile, query: AcademyCatalogQuery,
): Promise<AcademyCatalogData> {
  const filters: Prisma.CourseWhereInput[] = [scopedCourseWhere(profile)]
  if (query.category) {
    const categoryId = Number(query.category)
    filters.push(Number.isSafeInteger(categoryId) && categoryId > 0
      ? { categoryId }
      : { courseCategory: { slug: query.category } })
  }
  if (query.price === 'free') filters.push({ phi_coc: 0 })
  if (query.price === 'paid') filters.push({ phi_coc: { gt: 0 } })
  if (query.minPrice != null) filters.push({ phi_coc: { gte: query.minPrice } })
  if (query.maxPrice != null) filters.push({ phi_coc: { lte: query.maxPrice } })
  if (query.q) {
    filters.push({ OR: [
      { name_lop: { contains: query.q, mode: 'insensitive' } },
      { name_khoa: { contains: query.q, mode: 'insensitive' } },
      { mo_ta_ngan: { contains: query.q, mode: 'insensitive' } },
      { category: { contains: query.q, mode: 'insensitive' } },
      { teacher: { name: { contains: query.q, mode: 'insensitive' } } },
      { courseCategory: { name: { contains: query.q, mode: 'insensitive' } } },
    ] })
  }
  const where: Prisma.CourseWhereInput = { AND: filters }
  const total = await prisma.course.count({ where })
  const totalPages = Math.max(1, Math.ceil(total / query.pageSize))
  const page = Math.min(query.page, totalPages)
  const skip = (page - 1) * query.pageSize

  let pageIds: number[] | null = null
  if (query.sort === 'hot' || query.sort === 'rating') {
    const ids = (await prisma.course.findMany({ where, select: { id: true, createdAt: true } }))
    const scores = query.sort === 'hot'
      ? new Map((await prisma.enrollment.groupBy({
          by: ['courseId'],
          where: { courseId: { in: ids.map(item => item.id) }, status: 'ACTIVE' },
          _count: { _all: true },
        })).map(row => [row.courseId, row._count._all]))
      : new Map([...await ratingsFor(ids.map(item => item.id))].map(([id, value]) => [id, value.rating * 1000 + value.count]))
    pageIds = ids
      .sort((a, b) => (scores.get(b.id) || 0) - (scores.get(a.id) || 0) || b.createdAt.getTime() - a.createdAt.getTime())
      .slice(skip, skip + query.pageSize)
      .map(item => item.id)
  }

  const orderBy: Prisma.CourseOrderByWithRelationInput[] =
    query.sort === 'price-asc' ? [{ phi_coc: 'asc' }, { createdAt: 'desc' }]
    : query.sort === 'price-desc' ? [{ phi_coc: 'desc' }, { createdAt: 'desc' }]
    : query.sort === 'name' ? [{ name_lop: 'asc' }]
    : [{ pin: 'asc' }, { createdAt: 'desc' }]
  const [loaded, categories] = await Promise.all([
    pageIds
      ? loadCards({ id: { in: pageIds } }, [])
      : loadCards(where, orderBy, query.pageSize, skip),
    getAcademyCategories(profile),
  ])
  const byId = new Map(loaded.courses.map(course => [course.id, toCard(course, loaded.ratings)]))
  const courses = pageIds
    ? pageIds.flatMap(id => byId.has(id) ? [byId.get(id)!] : [])
    : loaded.courses.map(course => toCard(course, loaded.ratings))
  return { courses, categories, total, page, totalPages }
}

export async function getAcademyCategories(profile: RuntimeSiteProfile): Promise<AcademyCategoryData[]> {
  const [categories, groups] = await Promise.all([
    prisma.courseCategory.findMany({ orderBy: [{ order: 'asc' }, { name: 'asc' }], select: { id: true, name: true, slug: true, order: true } }),
    prisma.course.groupBy({ by: ['categoryId'], where: scopedCourseWhere(profile), _count: { _all: true } }),
  ])
  const counts = new Map(groups.map(group => [group.categoryId, group._count._all]))
  return categories
    .map(category => ({ ...category, courseCount: counts.get(category.id) || 0 }))
    .filter(category => category.courseCount > 0)
}

export async function getAcademyViewer(userId: number | null, courseIds: number[]): Promise<AcademyViewer> {
  if (userId == null) return { userId: null, userPhone: null, enrollments: {} }
  const [user, enrollments] = await Promise.all([
    prisma.user.findUnique({ where: { id: userId }, select: { phone: true } }),
    courseIds.length
      ? prisma.enrollment.findMany({
          where: { userId, courseId: { in: Array.from(new Set(courseIds)) } },
          select: { id: true, courseId: true, status: true },
        })
      : Promise.resolve([]),
  ])
  return {
    userId,
    userPhone: user?.phone || null,
    enrollments: Object.fromEntries(enrollments.map(item => [item.courseId, {
      status: item.status, enrollmentId: item.id,
    }])),
  }
}

export interface AcademyCourseDetailData {
  course: AcademyCourseCardData & {
    mo_ta_dai: string | null
    date_join: string | null
    link_zalo: string | null
  }
  lessons: { id: string; title: string; order: number; type: string }[]
  testimonials: { id: number; name: string; role: string | null; avatar: string | null; content: string; rating: number }[]
  teacher: { id: number; name: string; image: string | null; headline: string; introduction: string } | null
  salesContent: ReturnType<typeof parseCourseSalesContent>
  related: AcademyCourseCardData[]
}

/** Chi tiết chỉ trả về khi khóa thuộc phạm vi của SiteProfile hiện tại. */
export async function getAcademyCourseDetail(
  profile: RuntimeSiteProfile, slug: string,
): Promise<AcademyCourseDetailData | null> {
  const course = await prisma.course.findFirst({
    where: { AND: [scopedCourseWhere(profile), { id_khoa: slug }] },
    select: { ...courseSelect, mo_ta_dai: true, date_join: true, link_zalo: true },
  })
  if (!course) return null
  const [ratings, lessons, testimonials, salesRow, teacherProfileRow, relatedLoaded] = await Promise.all([
    ratingsFor([course.id]),
    prisma.lesson.findMany({
      where: { courseId: course.id }, orderBy: { order: 'asc' },
      select: { id: true, title: true, order: true, type: true },
    }),
    prisma.courseTestimonial.findMany({
      where: { courseId: course.id, isActive: true },
      orderBy: [{ isFeatured: 'desc' }, { createdAt: 'desc' }],
      take: 12,
      select: { id: true, name: true, role: true, avatar: true, content: true, rating: true },
    }),
    prisma.systemConfig.findUnique({ where: { key: courseSalesContentKey(course.id) }, select: { value: true } }),
    course.teacherId != null
      ? prisma.systemConfig.findUnique({ where: { key: teacherProfileKey(course.teacherId) }, select: { value: true } })
      : Promise.resolve(null),
    loadCards(
      { AND: [scopedCourseWhere(profile), { id: { not: course.id } },
        ...(course.categoryId != null ? [{ categoryId: course.categoryId }] : [])] },
      [{ pin: 'asc' }, { createdAt: 'desc' }],
      4,
    ),
  ])
  const parsedTeacher = teacherProfileSchema.safeParse(teacherProfileRow?.value || {})
  const teacherProfile = parsedTeacher.success ? parsedTeacher.data : teacherProfileSchema.parse({})
  return {
    course: {
      ...toCard(course, ratings),
      mo_ta_dai: course.mo_ta_dai,
      date_join: course.date_join,
      link_zalo: course.link_zalo,
    },
    lessons,
    testimonials,
    teacher: course.teacher ? {
      id: course.teacher.id,
      name: course.teacher.name || 'Giảng viên',
      image: course.teacher.image,
      headline: teacherProfile.headline,
      introduction: teacherProfile.introduction,
    } : null,
    salesContent: parseCourseSalesContent(salesRow?.value),
    related: relatedLoaded.courses.map(item => toCard(item, relatedLoaded.ratings)),
  }
}
