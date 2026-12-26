#!/usr/bin/env node
// Chốt chặn RLS cho migration mới (26/12/2026).
//
// Bối cảnh: 11/11/2026 fix RLS toàn diện (110 bảng chưa bật RLS, anon đọc
// được 83 bảng). 14/12/2026 tái phát: migration tạo bảng ZaloGroup mới sao
// chép mẫu policy mở cũ (`*_anon_select` / `*_authenticated_all` USING(true)
// + GRANT cho anon/authenticated) khiến anon key công khai đọc được tin nhắn
// nhóm qua REST. Script này chặn mẫu đó ngay ở PR, trước khi merge.
//
// Phạm vi: chỉ quét file migration THAY ĐỔI trong PR (diff với origin/master)
// để không báo lỗi các migration lịch sử. Ngoại lệ công khai có chủ đích
// (ví dụ catalog khóa học wi300) ghi comment `-- rls-guard-allow: <lý do>`
// ngay trên dòng lệnh SQL đó để qua chốt một cách minh bạch.
//
// Cách chạy: node scripts/check-migration-rls-guard.mjs [file...]
// Không truyền file: tự lấy danh sách migration thay đổi so với origin/master.
import { execSync } from 'node:child_process'
import { readFileSync, existsSync } from 'node:fs'

const RULES = [
    {
        name: 'policy mở theo mẫu cũ (anon_select / authenticated_all)',
        test: (stmt) => /\b(anon_select|authenticated_all)\b/i.test(stmt),
    },
    {
        name: 'GRANT quyền bảng/hàm cho anon hoặc authenticated',
        test: (stmt) => {
            if (!/^\s*GRANT\b/i.test(stmt)) return false
            if (!/\bTO\b[^;]*\b(anon|authenticated)\b/i.test(stmt)) return false
            // GRANT USAGE ON SCHEMA là điều kiện để PostgREST nhìn thấy schema,
            // tự nó không mở dữ liệu — cho qua.
            if (/GRANT\s+USAGE\s+ON\s+SCHEMA/i.test(stmt)) return false
            return true
        },
    },
    {
        name: 'ALTER DEFAULT PRIVILEGES cấp quyền cho anon/authenticated',
        test: (stmt) =>
            /ALTER\s+DEFAULT\s+PRIVILEGES/i.test(stmt) &&
            /\bGRANT\b[^;]*\bTO\b[^;]*\b(anon|authenticated)\b/i.test(stmt),
    },
    {
        name: 'CREATE POLICY cho anon/authenticated với USING(true)/WITH CHECK(true)',
        test: (stmt) =>
            /CREATE\s+POLICY/i.test(stmt) &&
            /\bTO\b[^;]*\b(anon|authenticated)\b/i.test(stmt) &&
            /(USING|WITH\s+CHECK)\s*\(\s*true\s*\)/i.test(stmt),
    },
    {
        name: 'DISABLE ROW LEVEL SECURITY',
        test: (stmt) => /DISABLE\s+ROW\s+LEVEL\s+SECURITY/i.test(stmt),
    },
]

function changedMigrationFiles() {
    try {
        const out = execSync(
            'git diff --name-only --diff-filter=AM origin/master...HEAD -- prisma/migrations',
            { encoding: 'utf-8' },
        )
        return out.split('\n').map((s) => s.trim()).filter((s) => s.endsWith('.sql'))
    } catch {
        return []
    }
}

const files = process.argv.slice(2).length > 0 ? process.argv.slice(2) : changedMigrationFiles()

if (files.length === 0) {
    console.log('RLS guard: không có migration nào thay đổi, bỏ qua.')
    process.exit(0)
}

let violations = 0
for (const file of files) {
    if (!existsSync(file)) continue
    const sql = readFileSync(file, 'utf-8')
    // Tách theo câu lệnh SQL, giữ comment rls-guard-allow đi kèm câu lệnh sau nó.
    const statements = sql.split(';')
    for (const raw of statements) {
        const stmt = raw.trim()
        if (!stmt) continue
        if (/--\s*rls-guard-allow:/i.test(stmt)) continue
        // Bỏ comment khi kiểm tra để chữ trong comment không gây báo nhầm.
        const code = stmt.replace(/--[^\n]*/g, '').trim()
        if (!code) continue
        for (const rule of RULES) {
            if (rule.test(code)) {
                violations++
                console.error(`❌ [RLS guard] ${file}: ${rule.name}`)
                console.error(`   ${code.replace(/\s+/g, ' ').slice(0, 220)}`)
            }
        }
    }
}

if (violations > 0) {
    console.error(
        `\nRLS guard: ${violations} vi phạm. Bảng mới phải bật RLS và KHÔNG cấp quyền cho anon/authenticated ` +
        `(app truy cập qua Prisma role postgres, bypass RLS). Ngoại lệ công khai có chủ đích: thêm comment ` +
        `\`-- rls-guard-allow: <lý do>\` ngay trên câu lệnh.`,
    )
    process.exit(1)
}

console.log(`RLS guard: ${files.length} file migration sạch.`)
