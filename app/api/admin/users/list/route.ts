import { NextResponse } from 'next/server'
import prisma from '@/lib/prisma'
import { requireAdmin } from '@/lib/api-auth'

export async function GET(request: Request) {
  const denied = await requireAdmin()
  if (denied) return denied

  try {
    const { searchParams } = new URL(request.url)
    const qSearch = searchParams.get('search')
    const limit = parseInt(searchParams.get('limit') || '200')
    const maxLimit = Math.min(limit, 2000)
    const skip = Math.max(parseInt(searchParams.get('skip') || '0') || 0, 0)

    const where: any = {}
    if (qSearch?.trim()) {
      const q = qSearch.trim()
      const numId = parseInt(q)
      const isPureNumeric = /^\d+$/.test(q)

      if (isPureNumeric) {
        where.OR = [
          { id: numId },
          { phone: q },
        ]
      } else {
        where.OR = [
          { name: { contains: q, mode: 'insensitive' } },
          { email: { contains: q, mode: 'insensitive' } },
          { phone: { contains: q, mode: 'insensitive' } },
        ]
      }
    }

    const whereArg = Object.keys(where).length ? where : undefined
    const [total, users] = await Promise.all([
      prisma.user.count({ where: whereArg }),
      prisma.user.findMany({
        where: whereArg,
        select: { id: true, name: true, email: true },
        orderBy: { id: 'asc' },
        skip,
        take: maxLimit,
      }),
    ])

    return NextResponse.json({ users, total })
  } catch (error) {
    console.error('[API] Users list error:', error)
    return NextResponse.json({ error: 'Internal error' }, { status: 500 })
  }
}
