import { appearanceStyle, defaultAppearance } from '@/lib/wi300/appearance'
import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import Script from "next/script";
import { unstable_cache } from "next/cache";
import prisma from "@/lib/prisma";
import "./globals.css";
import Providers from "./providers";
import { getDefaultThemeColors } from "./contexts/theme-config";
import PwaInstallProvider from "@/components/pwa/PwaInstallProvider";
import PendingSurveyHandler from "@/components/home/PendingSurveyHandler";
import AffiliateTracker from "@/components/AffiliateTracker";
import AccountAssistantTrigger from "@/components/auth/AccountAssistantTrigger";
import { getSession } from "@/lib/get-session";
import { getAttentionHighlightSettings } from "@/app/actions/attention-highlight-actions";
import { headers } from 'next/headers'
import { domainContext } from '@/lib/website/domain-context'
import { domainWebsite } from '@/lib/website/presentation-server'
import DomainShell from '@/components/website/DomainShell'
import PlatformFooter from '@/components/layout/PlatformFooter'
import {pageSlugSchema} from '@/lib/website/pages'
import ImportedPage from '@/components/website/ImportedPage'
import { DEFAULT_ATTENTION_CONFIG } from '@/lib/attention-highlight-types'
import { websiteTheme, normalizeWebsitePalette } from '@/lib/website/theme'
import { getCurrentSiteProfile, getSiteRuntimeConfig } from "@/lib/site-profile/runtime";
import { getCurrentDeploymentBrand } from '@/lib/site-profile/deployment-runtime'
import { Wi300BrandProvider } from '@/components/wi300/Wi300BrandContext'
import Wi300Shell from '@/components/wi300/Wi300Shell'
import { websiteMetadata } from '@/lib/wi300/website-config'
const isAcademyDeployment = () => process.env.SITE_VARIANT?.trim().toLowerCase() === 'academy'
const loadAcademyContext = async () => (await import('@/lib/academy/context')).getAcademySiteContext()

// [OPTIMIZE] font-thin/extralight/light (100/200/300) không có class Tailwind
// nào trong toàn bộ codebase dùng tới (đã kiểm bằng grep) — bỏ để giảm số file
// font tải trên mọi trang. Font Inter cũng đã bỏ hẳn: trước đây tải kèm toàn
// site nhưng chỉ dùng đúng 1 chỗ ở CourseCard.tsx, nay đổi sang dùng chung
// Be Vietnam Pro.
// [SELF-HOSTED] Font nằm trong public/fonts, build không còn gọi tới
// fonts.googleapis.com (trước đây hay fail với lỗi next/font
// "Cannot read properties of null" làm rớt build).
const beVietnamPro = localFont({
  src: [
    { path: "../public/fonts/be-vietnam-pro-vietnamese-400-normal.woff2", weight: "400", style: "normal" },
    { path: "../public/fonts/be-vietnam-pro-latin-400-normal.woff2", weight: "400", style: "normal" },
    { path: "../public/fonts/be-vietnam-pro-vietnamese-500-normal.woff2", weight: "500", style: "normal" },
    { path: "../public/fonts/be-vietnam-pro-latin-500-normal.woff2", weight: "500", style: "normal" },
    { path: "../public/fonts/be-vietnam-pro-vietnamese-600-normal.woff2", weight: "600", style: "normal" },
    { path: "../public/fonts/be-vietnam-pro-latin-600-normal.woff2", weight: "600", style: "normal" },
    { path: "../public/fonts/be-vietnam-pro-vietnamese-700-normal.woff2", weight: "700", style: "normal" },
    { path: "../public/fonts/be-vietnam-pro-latin-700-normal.woff2", weight: "700", style: "normal" },
    { path: "../public/fonts/be-vietnam-pro-vietnamese-800-normal.woff2", weight: "800", style: "normal" },
    { path: "../public/fonts/be-vietnam-pro-latin-800-normal.woff2", weight: "800", style: "normal" },
    { path: "../public/fonts/be-vietnam-pro-vietnamese-900-normal.woff2", weight: "900", style: "normal" },
    { path: "../public/fonts/be-vietnam-pro-latin-900-normal.woff2", weight: "900", style: "normal" },
  ],
  variable: "--font-be-vietnam-pro",
  display: "swap",
});

export async function generateMetadata(): Promise<Metadata> {
  const domain=await domainContext()
  if(domain){
    const doc=await domainWebsite(domain.profile)
    const config=getSiteRuntimeConfig(domain.profile)
    const name=config.branding.name || doc?.name || domain.profile.title || domain.hostname
    return {metadataBase:new URL('https://'+domain.hostname),title:{default:name,template:'%s | '+name},description:doc?.description || '',applicationName:name,icons:config.branding.faviconUrl?{icon:config.branding.faviconUrl,apple:config.branding.faviconUrl}:undefined,openGraph:{title:name,description:doc?.description || '',siteName:name,url:'https://'+domain.hostname,type:'website'}}
  }
  const brand = await getCurrentDeploymentBrand()
  if (brand) return {
    ...websiteMetadata(brand),
    metadataBase: new URL(`https://${(await headers()).get('host') || 'wi300.vn'}`),
    title: { default: brand.seoTitle, template: `%s | ${brand.name}` },
    description: brand.description, applicationName: brand.name,
    icons: { icon: brand.iconUrl, apple: '/wi300/pwa-icon-192.png' }, manifest: '/manifest.webmanifest',
    appleWebApp: { capable: true, title: brand.name, statusBarStyle: 'default' },
    openGraph: { title: brand.seoTitle, description: brand.description, siteName: brand.name, images: [brand.ogImageUrl] },
  }
  if (isAcademyDeployment()) {
    const context = await loadAcademyContext()
    if (context) return {
      metadataBase: new URL(`https://${(await headers()).get('host') || 'localhost'}`),
      title: { default: context.config.seo.title || context.profile.metaTitle || context.name, template: `%s | ${context.name}` },
      description: context.description || undefined,
      applicationName: context.name,
      icons: context.faviconUrl ? { icon: context.faviconUrl, apple: context.faviconUrl } : undefined,
      openGraph: {
        title: context.config.seo.title || context.name,
        description: context.description || undefined,
        siteName: context.name,
        images: context.ogImageUrl ? [context.ogImageUrl] : undefined,
      },
    }
  }
  const profile = await getCurrentSiteProfile()
  const runtimeConfig = profile ? getSiteRuntimeConfig(profile) : null
  const brandName = runtimeConfig?.branding.name || profile?.title || 'MFC'
  const title = profile?.metaTitle || brandName || 'MFC - Dòng chảy Phước Báu'
  const description = profile?.metaDescription || profile?.subtitle
    || 'Chia sẻ, đào tạo, chuyển hiện thực về Nội tâm, Sức khỏe, Mối quan hệ, Tài chính kinh doanh đầu tư và Công nghệ AI, Xây dựng Nhân hiệu, Affiliate'
  const image = profile?.metaImage || profile?.heroImage || '/og-image.png'
  const primaryDomain = profile?.domains.find(domain => domain.isPrimary)?.hostname
    || profile?.domains[0]?.hostname
  const url = primaryDomain ? `https://${primaryDomain}` : undefined

  return {
    title: { default: title, template: `%s | ${title}` },
    applicationName: brandName,
    appleWebApp: { capable: true, title: brandName, statusBarStyle: 'default' },
    icons: runtimeConfig?.branding.faviconUrl
      ? { icon: runtimeConfig.branding.faviconUrl, apple: runtimeConfig.branding.faviconUrl }
      : { icon: '/favicon.ico', apple: '/pwa/apple-touch-icon.png' },
    description,
    openGraph: {
      title,
      description,
      type: 'website',
      locale: 'vi_VN',
      url,
      siteName: brandName || title,
      images: [{ url: image, width: 1200, height: 630, alt: title }],
    },
    twitter: {
      card: 'summary_large_image',
      title,
      description,
      images: [image],
    },
  }
}

export async function generateViewport(): Promise<Viewport> {
  const brand = await getCurrentDeploymentBrand()
  if (brand) return { width: 'device-width', initialScale: 1, viewportFit: 'cover', themeColor: brand.palette.primary }
  if (isAcademyDeployment()) {
    const context = await loadAcademyContext()
    if (context) return { width: 'device-width', initialScale: 1, viewportFit: 'cover', themeColor: context.colors.primary }
  }
  return { width: 'device-width', initialScale: 1, viewportFit: 'cover', themeColor: '#047857' }
}

const getThemePaletteMap = unstable_cache(
  async () => {
    try {
      const themes = await prisma.theme.findMany({ select: { id: true, colors: true } })
      return Object.fromEntries(themes.map(theme => [theme.id, theme.colors]))
    } catch (error) {
      console.error('Error fetching theme palettes:', error)
      return {}
    }
  },
  ['site-theme-palettes'],
  { tags: ['site-theme', 'site-profile'], revalidate: 3600 },
)

function compactThemePalette(colors: unknown) {
  const palette = normalizeWebsitePalette(colors)
  const accent = palette.accent || '#F28076'
  const accentHex = accent.replace('#', '')
  const accentLuminance = accentHex.length >= 6
    ? (0.299 * parseInt(accentHex.slice(0, 2), 16) + 0.587 * parseInt(accentHex.slice(2, 4), 16) + 0.114 * parseInt(accentHex.slice(4, 6), 16)) / 255
    : 0
  return {
    p: palette.primary || '#4EB09B', op: palette.onPrimary || '#ffffff',
    s: palette.surface || '#ffffff', b: palette.background || '#FAE0C7',
    os: palette.foreground || '#333333', m: palette.muted || '#765F5C',
    a: accent, oa: accentLuminance > 0.62 ? '#172033' : '#ffffff',
    o: palette.outline || '#FBC193', d: false,
  }
}


export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const domain=await domainContext()
  if(domain) {
    const path=(await headers()).get('x-website-path') || '/'
    const pageSlug=path.slice(1)
    const [doc,session,imported]=await Promise.all([domainWebsite(domain.profile),getSession(),
      path==='/' || pageSlugSchema.safeParse(pageSlug).success?ImportedPage({profile:domain.profile,coursesEnabled:domain.courses,customDomain:true,pageSlug}):Promise.resolve(null),
    ])
    const importedHome=!!imported
    const config=getSiteRuntimeConfig(domain.profile)
    const brand={palette:domain.profile.theme?.colors,logoUrl:config.branding.logoUrl,tools:config.modules.tools,name:config.branding.name || doc?.name || domain.profile.title || domain.hostname,color:doc?.color || '#7c3aed',background:doc?.background || '#ffffff',ownerId:domain.profile.userId,footerText:domain.profile.footerText,courses:domain.courses,crm:domain.crm,affiliate:domain.affiliate}
    const theme=websiteTheme(brand.color,brand.background,brand.palette)
    return <html lang="vi" data-website-theme={theme.dark ? 'dark' : 'light'} style={theme.style}><body className={`${beVietnamPro.variable} antialiased`}><Providers session={session} website attentionHighlight={{config:DEFAULT_ATTENTION_CONFIG,items:[]}}><DomainShell brand={brand} navigation={doc.navigation} pages={doc?.pages.map(p=>({title:p.title,slug:p.slug}))} path={path} importedHome={importedHome}>{children}{domain.affiliate && <AffiliateTracker />}</DomainShell></Providers></body></html>
  }
  const brand = await getCurrentDeploymentBrand()
  if (brand) {
    // The proxy overwrites this header. Only public entry pages defer account UI;
    // protected/personal pages retain the existing server-provided session.
    const path = (await headers()).get('x-wi300-pathname')
    const session = path === '/' || path === '/khoa-hoc' || path === '/san-pham' || path === '/dich-vu' ? undefined : await getSession()
    const theme = websiteTheme(brand.palette.primary, brand.palette.background, brand.palette)
    // Bảng màu riêng lấy từ server, không dùng lựa chọn theme đã lưu của web cũ.
    return <html lang="vi" data-website-theme="light" data-site-variant="wi300" style={{ ...theme.style, ...appearanceStyle(brand.appearance || defaultAppearance) }}><body className={`${beVietnamPro.variable} antialiased`}><Providers session={session} website accountAssistant={false} attentionHighlight={{ config: DEFAULT_ATTENTION_CONFIG, items: [] }}><Wi300BrandProvider brand={brand}><PwaInstallProvider><Wi300Shell>{children}</Wi300Shell></PwaInstallProvider></Wi300BrandProvider></Providers></body></html>
  }
  if (isAcademyDeployment()) {
    const context = await loadAcademyContext()
    if (context) {
      const [{ default: AcademyShell }, session] = await Promise.all([
        import('@/components/academy/AcademyShell'),
        getSession(),
      ])
      return (
        <html lang="vi" data-website-theme={context.dark ? 'dark' : 'light'} data-site-variant="academy" style={context.style}>
          <body className={`${beVietnamPro.variable} antialiased`}>
            <Providers session={session} website attentionHighlight={{ config: DEFAULT_ATTENTION_CONFIG, items: [] }}>
              <PwaInstallProvider>
                <AcademyShell brand={{
                  name: context.name,
                  tagline: context.tagline,
                  logoUrl: context.logoUrl,
                  dark: context.dark,
                  style: context.style,
                  config: context.config,
                  userName: session?.user?.name || null,
                }}>
                  {children}
                </AcademyShell>
              </PwaInstallProvider>
              <AccountAssistantTrigger />
            </Providers>
          </body>
        </html>
      )
    }
  }
  const [siteProfile, themeRows] = await Promise.all([
    getCurrentSiteProfile(),
    getThemePaletteMap(),
  ])
  const runtimeConfig = siteProfile ? getSiteRuntimeConfig(siteProfile) : null
  const usePlatformDefault = !siteProfile || (siteProfile.slug === 'brk' && siteProfile.themeId === 'classic')
  const siteThemeId = usePlatformDefault ? 'default' : siteProfile.themeId || 'classic'
  const palettes = Object.fromEntries(
    Object.entries(themeRows).map(([id, colors]) => [id, compactThemePalette(colors)]),
  )
  const profilePalette = compactThemePalette(usePlatformDefault ? getDefaultThemeColors() : siteProfile?.theme?.colors)
  if (usePlatformDefault) palettes.default = profilePalette
  const session = await getSession()
  const attentionHighlight = await getAttentionHighlightSettings()

  const INITIAL_SCRIPT = `
(function(){
  var T=${JSON.stringify(palettes)};
  var PROFILE=${JSON.stringify(profilePalette)};
  var PROFILE_ID=${JSON.stringify(siteThemeId)};
  var ALLOW_OVERRIDE=${runtimeConfig?.theme.allowUserOverride === true ? 'true' : 'false'};
  var r=function(h,a){if(typeof h!=="string"||!/^#[0-9a-f]{6}$/i.test(h))return h;var x=h.replace("#","");return"rgba("+parseInt(x.substr(0,2),16)+","+parseInt(x.substr(2,2),16)+","+parseInt(x.substr(4,2),16)+","+a+")"};
  var g=function(c){return":root{--color-primary:"+c.p+";--color-on-primary:"+c.op+";--color-surface:"+c.s+";--color-background:"+c.b+";--color-on-surface:"+c.os+";--color-muted:"+c.m+";--color-accent:"+c.a+";--color-on-accent:"+(c.oa||c.op)+";--color-outline:"+c.o+"}.bg-brk-surface,.bg-brk-section{background-color:"+c.s+"!important}.bg-brk-background,.bg-brk-bg,.bg-brk-section-alt,body{background-color:"+c.b+"!important}.text-brk-on-surface,.text-brk-section{color:"+c.os+"!important}.text-brk-muted,.text-brk-section-secondary{color:"+c.m+"!important}.text-brk-primary{color:"+c.p+"!important;text-shadow:0 0 10px "+r(c.p,.25)+",0 0 20px "+r(c.p,.25)+"!important}.bg-brk-primary,.bg-brk-secondary{background-color:"+c.p+"!important}.bg-brk-primary:hover{filter:brightness(.9)}.text-brk-on-primary{color:"+c.op+"!important}.text-brk-accent{color:"+c.a+"!important}.bg-brk-accent{background-color:"+c.a+"!important}.text-brk-on-accent{color:"+(c.oa||c.op)+"!important}.bg-brk-on-accent{background-color:"+(c.oa||c.op)+"!important}.border-brk-outline,.border-brk-section{border-color:"+c.o+"!important}.bg-brk-accent-10{background-color:"+r(c.a,.1)+"!important}.bg-brk-accent-20{background-color:"+r(c.a,.2)+"!important}.bg-brk-accent-30{background-color:"+r(c.a,.3)+"!important}.text-brk-bg{color:"+c.b+"!important}.bg-brk-bg{background-color:"+c.b+"!important}.ring-brk-section,.ring-brk-outline{--tw-ring-color:"+c.o+"!important}.border-brk-primary{border-color:"+c.p+"!important}.shadow-brk-primary\\\\/10{box-shadow:0 10px 15px -3px "+r(c.p,.1)+"!important}.shadow-brk-primary\\\\/20{box-shadow:0 10px 15px -3px "+r(c.p,.2)+"!important}.ring-brk-primary{--tw-ring-color:"+r(c.p,.2)+"!important}footer{background-color:"+c.b+"!important}footer p,footer span{color:"+c.m+"!important}"};
  var saved=ALLOW_OVERRIDE?(localStorage.getItem("site-theme")||PROFILE_ID):PROFILE_ID;
  var theme=T[saved]||PROFILE;
  if(ALLOW_OVERRIDE&&saved==="custom"){
    var custom=localStorage.getItem("site-custom-colors");
    if(custom){try{var cu=JSON.parse(custom);for(var k in cu){if(k in theme)theme[k]=cu[k]}}catch(e){}}
  }
  var el=document.getElementById("theme-base-css");
  if(!el){el=document.createElement("style");el.id="theme-base-css";document.head.appendChild(el)}
  el.textContent=g(theme);
  document.documentElement.setAttribute("data-theme",saved);
  document.documentElement.setAttribute("data-site-profile",${JSON.stringify(siteProfile?.slug || 'default')});
})();
`;


  return (
    <html
      lang="vi"
      suppressHydrationWarning
      style={{
        '--color-primary': profilePalette.p,
        '--color-on-primary': profilePalette.op,
        '--color-surface': profilePalette.s,
        '--color-background': profilePalette.b,
        '--color-on-surface': profilePalette.os,
        '--color-muted': profilePalette.m,
        '--color-accent': profilePalette.a,
        '--color-on-accent': profilePalette.oa,
        '--color-outline': profilePalette.o,
      } as React.CSSProperties}
    >
      <body
        className={`${beVietnamPro.variable} antialiased`}
        suppressHydrationWarning
        data-platform-shell
      >
        <Script
          id="theme-initializer"
          strategy="beforeInteractive"
          dangerouslySetInnerHTML={{ __html: INITIAL_SCRIPT }}
        />
        <Providers session={session} attentionHighlight={attentionHighlight}>
          <PwaInstallProvider>
          {children}
          {runtimeConfig?.modules.affiliate !== false && <AffiliateTracker />}
          <AccountAssistantTrigger />
          </PwaInstallProvider>
          <PlatformFooter />
        </Providers>
        {runtimeConfig?.modules.surveys !== false && <PendingSurveyHandler />}
      </body>
    </html>
  );
}
