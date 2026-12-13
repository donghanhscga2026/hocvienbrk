// Bất biến gói M: process-commissions phải claim nguyên tử theo status
// trước khi cộng ví, để hai đường cron song song không cộng ví trùng.
const fs = require('fs')
const assert = require('assert')

const lib = fs.readFileSync('lib/affiliate/process-commissions.ts', 'utf8')
const route = fs.readFileSync('app/api/cron/process-commissions/route.ts', 'utf8')

assert.match(lib, /updateMany\(\{\s*\n\s*where: \{ id: commission\.id, status: CommissionStatus\.PENDING \}/,
  'claim phải là updateMany có điều kiện status=PENDING')
assert.match(lib, /if \(claim\.count === 0\) return false/,
  'runner thua claim phải bỏ qua, không cộng ví')
const claimIdx = lib.indexOf('claim.count')
const walletIdx = lib.indexOf('affiliateWallet.update')
assert.ok(claimIdx > -1 && walletIdx > claimIdx, 'kiểm tra claim phải đứng trước cộng ví')
assert.ok(!/affiliateCommission\.update\(\{/.test(lib),
  'không được update commission theo id không điều kiện status')
assert.match(route, /processPendingCommissions\(\)/, 'route HTTP phải dùng lib chung')

console.log('test-process-commissions-claim: OK')
