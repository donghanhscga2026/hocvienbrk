import { auth } from '@/auth'
import { redirect, notFound } from 'next/navigation'
import { domainContext } from '@/lib/website/domain-context'
import MediaInventory from '@/components/admin/MediaInventory'

export const metadata = { title: 'Kiểm kê ảnh Supabase', robots: { index: false, follow: false } }
export default async function Page() {
  const session = await auth()
  if (!session?.user) redirect('/login?callbackUrl=%2Ftools%2Fmedia-inventory')
  if (session.user.role !== 'ADMIN' || await domainContext()) notFound()
  return <MediaInventory />
}
