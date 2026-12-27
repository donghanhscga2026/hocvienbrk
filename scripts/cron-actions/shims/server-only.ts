/**
 * Shim cho runner cron GitHub Actions (tsconfig.cron.json ánh xạ
 * "server-only" vào đây): gói server-only thật ném lỗi khi nạp ngoài
 * React Server Components, trong khi runner chạy ts-node nối DB trực
 * tiếp. Module này cố ý rỗng — ranh giới máy chủ của các lib dùng trong
 * cron được giữ bằng việc chúng chỉ được import từ runner và route.
 */
export {}
