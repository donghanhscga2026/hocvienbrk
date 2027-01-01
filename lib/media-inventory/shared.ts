/**
 * Kiểm kê ảnh trong kho Supabase Storage `uploads` theo loại (thư mục cấp
 * một). Logic thuần, không đọc env, để test được.
 *
 * Chỉ đọc để Hương quyết định loại nào chuyển sang kho Backblaze chung:
 * - candidate: ảnh người dùng/công khai, ứng viên chuyển kho chung.
 * - review: chưa chốt, chờ Hương quyết.
 * - private: riêng tư, không chuyển.
 * - system: ảnh/file hệ thống, giữ Supabase.
 */

export type InventoryKind = 'candidate' | 'review' | 'private' | 'system'

export type InventoryCategory = {
  folder: string
  label: string
  kind: InventoryKind
  note: string
}

export const INVENTORY_KIND_LABELS: Record<InventoryKind, string> = {
  candidate: 'Ứng viên chuyển kho chung',
  review: 'Chờ Hương quyết',
  private: 'Riêng tư, không chuyển',
  system: 'Hệ thống, giữ Supabase',
}

const CATEGORIES: Record<string, Omit<InventoryCategory, 'folder'>> = {
  courses: { label: 'Ảnh bìa khóa học', kind: 'candidate', note: 'Ảnh mới đã vào kho chung khi đã cấu hình Backblaze.' },
  avatars: { label: 'Ảnh đại diện', kind: 'candidate', note: 'Ảnh mới đã vào kho chung khi đã cấu hình Backblaze.' },
  lessons: { label: 'Ảnh bài giảng', kind: 'candidate', note: 'Ảnh mới đã vào kho chung khi đã cấu hình Backblaze.' },
  comments: { label: 'Ảnh bình luận', kind: 'candidate', note: 'Ảnh mới đã vào kho chung khi đã cấu hình Backblaze.' },
  posts: { label: 'Ảnh bài viết', kind: 'review', note: 'Ảnh nội dung công khai, chưa nằm trong kho chung.' },
  'course-templates': { label: 'Ảnh mẫu khóa học', kind: 'review', note: 'Ảnh trong mẫu khóa học nhập từ nguồn ngoài.' },
  media: { label: 'File thư viện media', kind: 'review', note: 'Ảnh/file quản trị tự tải lên thư viện media.' },
  payments: { label: 'Ảnh chứng từ thanh toán', kind: 'private', note: 'Riêng tư tài chính, giữ kho hiện tại, không chuyển.' },
  'course-template-sources': { label: 'Nguồn mẫu khóa học', kind: 'system', note: 'File nguồn HTML/ZIP của mẫu khóa học.' },
  backups: { label: 'File sao lưu hệ thống', kind: 'system', note: 'Bản sao lưu do hệ thống tạo.' },
  site: { label: 'Ảnh hệ thống / giao diện', kind: 'system', note: 'Ảnh giao diện và cấu hình website.' },
  other: { label: 'Ảnh hệ thống / giao diện', kind: 'system', note: 'Ảnh giao diện và cấu hình website.' },
}

export const ROOT_FOLDER = '(gốc kho)'

/** Thư mục cấp một của một đường dẫn trong kho, hoặc gốc kho nếu file nằm ngoài thư mục. */
export function topFolder(path: string): string {
  const clean = path.replace(/^\/+/, '')
  const slash = clean.indexOf('/')
  return slash > 0 ? clean.slice(0, slash) : ROOT_FOLDER
}

export function categoryForFolder(folder: string): InventoryCategory {
  const known = CATEGORIES[folder]
  if (known) return { folder, ...known }
  if (folder === ROOT_FOLDER) {
    return { folder, label: 'File ở gốc kho', kind: 'system', note: 'File không nằm trong thư mục loại nào, giữ Supabase.' }
  }
  return { folder, label: 'Thư mục khác chưa phân loại', kind: 'system', note: 'Chưa rõ nguồn gốc, giữ Supabase cho tới khi xác định được.' }
}

export function categoryForPath(path: string): InventoryCategory {
  return categoryForFolder(topFolder(path))
}

export type InventoryFile = { path: string; size: number; createdAt?: string | null; updatedAt?: string | null }

export type InventoryRow = InventoryCategory & {
  fileCount: number
  totalSize: number
  oldest: string | null
  newest: string | null
  samples: string[]
  /** Số file tìm thấy tham chiếu trong dữ liệu; null khi chưa kiểm tra được. */
  referencedCount: number | null
  /** Số file chưa thấy tham chiếu trong các nguồn đã kiểm tra. */
  orphanCount: number | null
  referencedSize: number | null
  orphanSize: number | null
  /** Số file còn trên Supabase đã có bản trong kho chung (theo bản đồ đối chiếu). */
  migratedCount: number
  /** Số file thuộc loại chuyển được nhưng chưa chuyển. */
  unmigratedCount: number
}

const MAX_SAMPLES = 5

/**
 * Gom file theo thư mục cấp một. `referencedPaths` là tập đường dẫn tìm thấy
 * trong dữ liệu; truyền null khi không kiểm tra được tham chiếu.
 */
export function aggregateInventory(files: InventoryFile[], referencedPaths: ReadonlySet<string> | null, migratedPaths: ReadonlySet<string> = new Set()): InventoryRow[] {
  const rows = new Map<string, InventoryRow>()
  for (const file of files) {
    const category = categoryForPath(file.path)
    let row = rows.get(category.folder)
    if (!row) {
      row = {
        ...category, fileCount: 0, totalSize: 0, oldest: null, newest: null, samples: [],
        referencedCount: referencedPaths ? 0 : null, orphanCount: referencedPaths ? 0 : null,
        referencedSize: referencedPaths ? 0 : null, orphanSize: referencedPaths ? 0 : null,
        migratedCount: 0, unmigratedCount: 0,
      }
      rows.set(category.folder, row)
    }
    const size = Number.isFinite(file.size) && file.size > 0 ? file.size : 0
    row.fileCount += 1
    row.totalSize += size
    if (row.samples.length < MAX_SAMPLES) row.samples.push(file.path)
    const created = file.createdAt && Number.isFinite(Date.parse(file.createdAt)) ? new Date(file.createdAt).toISOString() : null
    if (created) {
      if (!row.oldest || created < row.oldest) row.oldest = created
      if (!row.newest || created > row.newest) row.newest = created
    }
    if (migratedPaths.has(file.path)) row.migratedCount += 1
    else if (category.kind === 'candidate') row.unmigratedCount += 1
    if (referencedPaths) {
      if (referencedPaths.has(file.path)) {
        row.referencedCount = (row.referencedCount || 0) + 1
        row.referencedSize = (row.referencedSize || 0) + size
      } else {
        row.orphanCount = (row.orphanCount || 0) + 1
        row.orphanSize = (row.orphanSize || 0) + size
      }
    }
  }
  return [...rows.values()].sort((a, b) => b.totalSize - a.totalSize || b.fileCount - a.fileCount || a.folder.localeCompare(b.folder))
}

/**
 * Chuẩn hóa một đường dẫn tham chiếu trích từ dữ liệu (có thể đã mã hóa URL,
 * kèm dấu câu cuối câu) về đường dẫn trong kho; null nếu không hợp lệ.
 */
export function normalizeReference(raw: string): string | null {
  let value = raw.trim().replace(/[.,;:)\]}'"]+$/, '')
  if (!value || value.endsWith('/')) return null
  try { value = decodeURIComponent(value) } catch { /* giữ nguyên nếu mã hóa hỏng */ }
  value = value.replace(/^\/+/, '')
  if (!value || value.includes('\\') || /[\x00-\x1f]/.test(value)) return null
  if (value.split('/').some(part => !part || part === '.' || part === '..')) return null
  return value
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B'
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  const index = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)))
  const value = bytes / 1024 ** index
  return `${value >= 100 || index === 0 ? Math.round(value) : value.toFixed(1).replace('.', ',')} ${units[index]}`
}
