import 'server-only'
import { createHash } from 'node:crypto'
import sharp from 'sharp'
import { Prisma } from '@prisma/client'
import prisma from '@/lib/prisma'
import { mediaStorage } from '@/lib/admin-media'
import { publicMediaConfig } from '@/lib/public-media/server'
import { publicMediaUrl } from '@/lib/public-media/shared'
import { deleteB2Object, putB2Object, signB2Request, type B2Config } from '@/lib/assignment-images/b2'
import {
  collisionKeyFor,
  contentTypeForImagePath,
  destinationKeyFor,
  isCompressibleImagePath,
  isMigratableImagePath,
  MIGRATION_COMPRESS_MAX_EDGE,
  MIGRATION_COMPRESS_WEBP_QUALITY,
  replaceOldReferences,
  sanitizeMigrationFolders,
  shouldUseCompressed,
  webpKeyFor,
  type MigratableFolder,
} from './migration-shared'

/**
 * Chuyển ảnh cũ Supabase -> kho Backblaze chung, theo đợt nhỏ để không chạm
 * giới hạn thời gian của Vercel. Giao diện gọi lặp lại với con trỏ vị trí;
 * chạy lại từ đầu cũng an toàn vì file đã chuyển có bản đồ đối chiếu trong
 * SystemConfig (`media-migration:<băm đường dẫn cũ>`) và bị bỏ qua, chỉ còn
 * rà lại tham chiếu trong dữ liệu cho chắc.
 *
 * Không bao giờ xóa bản gốc trên Supabase trong tính năng này: quay lui là
 * thay địa chỉ mới về địa chỉ cũ theo bản đồ đối chiếu.
 */

const MAX_FILES_PER_BATCH = 8
const BATCH_DEADLINE_MS = 25000
const MAX_LISTED_FILES = 30000
const MAX_DEPTH = 8
const PLACEHOLDER = '.emptyFolderPlaceholder'
const MAPPING_PREFIX = 'media-migration:'

export type MigrationFailure = { path: string; error: string }
export type MigrationBatchResult = {
  bucket: string
  migrated: number
  skipped: number
  failed: number
  failures: MigrationFailure[]
  /** Tổng số byte tiết kiệm được nhờ nén trong đợt này. */
  savedBytes: number
  /** File nén không được nên chép nguyên bản gốc (vẫn chuyển thành công). */
  compressionNotes: MigrationFailure[]
  perCategory: Record<string, { migrated: number; skipped: number; failed: number; savedBytes: number }>
  /** Đường dẫn cuối đã xử lý trong đợt; gửi lại ở đợt sau. Null khi hết. */
  nextCursor: string | null
  /** Số file còn lại sau con trỏ trong các loại đã chọn. */
  remaining: number
  done: boolean
}

export class MigrationConfigError extends Error {}

function mappingKey(oldPath: string): string {
  return MAPPING_PREFIX + createHash('sha256').update(oldPath).digest('hex')
}
function shortHash(oldPath: string): string {
  return createHash('sha256').update(oldPath).digest('hex').slice(0, 8)
}

type ListedFile = { path: string; size: number }

async function listCategoryFiles(folders: MigratableFolder[]): Promise<ListedFile[]> {
  const storage = mediaStorage()
  const files: ListedFile[] = []
  const queue = [...folders] as string[]
  const seen = new Set(queue)
  while (queue.length && files.length < MAX_LISTED_FILES) {
    const folder = queue.shift() as string
    for (let offset = 0; ; offset += 1000) {
      const { data, error } = await storage.list(folder, {
        limit: 1000, offset, sortBy: { column: 'name', order: 'asc' },
      })
      if (error) throw error
      const entries = (data || []) as { id: string | null; name: string; metadata?: { size?: number } | null }[]
      for (const entry of entries) {
        const path = `${folder}/${entry.name}`
        if (!entry.id) {
          if (path.split('/').length <= MAX_DEPTH && !seen.has(path)) {
            seen.add(path)
            queue.push(path)
          }
          continue
        }
        if (entry.name === PLACEHOLDER) continue
        files.push({ path, size: Number(entry.metadata?.size || 0) })
        if (files.length >= MAX_LISTED_FILES) break
      }
      if (entries.length < 1000) break
    }
  }
  return files.sort((a, b) => a.path.localeCompare(b.path))
}

async function headB2Object(config: B2Config, key: string): Promise<{ size: number } | null> {
  const signed = signB2Request({
    config, method: 'HEAD', key,
    payloadHash: createHash('sha256').update('').digest('hex'),
  })
  const response = await fetch(signed.url, { method: 'HEAD', headers: signed.headers })
  if (response.status === 404) return null
  if (!response.ok) throw new Error(`Không kiểm tra được kho chung (mã ${response.status}).`)
  return { size: Number(response.headers.get('content-length') || 0) }
}

// Nguồn dữ liệu được rà tham chiếu. Payment cố ý không có mặt: chứng từ
// thanh toán riêng tư không liên quan đợt chuyển này. User chỉ cột ảnh đại
// diện; SystemConfig chỉ cột giá trị và bỏ qua metadata thư viện media cùng
// chính bản đồ đối chiếu chuyển kho.
const REFERENCE_TABLES: { table: string; idColumn: string; columns: string[] | null }[] = [
  { table: 'Course', idColumn: 'id', columns: null },
  { table: 'Lesson', idColumn: 'id', columns: null },
  { table: 'Post', idColumn: 'id', columns: null },
  { table: 'SiteProfile', idColumn: 'id', columns: null },
  { table: 'LandingPage', idColumn: 'id', columns: null },
  { table: 'course_pages', idColumn: 'id', columns: null },
  { table: 'course_sections', idColumn: 'id', columns: null },
  { table: 'course_page_versions', idColumn: 'id', columns: null },
  { table: 'course_page_templates', idColumn: 'id', columns: null },
  { table: 'LessonComment', idColumn: 'id', columns: null },
  { table: 'SystemConfig', idColumn: 'key', columns: ['value'] },
  { table: 'User', idColumn: 'id', columns: ['image'] },
]
const OPTIONAL_TABLES = new Set(['course_pages', 'course_sections', 'course_page_versions', 'course_page_templates'])
const SAFE_IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_]*$/

type TextColumn = { table: string; idColumn: string; column: string; isJson: boolean }
let columnCache: { at: number; columns: TextColumn[] } | null = null

async function referenceColumns(): Promise<TextColumn[]> {
  if (columnCache && Date.now() - columnCache.at < 5 * 60 * 1000) return columnCache.columns
  const columns: TextColumn[] = []
  for (const source of REFERENCE_TABLES) {
    try {
      const rows = await prisma.$queryRaw<{ column_name: string; data_type: string }[]>(Prisma.sql`
        SELECT column_name, data_type FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = ${source.table}
          AND data_type IN ('text', 'character varying', 'json', 'jsonb')`)
      for (const row of rows) {
        if (!SAFE_IDENTIFIER.test(row.column_name)) continue
        if (row.column_name === source.idColumn) continue
        if (source.columns && !source.columns.includes(row.column_name)) continue
        columns.push({
          table: source.table, idColumn: source.idColumn, column: row.column_name,
          isJson: row.data_type === 'json' || row.data_type === 'jsonb',
        })
      }
    } catch (error) {
      if (!OPTIONAL_TABLES.has(source.table)) throw error
    }
  }
  columnCache = { at: Date.now(), columns }
  return columns
}

function likePattern(value: string): string {
  return `%${value.replace(/[\\%_]/g, ch => `\\${ch}`)}%`
}

/** Thay địa chỉ cũ bằng địa chỉ mới trong mọi nguồn đã biết. Trả số chỗ đã thay. */
async function updateReferences(oldPath: string, newUrl: string, extraOldUrl?: string): Promise<number> {
  const supabaseUrl = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || null
  const columns = await referenceColumns()
  let replacements = 0
  for (const { table, idColumn, column, isJson } of columns) {
    const tableRef = Prisma.raw(`public."${table}"`)
    const columnRef = Prisma.raw(`"${column}"`)
    const idRef = Prisma.raw(`"${idColumn}"`)
    const guard = table === 'SystemConfig'
      ? Prisma.sql`AND "key" NOT LIKE 'admin-media:%' AND "key" NOT LIKE ${MAPPING_PREFIX + '%'}`
      : Prisma.empty
    let rows: { id: string; content: string }[]
    try {
      rows = await prisma.$queryRaw<{ id: string; content: string }[]>(Prisma.sql`
        SELECT ${idRef}::text AS id, ${columnRef}::text AS content FROM ${tableRef}
        WHERE (${columnRef}::text LIKE ${likePattern(oldPath)} ESCAPE '\\'
          ${extraOldUrl ? Prisma.sql`OR ${columnRef}::text LIKE ${likePattern(extraOldUrl)} ESCAPE '\\'` : Prisma.empty}) ${guard}
        LIMIT 500`)
    } catch (error) {
      if (OPTIONAL_TABLES.has(table)) continue
      throw error
    }
    for (const row of rows) {
      if (!row.content) continue
      const replaced = replaceOldReferences(row.content, oldPath, supabaseUrl, newUrl)
      // Nén lại file đã chuyển: tham chiếu đang trỏ địa chỉ kho chung cũ,
      // thay thẳng địa chỉ đó bằng địa chỉ bản nén.
      let content = replaced.content
      let count = replaced.replacements
      if (extraOldUrl && extraOldUrl !== newUrl && content.includes(extraOldUrl)) {
        count += content.split(extraOldUrl).length - 1
        content = content.split(extraOldUrl).join(newUrl)
      }
      if (!count || content === row.content) continue
      if (isJson) {
        await prisma.$executeRaw(Prisma.sql`
          UPDATE ${tableRef} SET ${columnRef} = ${content}::jsonb WHERE ${idRef}::text = ${row.id}`)
      } else {
        await prisma.$executeRaw(Prisma.sql`
          UPDATE ${tableRef} SET ${columnRef} = ${content} WHERE ${idRef}::text = ${row.id}`)
      }
      replacements += count
    }
  }
  return replacements
}

type PreparedFile = {
  buffer: Buffer
  /** true khi bản đưa lên kho chung là bản đã nén WebP. */
  compressed: boolean
  savedBytes: number
  /** Ghi chú khi nén không được nên chép nguyên bản gốc. */
  note?: string
}

/**
 * Nén ảnh jpg/png/webp trước khi đưa sang kho chung: cạnh tối đa 1600px,
 * không phóng to, WebP chất lượng 82, giữ độ trong suốt, xoay đúng chiều
 * theo thông tin trong ảnh. GIF và loại khác chép nguyên. Nén lỗi hoặc bản
 * nén không nhỏ hơn bản gốc thì giữ nguyên bản gốc, không làm hỏng cả đợt.
 */
async function prepareForMigration(oldPath: string, original: Buffer): Promise<PreparedFile> {
  if (!isCompressibleImagePath(oldPath)) {
    return { buffer: original, compressed: false, savedBytes: 0 }
  }
  try {
    const compressed = await sharp(original)
      .rotate()
      .resize({
        width: MIGRATION_COMPRESS_MAX_EDGE,
        height: MIGRATION_COMPRESS_MAX_EDGE,
        fit: 'inside',
        withoutEnlargement: true,
      })
      .webp({ quality: MIGRATION_COMPRESS_WEBP_QUALITY })
      .toBuffer()
    if (!shouldUseCompressed(original.length, compressed.length)) {
      return { buffer: original, compressed: false, savedBytes: 0 }
    }
    return {
      buffer: compressed,
      compressed: true,
      savedBytes: original.length - compressed.length,
    }
  } catch {
    return {
      buffer: original,
      compressed: false,
      savedBytes: 0,
      note: 'Không nén được ảnh này nên đã chép nguyên bản gốc sang kho chung.',
    }
  }
}

type MigrateOneResult = {
  status: 'migrated' | 'skipped'
  savedBytes: number
  note?: string
}

/** Đưa file lên kho chung tại khóa đích, né trùng tên, kiểm tra lại dung lượng. */
async function uploadVerified(
  config: B2Config, destKey: string, alternateKey: string | null,
  buffer: Buffer, contentType: string,
): Promise<string> {
  let key = destKey
  const occupied = await headB2Object(config, key)
  if (occupied && occupied.size !== buffer.length) {
    if (!alternateKey || alternateKey === key) {
      throw new Error('Tên file đích đã bị file khác chiếm trong kho chung.')
    }
    key = alternateKey
    const alternateOccupied = await headB2Object(config, key)
    if (alternateOccupied && alternateOccupied.size !== buffer.length) {
      throw new Error('Tên file đích dự phòng cũng đã bị file khác chiếm trong kho chung.')
    }
    if (alternateOccupied) return key
  }
  if (!occupied || occupied.size !== buffer.length) {
    await putB2Object({ config, key, body: buffer, contentType })
    const verified = await headB2Object(config, key)
    if (!verified || verified.size !== buffer.length) {
      throw new Error('Tải lên kho chung xong nhưng kiểm tra lại chưa khớp dung lượng.')
    }
  }
  return key
}

type MappingValue = {
  oldPath?: string
  newKey?: string
  newUrl?: string
  bucket?: string
  category?: string
  size?: number
  originalSize?: number
  compressed?: boolean
  compressionChecked?: boolean
  savedBytes?: number
  migratedAt?: string
}

/**
 * Nén lại file đã chuyển trước khi có tính năng nén (bản đồ đối chiếu chưa
 * có dấu đã kiểm tra nén). Lấy bản gốc trên Supabase, nén, đưa bản nén lên
 * kho chung, đổi tham chiếu từ địa chỉ kho chung cũ sang bản nén, cập nhật
 * bản đồ, rồi xóa bản chưa nén thừa trong kho chung. Bản gốc Supabase giữ
 * nguyên. Nén không nhỏ hơn hoặc nén lỗi thì đánh dấu đã kiểm tra để lần
 * chạy sau bỏ qua, không lặp vô hạn.
 */
async function recompressMigratedFile(
  oldPath: string, mapped: MappingValue, config: B2Config,
): Promise<MigrateOneResult> {
  const { data, error } = await mediaStorage().download(oldPath)
  if (error || !data) throw new Error('Không tải được file gốc từ Supabase để nén lại.')
  const original = Buffer.from(await data.arrayBuffer())
  const prepared = await prepareForMigration(oldPath, original)
  const checkedAt = new Date().toISOString()
  if (!prepared.compressed) {
    await prisma.systemConfig.update({
      where: { key: mappingKey(oldPath) },
      data: {
        value: {
          ...mapped, originalSize: original.length,
          compressed: false, compressionChecked: true, savedBytes: 0,
          recompressedAt: checkedAt,
        },
      },
    })
    await updateReferences(oldPath, mapped.newUrl as string)
    return { status: 'skipped', savedBytes: 0, note: prepared.note }
  }
  const hash = shortHash(oldPath)
  const baseKey = destinationKeyFor(oldPath, hash)
  if (!baseKey) throw new Error('Loại file không thuộc diện chuyển kho chung.')
  const alternateBase = collisionKeyFor(oldPath, hash)
  const destKey = await uploadVerified(
    config, webpKeyFor(baseKey),
    alternateBase ? webpKeyFor(alternateBase) : null,
    prepared.buffer, 'image/webp',
  )
  const newUrl = publicMediaUrl(destKey)
  const oldKey = mapped.newKey
  const oldUrl = mapped.newUrl as string
  await prisma.systemConfig.update({
    where: { key: mappingKey(oldPath) },
    data: {
      value: {
        ...mapped, newKey: destKey, newUrl, bucket: config.bucket,
        size: prepared.buffer.length, originalSize: original.length,
        compressed: true, compressionChecked: true,
        savedBytes: prepared.savedBytes, recompressedAt: checkedAt,
      },
    },
  })
  await updateReferences(oldPath, newUrl, oldUrl)
  // Xóa bản chưa nén thừa trong kho chung; lỗi xóa không chặn kết quả,
  // bản gốc trên Supabase không bao giờ bị đụng tới.
  if (oldKey && oldKey !== destKey) {
    await deleteB2Object({ config, key: oldKey }).catch(() => undefined)
  }
  return { status: 'migrated', savedBytes: prepared.savedBytes }
}

async function migrateOneFile(file: ListedFile, config: B2Config): Promise<MigrateOneResult> {
  const oldPath = file.path
  const existing = await prisma.systemConfig.findUnique({ where: { key: mappingKey(oldPath) } })
  const mapped = existing?.value as MappingValue | null
  if (mapped?.newUrl) {
    // Đã chuyển trước khi có nén và chưa kiểm tra nén: nén lại ngay trong
    // lượt chạy này. Đã kiểm tra rồi thì chỉ rà lại tham chiếu.
    if (isCompressibleImagePath(oldPath) && !mapped.compressionChecked) {
      return recompressMigratedFile(oldPath, mapped, config)
    }
    await updateReferences(oldPath, mapped.newUrl)
    return { status: 'skipped', savedBytes: 0 }
  }

  const hash = shortHash(oldPath)
  const baseKey = destinationKeyFor(oldPath, hash)
  if (!baseKey) throw new Error('Loại file không thuộc diện chuyển kho chung.')

  const { data, error } = await mediaStorage().download(oldPath)
  if (error || !data) throw new Error('Không tải được file gốc từ Supabase.')
  const original = Buffer.from(await data.arrayBuffer())
  const prepared = await prepareForMigration(oldPath, original)
  const buffer = prepared.buffer
  // Bản nén đổi đuôi .webp; bản chép nguyên giữ khóa đích như trước.
  const initialKey = prepared.compressed ? webpKeyFor(baseKey) : baseKey
  const contentType = prepared.compressed ? 'image/webp' : contentTypeForImagePath(oldPath)

  const alternateBase = collisionKeyFor(oldPath, hash)
  const destKey = await uploadVerified(
    config, initialKey,
    alternateBase ? (prepared.compressed ? webpKeyFor(alternateBase) : alternateBase) : null,
    buffer, contentType,
  )

  const newUrl = publicMediaUrl(destKey)
  // Ghi bản đồ đối chiếu trước khi đổi tham chiếu: dừng giữa chừng ở đâu
  // cũng chạy tiếp được và quay lui được.
  const mappingValue = {
    oldPath, newKey: destKey, newUrl, bucket: config.bucket,
    category: oldPath.split('/')[0], size: buffer.length,
    originalSize: original.length, compressed: prepared.compressed, compressionChecked: true,
    savedBytes: prepared.savedBytes,
    migratedAt: new Date().toISOString(),
  }
  await prisma.systemConfig.upsert({
    where: { key: mappingKey(oldPath) },
    create: { key: mappingKey(oldPath), value: mappingValue },
    update: { value: mappingValue },
  })
  await updateReferences(oldPath, newUrl)
  return { status: 'migrated', savedBytes: prepared.savedBytes, note: prepared.note }
}

export async function migrateMediaBatch(input: { folders: unknown; cursor?: unknown }): Promise<MigrationBatchResult> {
  const folders = sanitizeMigrationFolders(input.folders)
  if (!folders.length) {
    throw new MigrationConfigError('Chưa chọn loại ảnh nào được phép chuyển. Ảnh chứng từ thanh toán và file hệ thống không chuyển.')
  }
  const config = publicMediaConfig()
  if (!config) {
    throw new MigrationConfigError('Kho ảnh chung chưa được nối (thiếu cấu hình B2_PUBLIC_* trên Vercel) nên chưa chuyển được.')
  }
  const cursor = typeof input.cursor === 'string' && input.cursor ? input.cursor : null
  const files = await listCategoryFiles(folders)
  const pending = cursor ? files.filter(file => file.path > cursor) : files

  const result: MigrationBatchResult = {
    bucket: config.bucket, migrated: 0, skipped: 0, failed: 0, failures: [],
    savedBytes: 0, compressionNotes: [],
    perCategory: {}, nextCursor: null, remaining: pending.length, done: false,
  }
  const bump = (path: string, field: 'migrated' | 'skipped' | 'failed', savedBytes = 0) => {
    const folder = path.split('/')[0]
    result.perCategory[folder] = result.perCategory[folder]
      || { migrated: 0, skipped: 0, failed: 0, savedBytes: 0 }
    result.perCategory[folder][field] += 1
    result.perCategory[folder].savedBytes += savedBytes
    result[field] += 1
    result.savedBytes += savedBytes
  }

  const deadline = Date.now() + BATCH_DEADLINE_MS
  let attempted = 0
  let index = 0
  for (; index < pending.length; index++) {
    const file = pending[index]
    if (!isMigratableImagePath(file.path)) {
      bump(file.path, 'skipped')
      result.nextCursor = file.path
      continue
    }
    if (attempted >= MAX_FILES_PER_BATCH || Date.now() >= deadline) break
    attempted += 1
    try {
      const one = await migrateOneFile(file, config)
      bump(file.path, one.status, one.savedBytes)
      if (one.note) result.compressionNotes.push({ path: file.path, error: one.note })
    } catch (error) {
      bump(file.path, 'failed')
      result.failures.push({
        path: file.path,
        error: error instanceof Error ? error.message : 'Không chuyển được file này.',
      })
    }
    result.nextCursor = file.path
  }
  result.remaining = pending.length - index
  result.done = result.remaining === 0
  if (result.done) result.nextCursor = null
  return result
}
