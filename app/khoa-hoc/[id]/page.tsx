import { cache } from 'react'
import { notFound } from 'next/navigation'
import CourseSalesPage, { generateSalesMetadata, type SalesPageProps } from '@/components/course-page/CourseSalesPage'
import { getSession } from '@/lib/get-session'

async function isAcademyDetail() {
  if (process.env.SITE_VARIANT?.trim().toLowerCase() === 'academy') {
    const { getPagePresentation } = await import('@/lib/site-profile/presentation')
    return await getPagePresentation('course-detail') === 'academy'
  }
  const [{ getCurrentSiteProfile }, { getSiteRuntimeConfig }] = await Promise.all([
    import('@/lib/site-profile/runtime'),
    import('@/lib/site-profile/config'),
  ])
  const profile = await getCurrentSiteProfile()
  if (!profile || getSiteRuntimeConfig(profile).ui.pages['course-detail'] !== 'academy') return false
  const { getPagePresentation } = await import('@/lib/site-profile/presentation')
  return await getPagePresentation('course-detail') === 'academy'
}

const loadAcademyDetail = cache(async (slug: string) => {
  const [{ getAcademySiteContext }, { getAcademyCourseDetail }] = await Promise.all([
    import('@/lib/academy/context'),
    import('@/lib/academy/data'),
  ])
  const context = await getAcademySiteContext()
  if (!context) return null
  const data = await getAcademyCourseDetail(context.profile, slug)
  return data ? { context, data } : null
})

export async function generateMetadata(props: Pick<SalesPageProps, 'params'>) {
  if (await isAcademyDetail()) {
    const { id } = await props.params
    const loaded = await loadAcademyDetail(id.replace(/\$+$/, ''))
    if (!loaded) return { title: 'Không tìm thấy khóa học' }
    const { context, data } = loaded
    const description = (data.course.mo_ta_ngan || context.description || '').replace(/<[^>]*>/g, ' ').trim()
    return {
      title: `${data.course.name_lop} | ${context.name}`,
      description: description || undefined,
      openGraph: {
        title: data.course.name_lop,
        description: description || undefined,
        images: data.course.link_anh_bia ? [data.course.link_anh_bia] : undefined,
      },
    }
  }
  return generateSalesMetadata(props)
}

export default async function Page(props: Pick<SalesPageProps, 'params' | 'searchParams'>) {
  if (await isAcademyDetail()) {
    const { id } = await props.params
    const loaded = await loadAcademyDetail(id.replace(/\$+$/, ''))
    // Khóa ngoài phạm vi của site academy không được lộ qua trang chi tiết.
    if (!loaded) notFound()
    const [
      { getAcademyViewer },
      { default: AcademyCourseDetail },
      { default: AcademyScope },
      session,
    ] = await Promise.all([
      import('@/lib/academy/data'),
      import('@/components/academy/AcademyCourseDetail'),
      import('@/components/academy/AcademyScope'),
      getSession(),
    ])
    const viewer = await getAcademyViewer(
      session?.user?.id != null ? Number(session.user.id) : null,
      [loaded.data.course.id, ...loaded.data.related.map(course => course.id)],
    )
    return (
      <AcademyScope style={loaded.context.style} dark={loaded.context.dark}>
        <AcademyCourseDetail data={loaded.data} viewer={viewer} />
      </AcademyScope>
    )
  }
  return CourseSalesPage({ ...props, canonicalCourseRoute: true })
}
