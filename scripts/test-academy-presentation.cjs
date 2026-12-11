/* Giao diện academy:
   1) Cấu hình cũ/rỗng/thiếu trường đọc được, trường lạ bị bỏ, không có màu
      trong schema cấu hình.
   2) Theme.colors của SiteProfile là nguồn màu duy nhất; token thiếu dùng
      preset sẵn có của dự án.
   3) Khóa lưu cấu hình tách namespace academy theo site, không đụng WI300.
   4) Quét màu cứng trong component/lib/route academy và modal thanh toán
      dùng chung: cấm hex/rgb/hsl và class palette Tailwind. */
const fs = require('node:fs')
const path = require('node:path')
const assert = require('node:assert/strict')

const root = path.resolve(__dirname, '..')
const load = (file, mocks = {}) => require('./helpers/load-ts.cjs')(file, mocks)
let checks = 0
const ok = (condition, label) => { assert.ok(condition, label); checks++ }
const eq = (actual, expected, label) => { assert.deepEqual(actual, expected, label); checks++ }

const config = load('lib/academy/config.ts')
eq(config.normalizeAcademyConfig(null).menu.length, 5, 'Cấu hình rỗng có menu mặc định')
eq(config.normalizeAcademyConfig('cũ').sections.length, 9, 'Cấu hình sai kiểu dùng section mặc định')
const legacy = config.normalizeAcademyConfig({
  menu: [{ label: 'Khóa học', href: '/khoa-hoc', color: '#123456' }, { label: 'Xấu', href: 'javascript:alert(1)' }],
  banners: [{ title: 'Banner cũ' }],
  sections: [{ id: 'hot', type: 'hot', enabled: false, order: 5, title: 'Nổi bật' }, { id: 'hot', type: 'new' }],
  keywords: ['AI', 'AI', ''],
  unknownField: true,
  primaryColor: '#123456',
})
eq(legacy.menu, [{ label: 'Khóa học', href: '/khoa-hoc' }], 'Menu bỏ liên kết nguy hiểm và trường màu lạ')
eq(legacy.banners[0].title, 'Banner cũ', 'Banner thiếu trường vẫn đọc được')
eq(legacy.sections.length, 1, 'Section trùng id bị loại')
eq(legacy.keywords, ['AI'], 'Từ khóa trùng/rỗng bị loại')
ok(!('primaryColor' in legacy), 'Cấu hình academy không chứa màu')
ok(!JSON.stringify(config.defaultAcademyConfig).match(/#[\da-f]{3,8}/i), 'Cấu hình mặc định không có mã màu')

const theme = load('lib/academy/theme.ts')
const colors = theme.academyThemeColors({
  primary: '#123456', accent: 'không-phải-màu', foreground: '#222222', border: '#dddddd',
})
eq(colors.primary, '#123456', 'Primary lấy từ Theme.colors')
eq(colors.onSurface, '#222222', 'Alias foreground cũ vẫn đọc được')
eq(colors.outline, '#dddddd', 'Alias border cũ vẫn đọc được')
ok(/^#[\da-f]{3,8}$/i.test(colors.accent), 'Accent sai định dạng dùng preset sẵn có')
const styled = theme.academyThemeStyle(colors)
eq(styled.style['--color-primary'], '#123456', 'CSS var primary sinh từ theme')
ok(styled.style['--color-accent'], 'CSS var accent luôn có giá trị')
eq(theme.sanitizeThemeColors(colors), colors, 'Bộ đủ 8 màu hợp lệ được chấp nhận')
eq(theme.sanitizeThemeColors({ primary: '#123456' }), null, 'Bộ thiếu token bị từ chối khi lưu tùy biến')

const service = load('lib/academy/service.ts', {
  'server-only': {},
  'next/cache': { unstable_cache: fn => fn },
  '@/lib/crm/service': { CrmError: class CrmError extends Error { constructor(message, status) { super(message); this.status = status } } },
  '@/lib/website/management': { canManageWebsite: () => true },
})
eq(service.academyKey('hoc-vien-xanh', {}), 'academy:appearance:v1:hoc-vien-xanh', 'Khóa cấu hình tách namespace theo site')
eq(
  service.academyKey('hoc-vien-xanh', { VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'feat/academy' }),
  'academy:appearance:v1:hoc-vien-xanh:preview:feat%2Facademy',
  'Preview dùng khóa riêng theo nhánh',
)
ok(!service.academyKey('wi300', {}).startsWith('wi300:'), 'Khóa academy không đụng namespace WI300')

function walk(dir, out = []) {
  if (!fs.existsSync(dir)) return out
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) walk(full, out)
    else if (/\.(ts|tsx)$/.test(entry.name)) out.push(full)
  }
  return out
}
const scanFiles = [
  ...walk(path.join(root, 'components/academy')),
  ...walk(path.join(root, 'lib/academy')),
  ...walk(path.join(root, 'app/tools/academy-website')),
  ...walk(path.join(root, 'app/api/academy')),
  path.join(root, 'components/course-page/RegistrationFlowModal.tsx'),
]
const hardColor = /#[\da-f]{3,8}\b|\brgba?\s*\(|\bhsla?\s*\(|\b(?:bg|text|border|ring|fill|stroke)-(?:white|black|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose|slate|gray|zinc|neutral|stone)(?:-\d+)?\b/
const offenders = []
for (const file of scanFiles) {
  const source = fs.readFileSync(file, 'utf8')
    .replace(/PR #\d+/g, 'PR')
  source.split('\n').forEach((line, index) => {
    if (hardColor.test(line)) offenders.push(`${path.relative(root, file)}:${index + 1}: ${line.trim()}`)
  })
}
eq(offenders, [], `Không màu cứng trong academy/modal thanh toán:\n${offenders.join('\n')}`)
ok(scanFiles.length >= 12, 'Quét đủ component/lib/route academy')

const layout = fs.readFileSync(path.join(root, 'app/layout.tsx'), 'utf8')
ok(layout.includes("data-site-variant=\"academy\"") && layout.includes('<AcademyShell'), 'Layout bật AcademyShell khi SITE_VARIANT=academy')
for (const [file, key] of [
  ['app/page.tsx', 'home'],
  ['app/khoa-hoc/page.tsx', 'courses'],
  ['app/khoa-hoc/[id]/page.tsx', 'course-detail'],
]) {
  ok(fs.readFileSync(path.join(root, file), 'utf8').includes(`getPagePresentation('${key}')`), `${file} rẽ nhánh academy qua helper`)
}
const api = fs.readFileSync(path.join(root, 'app/api/academy/website/route.ts'), 'utf8')
ok(api.includes('managedProfile(profileId'), 'API quản trị kiểm quyền ở server')
const enroll = fs.readFileSync(path.join(root, 'app/actions/course-actions.ts'), 'utf8')
ok(enroll.includes("SITE_VARIANT?.trim().toLowerCase() === 'academy'") && enroll.includes('canProfileAccessCourse'), 'Mua khóa trên deployment academy bị chặn ngoài phạm vi site')

console.log(`test-academy-presentation: PASS (${checks} kiểm chứng, quét ${scanFiles.length} file)`)
