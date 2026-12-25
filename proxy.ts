import { NextResponse } from "next/server"
import type { NextRequest, NextFetchEvent, NextMiddleware } from "next/server"
import { domainRoute, requestHostname, isPlatformHost } from '@/lib/website/domain-shared'
import { getDeploymentBrand } from '@/lib/site-profile/deployment-brand'

// [Tối ưu Vercel gói 3, 25/12/2026] Không import tĩnh NextAuth/Prisma/
// appearance/domain libs ở đầu proxy: đa số lượt middleware trên host nền
// tảng chỉ chặn slug lạ, chặn file dò quét hoặc gắn cookie giới thiệu, mà
// bundle nặng khiến mỗi lần khởi động lạnh nạp cả đồ thị (~185ms CPU/lượt
// đo từ Usage). Các nhánh thật sự cần mới import động tại chỗ; hành vi và
// kết quả trả về giữ nguyên.

interface AffiliateCookie {
    r: string
    l?: string | null
    c?: string | null
    s?: string | null
    t: number
    type?: string | null
}

const RESERVED_PATHS = new Set([
    'api', 'admin', 'affiliate', 'login', 'register', 'courses', 
    'auth', 'dashboard', 'account', 'settings', 'profile',
    'user', 'checkout', 'payment', 'static', 'assets', '_next',
    'landing', 'forgot-password', 'tools', 'account-settings',
    'tca', 'ktc', 'khoa-hoc', 'land', 'page', 'du-an', 'ho-so-hoc-tap'
])

const RESOURCE_PREFIXES = new Set(['khoa-hoc', 'san-pham', 'dich-vu', 'land', 'page', 'du-an'])

// Lớp bảo vệ mặc định (defense-in-depth) cho các nhóm route quản trị/nhạy cảm.
// Đây là lớp chặn thứ 2 — mỗi route/action bên trong vẫn PHẢI tự kiểm tra quyền
// (bắt buộc với Server Actions vì proxy không chặn được lời gọi action trực
// tiếp), lớp này chỉ để tránh lọt route mới thêm sau này mà quên gắn check.
const ADMIN_ONLY_PREFIXES = ['/api/admin', '/api/sync-tca', '/api/system-tree']

// [Bảo mật P0] Chặn cứng 404 các đường dẫn dò quét (dotfile, bản sao lưu,
// file cấu hình) trước mọi logic định tuyến. Trước đây các đường này rơi
// vào trang "không tìm thấy" tùy chỉnh và trả HTTP 200 (soft-404), vừa gây
// hiểu nhầm là file tồn tại, vừa làm sai kết quả của các công cụ quét.
// Ngoại lệ duy nhất: /.well-known/ là đường chuẩn công khai hợp lệ.
const PROBE_FILE_EXTENSIONS = /\.(?:env|sql|bak|old|swp|swo|log|ini|conf|config|dist|save|orig|tmp|php|aspx|asp|jsp|jspx|cgi|pl|xml)$/i
export function isBlockedProbePath(pathname: string) {
    if (pathname.startsWith('/.well-known/')) return false
    // Sitemap thật (app/sitemap.ts) là đường công khai hợp lệ duy nhất đuôi .xml.
    if (pathname === '/sitemap.xml') return false
    const segments = pathname.split('/').filter(Boolean)
    if (segments.some((segment) => segment.startsWith('.') && segment.length > 1)) return true
    const last = segments[segments.length - 1] || ''
    return PROBE_FILE_EXTENSIONS.test(last)
}

// [Soft-404] Trang [slug] chỉ phục vụ các trang tự tạo đã xuất bản của thương
// hiệu triển khai, nhưng nó nằm sau loading.tsx ở gốc: vỏ trang đã phát về
// trình duyệt với mã 200 trước khi trang kịp gọi notFound(), nên đường lạ một
// đoạn thành soft-404 (đo thật trên cả wi300.vn và giautoandien.io.vn). Vì
// vậy quyết định 404 cho nhóm đường này phải chốt tại proxy — cùng nguyên
// tắc với lớp chặn đường dò quét ở trên: trạng thái HTTP không thể trông vào
// tầng hiển thị phát trực tiếp (streaming).
// PLATFORM_ROUTE_SEGMENTS: mọi thư mục cấp 1 trong app/ (route thật luôn
// thắng [slug] trong định tuyến của Next). Thêm thư mục route cấp 1 mới thì
// bổ sung vào đây, cùng kỷ luật với RESERVED_PATHS.
const PLATFORM_ROUTE_SEGMENTS = new Set([
    'account-settings', 'actions', 'admin', 'api', 'bai-viet',
    'complete-profile', 'config', 'contexts', 'courses', 'cuoc-dua',
    'dat-lich', 'dich-vu', 'diem-a-b', 'diem-danh', 'doi-tac', 'du-an',
    'forgot-password', 'giang-vien', 'gioi-thieu', 'hanh-trinh',
    'ho-so-hoc-tap', 'huy-hieu', 'i18n', 'ket-noi-tai-khoan', 'kham-pha',
    'khoa-hoc', 'land', 'lich-su-kien', 'login', 'my-requests', 'my-space',
    'page', 'register', 'reset-password', 'san-pham', 'site-domain',
    'support', 'tools', 'tra-cuu-hen', 'vinh-danh', 'vinh-danh-hoc-tap'
])

/** Đường một đoạn sẽ rơi vào trang [slug]; trả null nếu không thuộc nhóm này. */
export function platformSlugCandidate(pathname: string): string | null {
    const parts = pathname.split('/').filter(Boolean)
    if (parts.length !== 1) return null
    const single = parts[0]
    if (RESERVED_PATHS.has(single) || PLATFORM_ROUTE_SEGMENTS.has(single) || single.includes('.')) return null
    try { return decodeURIComponent(single) } catch { return single }
}

/**
 * Chốt chặn soft-404: chỉ chặn khi đã đọc chắc danh sách slug đã xuất bản
 * (slugs khác null) và slug không nằm trong đó. Lỗi đọc cấu hình thì cho qua
 * để trang [slug] tự quyết — chặn nhầm trang thật là lỗi nặng hơn.
 * [Tối ưu Vercel 23/12/2026] Không có thương hiệu triển khai (mặt classic
 * giautoandien / academy) thì trang [slug] không bao giờ có nội dung (nó chỉ
 * phục vụ trang tự tạo của thương hiệu wi300) nên danh sách rỗng là chắc
 * chắn: chặn mọi slug lạ ngay tại proxy thay vì render nguyên layout ~31KB.
 */
export function shouldBlockUnknownSlug(pathname: string, slugs: ReadonlySet<string> | null): boolean {
    if (!slugs) return false
    const candidate = platformSlugCandidate(pathname)
    return candidate !== null && !slugs.has(candidate)
}

const SLUG_LOOKUP_TTL_MS = 60_000
let slugLookupCache: { at: number; slugs: Set<string> } | null = null

/** Danh sách slug trang tự tạo đã xuất bản của thương hiệu triển khai (cache 60 giây trong tiến trình). */
async function publishedCustomPageSlugs(): Promise<Set<string> | null> {
    if (!getDeploymentBrand()) return new Set()
    const now = Date.now()
    if (slugLookupCache && now - slugLookupCache.at < SLUG_LOOKUP_TTL_MS) return slugLookupCache.slugs
    try {
        const [{ default: prisma }, { appearanceKey, readAppearance }] = await Promise.all([
            import('@/lib/prisma'),
            import('@/lib/wi300/appearance-service'),
        ])
        const { published } = await readAppearance(prisma, appearanceKey())
        const slugs = new Set(published.customPages.filter((page) => page.published && !page.deleted).map((page) => page.slug))
        slugLookupCache = { at: now, slugs }
        return slugs
    } catch {
        return null
    }
}

/**
 * proxy.ts (Next.js 16+)
 * Thay thế cho middleware.ts để xử lý routing, auth và affiliate.
 *
 * [Tối ưu Vercel] Trước đây MỌI request trên host nền tảng đều đi qua lớp
 * `auth()` (giải mã JWT) dù chỉ các đường quản trị mới cần biết vai trò.
 * Nay phần xử lý chung tách riêng: chỉ `/admin`, `/dashboard` và các tiền
 * tố API quản trị mới qua lớp auth; còn lại chạy thẳng, giữ nguyên logic
 * cookie affiliate và kết quả trả về.
 */
function handlePlatformRequest(request: NextRequest, session: { user?: { role?: string } } | null) {
    const { nextUrl } = request

    if (nextUrl.pathname.startsWith('/api/auth')) {
        return NextResponse.next()
    }

    if (nextUrl.pathname.startsWith('/admin') || ADMIN_ONLY_PREFIXES.some((p) => nextUrl.pathname.startsWith(p))) {
        const role = session?.user?.role
        if (role !== 'ADMIN') {
            return NextResponse.json({ error: 'Unauthorized. Admin only.' }, { status: 403 })
        }
    }

    // Always overwrite the client value; the layout uses this only to defer UI.
    const requestHeaders = new Headers(request.headers)
    requestHeaders.set('x-wi300-pathname', nextUrl.pathname)
    const response = NextResponse.next({ request: { headers: requestHeaders } })
    
    const refCode = request.nextUrl.searchParams.get('ref')
    const pathParts = request.nextUrl.pathname.split('/').filter(Boolean)

    let slug: string | null = null
    let resourceType: string | null = null

    if (pathParts.length >= 2 && RESOURCE_PREFIXES.has(pathParts[0])) {
        slug = pathParts[1]
        resourceType = pathParts[0]
    } else if (pathParts.length === 1) {
        const single = pathParts[0]
        if (!RESERVED_PATHS.has(single) && !single.includes('.')) {
            slug = single
        }
    }

    if (refCode) {
        saveRefCookie(response, refCode, slug, slug, null, resourceType)
    }

    return response
}

let proxyHandlerPromise: Promise<NextMiddleware> | null = null
/** Lớp auth chỉ nạp khi đường quản trị/dashboard thật sự cần kiểm tra vai trò. */
function loadProxyHandler(): Promise<NextMiddleware> {
    proxyHandlerPromise ??= (async () => {
        const [{ default: NextAuth }, { authConfig }] = await Promise.all([
            import('next-auth'),
            import('./auth.config'),
        ])
        const { auth } = NextAuth(authConfig)
        return auth(async function proxy(request: NextRequest & { auth: any }) {
            return handlePlatformRequest(request, request.auth as { user?: { role?: string } } | null)
        }) as unknown as NextMiddleware
    })()
    return proxyHandlerPromise
}

/** Chỉ các đường này mới cần lớp auth (kiểm tra vai trò/đăng nhập) ở proxy. */
function needsAuthLayer(pathname: string) {
    return pathname.startsWith('/admin') || pathname.startsWith('/dashboard') || ADMIN_ONLY_PREFIXES.some((p) => pathname.startsWith(p))
}

/** Domain riêng: chỉ mở các route đã cấp, giữ domain trong thanh địa chỉ. */
export default async function proxy(request: NextRequest, event: NextFetchEvent) {
    const hostname=requestHostname(request.headers.get('host') || '')
    const path=request.nextUrl.pathname
    if(isBlockedProbePath(path)) return new NextResponse('Not found',{status:404,headers:{'Cache-Control':'no-store','Content-Type':'text/plain; charset=utf-8'}})
    if(isPlatformHost(hostname)) {
        if(path.startsWith('/site-domain/')) return new NextResponse('Not found',{status:404})
        if(platformSlugCandidate(path) && shouldBlockUnknownSlug(path, await publishedCustomPageSlugs())) return new NextResponse('Not found',{status:404,headers:{'Cache-Control':'no-store','Content-Type':'text/plain; charset=utf-8'}})
        if(path.startsWith('/api/') && !ADMIN_ONLY_PREFIXES.some(p=>path.startsWith(p))) return NextResponse.next()
        if(needsAuthLayer(path)) return (await loadProxyHandler())(request,event)
        const response = handlePlatformRequest(request, null)
        if(process.env.SITE_VARIANT?.trim().toLowerCase()==='wi300') return (await import('@/lib/wi300/app-frame-response')).appFrameResponse(response,path)
        return response
    }
    if(path.startsWith('/.well-known/giautoandien-domain/')) return NextResponse.next()
    const domainStarted=performance.now()
    const { activeDomain } = await import('@/lib/website/domains')
    const domain=await activeDomain(hostname)
    const domainDuration=performance.now()-domainStarted
    if(!domain) return new NextResponse('Tên miền chưa được xác minh hoặc đang tạm dừng.',{status:503,headers:{'Cache-Control':'no-store','Content-Type':'text/plain; charset=utf-8'}})
    if(path.startsWith('/ung-dung/')) {
        const key=path.slice('/ung-dung/'.length)
        const { applicationKeys } = await import('@/lib/website/applications')
        if(!(applicationKeys as readonly string[]).includes(key)) return new NextResponse('Not found',{status:404})
        if(!domain.applications[key as keyof typeof domain.applications]) return NextResponse.json({error:'Ứng dụng đã ngắt kết nối hoặc chưa được cấp.'},{status:403,headers:{'Cache-Control':'no-store'}})
    }
    const route=domainRoute(path,domain)
    if(route==='deny') return NextResponse.json({error:'Trang hoặc chức năng chưa được cấp cho website này.'},{status:403,headers:{'Cache-Control':'no-store'}})
    const coursePath=path.match(/^\/(?:khoa-hoc|courses)\/([^/]+)/)
    if(coursePath) {
        let slug: string
        try { slug=decodeURIComponent(coursePath[1]).replace(/\$+$/,'') } catch { return new NextResponse('Not found',{status:404}) }
        const [{ default: prisma }, { courseBelongsToProfile }] = await Promise.all([
            import('@/lib/prisma'),
            import('@/lib/site-profile/config'),
        ])
        const course=await prisma.course.findUnique({where:{id_khoa:slug},select:{id:true,teacherId:true,categoryId:true,status:true}})
        const permitted=courseBelongsToProfile(domain.profile,course)
        if(!permitted) return new NextResponse('Khóa học không thuộc website này.',{status:404})
    }
    const requestHeaders=new Headers(request.headers)
    requestHeaders.set('x-website-path',path)
    const destination=request.nextUrl.clone()
    if(route==='page' || route==='account' || route==='catalog') destination.pathname='/site-domain/'+hostname+(path==='/' ? '' : path)
    if(/^\/courses\/[^/]+$/.test(path)) destination.pathname=path.replace('/courses/','/khoa-hoc/')
    const response=destination.pathname!==path ? NextResponse.rewrite(destination,{request:{headers:requestHeaders}}) : NextResponse.next({request:{headers:requestHeaders}})
    response.headers.set('Server-Timing',`website-domain;dur=${domainDuration.toFixed(1)};desc="${process.env.VERCEL_REGION || 'local'}"`)
    const ref=request.nextUrl.searchParams.get('ref')
    if(ref && domain.affiliate) saveRefCookie(response,ref,domain.profile.slug,coursePath?.[1] || null,null,coursePath ? 'khoa-hoc' : 'page')
    return response
}

function saveRefCookie(
    response: NextResponse, 
    refCode: string, 
    landingSlug: string | null = null,
    courseSlug: string | null = null,
    systemName: string | null = null,
    resourceType: string | null = null
) {
    if (!refCode) return
    
    const cookieData: AffiliateCookie = {
        r: refCode,
        t: Date.now()
    }
    
    if (landingSlug) cookieData.l = landingSlug
    if (courseSlug) cookieData.c = courseSlug
    if (systemName) cookieData.s = systemName
    if (resourceType) cookieData.type = resourceType
    
    response.cookies.set('aff_ref', JSON.stringify(cookieData), {
        maxAge: 30 * 24 * 60 * 60,
        httpOnly: false,
        sameSite: 'lax',
        path: '/'
    })
}

// [Tối ưu Vercel giai đoạn D 11/12/2026] Đo trên dashboard Usage: middleware
// chiếm ~37% Fluid Active CPU và ~50% invocations vì proxy chạy trên gần như
// mọi request, kể cả API máy-tự-gọi mà nhánh host nền tảng chỉ trả
// NextResponse.next() ngay. Nay tách matcher theo host:
// - Host nền tảng đã biết (giautoandien.io.vn, www, *.vercel.app, localhost):
//   proxy chỉ chạy ở đường thật sự cần nó — trang chủ + đường một đoạn
//   (chặn soft-404 slug, cookie affiliate, hoãn session Wi300), khu quản trị
//   (lớp auth), /site-domain (chặn 404), đường dò quét (dotfile/file cấu
//   hình), và mọi đường có ?ref= ngoài /api/* (cookie giới thiệu). API thường, trang
//   nhiều đoạn, robots.txt, sw.js, manifest... không còn tốn lượt middleware.
// - Mọi host còn lại (domain riêng của khách, kể cả host khai trong
//   PLATFORM_HOSTS như wi300.vn): giữ nguyên matcher rộng cũ để việc phân
//   giải + cấp quyền theo domain không đổi một ly.
// Regex host neo hai đầu để domain lạ chứa chuỗi nền tảng không lọt vào
// nhánh gọn. Nếu regex không khớp host nền tảng vì lý do nào đó, matcher
// rộng phía dưới vẫn chạy như trước — hỏng theo hướng an toàn.
export const config = {
    matcher: [
        // Host nền tảng: chỉ các đường proxy thật sự xử lý.
        // [Tối ưu Vercel gói 3, 25/12/2026] Trang chủ '/' không qua proxy
        // nữa: trên mặt classic proxy chỉ gắn header x-wi300-pathname (layout
        // classic không dùng) rồi next(); link trang chủ có ?ref= vẫn qua
        // entry query ref phía dưới để gắn cookie giới thiệu; wi300.vn đi
        // matcher rộng nên không đổi, chỉ bản xem trước wi300 trên
        // *.vercel.app mất hoãn session ở trang chủ (layout tự getSession).
        // [Tối ưu Vercel 21/12/2026] Đường một đoạn là trang thật đã biết
        // (PLATFORM_ROUTE_SEGMENTS + RESERVED_PATHS) không qua proxy nữa:
        // đo thật middleware ~185ms CPU/lượt mà trên các trang này proxy
        // chỉ gắn header x-wi300-pathname rồi next() (layout tự getSession
        // khi thiếu header — an toàn, chỉ mất hoãn session phía Wi300 trên
        // *.vercel.app; wi300.vn đi matcher rộng nên không đổi). Chỉ slug
        // lạ (chặn soft-404 + cookie ref) mới qua; link ?ref= trên trang
        // thật vẫn qua nhờ entry query ref phía dưới. Thêm thư mục route
        // cấp 1 mới phải bổ sung cả PLATFORM_ROUTE_SEGMENTS lẫn danh sách
        // loại trừ này.
        { source: '/:slug((?!(?:_next|account|account-settings|actions|admin|affiliate|api|assets|auth|bai-viet|checkout|complete-profile|config|contexts|courses|cuoc-dua|dashboard|dat-lich|dich-vu|diem-a-b|diem-danh|doi-tac|du-an|forgot-password|giang-vien|gioi-thieu|hanh-trinh|ho-so-hoc-tap|huy-hieu|i18n|ket-noi-tai-khoan|kham-pha|khoa-hoc|ktc|land|landing|lich-su-kien|login|my-requests|my-space|page|payment|profile|register|reset-password|san-pham|settings|site-domain|static|support|tca|tools|tra-cuu-hen|user|vinh-danh|vinh-danh-hoc-tap)$)[^/.]+)', has: [{ type: 'host', value: '^((www\\.)?giautoandien\\.io\\.vn|[a-z0-9-]+\\.vercel\\.app|localhost|127\\.0\\.0\\.1)$' }] },
        { source: '/admin/:path*', has: [{ type: 'host', value: '^((www\\.)?giautoandien\\.io\\.vn|[a-z0-9-]+\\.vercel\\.app|localhost|127\\.0\\.0\\.1)$' }] },
        { source: '/dashboard/:path*', has: [{ type: 'host', value: '^((www\\.)?giautoandien\\.io\\.vn|[a-z0-9-]+\\.vercel\\.app|localhost|127\\.0\\.0\\.1)$' }] },
        { source: '/api/admin/:path*', has: [{ type: 'host', value: '^((www\\.)?giautoandien\\.io\\.vn|[a-z0-9-]+\\.vercel\\.app|localhost|127\\.0\\.0\\.1)$' }] },
        { source: '/api/sync-tca/:path*', has: [{ type: 'host', value: '^((www\\.)?giautoandien\\.io\\.vn|[a-z0-9-]+\\.vercel\\.app|localhost|127\\.0\\.0\\.1)$' }] },
        { source: '/api/system-tree/:path*', has: [{ type: 'host', value: '^((www\\.)?giautoandien\\.io\\.vn|[a-z0-9-]+\\.vercel\\.app|localhost|127\\.0\\.0\\.1)$' }] },
        { source: '/site-domain/:path*', has: [{ type: 'host', value: '^((www\\.)?giautoandien\\.io\\.vn|[a-z0-9-]+\\.vercel\\.app|localhost|127\\.0\\.0\\.1)$' }] },
        { source: '/:dot(\\.[^/]+)', has: [{ type: 'host', value: '^((www\\.)?giautoandien\\.io\\.vn|[a-z0-9-]+\\.vercel\\.app|localhost|127\\.0\\.0\\.1)$' }] },
        { source: '/:dot(\\.[^/]+)/:rest*', has: [{ type: 'host', value: '^((www\\.)?giautoandien\\.io\\.vn|[a-z0-9-]+\\.vercel\\.app|localhost|127\\.0\\.0\\.1)$' }] },
        { source: '/:path*/:file([^/]+\\.(?:env|sql|bak|old|swp|swo|log|ini|conf|config|dist|save|orig|tmp|php|aspx|asp|jsp|jspx|cgi|pl|xml))', has: [{ type: 'host', value: '^((www\\.)?giautoandien\\.io\\.vn|[a-z0-9-]+\\.vercel\\.app|localhost|127\\.0\\.0\\.1)$' }] },
        // Cookie giới thiệu: mọi đường có ?ref= vẫn qua proxy như trước, trừ
        // /api/* ([tối ưu Vercel gói S] API không cần cookie giới thiệu, tránh
        // tốn lượt middleware cho request máy/API có gắn ref; API quản trị
        // vẫn qua proxy nhờ các entry riêng phía trên).
        { source: '/((?!api(?:/|$)).*)', has: [{ type: 'host', value: '^((www\\.)?giautoandien\\.io\\.vn|[a-z0-9-]+\\.vercel\\.app|localhost|127\\.0\\.0\\.1)$' }, { type: 'query', key: 'ref' }] },
        // Host còn lại (domain riêng): matcher rộng nguyên trạng cũ.
        {
            source: "/((?!_next/static|_next/image|favicon.ico|.*\\.(?:png|jpg|jpeg|gif|svg|ico|webp|woff|woff2)).*)",
            missing: [{ type: 'host', value: '^((www\\.)?giautoandien\\.io\\.vn|[a-z0-9-]+\\.vercel\\.app|localhost|127\\.0\\.0\\.1)$' }],
        },
    ],
}
