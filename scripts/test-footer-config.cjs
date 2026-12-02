/* Kiểm tra logic cấu hình thanh tính năng (Phần B GĐ2): làm sạch dữ liệu,
   mặc định, lọc theo nhánh; không gọi database. */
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

const { DEFAULT_FOOTER_CONFIG, sanitizeFooterConfig, footerButtonsFor } = load('lib/footer-config.ts')

// 1. Mặc định: nền tảng không thấy nút Trợ lý, trang thương hiệu thấy đủ.
assert.deepEqual(footerButtonsFor(DEFAULT_FOOTER_CONFIG, 'platform', 'general'), ['share', 'toTop'])
assert.deepEqual(footerButtonsFor(DEFAULT_FOOTER_CONFIG, 'domain', 'general'), ['assistant', 'share', 'toTop'])
assert.deepEqual(footerButtonsFor(DEFAULT_FOOTER_CONFIG, 'platform', 'courseDetail'), ['enroll', 'share'])
assert.deepEqual(footerButtonsFor(DEFAULT_FOOTER_CONFIG, 'domain', 'courseDetail'), ['enroll', 'share', 'assistant'])
assert.deepEqual(footerButtonsFor(DEFAULT_FOOTER_CONFIG, 'platform', 'learn'), ['care', 'share'])
assert.deepEqual(footerButtonsFor(DEFAULT_FOOTER_CONFIG, 'domain', 'learn'), ['assistant', 'care', 'share'])

// 2. Dữ liệu rác -> rơi về mặc định từng phần.
assert.deepEqual(sanitizeFooterConfig(null), DEFAULT_FOOTER_CONFIG)
assert.deepEqual(sanitizeFooterConfig('x'), DEFAULT_FOOTER_CONFIG)
assert.deepEqual(sanitizeFooterConfig({ contexts: { general: 'nope' } }).contexts.general, DEFAULT_FOOTER_CONFIG.contexts.general)

// 3. Lọc nút không hợp lệ theo ngữ cảnh + chống trùng + giữ thứ tự.
const cleaned = sanitizeFooterConfig({
  enabled: false,
  contexts: {
    general: ['toTop', 'enroll', 'share', 'share', 'khong-ton-tai'],
    courseDetail: ['share', 'enroll'],
    learn: ['toTop', 'share'],
  },
})
assert.equal(cleaned.enabled, false)
assert.deepEqual(cleaned.contexts.general, ['toTop', 'share']) // enroll không thuộc ngữ cảnh thường
assert.deepEqual(cleaned.contexts.courseDetail, ['share', 'enroll'])
assert.deepEqual(cleaned.contexts.learn, ['share']) // toTop không thuộc ngữ cảnh học bài

// 4. enabled không phải boolean -> mặc định bật.
assert.equal(sanitizeFooterConfig({ enabled: 'no' }).enabled, true)

// 5. Ngữ cảnh rỗng hợp lệ (tắt hết nút) được giữ nguyên, không bị thay bằng mặc định.
assert.deepEqual(sanitizeFooterConfig({ contexts: { learn: [] } }).contexts.learn, [])

// 6. Giới hạn tối đa 5 nút/ngữ cảnh.
const many = sanitizeFooterConfig({ contexts: { general: ['share', 'toTop', 'assistant', 'share', 'toTop', 'assistant'] } })
assert.ok(many.contexts.general.length <= 5)

console.log('Footer config: sanitize, defaults and per-branch filtering passed.')
