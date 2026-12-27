import type { NextConfig } from "next";

const isDev = process.env.NODE_ENV !== "production";
const isVercelPreview = process.env.VERCEL_ENV === "preview";
// Chỉ cho hai app đã được duyệt nhúng trong project WI300.
const wi300AppFrames = process.env.SITE_VARIANT?.trim().toLowerCase() === "wi300"
  ? " https://cleanimage.vercel.app https://cleanimage.witech.io.vn https://digital-biz-scan.lovable.app" : "";

const nextConfig: NextConfig = {
  // Tăng tốc phản hồi HTTP
  compress: true,

  // Ẩn header X-Powered-By: Next.js (tránh lộ thông tin công nghệ)
  poweredByHeader: false,

  allowedDevOrigins: ["192.168.1.3:3000"],

  // Tối ưu serverless deploy
  output: "standalone",

  // Bộ biên dịch HTML chạy trên Node; không đóng gói plugin Tailwind bằng webpack.
  serverExternalPackages: ["tailwindcss-importer"],
  // Tailwind đọc CSS nền từ ổ đĩa lúc nhập HTML trên máy chủ.
  outputFileTracingIncludes: {
    "/api/admin/course-page-templates/analyze": ["./node_modules/tailwindcss-importer/lib/css/*.css"],
    "/api/course-templates": ["./node_modules/tailwindcss-importer/lib/css/*.css", "./node_modules/aos/dist/aos.js", "./node_modules/aos/dist/aos.css", "./node_modules/aos/LICENSE"],
  },

  // Strict mode giúp phát hiện bug React
  reactStrictMode: true,

  // Tối ưu import package lớn
  experimental: {
    optimizePackageImports: ["lucide-react"],
  },

  images: {
    // Đã kiểm tra qua Vercel Preview (2026-08-09): lỗi "resolved to private ip"
    // trước đây chỉ xảy ra do NAT64/DNS64 trong 1 môi trường dev cụ thể, KHÔNG
    // tái hiện trên hạ tầng Vercel thật (đã test cả postimg.cc lẫn Supabase,
    // tải bình thường). Xem CURRENT_STATE.md mục Giai đoạn 3.
    // (2026-08-12) Vấn đề NAT64/DNS64 tái hiện lại trên máy dev: DNS trả thêm
    // địa chỉ IPv6 tiền tố 64:ff9b::/96 (NAT64) cho một số domain ảnh
    // (i.postimg.cc, i.imgur.com, i.ibb.co...), bị Next.js coi là "private ip"
    // và chặn — dù domain đã nằm trong remotePatterns bên dưới. Bật
    // dangerouslyAllowLocalIP chỉ ở dev để bỏ qua đúng bước kiểm tra IP này
    // (domain vẫn phải khớp remotePatterns nên không mở rộng rủi ro); production
    // (Vercel) giữ nguyên vì không gặp lỗi này.
    dangerouslyAllowLocalIP: process.env.NODE_ENV !== 'production',
    // Ảnh dán link ngoài (postimg.cc, imgur, ibb.co...) giờ được tự động tải
    // về, nén và lưu vào Supabase Storage khi lưu khoá học/bài viết (xem
    // resolveImageUrl() trong lib/image-utils.ts) — next/image không còn
    // phải fetch trực tiếp các host ngoài không ổn định gây timeout, nên có
    // thể bật lại Image Optimization (WebP/AVIF/resize theo viewport).
    unoptimized: true,
    // Các mức quality được phép
    qualities: [50, 60, 70, 75, 80, 85, 90],

    // Chỉ cho phép domain ảnh thực sự dùng
    remotePatterns: [
      {
        protocol: "https",
        hostname: "**.supabase.co",
      },
      {
        protocol: "https",
        hostname: "images.unsplash.com",
      },
      {
        protocol: "https",
        hostname: "w.ladicdn.com",
      },
      {
        protocol: "https",
        hostname: "i.imgur.com",
      },
      {
        protocol: "https",
        hostname: "postimg.cc",
      },
      {
        protocol: "https",
        hostname: "i.postimg.cc",
      },
      {
        protocol: "https",
        hostname: "**.postimg.cc",
      },
      {
        protocol: "https",
        hostname: "i.ibb.co",
      },
      {
        protocol: "https",
        hostname: "api.vietqr.io",
      },
      {
        protocol: "https",
        hostname: "img.vietqr.io",
      }
    ],

  },

  // Tắt source map production để giảm bundle
  productionBrowserSourceMaps: false,

  // Redirect link cũ sang mã khóa học mới sau khi đổi id_khoa, để quảng
  // cáo/ảnh QR/bookmark cũ đã phát ra không bị 404 (link cũ trỏ tới id_khoa
  // cũ của khóa #22, "Quà tặng Lv1", đổi mã ngày 2026-08-11 — xem trao đổi
  // trong phiên làm việc). permanent:true (308) giữ nguyên query string như
  // ?ref=... của link affiliate.
  async redirects() {
    return [
      {
        source: "/khoa-hoc/XD_HETHONG_UP1000",
        destination: "/khoa-hoc/QUA_LV1",
        permanent: true,
      },
    ];
  },

  // Headers bảo mật bắt buộc (X-Frame-Options, HSTS, Permissions-Policy, CSP...)
  async headers() {
    return [
      {
        source: "/sw.js",
        headers: [
          { key: "Content-Type", value: "application/javascript; charset=utf-8" },
          { key: "Cache-Control", value: "no-cache, no-store, must-revalidate" },
          { key: "Service-Worker-Allowed", value: "/" },
        ],
      },
      {
        source: "/:path*",
        headers: [
          {
            key: "X-Frame-Options",
            value: "SAMEORIGIN",
          },
          {
            key: "X-Content-Type-Options",
            value: "nosniff",
          },
          {
            key: "Referrer-Policy",
            value: "strict-origin-when-cross-origin",
          },
          {
            key: "Strict-Transport-Security",
            value: "max-age=63072000; includeSubDomains; preload",
          },
          {
            key: "Permissions-Policy",
            value: "camera=(), microphone=(), geolocation=(), interest-cohort=()",
          },
          {
            key: "Content-Security-Policy",
            value: [
              "default-src 'self'",
              // [Bảo mật P0] Bỏ wildcard https: ở script-src: chỉ script của
              // chính site và YouTube IFrame API (VideoPlayer) được nạp.
              // 'unsafe-inline' tạm giữ vì Next.js và script khởi tạo theme
              // đang nội tuyến; lộ trình bỏ hẳn nằm ở CSP Report-Only bên dưới.
              `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ""} https://www.youtube.com`,
              "style-src 'self' 'unsafe-inline' https:",
              "img-src 'self' data: https: blob:",
              "font-src 'self' data: https:",
              "connect-src 'self' https: ws: wss:",
              `frame-src 'self' https://www.youtube.com https://www.youtube-nocookie.com https://player.vimeo.com https://www.dailymotion.com https://www.tiktok.com https://www.facebook.com https://drive.google.com https://docs.google.com https://*.supabase.co${wi300AppFrames}${isVercelPreview ? " https://vercel.live" : ""}`,
              "media-src 'self' https: blob:",
              "object-src 'none'",
              "base-uri 'self'",
              "form-action 'self'",
              "frame-ancestors 'self'",
            ].join("; "),
          },
          {
            // [Bảo mật P0] Chính sách chạy ở chế độ chỉ báo cáo (không
            // chặn) để thu thập vi phạm thật qua /api/csp-report.
            // [Tối ưu Vercel gói 4, 27/12/2026] script-src phải có
            // 'unsafe-inline' như chính sách bắt buộc: Next.js và script
            // khởi tạo theme luôn nội tuyến, thiếu nó thì mỗi trang gửi
            // một báo cáo vi phạm (đo thật 3.900 lượt/12 giờ, điểm nóng
            // CPU lớn nhất) mà không cho tín hiệu mới. Có 'unsafe-inline'
            // thì báo cáo còn lại là vi phạm thật từ nguồn ngoài. Việc bỏ
            // 'unsafe-inline' cần nonce/hash cho script nội tuyến, làm ở
            // đợt riêng khi đó mới bật lại bản Report-Only không có nó.
            key: "Content-Security-Policy-Report-Only",
            value: [
              "default-src 'self'",
              `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ""} https://www.youtube.com`,
              "style-src 'self' 'unsafe-inline' https:",
              "img-src 'self' data: https: blob:",
              "font-src 'self' data: https:",
              "connect-src 'self' https: ws: wss:",
              `frame-src 'self' https://www.youtube.com https://www.youtube-nocookie.com https://player.vimeo.com https://www.dailymotion.com https://www.tiktok.com https://www.facebook.com https://drive.google.com https://docs.google.com https://*.supabase.co${wi300AppFrames}${isVercelPreview ? " https://vercel.live" : ""}`,
              "media-src 'self' https: blob:",
              "object-src 'none'",
              "base-uri 'self'",
              "form-action 'self'",
              "frame-ancestors 'self'",
              "report-uri /api/csp-report",
            ].join("; "),
          },
        ],
      },
    ];
  },
};

export default nextConfig;
