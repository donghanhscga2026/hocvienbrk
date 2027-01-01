import { NextResponse } from "next/server"
import prisma from "@/lib/prisma"
import { auth } from '@/auth'
import { canCreateProfile, isProfileTool, normalizeRoles } from '@/lib/auth/roles'
import { getCurrentDeploymentBrand } from '@/lib/site-profile/deployment-runtime'
import { managedProjects } from '@/lib/wi300/project-service'
import { readTeacherStorage } from '@/lib/assignment-storage/server'

export async function GET() {
  try {
    const tools = await prisma.tool.findMany({
      where: { isActive: true },
      orderBy: { order: 'asc' },
    })

    // CRM is built into the app, so its menu entry does not require a DB seed.
    if (!tools.some(tool => tool.slug === 'crm')) tools.push({
      id: -1, slug: 'crm', name: 'CRM — Khách hàng & chăm sóc',
      description: 'Hồ sơ khách, tư vấn, ghi chú và lịch chăm sóc', icon: 'Users',
      url: '/tools/crm', roles: ['ADMIN', 'TEACHER', 'INSTRUCTOR'], order: 100,
      isActive: true, createdAt: new Date(), updatedAt: new Date(),
    })
    if (!tools.some(tool => tool.slug === 'dev-flow')) tools.push({
      id: -2, slug: 'dev-flow', name: 'MFC Dev Flow',
      description: 'Quản lý quy trình phát triển với AI', icon: 'Settings',
      url: '/tools/dev-flow', roles: ['ADMIN', 'DEVELOPER'], order: 101,
      isActive: true, createdAt: new Date(), updatedAt: new Date(),
    })
    // Kho ảnh nộp bài cũng có sẵn trong app, không cần seed DB mới hiện menu.
    if (!tools.some(tool => tool.slug === 'assignment-storage')) tools.push({
      id: -5, slug: 'assignment-storage', name: 'Kho ảnh nộp bài',
      description: 'bgTeal500|Cấu hình kho Backblaze chứa ảnh học viên nộp bài', icon: 'HardDrive',
      url: '/tools/assignment-storage', roles: ['ADMIN', 'TEACHER'], order: 13,
      isActive: true, createdAt: new Date(), updatedAt: new Date(),
    })
    // Kiểm kê ảnh Supabase theo loại cũng có sẵn trong app, chỉ Admin xem.
    if (!tools.some(tool => tool.slug === 'media-inventory')) tools.push({
      id: -6, slug: 'media-inventory', name: 'Kiểm kê ảnh Supabase',
      description: 'bgIndigo500|Đếm ảnh trong kho Supabase theo loại để chọn loại chuyển kho chung', icon: 'HardDrive',
      url: '/tools/media-inventory', roles: ['ADMIN'], order: 14,
      isActive: true, createdAt: new Date(), updatedAt: new Date(),
    })
    if (await getCurrentDeploymentBrand()) {
      const session = await auth()
      const id = session?.user?.id == null ? NaN : Number(session.user.id)
      if (Number.isSafeInteger(id) && id >= 0) {
        const managed = await managedProjects(prisma, id)
        if (managed.admin) tools.push({
          id: -4, slug: 'wi-appearance', name: 'Trang', description: 'Quản lý giao diện và SEO các trang Wi', icon: 'PanelsTopLeft',
          url: '/tools/wi-appearance', roles: ['ADMIN'], order: 103, isActive: true, createdAt: new Date(), updatedAt: new Date(),
        })
        if (managed.admin || managed.projects.length) tools.push({
          id: -3, slug: 'wi-projects', name: 'Quản lý dự án', description: 'Quản lý các dự án được giao', icon: 'Handshake',
          url: '/du-an/quan-ly', roles: [], order: 102, isActive: true, createdAt: new Date(), updatedAt: new Date(),
        })
      }
    }
    // Kho ảnh chung cũng có sẵn trong app, chỉ quản trị xem được.
    if (!tools.some(tool => tool.slug === 'public-media')) tools.push({
      id: -7, slug: 'public-media', name: 'Kho ảnh chung',
      description: 'bgTeal500|Xem ảnh bìa, avatar, ảnh bài giảng, ảnh bình luận trong kho chung', icon: 'HardDrive',
      url: '/tools/public-media', roles: ['ADMIN'], order: 15,
      isActive: true, createdAt: new Date(), updatedAt: new Date(),
    })
    const session = await auth()
    // Kho ảnh nộp bài: quản trị luôn thấy; giảng viên chỉ thấy khi quản trị
    // đã bật tính năng kho ảnh cho họ. Học viên không bao giờ thấy mục này.
    const viewerRole = session?.user?.role
    let canSeeAssignmentStorage = viewerRole === 'ADMIN'
    if (!canSeeAssignmentStorage && (viewerRole === 'TEACHER' || viewerRole === 'INSTRUCTOR')) {
      const viewerId = session?.user?.id == null ? NaN : Number(session.user.id)
      if (Number.isSafeInteger(viewerId) && viewerId >= 0) {
        canSeeAssignmentStorage = (await readTeacherStorage(viewerId).catch(() => null))?.enabledByAdmin === true
      }
    }
    const visibleTools = tools.filter(tool => tool.slug !== 'assignment-storage' || canSeeAssignmentStorage).filter(tool => tool.slug !== 'media-inventory' || viewerRole === 'ADMIN').filter(tool => !isProfileTool(tool) || canCreateProfile(session?.user?.role)).map(tool => ({
      ...tool,
      // Công cụ cũ đã được gộp vào tab mặc định của trang Hỗ trợ.
      url: tool.url.split(/[?#]/)[0] === '/tools/account-assistant' ? '/tools/ho-tro' : tool.url,
      roles: ['/tools/site-profiles', '/tools/landings'].includes(tool.url.split(/[?#]/)[0]) ? ['ADMIN']
        : isProfileTool(tool) || tool.url.split('?')[0] === '/tools/courses'
        ? ['ADMIN', 'TEACHER']
        : normalizeRoles(tool.roles),
    }))
    return NextResponse.json({ tools: visibleTools.filter(tool => tool.slug !== 'public-media' || viewerRole === 'ADMIN') }, { headers: { 'Cache-Control': 'private, no-store' } })
  } catch (error: unknown) {
    console.error('Tools API Error:', error)
    return NextResponse.json({ error: 'Không thể tải danh sách công cụ.' }, { status: 500 })
  }
}
