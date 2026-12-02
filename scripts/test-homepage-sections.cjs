/* Kiem tra logic cau hinh + phan nhom khoa hoc trang chu (Admin chinh 4
   nhom): sanitize, thu tu mac dinh moi, hang uu tien nhom Cua toi, gift
   theo picks, fall-through khi tat nhom, dedupe nhom Tat ca; khong goi DB. */
const fs = require('node:fs')
const path = require('node:path')
const assert = require('node:assert/strict')
const ts = require('typescript')

function load(file) {
  const module = { exports: {} }
  const code = ts.transpileModule(fs.readFileSync(path.join(__dirname, '..', file), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText
  new Function('require', 'module', 'exports', code)(require, module, module.exports)
  return module.exports
}

const { DEFAULT_HOMEPAGE_SECTIONS_CONFIG, sanitizeHomepageSectionsConfig } = load('lib/homepage-sections.ts')
const { groupHomepageCourses, summarizeLessonProgress } = load('lib/homepage-grouping.ts')

const ids = list => list.map(c => c.id)
const D = s => new Date(s)

// ---------- Sanitize ----------
// 1. Mac dinh moi: Cua toi len dau.
assert.deepEqual(DEFAULT_HOMEPAGE_SECTIONS_CONFIG.order, ['mine', 'gift', 'latest', 'all'])
assert.deepEqual(sanitizeHomepageSectionsConfig(null), DEFAULT_HOMEPAGE_SECTIONS_CONFIG)
assert.deepEqual(sanitizeHomepageSectionsConfig('x'), DEFAULT_HOMEPAGE_SECTIONS_CONFIG)

// 2. Thu tu thieu/la/trung -> bo id la, khong trung, bo sung du 4 nhom.
assert.deepEqual(sanitizeHomepageSectionsConfig({ order: ['all', 'xyz', 'all', 'gift'] }).order, ['all', 'gift', 'mine', 'latest'])

// 3. Picks: chong trung, bo id la/am/khong nguyen, gioi han 9.
const cleanedPicks = sanitizeHomepageSectionsConfig({ gift: { picks: [5, 5, -1, 'abc', 3.5, 7, 1, 2, 4, 6, 8, 9, 10, 11] } })
assert.deepEqual(cleanedPicks.gift.picks, [5, 7, 1, 2, 4, 6, 8, 9, 10])

// 4. Limit la -> ve 3; perCategory la -> ve 3; criteria/sort la -> mac dinh.
const weird = sanitizeHomepageSectionsConfig({ gift: { limit: 4 }, latest: { limit: 100, criteria: 'nope' }, mine: { sort: 'nope' }, all: { perCategory: 5 } })
assert.equal(weird.gift.limit, 3)
assert.equal(weird.latest.limit, 3)
assert.equal(weird.latest.criteria, 'updated')
assert.equal(weird.mine.sort, 'recent')
assert.equal(weird.all.perCategory, 3)

// 5. Gia tri hop le duoc giu nguyen.
const valid = sanitizeHomepageSectionsConfig({
  order: ['gift', 'mine', 'latest', 'all'],
  gift: { enabled: false, title: 'Nhom A', limit: 6, picks: [2, 1] },
  latest: { criteria: 'created', limit: 9 },
  mine: { sort: 'progress', showCompleted: false },
  all: { perCategory: 6, dedupe: false },
})
assert.deepEqual(valid.order, ['gift', 'mine', 'latest', 'all'])
assert.equal(valid.gift.enabled, false)
assert.equal(valid.gift.limit, 6)
assert.deepEqual(valid.gift.picks, [2, 1])
assert.equal(valid.latest.criteria, 'created')
assert.equal(valid.mine.showCompleted, false)
assert.equal(valid.all.dedupe, false)

// ---------- summarizeLessonProgress ----------
const summary = summarizeLessonProgress([
  { updatedAt: D('2026-11-01'), assignment: null },
  { updatedAt: D('2026-12-01'), assignment: { text: 'bai nop' } },
])
assert.equal(new Date(summary.lastStudiedAt).getTime(), D('2026-12-01').getTime())
assert.equal(summary.hasAssignment, true)
assert.equal(summarizeLessonProgress([{ updatedAt: D('2026-11-01'), assignment: {} }]).hasAssignment, false)
assert.equal(summarizeLessonProgress([]).lastStudiedAt, null)

// ---------- Grouping ----------
function course(id, extra = {}) {
  return {
    id,
    pin: 0,
    category: 'Khác',
    courseCategory: null,
    createdAt: D('2026-10-01'),
    updatedAt: D('2026-10-01'),
    ...extra,
  }
}

const baseConfig = () => JSON.parse(JSON.stringify(DEFAULT_HOMEPAGE_SECTIONS_CONFIG))

// Khoa cua toi: 101 (co bai hoc + bai tap, hoc gan nhat), 102 (co bai hoc +
// bai tap, hoc lau hon), 103 (chi co bai hoc, ghi danh MOI nhat — van sau
// hang 0), 104 (0 bai hoc, ghi danh moi — xuong cuoi), 105 (COMPLETED).
const myIds = new Set([101, 102, 103, 104, 105])
const enrollments = {
  101: { status: 'ACTIVE', startedAt: D('2026-11-01'), completedCount: 2, totalLessons: 10, lastStudiedAt: D('2026-12-02'), hasAssignment: true },
  102: { status: 'ACTIVE', startedAt: D('2026-10-01'), completedCount: 5, totalLessons: 10, lastStudiedAt: D('2026-11-20'), hasAssignment: true },
  103: { status: 'ACTIVE', startedAt: D('2026-12-03'), completedCount: 0, totalLessons: 8, lastStudiedAt: D('2026-12-03'), hasAssignment: false },
  104: { status: 'ACTIVE', startedAt: D('2026-12-03'), completedCount: 0, totalLessons: 0, lastStudiedAt: null, hasAssignment: false },
  105: { status: 'COMPLETED', startedAt: D('2026-09-01'), completedCount: 10, totalLessons: 10, lastStudiedAt: D('2026-11-01'), hasAssignment: true },
}
// Khoa cong khai: 201/202 ghim, 203 moi cap nhat nhat, 204 moi tao nhat,
// 205 cu nhat.
const pub = [
  course(201, { pin: 2, updatedAt: D('2026-11-10'), createdAt: D('2026-09-01') }),
  course(202, { pin: 1, updatedAt: D('2026-11-05'), createdAt: D('2026-09-02') }),
  course(203, { updatedAt: D('2026-12-03'), createdAt: D('2026-10-01') }),
  course(204, { updatedAt: D('2026-11-01'), createdAt: D('2026-12-02') }),
  course(205, { updatedAt: D('2026-10-01'), createdAt: D('2026-08-01') }),
]
const mine = [course(101), course(102), course(103), course(104), course(105)]
const allCourses = [...mine, ...pub]

// 6. Mac dinh: mine sap theo hang (bai hoc+bai tap > chi bai hoc > 0 bai hoc),
//    completed tach rieng; gift theo pin; latest tru gift; all tru ca hai.
let r = groupHomepageCourses(allCourses, myIds, enrollments, baseConfig())
assert.deepEqual(ids(r.myActiveCourses), [101, 102, 103, 104])
assert.deepEqual(ids(r.myCompletedCourses), [105])
assert.deepEqual(ids(r.giftCourses), [202, 201])
assert.deepEqual(ids(r.latestCourses), [203, 204, 205])
assert.deepEqual(r.groupedOtherCourses, [])

// 7. Gift theo picks: dung thu tu picks, ke ca khi pin khac.
const cfgPicks = baseConfig()
cfgPicks.gift.picks = [201, 203]
r = groupHomepageCourses(allCourses, myIds, enrollments, cfgPicks)
assert.deepEqual(ids(r.giftCourses), [201, 203])
assert.deepEqual(ids(r.latestCourses), [202, 204, 205])

// 8. Fall-through: tat gift thi khoa ghim chay xuong latest/all.
const cfgNoGift = baseConfig()
cfgNoGift.gift.enabled = false
r = groupHomepageCourses(allCourses, myIds, enrollments, cfgNoGift)
assert.deepEqual(r.giftCourses, [])
assert.deepEqual(ids(r.latestCourses), [203, 201, 202])
assert.deepEqual(ids(r.groupedOtherCourses.flatMap(g => g.courses)), [204, 205])

// 9. Tat mine: khong tra khoa cua toi.
const cfgNoMine = baseConfig()
cfgNoMine.mine.enabled = false
r = groupHomepageCourses(allCourses, myIds, enrollments, cfgNoMine)
assert.deepEqual(r.myActiveCourses, [])
assert.deepEqual(r.myCompletedCourses, [])

// 10. showCompleted=false -> completed rong.
const cfgNoCompleted = baseConfig()
cfgNoCompleted.mine.showCompleted = false
r = groupHomepageCourses(allCourses, myIds, enrollments, cfgNoCompleted)
assert.deepEqual(ids(r.myActiveCourses), [101, 102, 103, 104])
assert.deepEqual(r.myCompletedCourses, [])

// 11. Dedupe tat: nhom all chua lai ca khoa da dung o gift/latest.
const cfgNoDedupe = baseConfig()
cfgNoDedupe.all.dedupe = false
cfgNoDedupe.latest.limit = 3
r = groupHomepageCourses(allCourses, myIds, enrollments, cfgNoDedupe)
assert.deepEqual(ids(r.groupedOtherCourses.flatMap(g => g.courses)).sort((a, b) => a - b), [201, 202, 203, 204, 205])

// 12. Latest theo createdAt.
const cfgCreated = baseConfig()
cfgCreated.latest.criteria = 'created'
r = groupHomepageCourses(allCourses, myIds, enrollments, cfgCreated)
assert.deepEqual(ids(r.latestCourses), [204, 203, 205])

// 13. Thu tu cau hinh doi: latest truoc gift thi latest lay khoa truoc,
//     gift chi con khoa chua dung (theo pin).
const cfgLatestFirst = baseConfig()
cfgLatestFirst.order = ['mine', 'latest', 'gift', 'all']
r = groupHomepageCourses(allCourses, myIds, enrollments, cfgLatestFirst)
assert.deepEqual(ids(r.latestCourses), [203, 201, 202])
assert.deepEqual(r.giftCourses, [])

// 14. Sap xep mine theo started va progress.
const cfgStarted = baseConfig()
cfgStarted.mine.sort = 'started'
r = groupHomepageCourses(allCourses, myIds, enrollments, cfgStarted)
// Hang van la uu tien 1: trong hang 0, started moi nhat (101) truoc 102;
// hang 1 (103) va hang 2 (104) o sau du started moi hon.
assert.deepEqual(ids(r.myActiveCourses), [101, 102, 103, 104])
const cfgProgress = baseConfig()
cfgProgress.mine.sort = 'progress'
r = groupHomepageCourses(allCourses, myIds, enrollments, cfgProgress)
// Hang 0: 102 (5/10) truoc 101 (2/10).
assert.deepEqual(ids(r.myActiveCourses), [102, 101, 103, 104])

console.log('Homepage sections: sanitize, defaults, grouping, tiers, fall-through and dedupe passed.')
