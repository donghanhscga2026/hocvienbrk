import { searchText } from './catalog'
import { normalizeRole, normalizeRoles, isProfileTool, canCreateProfile } from '@/lib/auth/roles'

export type PersonalTool = { id: number; slug?: string; name: string; url: string; roles: string[]; isActive: boolean; icon?: string | null; description?: string | null }

// Cùng điều kiện hiển thị giảng dạy ở header và dữ liệu riêng trên server.
export function canTeach(role?: string | null) {
  return role === 'TEACHER' || role === 'INSTRUCTOR' || role === 'ADMIN'
}

// Phân nhóm bằng mã ổn định; đổi tên hiển thị không làm công cụ chuyển nhóm.
export const toolGroups = [
  { id: 'training', label: 'Đào tạo & khóa học', description: 'Khóa học, học viên và lộ trình đào tạo.', slugs: ['courses', 'students', 'roadmap', 'my-learning', 'assignment-storage'] },
  { id: 'marketing', label: 'Khách hàng & marketing', description: 'Chăm sóc khách hàng và tiếp thị.', slugs: ['crm', 'email-mkt'] },
  { id: 'members', label: 'Thành viên & liên kết', description: 'Affiliate và mạng lưới thành viên.', slugs: ['affiliate', 'genealogy'] },
  { id: 'payments', label: 'Thanh toán & quyền lợi', description: 'Thanh toán, ngân hàng, ví và voucher.', slugs: ['payments', 'bank-accounts', 'vouchers', 'brk', 'reserved-ids'] },
  { id: 'utilities', label: 'Tiện ích', description: 'Công cụ hỗ trợ công việc hằng ngày.', slugs: ['youtube-tools'] },
  { id: 'system', label: 'Quản trị & hỗ trợ', description: 'Cài đặt, sao lưu, hỗ trợ và đồng bộ.', slugs: ['wi-appearance', 'settings', 'backup', 'tca-sync', 'dev-flow', 'ho-tro', 'system-admin', 'email-settings', 'account-assistant', 'assistant-guide'] },
  { id: 'other', label: 'Công cụ khác', description: 'Các công cụ bổ sung của hệ thống.', slugs: [] },
]
const contentSlugs = ['pages', 'page', 'landings', 'posts', 'my-site', 'site-profiles']
function routeSlug(tool: PersonalTool) {
  return tool.url.startsWith('/tools/') ? tool.url.split(/[?#]/)[0].split('/')[2] : ''
}
// Nhãn riêng cho Wi300; mã ví và cấu hình công cụ chung vẫn giữ nguyên.
export function wi300ToolName(tool: PersonalTool) {
  const names: Record<string, string> = { courses: 'Quản lý khóa học', products: 'Quản lý sản phẩm số', services: 'Quản lý dịch vụ', students: 'Học viên & Khách hàng', affiliate: 'Tiếp thị liên kết', payments: 'Đơn hàng & Thanh toán', 'wi-projects': 'Dự án của tôi' }
  if (names[routeSlug(tool) || tool.slug || '']) return names[routeSlug(tool) || tool.slug || '']
  return routeSlug(tool) === 'brk' || tool.slug === 'brk' ? 'Ví Wi' : tool.name
}
export function isContentTool(tool: PersonalTool) {
  return contentSlugs.includes(tool.slug || '') || contentSlugs.includes(routeSlug(tool))
}
export function toolGroup(tool: PersonalTool) {
  return toolGroups.find(group => group.slugs.includes(tool.slug || '') || group.slugs.includes(routeSlug(tool)))?.id || 'other'
}

// Phân khu chỉ sắp xếp điều hướng; quyền công cụ vẫn được kiểm tra riêng.
export function toolWorkspace(tool: PersonalTool) {
  const slug = routeSlug(tool) || tool.slug || ''
  if (slug === 'wi-projects' || tool.url.startsWith('/du-an/') || slug === 'wi-teacher-profile') return 'profiles'
  if (['courses', 'products', 'services', 'students', 'dat-lich', 'assignment-storage'].includes(slug)) return 'teaching'
  if (['wi-website', 'wi-appearance', 'posts'].includes(slug)) return 'website-admin'
  if (isContentTool(tool)) return 'business'
  if (tool.roles.length && tool.roles.every(role => ['ADMIN', 'DEVELOPER'].includes(role))) return 'admin'
  if (['reserved-ids', 'vouchers', 'dev-flow'].includes(slug)) return 'admin'
  if (['roadmap', 'my-learning'].includes(slug)) return 'learning'
  if (['affiliate', 'genealogy'].includes(slug)) return 'business'
  if (['bank-accounts', 'brk', 'ho-tro', 'account-assistant', 'assistant-guide'].includes(slug)) return 'account'
  if (['crm', 'email-mkt', 'payments'].includes(slug)) return 'business'
  if (slug === 'courses') return 'teaching'
  if (toolGroup(tool) === 'system') return 'admin'
  return 'tools'
}
export function filterPersonalTools(tools: PersonalTool[], query: string, group: string) {
  const needle = searchText(query)
  return tools.filter(tool => (!group || toolGroup(tool) === group) && (!needle || searchText(`${wi300ToolName(tool)} ${toolGroups.find(item => item.id === toolGroup(tool))?.description || ''}`).includes(needle)))
}

// Chỉ dùng trạng thái/minh chứng đã lưu, không coi tải minh chứng là đã duyệt tiền.
export function pendingCourseLabel(payment?: { status: string; proofImage: string | null; amount: number }) {
  if (!payment) return 'Chờ xử lý đăng ký'
  if (payment.status === 'VERIFIED') return 'Chờ kích hoạt'
  if (payment.status === 'REJECTED') return 'Minh chứng chưa được chấp nhận'
  if (payment.status === 'CANCELLED') return 'Thanh toán đã hủy'
  if (payment.status === 'PENDING' && payment.proofImage) return 'Chờ duyệt thanh toán'
  if (payment.status === 'PENDING' && payment.amount > 0) return 'Chờ thanh toán'
  return 'Chờ kích hoạt'
}

// Quyền menu dùng cùng quy tắc với màn công cụ; không thay thế kiểm tra ở server.
export function canUseTool(role: string, roles: string[]) {
  role = normalizeRole(role)
  roles = normalizeRoles(roles)
  return !roles.length || roles.includes(role) || (role === 'ADMIN' && roles.some(r => ['TEACHER', 'AFFILIATE', 'STUDENT'].includes(r))) || (role === 'TEACHER' && roles.some(r => ['AFFILIATE', 'STUDENT'].includes(r)))
}
export function safeToolUrl(url: string) {
  if (url.startsWith('/') && !url.startsWith('//') && !url.includes('\\')) return url
  try { return new URL(url).protocol === 'https:' ? url : null } catch { return null }
}
export type SpaceShortcut = { label: string; href: string; icon?: string | null }
export type SpaceNavGroup = { id: string; label: string; href: string; icon: string; items: SpaceShortcut[] }

// Header và sidebar nhận cùng cấu trúc; mục con đi thẳng tới chức năng.
export function spaceNavigation(role: string, tools: PersonalTool[]): SpaceNavGroup[] {
  const loggedIn = role !== 'guest'
  const groups: SpaceNavGroup[] = [
    { id: 'home', label: 'Tổng quan', href: '/my-space', icon: 'LayoutGrid', items: [] },
    { id: 'learning', label: 'Đã đăng ký & Đã mua', href: '/my-space?tab=learning', icon: 'BookOpen', items: [
      { label: 'Khóa học của tôi', href: '/my-space?tab=learning', icon: 'BookOpen' },
      ...(loggedIn ? [{ label: 'Sản phẩm đã mua', href: '/my-space?tab=products', icon: 'Package' }, { label: 'Dịch vụ đã đặt', href: '/my-space?tab=services', icon: 'BriefcaseBusiness' }] : []),
      ...(loggedIn ? [{ label: 'Hồ sơ học tập của tôi', href: '/ho-so-hoc-tap', icon: 'UserRound' }] : []),
    ] },
    ...(canTeach(role) ? [{ id: 'teaching', label: 'Đào tạo & Giải pháp', href: '/my-space?tab=teaching', icon: 'GraduationCap', items: [
      { label: 'Quản lý khóa học', href: '/tools/courses', icon: 'BookOpen' },
      { label: 'Quản lý sản phẩm số', href: '/tools/products', icon: 'Package' },
      { label: 'Quản lý dịch vụ', href: '/tools/services', icon: 'BriefcaseBusiness' },
      { label: 'Học viên & Khách hàng', href: '/tools/students', icon: 'Users' },
      { label: 'Lịch hẹn', href: '/tools/dat-lich', icon: 'CalendarDays' },
      { label: 'Thư viện mẫu trang bán', href: '/tools/courses/templates', icon: 'PanelsTopLeft' },
    ] }] : []),
    ...(loggedIn ? [{ id: 'business', label: 'Kinh doanh', href: '/my-space?tab=business', icon: 'Handshake', items: [{ label: 'Tiếp thị liên kết', href: '/my-space?tab=affiliate', icon: 'Link2' }] },
      { id: 'profiles', label: 'Dự án & Hồ sơ', href: '/my-space?tab=profiles', icon: 'FolderKanban', items: [
        ...(canTeach(role) ? [{ label: 'Hồ sơ giảng viên', href: '/tools/wi-teacher-profile', icon: 'UserRound' }] : []),
        { label: 'Hồ sơ doanh nghiệp', href: '/my-space?tab=profiles&profile=business', icon: 'Building2' },
      ] }] : []),
    ...(role === 'ADMIN' ? [{ id: 'website-admin', label: 'Quản trị website', href: '/tools/wi-website', icon: 'Globe', items: [
      { label: 'Cấu hình chung', href: '/tools/wi-website?section=common', icon: 'Settings' },
      { label: 'Trang', href: '/tools/wi-appearance', icon: 'PanelsTopLeft' },
      { label: 'Bài viết', href: '/tools/posts', icon: 'FileText' },
      { label: 'Thư viện media', href: '/tools/media', icon: 'Image' },
    ] }] : []),
    { id: 'tools', label: 'Công cụ & tiện ích', href: '/my-space?tab=tools', icon: 'LayoutGrid', items: [] },
    { id: 'account', label: 'Tài khoản & tài chính', href: '/my-space?tab=account', icon: 'UserRound', items: [
      { label: loggedIn ? 'Cài đặt tài khoản' : 'Đăng nhập', href: loggedIn ? '/account-settings' : '/login', icon: 'Settings' },
      { label: 'Hỗ trợ & phản hồi', href: '/support', icon: 'LifeBuoy' },
      { label: 'Đăng ký đối tác', href: '/doi-tac', icon: 'Handshake' },
      ...(loggedIn ? [{ label: 'Yêu cầu của tôi', href: '/my-requests', icon: 'MessageCircle' }] : []),
    ] },
    ...(['ADMIN', 'DEVELOPER'].includes(role) ? [{ id: 'admin', label: 'Quản trị hệ thống', href: '/my-space?tab=admin', icon: 'ShieldCheck', items: role === 'ADMIN' ? [{ label: 'Thư viện media', href: '/tools/media', icon: 'Image' }] : [] }] : []),
  ]
  for (const tool of tools) {
    if (tool && isProfileTool(tool) && !canCreateProfile(role)) continue
    if (!tool || !tool.isActive || !Array.isArray(tool.roles) || !tool.roles.every(r => typeof r === 'string') || !canUseTool(role, tool.roles) || typeof tool.url !== 'string' || !safeToolUrl(tool.url) || typeof tool.name !== 'string') continue
    const group = groups.find(g => g.id === toolWorkspace(tool))
    if (group?.id === 'business' && tool.url.split('?')[0] === '/tools/affiliate') continue
    if (group && !groups.some(g => g.items.some(i => i.href === tool.url))) group.items.push({ label: wi300ToolName(tool), href: tool.url, icon: tool.icon })
  }
  const order = ['/tools/courses', '/tools/products', '/tools/services', '/tools/students', '/tools/dat-lich']
  for (const group of groups) {
    if (group.id === 'teaching') group.items.sort((a, b) => (order.includes(a.href) ? order.indexOf(a.href) : 100) - (order.includes(b.href) ? order.indexOf(b.href) : 100))
    if (group.id === 'profiles') group.items.sort((a, b) => Number(!a.href.startsWith('/du-an/')) - Number(!b.href.startsWith('/du-an/')))
  }
  return groups.filter(group => !['business', 'pages'].includes(group.id) || group.items.length > 0)
}
