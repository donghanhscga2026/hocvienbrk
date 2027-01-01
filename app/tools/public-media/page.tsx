import { auth } from '@/auth'
import { redirect, notFound } from 'next/navigation'
import { domainContext } from '@/lib/website/domain-context'
import { canViewPublicMedia } from '@/lib/public-media/list'
import PublicMediaViewer from '@/components/admin/PublicMediaViewer'

export const metadata = { title: 'Kho ảnh chung', robots: { index: false, follow: false } }

export default async function Page() {
    const session = await auth()
    if (!session?.user) redirect('/login?callbackUrl=%2Ftools%2Fpublic-media')
    // Chỉ quản trị xem được kho ảnh chung; giảng viên và học viên không thấy trang này.
    if (!canViewPublicMedia(session.user.role) || (await domainContext())) notFound()
    return <PublicMediaViewer />
}
