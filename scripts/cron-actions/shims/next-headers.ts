/**
 * Shim cho runner cron GitHub Actions (tsconfig.cron.json ánh xạ
 * "next/headers" vào đây): một số lib dùng chung với cron (qua chuỗi
 * import của auto-lesson) có import next/headers nhưng đường cron không
 * bao giờ gọi headers()/cookies() vì không có yêu cầu HTTP. Nếu có code
 * nào gọi thật trong cron, ném lỗi rõ ràng thay vì trả dữ liệu giả.
 */
export async function headers(): Promise<never> {
    throw new Error('next/headers không dùng được trong cron GitHub Actions')
}

export async function cookies(): Promise<never> {
    throw new Error('next/headers không dùng được trong cron GitHub Actions')
}
