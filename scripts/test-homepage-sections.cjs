/* Kiem tra logic cau hinh + phan nhom khoa hoc trang chu (3 nhom sau khi
   bo nhom "moi cap nhat"): sanitize (gom cau hinh cu co latest bi loai),
   sap xep nhom Cua toi theo bai nop moi nhat + moc cap nhat khoa, gift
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
// 1. Mac dinh: con 3 nhom, Cua toi len dau, khong con latest/sort.
assert.deepEqual(DEFAULT_HOMEPAGE_SECTIONS_CONFIG.order, ['mine', 'gift', 'all'])
assert.equal('latest' in DEFAULT_HOMEPAGE_SECTIONS_CONFIG, false)
assert.equal('sort' in DEFAULT_HOMEPAGE_SECTIONS_CONFIG.mine, false)
assert.deepEqual(sanitizeHomepageSectionsConfig(null), DEFAULT_HOMEPAGE_SECTIONS_CONFIG)
assert.deepEqual(sanitizeHomepageSectionsConfig('x'), DEFAULT_HOMEPAGE_SECTIONS_CONFIG)

// 2. Cau hinh cu da luu co 'latest' (trong order va sections) -> loai bo em,
//    giu nguyen cac truong hop le cua mine/gift/all, khong con khoa latest.
const legacy = sanitizeHomepageSectionsConfig({
  order: ['latest', 'all', 'mine', 'latest'],
  latest: { enabled: true, title: 'Nhom cu', limit: 9, criteria: 'created' },
  gift: { limit: 6, picks: [7] },
  mine: { sort: 'progress', showCompleted: false },
  all: { perCategory: 6 },
})
assert.deepEqual(legacy.order, ['all', 'mine', 'gift'])
assert.equal('latest' in legacy, false)
assert.equal('sort' in legacy.mine, false)
assert.equal(legacy.mine.showCompleted, false)
assert.equal(legacy.gift.limit, 6)
assert.deepEqual(legacy.gift.picks, [7])
assert.equal(legacy.all.perCategory, 6)

// 3. Thu tu thieu/la/trung -> bo id la, khong trung, bo sung du 3 nhom.
assert.deepEqual(sanitizeHomepageSectionsConfig({ order: ['all', 'xyz', 'all', 'gift'] }).order, ['all', 'gift', 'mine'])

// 4. Picks: chong trung, bo id la/am/khong nguyen, gioi han 9.
const cleanedPicks = sanitizeHomepageSectionsConfig({ gift: { picks: [5, 5, -1, 'abc', 3.5, 7, 1, 2, 4, 6, 8, 9, 10, 11] } })
assert.deepEqual(cleanedPicks.gift.picks, [5, 7, 1, 2, 4, 6, 8, 9, 10])

// 5. Limit la -> ve 3; perCategory la -> ve 3.
const weird = sanitizeHomepageSectionsConfig({ gift: { limit: 4 }, all: { perCategory: 5 } })
assert.equal(weird.gift.limit, 3)
assert.equal(weird.all.perCategory, 3)

// 6. Gia tri hop le duoc giu nguyen.
const valid = sanitizeHomepageSectionsConfig({
  order: ['gift', 'mine', 'all'],
  gift: { enabled: false, title: 'Nhom A', limit: 6, picks: [2, 1] },
  mine: { showCompleted: false },
  all: { perCategory: 6, dedupe: false },
})
assert.deepEqual(valid.order, ['gift', 'mine', 'all'])
assert.equal(valid.gift.enabled, false)
assert.equal(valid.gift.limit, 6)
assert.deepEqual(valid.gift.picks, [2, 1])
assert.equal(valid.mine.showCompleted, false)
assert.equal(valid.all.dedupe, false)

// ---------- summarizeLessonProgress ----------
// lastSubmissionAt uu tien submittedAt (khong phai updatedAt cua dong do).
const summary = summarizeLessonProgress([
  { updatedAt: D('2026-11-01'), assignment: null },
  { updatedAt: D('2026-12-01'), submittedAt: D('2026-11-25'), assignment: { text: 'bai nop' } },
])
assert.equal(new Date(summary.lastStudiedAt).getTime(), D('2026-12-01').getTime())
assert.equal(summary.hasAssignment, true)
assert.equal(new Date(summary.lastSubmissionAt).getTime(), D('2026-11-25').getTime())
// Thieu submittedAt -> lay updatedAt cua dong co bai nop.
const summaryFallback = summarizeLessonProgress([{ updatedAt: D('2026-11-10'), assignment: 'bai nop' }])
assert.equal(new Date(summaryFallback.lastSubmissionAt).getTime(), D('2026-11-10').getTime())
// Assignment rong -> khong tinh la co bai nop.
const summaryEmpty = summarizeLessonProgress([{ updatedAt: D('2026-11-01'), assignment: {} }])
assert.equal(summaryEmpty.hasAssignment, false)
assert.equal(summaryEmpty.lastSubmissionAt, null)
assert.equal(summarizeLessonProgress([]).lastStudiedAt, null)
assert.equal(summarizeLessonProgress([]).lastSubmissionAt, null)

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

// Khoa cua toi:
// 101: co bai nop, lan nop 20/11; moc cap nhat khoa CU nhat (01/10).
// 102: co bai nop, lan nop MOI nhat (02/12) -> dau nhom du moc khoa khong moi nhat.
// 103: khong bai nop; moc cap nhat khoa MOI nhat (03/12) -> dau nhom khong bai nop.
// 104: khong bai nop; moc khoa 15/11, ghi danh 01/10.
// 106: khong bai nop; moc khoa 15/11 (hoa voi 104), ghi danh 01/12 -> truoc 104.
// 105: COMPLETED (co bai nop) -> tach rieng duoi Xem them.
const myIds = new Set([101, 102, 103, 104, 105, 106])
const enrollments = {
  101: { status: 'ACTIVE', startedAt: D('2026-11-01'), hasAssignment: true, lastSubmissionAt: D('2026-11-20') },
  102: { status: 'ACTIVE', startedAt: D('2026-10-01'), hasAssignment: true, lastSubmissionAt: D('2026-12-02') },
  103: { status: 'ACTIVE', startedAt: D('2026-12-03'), hasAssignment: false, lastSubmissionAt: null },
  104: { status: 'ACTIVE', startedAt: D('2026-10-01'), hasAssignment: false, lastSubmissionAt: null },
  106: { status: 'ACTIVE', startedAt: D('2026-12-01'), hasAssignment: false, lastSubmissionAt: null },
  105: { status: 'COMPLETED', startedAt: D('2026-09-01'), hasAssignment: true, lastSubmissionAt: D('2026-11-01') },
}
const mine = [
  course(101, { updatedAt: D('2026-10-01') }),
  course(102, { updatedAt: D('2026-11-01') }),
  course(103, { updatedAt: D('2026-12-03') }),
  course(104, { updatedAt: D('2026-11-15') }),
  course(106, { updatedAt: D('2026-11-15') }),
  course(105, { updatedAt: D('2026-11-01') }),
]
// Khoa cong khai: 201/202 ghim, 203/204/205 khong ghim.
const pub = [
  course(201, { pin: 2, updatedAt: D('2026-11-10'), createdAt: D('2026-09-01') }),
  course(202, { pin: 1, updatedAt: D('2026-11-05'), createdAt: D('2026-09-02') }),
  course(203, { updatedAt: D('2026-12-03'), createdAt: D('2026-10-01') }),
  course(204, { updatedAt: D('2026-11-01'), createdAt: D('2026-12-02') }),
  course(205, { updatedAt: D('2026-10-01'), createdAt: D('2026-08-01') }),
]
const allCourses = [...mine, ...pub]

// 7. Mac dinh: mine = bai nop moi nhat truoc (102, 101 — bat ke moc cap nhat
//    khoa), roi khong bai nop theo Course.updatedAt giam dan, hoa thi
//    startedAt giam dan (103, 106, 104); completed tach rieng.
//    Gift theo pin; all nhan phan con lai (khong con latest o giua).
let r = groupHomepageCourses(allCourses, myIds, enrollments, baseConfig())
assert.deepEqual(ids(r.myActiveCourses), [102, 101, 103, 106, 104])
assert.deepEqual(ids(r.myCompletedCourses), [105])
assert.deepEqual(ids(r.giftCourses), [202, 201])
assert.equal('latestCourses' in r, false)
assert.deepEqual(ids(r.groupedOtherCourses.flatMap(g => g.courses)), [204, 203, 205])

// 8. Gift theo picks: dung thu tu picks; khoa ghim khong duoc chon (202)
//    chay xuong nhom Tat ca.
const cfgPicks = baseConfig()
cfgPicks.gift.picks = [201, 203]
r = groupHomepageCourses(allCourses, myIds, enrollments, cfgPicks)
assert.deepEqual(ids(r.giftCourses), [201, 203])
// Trong nhom Tat ca: sap pin tang dan (pin 0 truoc) roi createdAt giam dan.
assert.deepEqual(ids(r.groupedOtherCourses.flatMap(g => g.courses)), [204, 205, 202])

// 9. Fall-through: tat gift thi khoa ghim chay thang xuong nhom Tat ca.
const cfgNoGift = baseConfig()
cfgNoGift.gift.enabled = false
r = groupHomepageCourses(allCourses, myIds, enrollments, cfgNoGift)
assert.deepEqual(r.giftCourses, [])
assert.deepEqual(ids(r.groupedOtherCourses.flatMap(g => g.courses)), [204, 203, 205, 202, 201])

// 10. Tat mine: khong tra khoa cua toi.
const cfgNoMine = baseConfig()
cfgNoMine.mine.enabled = false
r = groupHomepageCourses(allCourses, myIds, enrollments, cfgNoMine)
assert.deepEqual(r.myActiveCourses, [])
assert.deepEqual(r.myCompletedCourses, [])

// 11. showCompleted=false -> completed rong, active giu nguyen.
const cfgNoCompleted = baseConfig()
cfgNoCompleted.mine.showCompleted = false
r = groupHomepageCourses(allCourses, myIds, enrollments, cfgNoCompleted)
assert.deepEqual(ids(r.myActiveCourses), [102, 101, 103, 106, 104])
assert.deepEqual(r.myCompletedCourses, [])

// 12. Dedupe tat: nhom all chua lai ca khoa da dung o gift.
const cfgNoDedupe = baseConfig()
cfgNoDedupe.all.dedupe = false
r = groupHomepageCourses(allCourses, myIds, enrollments, cfgNoDedupe)
assert.deepEqual(ids(r.groupedOtherCourses.flatMap(g => g.courses)), [204, 203, 205, 202, 201])

console.log('Homepage sections: sanitize (legacy latest removed), defaults, mine submission/course-update sort, gift, fall-through and dedupe passed.')
