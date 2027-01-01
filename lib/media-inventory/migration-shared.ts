/**
 * Chuyển ảnh cũ từ kho Supabase `uploads` sang kho Backblaze chung.
 * Logic thuần, không đọc env, để test được.
 *
 * Chỉ 4 loại ảnh công khai của người dùng được chuyển, đúng 4 thư mục kho
 * chung đang phục vụ qua /api/media/... Loại chờ quyết (bài viết, mẫu khóa,
 * thư viện media) chưa có thư mục đích an toàn trong kho chung nên khóa lại;
 * ảnh chứng từ thanh toán và file hệ thống không bao giờ chuyển.
 */

export const MIGRATABLE_FOLDERS = ['courses', 'avatars', 'lessons', 'comments'] as const
export type MigratableFolder = (typeof MIGRATABLE_FOLDERS)[number]

/** Thư mục Supabase -> thư mục trong kho chung (khớp lib/public-media/shared). */
export const MIGRATION_DESTINATION_PREFIX: Record<MigratableFolder, string> = {
  courses: 'course-covers',
  avatars: 'avatars',
  lessons: 'lessons',
  comments: 'comments',
}

export const MIGRATION_LOCK_REASONS: Record<string, string> = {
  posts: 'Kho chung chưa có thư mục cho ảnh bài viết, chưa chuyển được an toàn.',
  'course-templates': 'Kho chung chưa có thư mục cho ảnh mẫu khóa học, chưa chuyển được an toàn.',
  media: 'Kho chung chưa có thư mục cho file thư viện media, chưa chuyển được an toàn.',
  payments: 'Riêng tư tài chính, không chuyển.',
}

export function isMigratableFolder(folder: string): folder is MigratableFolder {
  return (MIGRATABLE_FOLDERS as readonly string[]).includes(folder)
}

/**
 * Lọc danh sách loại người dùng tick: chỉ giữ loại được phép chuyển, bỏ
 * trùng, giữ thứ tự chuẩn. Máy chủ luôn chạy qua hàm này nên gửi thẳng
 * payments/system lên cũng bị loại.
 */
export function sanitizeMigrationFolders(input: unknown): MigratableFolder[] {
  if (!Array.isArray(input)) return []
  const wanted = new Set(input.filter((value): value is string => typeof value === 'string'))
  return MIGRATABLE_FOLDERS.filter(folder => wanted.has(folder))
}

const IMAGE_EXTENSION = /\.(jpg|jpeg|png|webp|gif)$/i
const SAFE_FILENAME = /^[A-Za-z0-9][A-Za-z0-9._-]*\.(jpg|jpeg|png|webp|gif)$/i

export function isMigratableImagePath(path: string): boolean {
  if (!path || path.includes('\\') || /[\x00-\x1f]/.test(path)) return false
  const parts = path.split('/')
  if (parts.length < 2 || parts.some(part => !part || part === '.' || part === '..')) return false
  if (!isMigratableFolder(parts[0])) return false
  return IMAGE_EXTENSION.test(parts[parts.length - 1])
}

/**
 * Khóa đích trong kho chung cho một file cũ. File phẳng tên sạch giữ nguyên
 * tên; file lồng thư mục hoặc tên có ký tự lạ được làm phẳng kèm hậu tố
 * băm của đường dẫn cũ để không đè file khác. `hash` do nơi gọi cấp
 * (sha256 rút gọn của đường dẫn cũ).
 */
export function destinationKeyFor(oldPath: string, hash: string): string | null {
  if (!isMigratableImagePath(oldPath)) return null
  const parts = oldPath.split('/')
  const folder = parts[0] as MigratableFolder
  const filename = parts[parts.length - 1]
  const prefix = MIGRATION_DESTINATION_PREFIX[folder]
  if (parts.length === 2 && SAFE_FILENAME.test(filename)) return `${prefix}/${filename}`
  const dot = filename.lastIndexOf('.')
  const base = filename.slice(0, dot).replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^[^A-Za-z0-9]+/, '') || 'anh'
  const ext = filename.slice(dot).toLowerCase()
  return `${prefix}/${base}-${hash}${ext}`
}

/** Khóa đích dự phòng khi tên phẳng đã bị file khác chiếm trong kho chung. */
export function collisionKeyFor(oldPath: string, hash: string): string | null {
  if (!isMigratableImagePath(oldPath)) return null
  const parts = oldPath.split('/')
  const folder = parts[0] as MigratableFolder
  const filename = parts[parts.length - 1]
  const dot = filename.lastIndexOf('.')
  const base = filename.slice(0, dot).replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^[^A-Za-z0-9]+/, '') || 'anh'
  const ext = filename.slice(dot).toLowerCase()
  return `${MIGRATION_DESTINATION_PREFIX[folder]}/${base}-${hash}${ext}`
}

/**
 * Các dạng địa chỉ cũ có thể đang nằm trong dữ liệu, dài trước ngắn sau để
 * thay thế không sót đuôi. Dạng rút gọn `<thư mục>/<file>` chỉ thay khi
 * đứng độc lập (nơi gọi kiểm tra biên), tránh cắt vào đường dẫn dài hơn.
 */
export function oldReferenceVariants(oldPath: string, supabaseUrl: string | null): string[] {
  const encoded = oldPath.split('/').map(encodeURIComponent).join('/')
  const variants = new Set<string>()
  if (supabaseUrl) {
    const base = supabaseUrl.replace(/\/+$/, '')
    variants.add(`${base}/storage/v1/object/public/uploads/${encoded}`)
    variants.add(`${base}/storage/v1/object/public/uploads/${oldPath}`)
  }
  variants.add(`/storage/v1/object/public/uploads/${encoded}`)
  variants.add(`/storage/v1/object/public/uploads/${oldPath}`)
  variants.add(`uploads/${encoded}`)
  variants.add(`uploads/${oldPath}`)
  variants.add(encoded)
  variants.add(oldPath)
  return [...variants].sort((a, b) => b.length - a.length)
}

/**
 * Thay mọi tham chiếu tới file cũ trong một đoạn nội dung bằng địa chỉ mới.
 * Chỉ thay khi ký tự hai bên không phải ký tự đường dẫn, để
 * `courses/a.webp` không bị thay nhầm trong `x/courses/a.webp.bak`.
 */
export function replaceOldReferences(content: string, oldPath: string, supabaseUrl: string | null, newUrl: string): { content: string; replacements: number } {
  let result = content
  let replacements = 0
  for (const variant of oldReferenceVariants(oldPath, supabaseUrl)) {
    let from = 0
    for (;;) {
      const index = result.indexOf(variant, from)
      if (index < 0) break
      const before = index > 0 ? result[index - 1] : ''
      const after = result[index + variant.length] || ''
      const beforeOk = !before || !/[A-Za-z0-9/_~%.-]/.test(before)
      const afterOk = !after || !/[A-Za-z0-9/_~%.-]/.test(after)
      if (beforeOk && afterOk) {
        result = result.slice(0, index) + newUrl + result.slice(index + variant.length)
        replacements += 1
        from = index + newUrl.length
      } else {
        from = index + variant.length
      }
    }
  }
  return { content: result, replacements }
}

/**
 * Nén ảnh khi chuyển kho: ảnh jpg/png/webp thu về cạnh tối đa 1600px
 * (không phóng to) và đổi sang WebP chất lượng 82, giữ độ trong suốt.
 * GIF (có thể là ảnh động) và loại khác chép nguyên. Bản nén to hơn hoặc
 * bằng bản gốc thì giữ bản gốc. Bản gốc trên Supabase luôn giữ nguyên.
 */
export const MIGRATION_COMPRESS_MAX_EDGE = 1600
export const MIGRATION_COMPRESS_WEBP_QUALITY = 82

const COMPRESSIBLE_EXTENSION = /\.(jpg|jpeg|png|webp)$/i

export function isCompressibleImagePath(path: string): boolean {
  return COMPRESSIBLE_EXTENSION.test(path)
}

/** Khóa đích sau khi nén: đổi đuôi file thành .webp, giữ nguyên phần còn lại. */
export function webpKeyFor(key: string): string {
  return key.replace(/\.[A-Za-z0-9]+$/, '.webp')
}

/** Chỉ dùng bản nén khi thật sự nhỏ hơn bản gốc. */
export function shouldUseCompressed(originalBytes: number, compressedBytes: number): boolean {
  return compressedBytes > 0 && compressedBytes < originalBytes
}

export function contentTypeForImagePath(path: string): string {
  const ext = path.split('.').pop()?.toLowerCase()
  switch (ext) {
    case 'jpg':
    case 'jpeg':
      return 'image/jpeg'
    case 'png':
      return 'image/png'
    case 'webp':
      return 'image/webp'
    case 'gif':
      return 'image/gif'
    default:
      return 'application/octet-stream'
  }
}
