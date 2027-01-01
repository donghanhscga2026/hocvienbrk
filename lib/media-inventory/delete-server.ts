import 'server-only'
import { createHash } from 'node:crypto'
import prisma from '@/lib/prisma'
import { mediaKey, mediaStorage, mediaUsageBatch, type MediaReference } from '@/lib/admin-media'
import { trashKey } from '@/lib/media-trash'
import {
  DELETE_ORIGINALS_MAX,
  decideDeleteOriginal,
  sanitizeSelectedPaths,
} from './files-shared'
import { invalidateMediaInventoryCache } from './server'
import { invalidateMigrationListCache } from './migration-server'

/**
 * Xóa bản gốc trên Supabase của các ảnh đã tick chọn trong kiểm kê.
 * Chỉ 4 loại ảnh chuyển được (courses/avatars/lessons/comments) mới xóa
 * qua đây; ảnh chứng từ thanh toán, file hệ thống và loại chờ quyết bị
 * loại ngay ở bước kiểm tra đường dẫn. Trước khi xóa, từng ảnh được quét
 * nơi đang dùng địa chỉ cũ: còn nơi dùng hoặc quét chưa đủ thì chặn và
 * báo dùng ở đâu, không xóa mù. Xóa là mất hẳn bản gốc.
 *
 * Ảnh đã chuyển sang kho chung mà xóa bản gốc: bản đồ đối chiếu được giữ
 * lại và đánh dấu originalDeletedAt để biết quay lui về địa chỉ cũ không
 * còn được nữa; bản trong kho chung không bị đụng tới.
 */

const MAPPING_PREFIX = 'media-migration:'

function mappingKey(oldPath: string): string {
  return MAPPING_PREFIX + createHash('sha256').update(oldPath).digest('hex')
}

export type DeleteOriginalResult = {
  path: string
  status: 'deleted' | 'blocked-used' | 'blocked-unchecked' | 'invalid' | 'error'
  message: string
  references?: MediaReference[]
  /** Ảnh đã có bản trong kho chung trước khi xóa bản gốc. */
  migrated?: boolean
}

export class DeleteOriginalsError extends Error {}

export async function deleteSelectedOriginals(input: {
  paths: unknown
  actorId: string
}): Promise<{ results: DeleteOriginalResult[]; deleted: number }> {
  const selected = sanitizeSelectedPaths(input.paths, DELETE_ORIGINALS_MAX)
  if (selected.tooMany) {
    throw new DeleteOriginalsError(`Một lượt xóa tối đa ${DELETE_ORIGINALS_MAX} ảnh, chọn ít lại rồi xóa tiếp.`)
  }
  if (!selected.paths.length && !selected.invalid.length) {
    throw new DeleteOriginalsError('Chưa chọn ảnh nào để xóa.')
  }

  const results: DeleteOriginalResult[] = selected.invalid.map(path => ({
    path,
    status: 'invalid',
    message: 'File này không xóa qua kiểm kê (chỉ xóa ảnh bìa khóa học, ảnh đại diện, ảnh bài giảng, ảnh bình luận).',
  }))
  if (!selected.paths.length) return { results, deleted: 0 }

  const storage = mediaStorage()
  const usages = await mediaUsageBatch(
    selected.paths.map(path => ({ path, url: storage.getPublicUrl(path).data.publicUrl })),
  )

  const eligible: string[] = []
  for (const usage of usages) {
    const decision = decideDeleteOriginal(usage)
    if (decision.action === 'blocked-used') {
      results.push({
        path: usage.path,
        status: 'blocked-used',
        message: 'Ảnh còn nơi đang dùng địa chỉ cũ nên không xóa.',
        references: usage.references,
      })
    } else if (decision.action === 'blocked-unchecked') {
      results.push({
        path: usage.path,
        status: 'blocked-unchecked',
        message: 'Chưa kiểm tra đủ nơi đang dùng ảnh nên chưa xóa, thử lại sau.',
      })
    } else {
      eligible.push(usage.path)
    }
  }

  if (eligible.length) {
    const { data, error } = await storage.remove(eligible)
    if (error) throw error
    const removed = new Set((data || []).map(item => item.name))
    const deletedAt = new Date().toISOString()
    for (const path of eligible) {
      if (!removed.has(path)) {
        results.push({
          path,
          status: 'error',
          message: 'Kho chưa xác nhận đã xóa ảnh này, quét lại để kiểm tra.',
        })
        continue
      }
      // Giữ bản đồ đối chiếu làm dấu vết: đánh dấu bản gốc đã xóa để
      // không còn hứa quay lui về địa chỉ cũ được nữa.
      let migrated = false
      try {
        const existing = await prisma.systemConfig.findUnique({ where: { key: mappingKey(path) } })
        const mapped = existing?.value as Record<string, unknown> | null
        if (existing && mapped && typeof mapped.newUrl === 'string') {
          migrated = true
          await prisma.systemConfig.update({
            where: { key: mappingKey(path) },
            data: {
              value: {
                ...mapped,
                originalDeletedAt: deletedAt,
                originalDeletedBy: input.actorId,
              },
            },
          })
        }
        // Dọn metadata/thùng rác của thư viện media trỏ tới file đã mất.
        await prisma.systemConfig.deleteMany({
          where: { key: { in: [mediaKey(path), trashKey(path)] } },
        })
      } catch (cleanupError) {
        console.error('[Media inventory delete cleanup]', path,
          cleanupError instanceof Error ? cleanupError.message : 'Unknown error')
      }
      results.push({
        path,
        status: 'deleted',
        migrated,
        message: migrated
          ? 'Đã xóa bản gốc trên Supabase. Bản trong kho chung vẫn dùng bình thường; quay lui về địa chỉ cũ không còn được nữa.'
          : 'Đã xóa hẳn khỏi Supabase.',
      })
    }
  }

  const deleted = results.filter(result => result.status === 'deleted').length
  if (deleted > 0) { invalidateMediaInventoryCache(); invalidateMigrationListCache() }
  return { results, deleted }
}
