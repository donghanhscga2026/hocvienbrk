import { Metadata } from 'next'
import { cache, Suspense } from 'react'
import { getSession } from '@/lib/get-session'

import MainHeader from '@/components/layout/MainHeader'
import MessageCard from '@/components/home/MessageCard'
import HomePageClient from '@/components/home/HomePageClient'
import FooterSection from '@/components/home/FooterSection'

import prisma from '@/lib/prisma'
import { getCoursesForProfile, getSurveyForProfile, getPostsForProfile, incrementProfileView } from '@/app/actions/site-profile-actions'
import { getCurrentSiteProfile, getSiteRuntimeConfig } from '@/lib/site-profile/runtime'
import { LandingPageClient } from '@/components/landing/LandingPageClient'
import { getRandomMessage } from './actions/message-actions'
import { resetSurveyAction } from './actions/survey-actions'
import { getRoadmapPoints } from './actions/roadmap-actions'
import { FALLBACK_PROFILE } from '@/lib/db-fallback'
import { getCurrentDeploymentBrand } from '@/lib/site-profile/deployment-runtime'
import Wi300Home from '@/components/wi300/Wi300Home'
import Wi300PublicHome from '@/components/wi300/Wi300PublicHome'
import { pageMetadata } from '@/lib/wi300/website-config'
import { notFound, redirect } from 'next/navigation'
import { getHomepageSectionsConfig } from '@/lib/homepage-sections-server'
import { groupHomepageCourses, summarizeLessonProgress } from '@/lib/homepage-grouping'

const getHomepageLanding = cache(async (landingId?: number, landingSlug?: string) => {
  if (!landingId && !landingSlug) return null
  return prisma.landingPage.findFirst({
    where: {
      isActive: true,
      ...(landingId ? { id: landingId } : { slug: landingSlug }),
    },
    include: { course: true },
  })
})

export async function generateMetadata(): Promise<Metadata> {
  const brand = await getCurrentDeploymentBrand()
  if (brand) return pageMetadata(brand, 'home')
  const { getPagePresentation } = await import('@/lib/site-profile/presentation')
  if (await getPagePresentation('home') === 'academy') {
    const { getAcademySiteContext } = await import('@/lib/academy/context')
    const context = await getAcademySiteContext()
    if (context) return {
      title: context.config.seo.title || context.profile.metaTitle || context.name,
      description: context.description || undefined,
      openGraph: {
        title: context.config.seo.title || context.name,
        description: context.description || undefined,
        images: context.ogImageUrl ? [context.ogImageUrl] : undefined,
      },
    }
  }
  const profile = await getCurrentSiteProfile()
  if (!profile) return { title: 'MFC' }

  const config = getSiteRuntimeConfig(profile)

  if (config.homepage.type === 'landing') {
    const landing = await getHomepageLanding(config.homepage.landingId, config.homepage.landingSlug)
    if (landing) {
      return {
        title: landing.title,
        description: landing.subtitle || landing.description || profile.metaDescription || undefined,
        openGraph: {
          title: landing.title,
          description: landing.subtitle || landing.description || profile.metaDescription || undefined,
          images: landing.heroImage ? [landing.heroImage] : undefined,
        },
      }
    }
  }

  const title = profile.metaTitle || profile.title || 'MFC - Dòng chảy Phước Báu'
  const description = profile.metaDescription || profile.subtitle || undefined
  const image = profile.metaImage || profile.heroImage || undefined
  return {
    title,
    description,
    openGraph: { title, description, images: image ? [image] : undefined },
    twitter: { card: 'summary_large_image', title, description, images: image ? [image] : undefined },
  }
}

export default async function Home({ searchParams }: { searchParams?: Promise<Record<string, string | string[] | undefined>> }) {
  const brand = await getCurrentDeploymentBrand()
  if (brand?.appearance?.hiddenPages.includes('home')) notFound()
  if (brand) {
    const params = await searchParams
    if (!params?.paymentCourseId) return <Wi300PublicHome brand={brand} />
    // Payment deep links keep server-verified session and enrollment data.
    return <Suspense fallback={<Wi300PublicHome brand={brand} />}><PaymentHome brand={brand} /></Suspense>
  }
  const { getPagePresentation } = await import('@/lib/site-profile/presentation')
  if (await getPagePresentation('home') === 'academy') {
    const [
      { getAcademySiteContext },
      { getAcademyHomeData, getAcademyViewer },
      { default: AcademyHome },
      { default: AcademyScope },
    ] = await Promise.all([
      import('@/lib/academy/context'),
      import('@/lib/academy/data'),
      import('@/components/academy/AcademyHome'),
      import('@/components/academy/AcademyScope'),
    ])
    const context = await getAcademySiteContext()
    if (context) {
      const params = await searchParams
      const paymentCourseId = Number(Array.isArray(params?.paymentCourseId) ? params.paymentCourseId[0] : params?.paymentCourseId)
      if (Number.isSafeInteger(paymentCourseId) && paymentCourseId > 0) {
        const course = await prisma.course.findUnique({ where: { id: paymentCourseId }, select: { id_khoa: true } })
        if (course) redirect(`/khoa-hoc/${course.id_khoa}`)
      }
      const [data, session] = await Promise.all([
        getAcademyHomeData(context.profile, context.config),
        getSession(),
      ])
      const courseIds = [
        ...data.hot, ...data.newest,
        ...data.categoryRows.flatMap(row => row.courses),
      ].map(course => course.id)
      const viewer = await getAcademyViewer(
        session?.user?.id != null ? Number(session.user.id) : null,
        courseIds,
      )
      return (
        <AcademyScope style={context.style} dark={context.dark}>
          <AcademyHome context={context} data={data} viewer={viewer} />
        </AcademyScope>
      )
    }
  }
  const session = await getSession()

  // Resolve Site Profile theo hostname; localhost/host chưa khai báo fallback profile mặc định.
  const profile = await getCurrentSiteProfile()
  const safeProfile = profile || FALLBACK_PROFILE
  const runtimeConfig = getSiteRuntimeConfig(safeProfile as any)
  const displayProfile = {
    ...safeProfile,
    showCommunity: runtimeConfig.modules.community,
    showAllCourses: runtimeConfig.modules.courses,
  }


  if (profile && runtimeConfig.homepage.type === 'landing') {
    const landing = await getHomepageLanding(runtimeConfig.homepage.landingId, runtimeConfig.homepage.landingSlug)
    if (landing) return <LandingPageClient landing={landing as any} />
  }

  // Tăng view count (async)
  if (profile?.slug) {
    incrementProfileView(profile.slug).catch(() => {})
  }

  // Lấy user ID
  const userIdNum = session?.user?.id != null ? parseInt(session.user.id) : null

  // Helper function để gọi database an toàn trong Promise.all
  const safeQuery = async (queryPromise: Promise<any>, fallbackValue: any) => {
    try {
      return await queryPromise
    } catch (e) {
      console.error("[PAGE DB ERROR]:", e)
      return fallbackValue
    }
  }

  // Lấy các data cần thiết (parallel) với bọc lỗi từng cái
  const [
    courses,
    survey,
    posts,
    message,
    userRecord,
    enrollments,
    roadmapPoints,
    sectionsConfig
  ] = await Promise.all([
    getCoursesForProfile(safeProfile),
    getSurveyForProfile(safeProfile),
    getPostsForProfile(safeProfile),
    getRandomMessage(),
    userIdNum != null
      ? safeQuery(prisma.user.findUnique({
          where: { id: userIdNum },
          select: { name: true, id: true, image: true, phone: true, roadmap: true }
        }), null)
      : null,
    userIdNum != null
      ? safeQuery(prisma.enrollment.findMany({
          where: { userId: userIdNum },
          select: {
            id: true,
            courseId: true,
            status: true,
            startedAt: true,
            hiddenFromGifts: true,
            payment: { select: { id: true, status: true, proofImage: true, qrCodeUrl: true, transferContent: true, amount: true, bankName: true, accountNumber: true } },
            course: { select: { _count: { select: { lessons: true } } } },
            _count: { select: { lessonProgress: { where: { status: 'COMPLETED' } } } },
            lessonProgress: { select: { updatedAt: true, submittedAt: true, assignment: true } }
          }
        }), [])
      : [],
    runtimeConfig.modules.roadmap ? safeQuery(getRoadmapPoints(), []) : [],
    getHomepageSectionsConfig()
  ])

  // Xử lý enrollments map an toàn
  const myCourseIds = new Set<number>()
  const enrollmentsMap: Record<number, any> = {}

  if (Array.isArray(enrollments)) {
    enrollments.forEach((e: any) => {
      if (e.status === 'ACTIVE' || e.status === 'COMPLETED') {
        if (!e.hiddenFromGifts) {
          myCourseIds.add(e.courseId)
        }
      }
      const progressSummary = summarizeLessonProgress(e.lessonProgress || [])
      enrollmentsMap[e.courseId] = {
        status: e.status,
        startedAt: e.startedAt,
        completedCount: e._count?.lessonProgress || 0,
        totalLessons: e.course?._count?.lessons || 0,
        enrollmentId: e.id,
        payment: e.payment,
        hiddenFromGifts: e.hiddenFromGifts || false,
        lastStudiedAt: progressSummary.lastStudiedAt,
        hasAssignment: progressSummary.hasAssignment,
        lastSubmissionAt: progressSummary.lastSubmissionAt
      }
    })
  }

  // Phân nhóm courses dùng chung (lib/homepage-grouping) theo cấu hình Admin.
  const safeCourses = Array.isArray(courses) ? courses : []
  const { myActiveCourses, myCompletedCourses, giftCourses, groupedOtherCourses } =
    groupHomepageCourses(safeCourses, myCourseIds, enrollmentsMap, sectionsConfig)
  // [Tối ưu Vercel gói 3, 25/12/2026] Chỉ gửi sẵn số khóa đầu mỗi nhóm mà
  // giao diện hiển thị; phần còn lại tải lười qua /api/homepage/courses khi
  // khách bấm xem thêm, thay vì serialize cả danh mục vào mọi lượt xem.
  const initialGroupedOtherCourses = groupedOtherCourses.map(group => ({
    category: group.category,
    courses: group.courses.slice(0, sectionsConfig.all.perCategory),
    totalCount: group.courses.length,
  }))

  return (
    <main className="min-h-screen" style={{
      backgroundColor: safeProfile.backgroundColor || undefined
    }}>
      <MainHeader title={safeProfile.title || 'TRANG CHỦ'} profile={profile} />
      
      <MessageCard
        profile={displayProfile as any}
        session={session}
        userName={userRecord?.name || ''}
        userId={userRecord?.id !== undefined ? String(userRecord.id) : ''}
        isDefault={profile?.isDefault || false}
        messageImageUrl={message?.imageUrl || null}
        messageContent={(message as any)?.content || null}
      />
      
      <Suspense fallback={<div className="flex justify-center p-8">⏳ Đang tải...</div>}>
        <HomePageClient
          profile={displayProfile as any}
          courses={[]}
          lazyGroups
          myActiveCourses={myActiveCourses}
          myCompletedCourses={myCompletedCourses}
          groupedOtherCourses={initialGroupedOtherCourses}
          giftCourses={giftCourses}
          sectionsConfig={sectionsConfig}
          posts={posts || []}
          session={session}
          enrollmentsMap={enrollmentsMap}
          userPhone={userRecord?.phone || null}
          userId={userRecord?.id || null}
          customPath={userRecord?.roadmap?.customPath as number[] | null}
          userGoal={userRecord?.roadmap?.goal}
          targetPointId={userRecord?.roadmap?.targetPointId || 1}
          roadmapPoints={roadmapPoints || []}
          survey={survey}
          resetSurveyAction={resetSurveyAction}
        />
      </Suspense>
      
      <FooterSection profile={displayProfile as any} />
    </main>
  )
}

async function PaymentHome({ brand }: { brand: NonNullable<Awaited<ReturnType<typeof getCurrentDeploymentBrand>>> }) {
  return <Wi300Home brand={brand} session={await getSession()} loadHomeCourses />
}
