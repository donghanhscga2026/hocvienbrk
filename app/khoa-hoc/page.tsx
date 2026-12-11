import { Suspense } from 'react'
import { defaultAppearance } from '@/lib/wi300/appearance'
import type { DeploymentBrand } from '@/lib/site-profile/deployment-brand'
import WiCourseHero, { WiCourseCatalogSkeleton } from '@/components/wi300/WiCourseHero'
import { notFound } from 'next/navigation'
import { pageMetadata } from '@/lib/wi300/website-config'
import { getPagePresentation, getPresentationBrand } from '@/lib/site-profile/presentation'
import { getSession } from '@/lib/get-session'
import Wi300Home from '@/components/wi300/Wi300Home'

export async function generateMetadata() {
  const presentation = await getPagePresentation('courses')
  if (presentation === 'academy') {
    const { getAcademySiteContext } = await import('@/lib/academy/context')
    const context = await getAcademySiteContext()
    return {
      title: context ? `Khóa học | ${context.name}` : 'Khóa học',
      description: context?.description || undefined,
    }
  }
  const brand = await getPresentationBrand('courses')
  return brand ? pageMetadata(brand, 'courses') : { title: 'Khám phá khóa học' }
}

export default async function Page(props: {
  searchParams?: Promise<Record<string, string | string[] | undefined>>
}) {
  const searchParams = props?.searchParams
  const presentation = await getPagePresentation('courses')
  if (presentation === 'academy') {
    const [
      { getAcademySiteContext },
      { getAcademyCatalog, getAcademyViewer, parseCatalogQuery },
      { default: AcademyCatalog },
      { default: AcademyScope },
    ] = await Promise.all([
      import('@/lib/academy/context'),
      import('@/lib/academy/data'),
      import('@/components/academy/AcademyCatalog'),
      import('@/components/academy/AcademyScope'),
    ])
    const context = await getAcademySiteContext()
    if (context) {
      const query = parseCatalogQuery(await searchParams || {})
      const [data, session] = await Promise.all([
        getAcademyCatalog(context.profile, query),
        getSession(),
      ])
      const viewer = await getAcademyViewer(
        session?.user?.id != null ? Number(session.user.id) : null,
        data.courses.map(course => course.id),
      )
      return (
        <AcademyScope style={context.style} dark={context.dark}>
          <AcademyCatalog data={data} query={query} viewer={viewer} />
        </AcademyScope>
      )
    }
  }
  if (presentation === 'classic' || presentation === 'academy') {
    const { default: ClassicCourseCatalog } = await import('@/components/classic/ClassicCourseCatalog')
    return <ClassicCourseCatalog />
  }
  const brand = await getPresentationBrand('courses')
  if (!brand || brand.appearance?.hiddenPages.includes('courses')) notFound()
  const settings = (brand.appearance || defaultAppearance).courses
  // Hero không đợi session, danh mục hay dữ liệu đăng ký cá nhân.
  return <><WiCourseHero settings={settings} /><Suspense fallback={<WiCourseCatalogSkeleton settings={settings} />}><Catalog brand={brand} /></Suspense></>
}

async function Catalog({ brand }: { brand: DeploymentBrand }) {
  return <Wi300Home brand={brand} session={await getSession()} view="catalog" catalogHeroRendered />
}
