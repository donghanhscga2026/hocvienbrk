// Cau hinh 4 nhom khoa hoc trang chu — Admin chinh trong /tools/ho-tro.
// Mot cau hinh chung luu o SystemConfig (key 'homepage_sections'); logic
// phan nhom dung chung nam o lib/homepage-grouping.ts. File nay thuan,
// khong import prisma de ca client lan server deu dung duoc.

export type HomepageSectionId = 'mine' | 'gift' | 'latest' | 'all'
export type LatestCriteria = 'updated' | 'created' | 'lesson'
export type MineSort = 'recent' | 'started' | 'progress'

export const HOMEPAGE_SECTION_IDS: HomepageSectionId[] = ['mine', 'gift', 'latest', 'all']

export const HOMEPAGE_SECTION_LABELS: Record<HomepageSectionId, string> = {
  mine: 'Quà tặng của tôi',
  gift: 'Quà tặng từ trái tim',
  latest: 'Quà tặng mới cập nhật',
  all: 'Tất cả quà tặng',
}

export interface GiftSectionConfig {
  enabled: boolean
  title: string
  limit: 3 | 6 | 9
  picks: number[]
}

export interface LatestSectionConfig {
  enabled: boolean
  title: string
  limit: 3 | 6 | 9
  criteria: LatestCriteria
}

export interface MineSectionConfig {
  enabled: boolean
  title: string
  sort: MineSort
  showCompleted: boolean
}

export interface AllSectionConfig {
  enabled: boolean
  title: string
  perCategory: 2 | 3 | 6
  dedupe: boolean
}

export interface HomepageSectionsConfig {
  order: HomepageSectionId[]
  gift: GiftSectionConfig
  latest: LatestSectionConfig
  mine: MineSectionConfig
  all: AllSectionConfig
}

// Mac dinh MOI (user chot 03/12): Cua toi len dau; sau do la cac nhom con
// lai theo thu tu cu. picks rong = lay theo pin hien tai cua khoa hoc.
export const DEFAULT_HOMEPAGE_SECTIONS_CONFIG: HomepageSectionsConfig = {
  order: ['mine', 'gift', 'latest', 'all'],
  gift: { enabled: true, title: 'Quà tặng từ trái tim', limit: 3, picks: [] },
  latest: { enabled: true, title: 'Quà tặng mới cập nhật', limit: 3, criteria: 'updated' },
  mine: { enabled: true, title: 'Quà tặng của tôi', sort: 'recent', showCompleted: true },
  all: { enabled: true, title: 'Tất cả quà tặng', perCategory: 3, dedupe: true },
}

export const MAX_GIFT_PICKS = 9

function cleanTitle(value: unknown, fallback: string): string {
  return typeof value === 'string' && value.trim() ? value.trim().slice(0, 120) : fallback
}

function cleanEnabled(value: unknown): boolean {
  return typeof value === 'boolean' ? value : true
}

function cleanLimit(value: unknown): 3 | 6 | 9 {
  return value === 6 || value === 9 ? value : 3
}

function cleanPerCategory(value: unknown): 2 | 3 | 6 {
  return value === 2 || value === 6 ? value : 3
}

function cleanPicks(value: unknown): number[] {
  if (!Array.isArray(value)) return []
  const seen = new Set<number>()
  const picks: number[] = []
  for (const item of value) {
    const id = typeof item === 'number' ? item : typeof item === 'string' && item.trim() !== '' ? Number(item) : NaN
    if (!Number.isInteger(id) || id <= 0 || seen.has(id)) continue
    seen.add(id)
    picks.push(id)
    if (picks.length >= MAX_GIFT_PICKS) break
  }
  return picks
}

function cleanOrder(value: unknown): HomepageSectionId[] {
  const order: HomepageSectionId[] = []
  if (Array.isArray(value)) {
    for (const item of value) {
      if (typeof item === 'string' && (HOMEPAGE_SECTION_IDS as string[]).includes(item) && !order.includes(item as HomepageSectionId)) {
        order.push(item as HomepageSectionId)
      }
    }
  }
  // Thieu nhom nao thi bo sung theo thu tu mac dinh de luon du 4 nhom.
  for (const id of DEFAULT_HOMEPAGE_SECTIONS_CONFIG.order) {
    if (!order.includes(id)) order.push(id)
  }
  return order
}

export function sanitizeHomepageSectionsConfig(input: unknown): HomepageSectionsConfig {
  const raw = (input && typeof input === 'object' ? input : {}) as Record<string, any>
  const d = DEFAULT_HOMEPAGE_SECTIONS_CONFIG
  const gift = (raw.gift && typeof raw.gift === 'object' ? raw.gift : {}) as Record<string, any>
  const latest = (raw.latest && typeof raw.latest === 'object' ? raw.latest : {}) as Record<string, any>
  const mine = (raw.mine && typeof raw.mine === 'object' ? raw.mine : {}) as Record<string, any>
  const all = (raw.all && typeof raw.all === 'object' ? raw.all : {}) as Record<string, any>
  return {
    order: cleanOrder(raw.order),
    gift: {
      enabled: cleanEnabled(gift.enabled),
      title: cleanTitle(gift.title, d.gift.title),
      limit: cleanLimit(gift.limit),
      picks: cleanPicks(gift.picks),
    },
    latest: {
      enabled: cleanEnabled(latest.enabled),
      title: cleanTitle(latest.title, d.latest.title),
      limit: cleanLimit(latest.limit),
      criteria: latest.criteria === 'created' || latest.criteria === 'lesson' ? latest.criteria : 'updated',
    },
    mine: {
      enabled: cleanEnabled(mine.enabled),
      title: cleanTitle(mine.title, d.mine.title),
      sort: mine.sort === 'started' || mine.sort === 'progress' ? mine.sort : 'recent',
      showCompleted: typeof mine.showCompleted === 'boolean' ? mine.showCompleted : true,
    },
    all: {
      enabled: cleanEnabled(all.enabled),
      title: cleanTitle(all.title, d.all.title),
      perCategory: cleanPerCategory(all.perCategory),
      dedupe: typeof all.dedupe === 'boolean' ? all.dedupe : true,
    },
  }
}
