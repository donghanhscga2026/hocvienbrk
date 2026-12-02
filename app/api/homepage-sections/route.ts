import { NextResponse } from 'next/server'
import prisma from '@/lib/prisma'
import { requireAdmin } from '@/lib/api-auth'
import { getSession } from '@/lib/get-session'
import {
  DEFAULT_HOMEPAGE_SECTIONS_CONFIG,
  sanitizeHomepageSectionsConfig,
} from '@/lib/homepage-sections'

const CONFIG_KEY = 'homepage_sections'

// Doc cong khai: trang chu can cau hinh de hien thi; chua co thi tra mac dinh.
// Neu nguoi goi la ADMIN thi kem danh sach khoa hoc (de tab quan tri tich
// chon khoa ghim cho nhom Qua tang tu trai tim).
export async function GET() {
  try {
    const row = await prisma.systemConfig.findUnique({ where: { key: CONFIG_KEY } })
    const config = row?.value ? sanitizeHomepageSectionsConfig(row.value) : DEFAULT_HOMEPAGE_SECTIONS_CONFIG

    const session = await getSession().catch(() => null)
    if (session?.user?.role !== 'ADMIN') {
      return NextResponse.json({ success: true, data: config })
    }

    const courses = await prisma.course.findMany({
      where: { status: true },
      select: { id: true, name_khoa: true, name_lop: true, category: true, pin: true, createdAt: true, updatedAt: true },
      orderBy: [{ pin: 'asc' }, { id: 'asc' }],
    })
    return NextResponse.json({
      success: true,
      data: config,
      courses: courses.map(c => ({
        id: c.id,
        name: c.name_khoa || c.name_lop || `Khóa học #${c.id}`,
        category: c.category || 'Khác',
        pin: c.pin || 0,
        createdAt: c.createdAt,
        updatedAt: c.updatedAt,
      })),
    })
  } catch (error) {
    console.error('Error fetching homepage sections config:', error)
    return NextResponse.json({ success: false, error: 'Internal server error' }, { status: 500 })
  }
}

// Ghi: chi quan tri vien. Luu cau hinh da lam sach, dong thoi ap danh sach
// khoa ghim (gift.picks) xuong Course.pin trong cung 1 transaction:
// khoa dang ghim nhung khong con trong picks -> pin = 0; picks[i] -> pin = i+1.
export async function POST(request: Request) {
  const denied = await requireAdmin()
  if (denied) return denied
  try {
    const body = await request.json()
    const config = sanitizeHomepageSectionsConfig(body)
    const value = JSON.parse(JSON.stringify(config))
    await prisma.$transaction(async tx => {
      await tx.systemConfig.upsert({
        where: { key: CONFIG_KEY },
        update: { value },
        create: { key: CONFIG_KEY, value },
      })
      if (config.gift.picks.length > 0) {
        await tx.course.updateMany({
          where: { pin: { gt: 0 }, id: { notIn: config.gift.picks } },
          data: { pin: 0 },
        })
        for (let i = 0; i < config.gift.picks.length; i++) {
          // updateMany de bo qua id khong con ton tai thay vi lam hong ca transaction.
          await tx.course.updateMany({ where: { id: config.gift.picks[i] }, data: { pin: i + 1 } })
        }
      } else {
        await tx.course.updateMany({ where: { pin: { gt: 0 } }, data: { pin: 0 } })
      }
    })
    return NextResponse.json({ success: true, data: config })
  } catch (error) {
    console.error('Error saving homepage sections config:', error)
    return NextResponse.json({ success: false, error: 'Internal server error' }, { status: 500 })
  }
}
