import { NextResponse } from "next/server"

// [Bảo mật P0] Đầu nhận báo cáo vi phạm CSP từ trình duyệt
// (report-uri /api/csp-report trong CSP Report-Only tại next.config.ts).
// Trình duyệt gửi báo cáo không kèm phiên đăng nhập, nên route này không
// xác thực; bù lại nó không đọc/ghi dữ liệu nào, chỉ ghi log rút gọn để
// rà soát trước khi siết CSP thành chế độ chặn thật.
//
// [Tối ưu Vercel gói 4, 27/12/2026] Route này từng là điểm nóng CPU lớn
// nhất (3.900/5.800 lượt gọi trong 12 giờ, khoảng 1 phút CPU) vì chính
// sách Report-Only cấm script nội tuyến trong khi Next.js và script khởi
// tạo theme luôn nội tuyến, nên gần như mỗi trang đều gửi báo cáo. Gốc đã
// sửa ở next.config.ts (Report-Only cho phép 'unsafe-inline' như chính
// sách bắt buộc, chỉ còn báo cáo vi phạm thật từ nguồn ngoài). Thêm lớp
// lấy mẫu tại đây: chỉ khoảng 1% báo cáo được đọc và ghi log, phần còn
// lại trả 204 ngay không đọc thân yêu cầu để một đợt ngập báo cáo không
// còn ăn CPU/log.
const MAX_BODY_CHARS = 2048
const SAMPLE_RATE = 0.01

export async function POST(request: Request) {
    if (Math.random() < SAMPLE_RATE) {
        try {
            const raw = await request.text()
            if (raw) {
                console.warn("[csp-report]", raw.slice(0, MAX_BODY_CHARS))
            }
        } catch {
            // Báo cáo lỗi định dạng vẫn trả 204: trình duyệt không cần biết.
        }
    }
    return new NextResponse(null, { status: 204 })
}

export async function GET() {
    return new NextResponse(null, { status: 204 })
}
