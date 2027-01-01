/**
 * Danh sách từng ảnh trong kiểm kê kho Supabase: lọc/tìm/sắp xếp/phân
 * trang, kiểm tra danh sách ảnh được tick chọn và ngân sách một đợt
 * chuyển. Logic thuần, không đọc env, để test được.
 *
 * Chỉ 4 loại ảnh được chuyển kho chung (courses/avatars/lessons/comments)
 * mới có danh sách từng ảnh và mới tick chọn để chuyển/xóa gốc được.
 * Ảnh chứng từ thanh toán và file hệ thống không bao giờ qua được các
 * hàm kiểm tra ở đây, kể cả khi gửi thẳng đường dẫn lên máy chủ.
 */
import { isMigratableImagePath } from './migration-shared'

/** Trần một lượt xóa gốc, khớp trần quét nơi đang dùng theo đợt. */
export const DELETE_ORIGINALS_MAX = 20
/** Trần đường dẫn gửi trong một yêu cầu chuyển ảnh đã chọn. */
export const MIGRATE_SELECTED_MAX = 20
/** Ngân sách một đợt chuyển: ít ảnh, ít byte, ít thời gian để không chạm giới hạn máy chủ. */
export const MIGRATION_BATCH_MAX_FILES = 3
export const MIGRATION_BATCH_MAX_BYTES = 6 * 1024 * 1024
export const MIGRATION_BATCH_DEADLINE_MS = 12000
/** Số lần tự thử lại một đợt khi mất kết nối (Failed to fetch) trước khi tạm dừng chờ bấm tiếp. */
export const MIGRATION_MAX_RETRIES = 3

export type InventoryFileDetail = {
  path: string
  folder: string
  filename: string
  size: number
  /** Ngày sửa/tạo gần nhất biết được; null khi kho không trả. */
  modifiedAt: string | null
  /** Địa chỉ công khai trên Supabase để xem ảnh thu nhỏ. */
  url: string
  /** true: còn nơi dùng; false: chưa thấy dùng; null: chưa đối chiếu đủ nên chưa chắc. */
  referenced: boolean | null
  /** Tên nguồn dữ liệu còn nhắc đường dẫn cũ, ví dụ Course, Lesson. */
  referenceSources: string[]
  /** Đã có bản trong kho chung theo bản đồ đối chiếu. */
  migrated: boolean
  /** Bản trong kho chung là bản đã nén WebP; null khi chưa chuyển/chưa rõ. */
  compressed: boolean | null
  savedBytes: number
  newUrl: string | null
}

export type FileFilter = 'all' | 'used' | 'unused' | 'migrated' | 'unmigrated'
export type FileSort = 'size' | 'newest' | 'name'

export const FILE_FILTER_LABELS: Record<FileFilter, string> = {
  all: 'Tất cả',
  used: 'Đang dùng',
  unused: 'Chưa thấy dùng',
  migrated: 'Đã chuyển',
  unmigrated: 'Chưa chuyển',
}

/** Lọc + tìm + sắp xếp danh sách từng ảnh của một loại. Không sửa mảng gốc. */
export function filterInventoryFiles(
  files: InventoryFileDetail[],
  options: { folder?: string; query?: string; filter?: FileFilter; sort?: FileSort },
): InventoryFileDetail[] {
  const query = (options.query || '').trim().toLowerCase()
  const filter = options.filter || 'all'
  const result = files.filter(file => {
    if (options.folder && file.folder !== options.folder) return false
    if (query && !file.path.toLowerCase().includes(query)) return false
    switch (filter) {
      case 'used': return file.referenced === true
      case 'unused': return file.referenced === false
      case 'migrated': return file.migrated
      case 'unmigrated': return !file.migrated
      default: return true
    }
  })
  const sort = options.sort || 'size'
  result.sort((a, b) => {
    if (sort === 'newest') {
      const byDate = (b.modifiedAt || '').localeCompare(a.modifiedAt || '')
      if (byDate) return byDate
    } else if (sort === 'name') {
      const byName = a.filename.localeCompare(b.filename, 'vi')
      if (byName) return byName
    } else if (b.size !== a.size) {
      return b.size - a.size
    }
    return a.path.localeCompare(b.path)
  })
  return result
}

export type FilePage = {
  items: InventoryFileDetail[]
  page: number
  pageCount: number
  total: number
}

/** Cắt một trang có giới hạn; trang vượt khoảng tự kéo về trang gần nhất. */
export function paginateInventoryFiles(
  files: InventoryFileDetail[],
  page: number,
  pageSize: number,
): FilePage {
  const size = Math.max(1, Math.min(100, Math.floor(pageSize) || 24))
  const pageCount = Math.max(1, Math.ceil(files.length / size))
  const current = Math.max(1, Math.min(pageCount, Math.floor(page) || 1))
  return {
    items: files.slice((current - 1) * size, current * size),
    page: current,
    pageCount,
    total: files.length,
  }
}

export type SelectedPaths = {
  /** Đường dẫn hợp lệ, đã bỏ trùng, giữ thứ tự gửi lên. */
  paths: string[]
  /** Giá trị bị loại vì không thuộc loại ảnh được phép. */
  invalid: string[]
  /** True khi danh sách hợp lệ vượt trần một lượt. */
  tooMany: boolean
}

/**
 * Kiểm tra danh sách ảnh tick chọn gửi từ trình duyệt. Chỉ ảnh thuộc 4
 * loại được chuyển kho chung mới qua; payments/system/loại chờ quyết,
 * đường dẫn lách thư mục và đuôi file lạ đều bị loại và báo lại.
 */
export function sanitizeSelectedPaths(input: unknown, max: number): SelectedPaths {
  const raw = Array.isArray(input) ? input : []
  const paths: string[] = []
  const invalid: string[] = []
  for (const value of raw) {
    const text = typeof value === 'string' ? value.trim() : ''
    if (!text || !isMigratableImagePath(text)) {
      const shown = text || String(value ?? '')
      if (shown && !invalid.includes(shown)) invalid.push(shown)
      continue
    }
    if (!paths.includes(text)) paths.push(text)
  }
  return { paths: paths.slice(0, max), invalid, tooMany: paths.length > max }
}

export type DeleteOriginalDecision =
  | { action: 'delete' }
  | { action: 'blocked-used' }
  | { action: 'blocked-unchecked' }

/**
 * Quyết định xóa bản gốc trên Supabase sau khi quét nơi đang dùng:
 * còn nơi dùng địa chỉ cũ thì chặn; quét chưa đủ thì chặn, không xóa mù;
 * quét đủ và không nơi nào dùng mới cho xóa.
 */
export function decideDeleteOriginal(usage: {
  references: unknown[]
  unchecked: string[]
}): DeleteOriginalDecision {
  if (usage.references.length > 0) return { action: 'blocked-used' }
  if (usage.unchecked.length > 0) return { action: 'blocked-unchecked' }
  return { action: 'delete' }
}

/**
 * Có nên bắt đầu xử lý thêm một ảnh trong đợt chuyển này không. Ảnh đầu
 * tiên của đợt luôn được xử lý (dù to) để đợt nào cũng tiến lên; từ ảnh
 * thứ hai trở đi phải còn trong ngân sách số ảnh, dung lượng và thời gian.
 */
export function shouldStartNextMigrationFile(state: {
  attempted: number
  attemptedBytes: number
  nextSize: number
  elapsedMs: number
}): boolean {
  if (state.attempted <= 0) return true
  if (state.attempted >= MIGRATION_BATCH_MAX_FILES) return false
  if (state.elapsedMs >= MIGRATION_BATCH_DEADLINE_MS) return false
  if (state.attemptedBytes + Math.max(0, state.nextSize) > MIGRATION_BATCH_MAX_BYTES) return false
  return true
}

/** Thời gian chờ trước lần tự thử lại thứ n (1-based); null khi đã hết lượt thử lại. */
export function migrationRetryDelayMs(retry: number): number | null {
  const delays = [2000, 5000, 10000]
  if (retry < 1 || retry > MIGRATION_MAX_RETRIES) return null
  return delays[retry - 1]
}
