import { NextResponse } from 'next/server'
import { CARE_ZALO_DIRECT_ENABLED } from './zalo-direct-shared'

export { CARE_ZALO_DIRECT_ENABLED }

/**
 * Phản hồi khi tính năng Zalo trực tiếp đang khóa: trả ngay đầu handler,
 * không xác thực, không chạm DB — mỗi lượt polling chỉ tốn chi phí tối
 * thiểu. Hàng đợi lệnh trong DB không bị ảnh hưởng: cổng gửi riêng vẫn
 * tiêu thụ trực tiếp từ DB như trước.
 */
export function careZaloDirectLockedResponse() {
  return NextResponse.json(
    {
      error:
        'Tính năng Zalo trực tiếp trên website đã khóa. Chăm sóc Zalo hiện chạy bằng hệ thống riêng, không qua trang này.',
      code: 'CARE_ZALO_DIRECT_LOCKED',
    },
    { status: 410, headers: { 'Cache-Control': 'private, no-store' } },
  )
}
