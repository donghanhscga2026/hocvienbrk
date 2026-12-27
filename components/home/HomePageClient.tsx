'use client'

import {useDomainBrand} from '@/components/website/DomainShell'
import { useSearchParams } from 'next/navigation'
import { useEffect, useState, Suspense, type ReactNode } from 'react'
import dynamic from 'next/dynamic'
import CourseSection from '@/components/home/CourseSection'
import CourseCard from '@/components/course/CourseCard'
import RealityMap from '@/components/home/RealityMap'
import Zero2HeroSurvey from '@/components/home/Zero2HeroSurvey'
import CommunityBoard from '@/components/home/CommunityBoard'
import { useMbwDashboard } from '@/components/mbw/MbwDashboardContext'
import { checkEnrollmentStatusAction } from '@/app/actions/course-actions'
import { loadHomepageCourses } from '@/lib/homepage-lazy-client'
import { Check } from 'lucide-react'
import {
  DEFAULT_HOMEPAGE_SECTIONS_CONFIG,
  sanitizeHomepageSectionsConfig,
  type HomepageSectionsConfig,
  type HomepageSectionId,
} from '@/lib/homepage-sections'

// [OPTIMIZE] Chỉ hiện khi học viên bấm mua khoá học — tải khi cần thay vì
// gói sẵn vào bundle của trang chủ cho mọi lượt truy cập.
const PaymentModal = dynamic(() => import('@/components/course/PaymentModal'), { ssr: false })

interface HomePageClientProps {
  profile: any
  courses: any[]
  myActiveCourses: any[]
  myCompletedCourses: any[]
  groupedOtherCourses: { category: string; courses: any[]; totalCount?: number }[]
  lazyGroups?: boolean
  posts?: any[]
  session: any
  enrollmentsMap: Record<number, any>
  userPhone: string | null
  userId: number | null
  customPath: number[] | null
  userGoal: any
  targetPointId: number
  roadmapPoints: any[]
  survey: any | null
  resetSurveyAction: () => Promise<any>
  showAllCourses?: boolean
  giftCourses?: any[]
  sectionsConfig?: HomepageSectionsConfig
}

function HomePageContent({
  profile,
  courses,
  myActiveCourses,
  myCompletedCourses,
  groupedOtherCourses,
  posts = [],
  session,
  enrollmentsMap,
  userPhone,
  userId,
  customPath,
  userGoal,
  targetPointId,
  roadmapPoints,
  survey,
  resetSurveyAction,
  showAllCourses = false,
  giftCourses = [],
  sectionsConfig,
  lazyGroups = false
}: HomePageClientProps) {
  const website=useDomainBrand()
  const searchParams = useSearchParams()
  const paymentCourseId = searchParams.get('paymentCourseId')
  const [courseToPay, setCourseToPay] = useState<any>(null)
  const [showActivatedToast, setShowActivatedToast] = useState(false)
  const { open: openMbw } = useMbwDashboard()

  useEffect(() => {
    if (!session?.user || website) return

    if (typeof window === 'undefined') return

    const autoOpenKey = 'mbw-auto-opened'
    const hasAutoOpened = window.sessionStorage.getItem(autoOpenKey) === '1'
    if (hasAutoOpened) return

    window.sessionStorage.setItem(autoOpenKey, '1')
    const timer = window.setTimeout(() => openMbw(), 500)

    return () => window.clearTimeout(timer)
  }, [session?.user, openMbw, website])

  // [Tối ưu Vercel gói 3] Trang chủ classic không còn gửi sẵn toàn bộ khóa
  // trong HTML; chỉ tải danh sách đầy đủ khi thật sự cần.
  // [Tối ưu Vercel gói 4, 27/12/2026] Bỏ điều kiện "có khảo sát": khảo sát
  // lộ trình hiện sẵn trên trang chủ nên điều kiện đó làm mọi khách tự tải
  // thêm danh mục đầy đủ ngay khi mở trang. Chỉ còn hai nhu cầu thật:
  // link thanh toán sâu (paymentCourseId) và bản đồ lộ trình của người đã
  // có lộ trình cá nhân (customPath) cần allCourses để đối chiếu.
  const [lazyCourses, setLazyCourses] = useState<any[] | null>(null)
  const allCourses = courses.length > 0 ? courses : (lazyCourses || [])
  const needsAllCourses = Boolean(paymentCourseId) || (customPath != null && customPath.length > 0)
  useEffect(() => {
    if (!lazyGroups || courses.length > 0) return
    if (!needsAllCourses) return
    let cancelled = false
    loadHomepageCourses()
      .then(data => { if (!cancelled) setLazyCourses(data.courses) })
      .catch(() => {})
    return () => { cancelled = true }
  }, [lazyGroups, courses.length, needsAllCourses])

  useEffect(() => {
    if (paymentCourseId) {
      const course = allCourses.find(c => c.id === parseInt(paymentCourseId))
      if (course) setCourseToPay(course)
    }
  }, [paymentCourseId, allCourses])

  const handleClosePayment = () => {
    setCourseToPay(null)
    setShowActivatedToast(false)
    window.history.replaceState({}, '', website ? '/' : `/page/${profile.slug || ''}`)
  }

  useEffect(() => {
    if (!courseToPay) return
    const enrollment = enrollmentsMap[courseToPay.id]
    if (enrollment?.status === 'ACTIVE') return

    let activated = false
    // [Tối ưu Vercel] Kiểm tra mỗi 20 giây thay vì 10 giây: giảm một nửa số lần gọi server action khi chờ kích hoạt.
    const interval = setInterval(async () => {
      if (activated || document.hidden) return
      try {
        const res = await checkEnrollmentStatusAction(courseToPay.id)
        if (res.status === 'ACTIVE' && !activated) {
          activated = true
          setCourseToPay(null)
          setShowActivatedToast(true)
          setTimeout(() => window.location.reload(), 1500)
        }
      } catch { }
    }, 20_000)
    const timeout = setTimeout(() => clearInterval(interval), 20 * 60 * 1000)
    return () => { clearInterval(interval); clearTimeout(timeout) }
  }, [courseToPay, enrollmentsMap])

  // Cau hinh 3 nhom trang chu tu Admin (thieu -> mac dinh). Tieu de nhom
  // lay tu cau hinh; rieng nhom Tat ca: allCoursesTitle cua profile thang.
  const sections = sectionsConfig
    ? sanitizeHomepageSectionsConfig(sectionsConfig)
    : DEFAULT_HOMEPAGE_SECTIONS_CONFIG
  const coursesTitle = sections.mine.title
  const allCoursesTitle = profile.allCoursesTitle || sections.all.title
  const communityTitle = profile.communityTitle || 'Bảng tin'

  // Auto-hide: Survey section khi không có survey
  const showSurvey = survey && (survey.flow || (survey.questions && survey.questions.length > 0))

  // Auto-hide: Community section khi không có posts HOẶC showCommunity = false
  const showCommunity = profile.showCommunity !== false && posts && posts.length > 0

  const showGiftSection = sections.gift.enabled && giftCourses.length > 0

  const renderCourseGrid = (list: any[]) => (
    <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3">
      {list.map((course, index: number) => (
        <div key={course.id} className="animate-in fade-in slide-in-from-bottom-2 duration-500" style={{ animationDelay: `${index * 50}ms` }}>
          <CourseCard
            course={course}
            isLoggedIn={!!session}
            enrollment={enrollmentsMap[course.id] || null}
            userPhone={userPhone}
            userId={userId}
            priority={index === 0}
            darkMode={false}
            profileSlug={profile.slug}
          />
        </div>
      ))}
    </div>
  )

  const renderTitledGrid = (title: string, list: any[]) => (
    <section className="container mx-auto px-4 py-8">
      <div className="mb-10 text-center">
        <h2 className="text-2xl md:text-3xl font-black uppercase tracking-tight text-brk-on-surface">
          {title}
        </h2>
        <div className="mx-auto mt-3 h-1.5 w-16 rounded-full bg-brk-accent"></div>
      </div>
      {renderCourseGrid(list)}
    </section>
  )

  // 3 nhom khoa hoc render theo dung thu tu Admin cau hinh.
  const sectionBlocks: Record<HomepageSectionId, ReactNode> = {
    gift: showGiftSection ? renderTitledGrid(sections.gift.title, giftCourses) : null,
    mine: session?.user && sections.mine.enabled && (myActiveCourses.length > 0 || myCompletedCourses.length > 0) ? (
      <section className="container mx-auto px-4">
        <CourseSection
          title={coursesTitle}
          courses={myActiveCourses}
          hiddenCourses={myCompletedCourses}
          session={session}
          enrollmentsMap={enrollmentsMap}
          userPhone={userPhone}
          userId={userId}
          darkMode={false}
          accentColor="bg-brk-accent"
          profileSlug={profile.slug}
          showAllCourses={showAllCourses}
        />
      </section>
    ) : null,
    all: sections.all.enabled && profile.showAllCourses !== false && groupedOtherCourses.length > 0 ? (
      <section className="container mx-auto px-4 pb-24">
        <CourseSection
          title={allCoursesTitle}
          groupedCourses={groupedOtherCourses}
          session={session}
          enrollmentsMap={enrollmentsMap}
          userPhone={userPhone}
          userId={userId}
          accentColor="bg-blue-600"
          profileSlug={profile.slug}
          showAllCourses={showAllCourses}
          perCategory={sections.all.perCategory}
          lazyGroups={lazyGroups}
        />
      </section>
    ) : null,
  }

  return (
    <>
      {/* Survey / Roadmap Section - Auto-hide khi không có survey */}
      {showSurvey && (
        <section className="container mx-auto px-4 py-8">
          {!customPath || customPath.length === 0 ? (
            <Zero2HeroSurvey
              session={session}
              survey={survey}
            />
          ) : (
            <RealityMap
              customPath={customPath}
              enrollmentsMap={enrollmentsMap}
              allCourses={allCourses}
              userGoal={userGoal || 'Hoàn thiện kỹ năng'}
              targetPointId={targetPointId}
              roadmapPoints={roadmapPoints}
              onReset={resetSurveyAction}
            />
          )}
        </section>
      )}

      {/* Community Section - Auto-hide khi không có bài đăng */}
      {showCommunity && (
        <section className="container mx-auto px-4 py-8">
          {website ? <div className="grid gap-4">
            <h2 className="text-2xl font-bold text-brk-on-surface">{communityTitle}</h2>
            {posts.map(post=><details key={post.id} className="rounded-xl border border-brk-outline bg-brk-surface text-brk-on-surface p-5">
              <summary className="font-semibold cursor-pointer">{post.title}</summary>
              <p className="mt-4 whitespace-pre-wrap leading-relaxed">{post.content.replace(/<[^>]*>/g,'')}</p>
            </details>)}
          </div> : <CommunityBoard posts={posts} isAdmin={session?.user?.role === 'ADMIN'} title={communityTitle} />}
        </section>
      )}

      {/* 3 nhom khoa hoc theo thu tu Admin cau hinh */}
      <div id="khoa-hoc">
        {sections.order.map(id => (
          <div key={id}>{sectionBlocks[id]}</div>
        ))}
      </div>

      {/* Payment Modal */}
      {courseToPay && (
        <PaymentModal
          course={courseToPay}
          enrollment={enrollmentsMap[courseToPay.id] || null}

          userPhone={userPhone}
          userId={userId}
          onClose={handleClosePayment}
        />
      )}

      {showActivatedToast && (
        <div className="fixed top-4 left-1/2 -translate-x-1/2 z-[100] bg-green-500 text-white px-6 py-3 rounded-xl shadow-xl flex items-center gap-3 animate-bounce">
          <Check className="w-5 h-5" />
          <span className="font-bold">Kích hoạt thành công! Đang tải lại trang...</span>
        </div>
      )}
    </>
  )
}

export default function HomePageClient(props: HomePageClientProps) {
  return (
    <Suspense fallback={<div className="p-20 text-center">Đang tải...</div>}>
      <HomePageContent {...props} />
    </Suspense>
  )
}
