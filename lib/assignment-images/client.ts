/**
 * Nén ảnh bài nộp ngay trên máy học viên trước khi tải lên: cạnh dài nhất
 * 1600px, định dạng WebP chất lượng 0.8 (trình duyệt không mã hóa được WebP
 * thì chuyển JPEG). Ảnh gốc vài MB từ điện thoại thường còn khoảng
 * 200–400KB, tải nhanh và đỡ tốn dung lượng kho.
 */

const MAX_EDGE = 1600

export async function compressAssignmentImage(file: File): Promise<Blob> {
    const bitmap = await createImageBitmap(file)
    try {
        const scale = Math.min(1, MAX_EDGE / Math.max(bitmap.width, bitmap.height))
        const width = Math.max(1, Math.round(bitmap.width * scale))
        const height = Math.max(1, Math.round(bitmap.height * scale))
        const canvas = document.createElement('canvas')
        canvas.width = width
        canvas.height = height
        const context = canvas.getContext('2d')
        if (!context) throw new Error('Không xử lý được ảnh trên trình duyệt này.')
        context.drawImage(bitmap, 0, 0, width, height)

        const webp = await canvasToBlob(canvas, 'image/webp', 0.8)
        if (webp && webp.type === 'image/webp') return webp
        const jpeg = await canvasToBlob(canvas, 'image/jpeg', 0.85)
        if (jpeg) return jpeg
        throw new Error('Không xử lý được ảnh trên trình duyệt này.')
    } finally {
        bitmap.close()
    }
}

function canvasToBlob(
    canvas: HTMLCanvasElement,
    type: string,
    quality: number,
): Promise<Blob | null> {
    return new Promise(resolve => canvas.toBlob(resolve, type, quality))
}
