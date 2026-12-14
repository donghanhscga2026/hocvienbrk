/**
 * Cờ khóa tính năng Zalo trực tiếp trên website (CRM tab Kênh Zalo,
 * API /api/crm/care-zalo/* và /api/care-bridge/*).
 *
 * Từ 14/12/2026 chăm sóc Zalo chạy bằng hệ thống riêng (cổng máy Muse
 * tiêu thụ hàng đợi trực tiếp từ DB + trang quản trị riêng), nên mặc
 * định KHÓA: không hiện tab/nút Zalo trong CRM, API trả 410 ngay đầu
 * handler không chạm DB — tránh phát sinh usage CPU Vercel do polling.
 *
 * Mở lại: đặt NEXT_PUBLIC_CARE_ZALO_DIRECT_ENABLED=true rồi deploy lại
 * (biến NEXT_PUBLIC được nhúng lúc build cho phía client; phía server
 * đọc cùng một biến nên UI và API luôn khớp nhau).
 */
export const CARE_ZALO_DIRECT_ENABLED =
  process.env.NEXT_PUBLIC_CARE_ZALO_DIRECT_ENABLED === 'true'
