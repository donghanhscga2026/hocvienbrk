'use client'

import { useEffect, useMemo, useState } from 'react'
import {
  DEFAULT_HOMEPAGE_SECTIONS_CONFIG,
  HOMEPAGE_SECTION_LABELS,
  sanitizeHomepageSectionsConfig,
  type HomepageSectionsConfig,
  type HomepageSectionId,
} from '@/lib/homepage-sections'

interface AdminCourse {
  id: number
  name: string
  category: string
  pin: number
  createdAt?: string
  updatedAt?: string
}

// Quan tri 4 nhom khoa hoc trang chu. Mot cau hinh chung luu o SystemConfig
// (key 'homepage_sections'); thu tu nhom trong cau hinh cung la thu tu uu
// tien chong trung — nhom tren lay khoa truoc, nhom duoi bi loai khoa do.
export default function HomepageSectionsTab() {
  const [config, setConfig] = useState<HomepageSectionsConfig>(DEFAULT_HOMEPAGE_SECTIONS_CONFIG)
  const [courses, setCourses] = useState<AdminCourse[]>([])
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState('')

  useEffect(() => {
    fetch('/api/homepage-sections')
      .then(r => r.json())
      .then(json => {
        if (json?.success) {
          const loaded = sanitizeHomepageSectionsConfig(json.data)
          const list: AdminCourse[] = Array.isArray(json.courses) ? json.courses : []
          setCourses(list)
          // Chua tung chon khoa ghim trong cau hinh -> khoi tao tu pin hien tai.
          if (loaded.gift.picks.length === 0) {
            loaded.gift.picks = list.filter(c => c.pin > 0).sort((a, b) => a.pin - b.pin).map(c => c.id)
          }
          setConfig(loaded)
        }
      })
      .catch(() => setMessage('Không tải được cấu hình hiện tại, đang hiển thị mặc định.'))
      .finally(() => setLoading(false))
  }, [])

  const courseById = useMemo(() => new Map(courses.map(c => [c.id, c])), [courses])

  const moveSection = (id: HomepageSectionId, dir: -1 | 1) => {
    setConfig(prev => {
      const order = [...prev.order]
      const i = order.indexOf(id)
      const j = i + dir
      if (i < 0 || j < 0 || j >= order.length) return prev
      ;[order[i], order[j]] = [order[j], order[i]]
      return { ...prev, order }
    })
  }

  const togglePick = (courseId: number) => {
    setMessage('')
    setConfig(prev => {
      const picks = prev.gift.picks
      if (picks.includes(courseId)) {
        return { ...prev, gift: { ...prev.gift, picks: picks.filter(id => id !== courseId) } }
      }
      if (picks.length >= prev.gift.limit) {
        setMessage(`Nhóm này đang giới hạn ${prev.gift.limit} khóa. Muốn chọn thêm, anh/chị tăng số lượng tối đa trước.`)
        return prev
      }
      return { ...prev, gift: { ...prev.gift, picks: [...picks, courseId] } }
    })
  }

  const resetDefault = () => {
    const fresh = JSON.parse(JSON.stringify(DEFAULT_HOMEPAGE_SECTIONS_CONFIG)) as HomepageSectionsConfig
    fresh.gift.picks = courses.filter(c => c.pin > 0).sort((a, b) => a.pin - b.pin).map(c => c.id)
    setConfig(fresh)
    setMessage('Đã đưa về mặc định (chưa lưu). Bấm Lưu cấu hình để áp dụng.')
  }

  const save = async () => {
    setSaving(true)
    setMessage('')
    try {
      const res = await fetch('/api/homepage-sections', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(config),
      })
      const json = await res.json()
      if (json?.success) {
        setConfig(sanitizeHomepageSectionsConfig(json.data))
        // Dong bo lai pin tu server da ap xuong khoa hoc.
        setCourses(prev => prev.map(c => {
          const idx = (json.data.gift?.picks || []).indexOf(c.id)
          return { ...c, pin: idx >= 0 ? idx + 1 : 0 }
        }))
        setMessage('Đã lưu. Trang chủ sẽ hiển thị theo cấu hình mới.')
      } else {
        setMessage('Lưu thất bại. Anh/chị kiểm tra lại quyền quản trị rồi thử lại.')
      }
    } catch {
      setMessage('Lưu thất bại do lỗi mạng. Thử lại sau ít phút.')
    } finally {
      setSaving(false)
    }
  }

  // --- Xem truoc don gian tu du lieu khoa hoc that ---
  const preview = useMemo(() => {
    const used = new Set<number>()
    const giftList = config.gift.enabled
      ? (config.gift.picks.length > 0
          ? config.gift.picks.map(id => courseById.get(id)).filter((c): c is AdminCourse => !!c)
          : courses.filter(c => c.pin > 0).sort((a, b) => a.pin - b.pin)
        ).slice(0, config.gift.limit)
      : []
    giftList.forEach(c => used.add(c.id))
    const dateField = config.latest.criteria === 'created' ? 'createdAt' : 'updatedAt'
    const latestList = config.latest.enabled
      ? courses
          .filter(c => !used.has(c.id))
          .slice()
          .sort((a, b) => new Date(b[dateField] || 0).getTime() - new Date(a[dateField] || 0).getTime())
          .slice(0, config.latest.limit)
      : []
    latestList.forEach(c => used.add(c.id))
    const allSource = config.all.dedupe ? courses.filter(c => !used.has(c.id)) : courses
    const allGroups = new Map<string, number>()
    allSource.forEach(c => allGroups.set(c.category, (allGroups.get(c.category) || 0) + 1))
    return { giftList, latestList, allGroups: [...allGroups.entries()] }
  }, [config, courses, courseById])

  if (loading) {
    return (
      <div className="flex items-center justify-center py-16">
        <div className="h-8 w-8 animate-spin rounded-full border-4 border-gray-200 border-t-black" />
      </div>
    )
  }

  const switchBtn = (on: boolean, onClick: () => void, label: string) => (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      onClick={onClick}
      className={`relative h-6 w-11 flex-none rounded-full transition-colors ${on ? 'bg-black' : 'bg-gray-300'}`}
    >
      <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all ${on ? 'left-[22px]' : 'left-0.5'}`} />
    </button>
  )

  const sectionHeader = (id: HomepageSectionId) => {
    const idx = config.order.indexOf(id)
    const enabled = config[id].enabled
    return (
      <div className="flex items-center gap-2">
        <div className="flex flex-none items-center gap-1">
          <button type="button" disabled={idx <= 0} onClick={() => moveSection(id, -1)} className="rounded-lg px-2 py-1 text-sm text-gray-500 hover:bg-gray-100 disabled:opacity-30" aria-label={`Đưa nhóm ${HOMEPAGE_SECTION_LABELS[id]} lên trên`}>↑</button>
          <button type="button" disabled={idx >= config.order.length - 1} onClick={() => moveSection(id, 1)} className="rounded-lg px-2 py-1 text-sm text-gray-500 hover:bg-gray-100 disabled:opacity-30" aria-label={`Đưa nhóm ${HOMEPAGE_SECTION_LABELS[id]} xuống dưới`}>↓</button>
        </div>
        <div className="min-w-0 flex-1">
          <h3 className="text-sm font-bold text-gray-900">{idx + 1}. {HOMEPAGE_SECTION_LABELS[id]}</h3>
          <p className="text-[11px] text-gray-400">{enabled ? 'Đang hiện trên trang chủ' : 'Đang ẩn khỏi trang chủ'}</p>
        </div>
        {switchBtn(enabled, () => setConfig(prev => ({ ...prev, [id]: { ...prev[id], enabled: !prev[id].enabled } })), `Ẩn hiện nhóm ${HOMEPAGE_SECTION_LABELS[id]}`)}
      </div>
    )
  }

  const titleField = (id: HomepageSectionId) => (
    <div className="mt-3">
      <label className="text-[11px] font-bold text-gray-400">Tên nhóm hiển thị</label>
      <input
        type="text"
        value={config[id].title}
        onChange={e => setConfig(prev => ({ ...prev, [id]: { ...prev[id], title: e.target.value } }))}
        className="mt-1 w-full rounded-xl border border-gray-100 bg-gray-50 px-3 py-2 text-sm font-semibold outline-none"
      />
    </div>
  )

  const limitField = (id: 'gift' | 'latest') => (
    <div className="mt-3">
      <label className="text-[11px] font-bold text-gray-400">Số khóa tối đa</label>
      <select
        value={config[id].limit}
        onChange={e => {
          const limit = Number(e.target.value) as 3 | 6 | 9
          setConfig(prev => {
            const next = { ...prev, [id]: { ...prev[id], limit } }
            if (id === 'gift' && next.gift.picks.length > limit) {
              next.gift = { ...next.gift, picks: next.gift.picks.slice(0, limit) }
            }
            return next
          })
        }}
        className="mt-1 w-full rounded-xl border border-gray-100 bg-gray-50 px-3 py-2 text-sm font-semibold outline-none"
      >
        <option value={3}>3 khóa</option>
        <option value={6}>6 khóa</option>
        <option value={9}>9 khóa</option>
      </select>
    </div>
  )

  return (
    <div className="mx-auto max-w-3xl space-y-4 p-4">
      <div className="rounded-2xl bg-white p-4 shadow-sm">
        <h2 className="text-sm font-bold text-gray-900">Nhóm khóa học trên trang chủ</h2>
        <p className="mt-0.5 text-xs leading-relaxed text-gray-500">
          Thứ tự nhóm ở đây cũng là thứ tự ưu tiên chống trùng: nhóm ở trên lấy khóa trước, nhóm ở dưới không hiện lại khóa đó.
          Nhóm bị ẩn sẽ không giữ khóa — khóa của nhóm đó chảy xuống các nhóm còn hiện ở dưới.
        </p>
      </div>

      {config.order.map(id => (
        <div key={id} className="rounded-2xl bg-white p-4 shadow-sm">
          {sectionHeader(id)}
          {titleField(id)}

          {id === 'gift' && (
            <>
              {limitField('gift')}
              <p className="mt-3 text-[11px] font-bold text-gray-400">
                Chọn khóa ghim — thứ tự tích chọn là thứ tự hiển thị (đã chọn {config.gift.picks.length}/{config.gift.limit})
              </p>
              <div className="mt-2 max-h-72 divide-y divide-gray-100 overflow-y-auto">
                {courses.map(course => {
                  const pickIdx = config.gift.picks.indexOf(course.id)
                  const picked = pickIdx >= 0
                  return (
                    <div key={course.id} className="flex items-center gap-2 py-2">
                      <div className="min-w-0 flex-1">
                        <p className={`truncate text-sm font-semibold ${picked ? 'text-gray-900' : 'text-gray-500'}`}>{course.name}</p>
                        <p className="text-[11px] text-gray-400">{course.category}{course.pin > 0 && !picked ? ` · Đang ghim vị trí ${course.pin}` : ''}</p>
                      </div>
                      {picked && <span className="flex-none rounded-full bg-black px-2 py-0.5 text-[10px] font-bold text-yellow-400">Vị trí {pickIdx + 1}</span>}
                      {switchBtn(picked, () => togglePick(course.id), `Chọn khóa ${course.name} vào nhóm Quà tặng từ trái tim`)}
                    </div>
                  )
                })}
                {courses.length === 0 && <p className="py-3 text-xs text-gray-400">Chưa tải được danh sách khóa học.</p>}
              </div>
            </>
          )}

          {id === 'latest' && (
            <>
              {limitField('latest')}
              <div className="mt-3">
                <label className="text-[11px] font-bold text-gray-400">Tiêu chí “mới”</label>
                <select
                  value={config.latest.criteria}
                  onChange={e => setConfig(prev => ({ ...prev, latest: { ...prev.latest, criteria: e.target.value as HomepageSectionsConfig['latest']['criteria'] } }))}
                  className="mt-1 w-full rounded-xl border border-gray-100 bg-gray-50 px-3 py-2 text-sm font-semibold outline-none"
                >
                  <option value="updated">Vừa sửa / cập nhật gần nhất</option>
                  <option value="created">Mới tạo gần nhất</option>
                  <option value="lesson">Mới thêm bài học gần nhất (tạm tính theo lần sửa khóa gần nhất)</option>
                </select>
              </div>
            </>
          )}

          {id === 'mine' && (
            <>
              <p className="mt-3 text-xs leading-relaxed text-gray-500">
                Nhóm này tự động theo ghi danh của từng học viên, không chọn khóa ở đây. Khóa đang học có bài học và bài tập luôn lên trước,
                khóa chỉ có bài học tiếp theo, khóa chưa có bài học xuống cuối.
              </p>
              <div className="mt-3">
                <label className="text-[11px] font-bold text-gray-400">Trong cùng một hạng, xếp theo</label>
                <select
                  value={config.mine.sort}
                  onChange={e => setConfig(prev => ({ ...prev, mine: { ...prev.mine, sort: e.target.value as HomepageSectionsConfig['mine']['sort'] } }))}
                  className="mt-1 w-full rounded-xl border border-gray-100 bg-gray-50 px-3 py-2 text-sm font-semibold outline-none"
                >
                  <option value="recent">Lần học gần đây nhất</option>
                  <option value="started">Ngày ghi danh mới nhất</option>
                  <option value="progress">Tiến độ sắp hoàn thành trước</option>
                </select>
              </div>
              <div className="mt-3 flex items-center justify-between gap-3">
                <p className="text-sm font-semibold text-gray-900">Hiện khóa đã hoàn thành <span className="block text-[11px] font-normal text-gray-400">Ẩn dưới nút xem thêm trong nhóm</span></p>
                {switchBtn(config.mine.showCompleted, () => setConfig(prev => ({ ...prev, mine: { ...prev.mine, showCompleted: !prev.mine.showCompleted } })), 'Hiện khóa đã hoàn thành')}
              </div>
            </>
          )}

          {id === 'all' && (
            <>
              <div className="mt-3">
                <label className="text-[11px] font-bold text-gray-400">Mỗi danh mục hiện trước</label>
                <select
                  value={config.all.perCategory}
                  onChange={e => setConfig(prev => ({ ...prev, all: { ...prev.all, perCategory: Number(e.target.value) as 2 | 3 | 6 } }))}
                  className="mt-1 w-full rounded-xl border border-gray-100 bg-gray-50 px-3 py-2 text-sm font-semibold outline-none"
                >
                  <option value={2}>2 khóa</option>
                  <option value={3}>3 khóa</option>
                  <option value={6}>6 khóa</option>
                </select>
              </div>
              <div className="mt-3 flex items-center justify-between gap-3">
                <p className="text-sm font-semibold text-gray-900">Loại khóa đã hiện ở nhóm trên <span className="block text-[11px] font-normal text-gray-400">Tắt thì khóa có thể hiện lại trong nhóm này</span></p>
                {switchBtn(config.all.dedupe, () => setConfig(prev => ({ ...prev, all: { ...prev.all, dedupe: !prev.all.dedupe } })), 'Loại khóa đã hiện ở nhóm trên')}
              </div>
              <p className="mt-3 text-[11px] leading-relaxed text-gray-400">
                Lưu ý: nếu từng trang thương hiệu có đặt riêng tên cho nhóm này, tên riêng của trang đó vẫn được ưu tiên hơn tên ở đây.
              </p>
            </>
          )}
        </div>
      ))}

      <div className="rounded-2xl bg-white p-4 shadow-sm">
        <h3 className="text-sm font-bold text-gray-900">Xem trước</h3>
        <div className="mt-3 space-y-3">
          {config.order.map(id => {
            if (!config[id].enabled) {
              return (
                <div key={id} className="rounded-xl bg-gray-50 px-3 py-2">
                  <p className="text-xs font-bold text-gray-400">{config[id].title} — đang ẩn</p>
                </div>
              )
            }
            return (
              <div key={id} className="rounded-xl border border-gray-100 px-3 py-2">
                <p className="text-xs font-bold text-gray-900">{config[id].title}</p>
                {id === 'gift' && (
                  preview.giftList.length > 0
                    ? <p className="mt-1 text-xs leading-relaxed text-gray-500">{preview.giftList.map(c => c.name).join(' · ')}</p>
                    : <p className="mt-1 text-xs text-gray-400">Chưa có khóa nào được chọn.</p>
                )}
                {id === 'latest' && (
                  preview.latestList.length > 0
                    ? <p className="mt-1 text-xs leading-relaxed text-gray-500">{preview.latestList.map(c => c.name).join(' · ')}</p>
                    : <p className="mt-1 text-xs text-gray-400">Chưa có khóa nào phù hợp.</p>
                )}
                {id === 'mine' && <p className="mt-1 text-xs text-gray-400">Tự động theo từng học viên — chỉ hiện khi học viên đã có khóa học.</p>}
                {id === 'all' && (
                  preview.allGroups.length > 0
                    ? <p className="mt-1 text-xs leading-relaxed text-gray-500">{preview.allGroups.map(([cat, count]) => `${cat}: ${count} khóa`).join(' · ')}</p>
                    : <p className="mt-1 text-xs text-gray-400">Không còn khóa nào cho nhóm này.</p>
                )}
              </div>
            )
          })}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2 pb-6">
        <button
          type="button"
          onClick={() => void save()}
          disabled={saving}
          className="rounded-xl bg-black px-5 py-2.5 text-sm font-bold text-yellow-400 shadow-sm disabled:opacity-50"
        >
          {saving ? 'Đang lưu…' : 'Lưu cấu hình'}
        </button>
        <button
          type="button"
          onClick={resetDefault}
          className="rounded-xl bg-gray-100 px-4 py-2.5 text-sm font-semibold text-gray-600"
        >
          Về mặc định
        </button>
        {message && <p className="w-full text-xs text-gray-600">{message}</p>}
      </div>
    </div>
  )
}
