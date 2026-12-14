'use client'

import { FormEvent, ReactNode, useCallback, useEffect, useRef, useState } from 'react'
import { useManagementFrame } from '@/components/layout/ManagementFrameContext'
import { useSearchParams } from 'next/navigation'
import { Bell, BookOpenText, CalendarClock, Check, ChevronLeft, ChevronRight, BarChart3, GitBranch, LayoutGrid, List, Loader2, Menu, MessageCircle, Plus, RefreshCw, Search, Settings, Users, X, Handshake } from 'lucide-react'
import CrmDataTools, { CrmWebsitePanel, integrationRequest } from './CrmDataTools'
import CrmPhaseThree, { CrmEmailConsent } from './CrmPhaseThree'
import CrmStudents from './CrmStudents'
import CrmContactList, { CrmLearning } from './CrmContactList'
import CrmCareForm from './CrmCareForm'
import CrmRequests from './CrmRequests'
import CrmDrawer from './CrmDrawer'
import CrmOverview from './CrmOverview'
import CrmToday from './CrmToday'
import CrmCareToday from './CrmCareToday'
import CrmCareTemplates from './CrmCareTemplates'
import CrmCareZalo from './CrmCareZalo'
import { CARE_ZALO_DIRECT_ENABLED } from '@/lib/care/zalo-direct-shared'
import CrmPartners from './CrmPartners'
import {
  ACTIVITY_LABELS, CRM_STAGES, CrmContactView, CrmDetail, CrmOpportunityView, CrmOwner, CrmStageValue,
  CrmTaskView, formatCrmDate, isOpenStage, STAGE_LABELS, vietnamInputToIso,
} from '@/lib/crm/shared'

const input = 'w-full min-h-11 rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500'
const button = 'inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-emerald-700 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-800 disabled:opacity-50'
const secondary = 'inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm hover:bg-slate-100 disabled:opacity-50'
const money = (value: number) => value.toLocaleString('vi-VN') + ' đ'
type Command = Record<string, unknown>
type TasksResult = { tasks: (CrmTaskView & { contact: { id: number; name: string; owner: CrmOwner | null } })[]; total: number; stats: { overdue: number; today: number; unscheduled: number } }

async function request<T>(url: string, options?: RequestInit): Promise<T> {
  const response = await fetch(url, { ...options, cache: 'no-store' })
  const data = await response.json()
  if (!response.ok) throw new Error(data.error || 'Không thể xử lý yêu cầu.')
  return data as T
}
function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className="block space-y-1.5 text-sm font-medium text-slate-700"><span>{label}</span>{children}</label>
}
function Modal({ title, children, onClose }: { title: string; children: ReactNode; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => { const dialog = ref.current; dialog?.showModal(); return () => dialog?.close() }, [])
  return <dialog ref={ref} aria-label={title} onCancel={event => { event.preventDefault(); onClose() }} className="m-auto max-h-[94dvh] w-[calc(100%_-_1rem)] max-w-3xl overflow-y-auto rounded-2xl bg-slate-50 p-0 shadow-2xl backdrop:bg-black/50">
    <div className="sticky top-0 z-10 flex items-center justify-between border-b bg-white px-4 py-3"><h2 className="font-bold text-slate-900">{title}</h2><button className={secondary} aria-label="Đóng" onClick={onClose}><X size={18} /></button></div>
    <div className="space-y-4 p-4 sm:p-6">{children}</div>
  </dialog>
}
function Pagination({ page, total, onPage }: { page: number; total: number; onPage: (page: number) => void }) {
  const pages = Math.max(1, Math.ceil(total / 20))
  return <div className="flex items-center justify-between gap-2 py-4 text-sm"><span>{total} kết quả · Trang {page}/{pages}</span><div className="flex gap-2"><button aria-label="Trang trước" className={secondary} disabled={page <= 1} onClick={() => onPage(page - 1)}><ChevronLeft size={18} /></button><button aria-label="Trang sau" className={secondary} disabled={page >= pages} onClick={() => onPage(page + 1)}><ChevronRight size={18} /></button></div></div>
}

// Complete contact editor; a caregiver cannot change assignment in the UI or API.
function ContactEditor({ contact, owners, actorId, isAdmin, busy, onSave, onCancel }: {
  contact?: CrmContactView; owners: CrmOwner[]; actorId: number; isAdmin: boolean; busy: boolean;
  onSave: (data: Command) => Promise<boolean>; onCancel: () => void;
}) {
  const [name, setName] = useState(contact?.name || '')
  const [email, setEmail] = useState(contact?.email || '')
  const [phone, setPhone] = useState(contact?.phone || '')
  const [source, setSource] = useState(contact?.source || 'Nhập tay')
  const [needs, setNeeds] = useState(contact?.needs || '')
  const [tags, setTags] = useState(contact?.tags.join(', ') || '')
  const [owner, setOwner] = useState(String(contact ? (contact.ownerId ?? '') : actorId))
  const [archived, setArchived] = useState(contact?.archived || false)
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    await onSave({ name, email, phone, source, needs, tags: tags.split(',').map(tag => tag.trim()).filter(Boolean), ownerId: owner === '' ? null : Number(owner), archived })
  }
  return <form onSubmit={submit} className="space-y-4 rounded-2xl border border-slate-200 bg-white p-4">
    <div className="grid gap-4 sm:grid-cols-2">
      <Field label="Họ tên *"><input readOnly={!!(contact?.studentProfile || contact?.linkedUserId != null)} autoFocus required maxLength={150} className={input} value={name} onChange={e => setName(e.target.value)} /></Field>
      <Field label="Nguồn khách *"><input required maxLength={100} className={input} value={source} onChange={e => setSource(e.target.value)} placeholder="Facebook, người giới thiệu…" /></Field>
      <Field label="Email"><input readOnly={!!(contact?.studentProfile || contact?.linkedUserId != null)} type="email" maxLength={254} className={input} value={email} onChange={e => setEmail(e.target.value)} /></Field>
      <Field label="Điện thoại"><input readOnly={!!(contact?.studentProfile || contact?.linkedUserId != null)} type="tel" maxLength={40} className={input} value={phone} onChange={e => setPhone(e.target.value)} placeholder="090… hoặc +84…" /></Field>
      <Field label="Nhãn (cách nhau bằng dấu phẩy)"><input maxLength={600} className={input} value={tags} onChange={e => setTags(e.target.value)} placeholder="Quan tâm AI, Cần tư vấn" /></Field>
      <Field label="Người phụ trách"><select disabled={!isAdmin || contact?.studentProfile} className={input} value={owner} onChange={e => setOwner(e.target.value)}><option value="">Chưa phân công</option>{owners.map(person => <option key={person.id} value={person.id}>{person.name || person.email} · #{person.id}</option>)}</select></Field>
    </div>
    <Field label="Nhu cầu, mục tiêu, ngân sách, thời điểm dự kiến"><textarea maxLength={4000} rows={4} className={input} value={needs} onChange={e => setNeeds(e.target.value)} /></Field>
    <p className="text-xs text-slate-500">{contact?.studentProfile || contact?.linkedUserId != null ? 'Thông tin định danh được khóa với hồ sơ liên kết tài khoản. Chỉ chỉnh dữ liệu chăm sóc. ' : ''}Cần ít nhất email hoặc điện thoại. Khách chưa có tài khoản vẫn được lưu.</p>
    {contact && <label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" checked={archived} onChange={e => setArchived(e.target.checked)} />Lưu trữ khách (giữ toàn bộ lịch sử)</label>}
    <div className="flex gap-2"><button disabled={busy} className={button} type="submit">{busy ? <Loader2 className="animate-spin" size={16} /> : <Check size={16} />}Lưu hồ sơ</button><button type="button" disabled={busy} className={secondary} onClick={onCancel}>Hủy</button></div>
  </form>
}
function OpportunityEditor({ opportunity, contactId, busy, onSave, onCancel }: {
  opportunity?: CrmOpportunityView; contactId: number; busy: boolean; onSave: (data: Command) => Promise<boolean>; onCancel: () => void;
}) {
  const [title, setTitle] = useState(opportunity?.title || '')
  const [stage, setStage] = useState<CrmStageValue>(opportunity?.stage || 'NEW')
  const [amount, setAmount] = useState(String(opportunity?.amount || 0))
  const [reason, setReason] = useState(opportunity?.lostReason || '')
  const [courseId, setCourseId] = useState(String(opportunity?.courseId || ''))
  const [courses, setCourses] = useState<{ id: number; title: string }[]>([])
  useEffect(() => {
    let active = true
    integrationRequest<{ enrollments: { course: { id: number; title: string } }[] }>('?view=website&contactId=' + contactId).then(data => { if (active) setCourses(data.enrollments.map(item => item.course)) }).catch(() => {})
    return () => { active = false }
  }, [contactId])
  return <form className="space-y-3 rounded-xl border border-slate-200 bg-white p-4" onSubmit={async e => { e.preventDefault(); await onSave({ title, stage, amount: Number(amount), lostReason: stage === 'LOST' ? reason : '', courseId: courseId ? Number(courseId) : null }) }}>
    <Field label="Khóa học / dịch vụ đang tư vấn *"><input required maxLength={200} className={input} value={title} onChange={e => setTitle(e.target.value)} /></Field>
    <Field label="Liên kết khóa đã đăng ký (nếu có)"><select className={input} value={courseId} onChange={e => setCourseId(e.target.value)}><option value="">Chưa liên kết / dịch vụ khác</option>{courseId && !courses.some(course => String(course.id) === courseId) && <option value={courseId}>Khóa #{courseId}</option>}{courses.map(course => <option key={course.id} value={course.id}>{course.title}</option>)}</select></Field>
    <div className="grid gap-3 sm:grid-cols-2"><Field label="Bước tư vấn"><select className={input} value={stage} onChange={e => setStage(e.target.value as CrmStageValue)}>{CRM_STAGES.map(key => <option key={key} value={key}>{STAGE_LABELS[key]}</option>)}</select></Field><Field label="Giá trị dự kiến (VNĐ)"><input required type="number" min={0} max={2000000000} step={1} className={input} value={amount} onChange={e => setAmount(e.target.value)} /></Field></div>
    {stage === 'LOST' && <Field label="Lý do chưa thành công *"><textarea required maxLength={1000} className={input} value={reason} onChange={e => setReason(e.target.value)} /></Field>}
    {stage === 'WON' && <p className="text-xs text-slate-500">Đánh dấu chốt thành công thủ công. Đây không phải xác nhận tiền đã thanh toán.</p>}
    <div className="flex gap-2"><button disabled={busy} className={button}>Lưu cơ hội</button><button disabled={busy} type="button" className={secondary} onClick={onCancel}>Hủy</button></div>
  </form>
}
function ActivityForm({ busy, onSave }: { busy: boolean; onSave: (data: Command) => Promise<boolean> }) {
  const [type, setType] = useState('NOTE')
  const [content, setContent] = useState('')
  return <form className="space-y-3" onSubmit={async e => { e.preventDefault(); if (await onSave({ type, content })) setContent('') }}>
    <Field label="Kênh / loại trao đổi"><select className={input} value={type} onChange={e => setType(e.target.value)}>{['NOTE', 'CALL', 'ZALO', 'EMAIL', 'MEETING'].map(key => <option key={key} value={key}>{ACTIVITY_LABELS[key]}</option>)}</select></Field>
    <Field label="Đã biết gì, kết quả trao đổi và việc cần làm tiếp? *"><textarea required maxLength={4000} rows={3} className={input} value={content} onChange={e => setContent(e.target.value)} /></Field>
    <button disabled={busy} className={button}>Lưu trao đổi</button>
    <p className="text-xs text-slate-500">Lưu nhật ký trao đổi; thao tác này không gửi email hay tin nhắn.</p>
  </form>
}
function TaskForm({ busy, onSave }: { busy: boolean; onSave: (data: Command) => Promise<boolean> }) {
  const [title, setTitle] = useState('')
  const [due, setDue] = useState('')
  return <form className="space-y-3" onSubmit={async e => { e.preventDefault(); if (await onSave({ title, dueAt: vietnamInputToIso(due) })) { setTitle(''); setDue('') } }}>
    <Field label="Việc tiếp theo *"><input required maxLength={200} className={input} value={title} onChange={e => setTitle(e.target.value)} placeholder="Gọi lại, gửi lịch học, hỏi phản hồi…" /></Field>
    <Field label="Ngày giờ hẹn (giờ Việt Nam) *"><input required type="datetime-local" className={input} value={due} onChange={e => setDue(e.target.value)} /></Field>
    <button disabled={busy} className={button}>Tạo lịch chăm sóc</button>
  </form>
}

export default function CrmWorkspace() {
  const shared = useManagementFrame()
  const queryView = useSearchParams().get('view')
  const [requestedTab, setTab] = useState<'overview' | 'today' | 'care' | 'templates' | 'zalo' | 'contacts' | 'cards' | 'board' | 'tasks' | 'requests' | 'students' | 'reports' | 'tools' | 'partners'>('overview')
  useEffect(() => { if (queryView === 'requests' || queryView === 'tasks' || queryView === 'contacts' || queryView === 'overview' || queryView === 'today' || queryView === 'care' || queryView === 'templates' || queryView === 'zalo' || queryView === 'partners') setTab(queryView) }, [queryView])
  // Giữ kiểu xem khách hàng khi chuyển qua các mục chức năng khác.
  const [contactView, setContactView] = useState<'contacts' | 'cards'>('contacts')
  const [filtersOpen, setFiltersOpen] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)
  const [newRequests, setNewRequests] = useState<number | null>(null)
  const [contacts, setContacts] = useState<CrmContactView[]>([])
  const [total, setTotal] = useState(0)
  const [owners, setOwners] = useState<CrmOwner[]>([])
  const [actor, setActor] = useState<{ id: number; isAdmin: boolean } | null>(null)
  const tab = (requestedTab === 'partners' && !actor?.isAdmin) || (requestedTab === 'zalo' && !CARE_ZALO_DIRECT_ENABLED) ? 'overview' : requestedTab
  const [tasks, setTasks] = useState<TasksResult>({ tasks: [], total: 0, stats: { today: 0, overdue: 0, unscheduled: 0 } })
  const [query, setQuery] = useState('')
  const [search, setSearch] = useState('')
  const [group, setGroup] = useState<'all' | 'students' | 'consultation' | 'attention'>('attention')
  const [stage, setStage] = useState('')
  const [source, setSource] = useState('')
  const [tag, setTag] = useState('')
  const [owner, setOwner] = useState('')
  const [archived, setArchived] = useState(false)
  const [unscheduled, setUnscheduled] = useState(false)
  const [due, setDue] = useState('all')
  const [page, setPage] = useState(1)
  const [taskPage, setTaskPage] = useState(1)
  const [revision, setRevision] = useState(0)
  const [loading, setLoading] = useState(true)
  const [loadedAt, setLoadedAt] = useState(0)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [create, setCreate] = useState(false)
  const [selected, setSelected] = useState<number | null>(null)
  const [detailTab, setDetailTab] = useState<'summary' | 'learning' | 'requests' | 'history'>('summary')
  const [detail, setDetail] = useState<CrmDetail | null>(null)
  const [detailLoading, setDetailLoading] = useState(false)
  const [editing, setEditing] = useState(false)
  const [care, setCare] = useState(false)
  const [opportunity, setOpportunity] = useState<CrmOpportunityView | 'new' | null>(null)
  const [activityPage, setActivityPage] = useState(1)
  const [taskFormOpen, setTaskFormOpen] = useState(false)
  const [activityFormOpen, setActivityFormOpen] = useState(false)

  useEffect(() => {
    const abort = new AbortController()
    request<{ owners: CrmOwner[]; actor: { id: number; isAdmin: boolean } }>('/api/crm?view=owners', { signal: abort.signal })
      .then(data => { setOwners(data.owners); setActor(data.actor) }).catch(e => { if (!abort.signal.aborted) setError(e.message) })
    return () => abort.abort()
  }, [])
  useEffect(() => {
    const abort = new AbortController()
    const params = new URLSearchParams({ view: 'contacts', page: String(page), q: search, source, tag, group, archived: String(archived) })
    if (stage) params.set('stage', stage)
    if (owner !== '') params.set('ownerId', owner)
    if (unscheduled) params.set('due', 'unscheduled')
    const load = async () => {
      setLoading(true)
      try {
        const [list, taskList] = await Promise.all([
          request<{ contacts: CrmContactView[]; total: number }>('/api/crm?' + params, { signal: abort.signal }),
          request<TasksResult>('/api/crm?view=tasks&due=' + due + '&page=' + taskPage, { signal: abort.signal }),
        ])
        setContacts(list.contacts); setTotal(list.total); setTasks(taskList); setLoadedAt(Date.now())
      } catch (e) { if (!abort.signal.aborted) { setContacts([]); setTotal(0); setTasks({ tasks: [], total: 0, stats: { today: 0, overdue: 0, unscheduled: 0 } }); setError(e instanceof Error ? e.message : 'Không tải được CRM.') } }
      finally { if (!abort.signal.aborted) setLoading(false) }
    }
    void load()
    return () => abort.abort()
  }, [page, taskPage, search, stage, source, tag, group, owner, archived, due, unscheduled, revision])
  useEffect(() => {
    if (selected == null) return
    const abort = new AbortController()
    const load = async () => {
      setDetailLoading(true)
      try { const result = await request<{ contact: CrmDetail }>('/api/crm?view=detail&id=' + selected + '&activityPage=' + activityPage, { signal: abort.signal }); setDetail(result.contact) }
      catch (e) { if (!abort.signal.aborted) { setDetail(null); setError(e instanceof Error ? e.message : 'Không tải được hồ sơ.') } }
      finally { if (!abort.signal.aborted) setDetailLoading(false) }
    }
    void load()
    return () => abort.abort()
  }, [selected, revision, activityPage])

  // Dùng API hiện có để đếm yêu cầu mới trong phạm vi quyền của giáo viên.
  useEffect(() => {
    const abort = new AbortController()
    setNewRequests(null)
    request<{ total: number }>('/api/crm/requests?status=NEW&page=1', { signal: abort.signal })
      .then(data => { if (!abort.signal.aborted) setNewRequests(data.total) })
      .catch(() => { if (!abort.signal.aborted) setNewRequests(null) })
    return () => abort.abort()
  }, [revision, tab])

  const mutate = useCallback(async (command: Command) => {
    setBusy(true); setError(''); setNotice('')
    try {
      await request('/api/crm', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(command) })
      setRevision(value => value + 1); setNotice('Đã lưu thành công.'); return true
    } catch (e) { setError(e instanceof Error ? e.message : 'Không lưu được dữ liệu.'); return false }
    finally { setBusy(false) }
  }, [])
  const open = (id: number) => { setDetailTab('summary'); setSelected(id); setDetail(null); setEditing(false); setCare(false); setTaskFormOpen(false); setActivityFormOpen(false); setOpportunity(null); setActivityPage(1); setError(''); setNotice('') }
  const close = () => { if (!busy) { setSelected(null); setCreate(false); setDetail(null); setEditing(false); setCare(false); setOpportunity(null) } }
  const feedback = <>{error && <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}<button className="ml-3 underline" onClick={() => { setError(''); setRevision(value => value + 1) }}>Tải lại</button></div>}{notice && <p role="status" className="rounded-xl bg-emerald-50 p-3 text-sm text-emerald-800">{notice}</p>}</>
  const resetPage = () => setPage(1)
  const contactCard = (contact: CrmContactView) => <button key={contact.id} onClick={() => open(contact.id)} className="w-full space-y-3 rounded-2xl border border-slate-200 bg-white p-4 text-left shadow-sm hover:border-emerald-500">
    <div className="flex justify-between gap-2"><strong className="break-words text-slate-900">{contact.name}</strong><span className="text-xs text-slate-400">#{contact.id}</span></div>
    <div className="break-all text-sm text-slate-600">{contact.phone || contact.email}</div>
    <div className="flex flex-wrap gap-1">{contact.tags.map(label => <span key={label} className="rounded-md bg-emerald-50 px-2 py-1 text-xs text-emerald-800">{label}</span>)}</div>
    <p className="text-xs text-slate-500">{contact.source} · {contact.owner?.name || contact.owner?.email || 'Chưa phân công'}</p>
    <div className="flex flex-wrap gap-1">{contact.opportunities.map(item => <span key={item.id} className="rounded-md bg-slate-100 px-2 py-1 text-xs">{item.title}: {STAGE_LABELS[item.stage]}</span>)}</div>
    <p className="text-xs text-slate-500">{contact.tasks[0] ? 'Hẹn: ' + formatCrmDate(contact.tasks[0].dueAt) + ' · ' + contact.tasks[0].title : 'Chưa có lịch chăm sóc tiếp theo'}</p>
  </button>

  const customerSection = tab === 'contacts' || tab === 'cards'
  const sectionTitle = tab === 'overview' ? 'Tổng quan' : tab === 'today' ? 'Data hôm nay' : tab === 'care' ? 'Cần chăm hôm nay' : tab === 'templates' ? 'Câu mẫu & hẹn giờ' : tab === 'zalo' ? 'Kênh Zalo (Care Bridge)' : customerSection ? 'Khách hàng / Học viên' : tab === 'partners' ? 'Đối tác WI300' : tab === 'requests' ? 'Yêu cầu & phản hồi' : tab === 'board' ? 'Theo bước tư vấn' : tab === 'students' ? 'Đồng bộ học viên' : tab === 'reports' ? 'Báo cáo' : tab === 'tools' ? 'Cài đặt CRM' : 'Công việc'

  return <main className="mx-auto min-h-[75dvh] max-w-[1600px] bg-slate-50/80 p-3 text-slate-800 sm:p-6">
    <div className={shared ? "min-w-0 space-y-4" : "grid items-start gap-4 lg:grid-cols-[224px_minmax(0,1fr)] lg:gap-6"}>
      {/* Menu chức năng nằm bên trái; trên điện thoại có thể thu gọn. */}
      <aside className={shared ? "min-w-0 rounded-xl border border-brk-outline bg-white p-2" : "rounded-2xl border border-slate-200 bg-white p-3 lg:sticky lg:top-20"}>
        <div className={shared ? "hidden" : "flex items-center justify-between gap-2 px-2 py-2"}>
          <p className="font-bold text-emerald-800">CRM · Chăm sóc</p>
          <button type="button" className={secondary + ' lg:hidden'} aria-label="Mở hoặc đóng menu CRM" aria-expanded={menuOpen} aria-controls="crm-sidebar-menu" onClick={() => setMenuOpen(value => !value)}><Menu size={18} />Menu</button>
        </div>
        <nav id="crm-sidebar-menu" aria-label="Các mục CRM" className={shared ? 'flex gap-1 overflow-x-auto' : (menuOpen ? 'grid' : 'hidden') + ' mt-2 gap-1 lg:grid'}>
          {([
            { key: 'overview', label: 'Tổng quan', icon: LayoutGrid },
            { key: 'today', label: 'Data hôm nay', icon: CalendarClock },
            { key: 'care', label: 'Cần chăm hôm nay', icon: Bell },
            { key: 'templates', label: 'Câu mẫu & hẹn giờ', icon: BookOpenText },
            { key: 'zalo', label: 'Kênh Zalo', icon: MessageCircle },
            { key: 'contacts', label: 'Khách hàng / Học viên', icon: Users },
            { key: 'requests', label: 'Yêu cầu & phản hồi', icon: MessageCircle },
            { key: 'partners', label: 'Đối tác WI300', icon: Handshake },
            { key: 'board', label: 'Tư vấn & công việc', icon: GitBranch },
            { key: 'reports', label: 'Báo cáo', icon: BarChart3 },
            { key: 'tools', label: 'Cài đặt CRM', icon: Settings },
          ] as const).filter(item => (item.key !== 'partners' || actor?.isAdmin) && (item.key !== 'zalo' || CARE_ZALO_DIRECT_ENABLED)).map(item => {
            const active = item.key === 'contacts' ? customerSection : item.key === 'board' ? tab === 'board' || tab === 'tasks' : item.key === 'tools' ? tab === 'tools' || tab === 'students' : tab === item.key
            const Icon = item.icon
            const count = item.key === 'requests' ? newRequests : item.key === 'board' ? tasks.stats.overdue || tasks.stats.today : null
            return <button key={item.key} type="button" aria-current={active ? 'page' : undefined} className={(shared ? 'shrink-0 ' : '') + 'flex min-h-12 ' + (shared ? '' : 'w-full ') + 'items-center gap-3 rounded-xl px-3 py-3 text-left text-sm focus-visible:outline-2 focus-visible:outline-emerald-600 ' + (active ? 'bg-emerald-50 font-semibold text-emerald-900 ring-1 ring-inset ring-emerald-100' : 'text-slate-600 hover:bg-slate-100')} onClick={() => { setTab(item.key === 'contacts' ? contactView : item.key === 'tools' && !actor?.isAdmin ? 'students' : item.key); if (item.key === 'board') { setGroup('all'); setUnscheduled(false); setPage(1) } setMenuOpen(false) }}>
              <Icon size={18} className="shrink-0" /><span className="min-w-0 flex-1">{item.label}</span>
              {count != null && count > 0 && <span aria-label={item.key === 'requests' ? count + ' yêu cầu mới' : count + (tasks.stats.overdue ? ' công việc quá hạn' : ' công việc đến hạn hôm nay')} className={'shrink-0 rounded-full px-2 py-0.5 text-xs font-bold ' + (active ? 'bg-white text-emerald-800' : 'bg-amber-100 text-amber-900')}>{count}</span>}
            </button>
          })}
        </nav>
        <p className={shared ? "hidden" : "hidden px-2 pt-3 text-xs leading-relaxed text-slate-500 lg:block"}>Ưu tiên yêu cầu mới và công việc đến hạn.</p>
      </aside>
      <section aria-label={sectionTitle} className="min-w-0 space-y-5">
    <div className="flex flex-wrap items-center justify-between gap-3"><div><p className="mb-1 text-xs font-medium text-slate-400">CRM · Chăm sóc & hỗ trợ</p><h1 className="text-xl font-semibold tracking-tight sm:text-2xl">{sectionTitle}</h1><p className="mt-1 text-xs leading-5 text-slate-500">{tab === "overview" ? "Yêu cầu chờ phản hồi, lịch đến hạn và những cập nhật mới nhất." : tab === "today" ? "Hồ sơ, yêu cầu và tài khoản mới đăng ký hôm nay, theo giờ Việt Nam." : tab === "care" ? "Học viên có tín hiệu cần chăm sóc hôm nay theo 6 luật R1–R6, xếp theo điểm nguy cơ." : tab === "templates" ? "Thư viện câu mẫu dùng chung cho mọi kênh chăm sóc và các hẹn giờ theo dõi đang chờ — học viên phản hồi là hẹn tự hủy." : tab === "zalo" ? "Hàng đợi lệnh gửi qua nick Zalo phụ do Care Bridge thực thi, trạng thái cầu nối và tin Zalo đến đã về CRM." : tab === "partners" ? "Theo dõi doanh nghiệp, giảng viên và kết quả hợp tác." : "Thông tin và công việc trong phạm vi phụ trách của bạn."}</p></div>{customerSection && <button disabled={!actor || busy} className={button} onClick={() => { setCreate(true); setError(''); setNotice('') }}><Plus size={18} />Thêm khách tư vấn</button>}</div>
    {feedback}
    {(tab === 'tasks' || tab === 'board') && <div className="grid grid-cols-3 gap-2 sm:gap-4">{[
      { label: 'Việc hôm nay', value: tasks.stats.today, run: () => { setTab('tasks'); setDue('today'); setTaskPage(1) } },
      { label: 'Việc quá hạn', value: tasks.stats.overdue, run: () => { setTab('tasks'); setDue('overdue'); setTaskPage(1) } },
      { label: 'Cần lịch tiếp theo', value: tasks.stats.unscheduled, run: () => { setTab('contacts'); setUnscheduled(true); setGroup('all'); setArchived(false); setStage(''); setSource(''); setTag(''); setOwner(''); setSearch(''); setQuery(''); setPage(1) } },
    ].map(item => <button key={item.label} className="rounded-2xl border border-slate-200 bg-white p-3 text-left sm:p-4" onClick={item.run}><div className="text-2xl font-bold text-emerald-800">{item.value}</div><div className="mt-1 text-xs sm:text-sm">{item.label}</div></button>)}</div>}
    {customerSection && <div className="flex flex-wrap items-center justify-between gap-3">
      {customerSection && <p className="text-xs text-slate-500">Xem khóa học, tiến độ và việc chăm sóc tiếp theo.</p>}
      {/* Hai kiểu xem dùng chung danh sách, bộ lọc và phân trang. */}
      {customerSection && <div role="group" aria-label="Kiểu xem khách hàng" className="ml-auto flex flex-wrap gap-1 rounded-xl border border-slate-200 bg-white p-1">
        {([{ key: 'contacts', label: 'Danh sách', icon: List }, { key: 'cards', label: 'Dạng thẻ', icon: LayoutGrid }] as const).map(item => <button key={item.key} type="button" aria-pressed={tab === item.key} className={tab === item.key ? button : secondary} onClick={() => { setContactView(item.key); setTab(item.key) }}><item.icon size={16} />{item.label}</button>)}
      </div>}
    </div>}
    {/* Giữ component đồng bộ được mount để bảo toàn hành vi cập nhật học viên khi vào CRM. */}
    <div hidden={tab !== 'students'}>
      {actor && <CrmStudents actorId={actor.id} isAdmin={actor.isAdmin} onChanged={() => setRevision(value => value + 1)} />}
    </div>
    {(tab === 'board' || tab === 'tasks') && <div className="flex gap-2">{([{ id: 'board', label: 'Cơ hội tư vấn' }, { id: 'tasks', label: 'Công việc & lịch hẹn' }] as const).map(item => <button key={item.id} className={tab === item.id ? button : secondary} onClick={() => setTab(item.id)}>{item.label}</button>)}</div>}
    {(tab === 'tools' || tab === 'students') && <div className="flex flex-wrap gap-2"><button className={tab === 'students' ? button : secondary} onClick={() => setTab('students')}>Đồng bộ học viên</button>{actor?.isAdmin && <button className={tab === 'tools' ? button : secondary} onClick={() => setTab('tools')}>Dữ liệu & tự động hóa</button>}</div>}
    {tab === 'overview' ? <CrmOverview revision={revision} onOpen={open} onTasks={value => { setTab('tasks'); setDue(value); setTaskPage(1) }} /> : tab === 'today' ? <CrmToday revision={revision} isAdmin={actor?.isAdmin} onOpen={open} /> : tab === 'care' ? <CrmCareToday revision={revision} /> : tab === 'templates' ? <CrmCareTemplates revision={revision} /> : tab === 'zalo' ? <CrmCareZalo revision={revision} /> : tab === 'partners' ? <CrmPartners owners={owners} isAdmin={actor?.isAdmin} revision={revision} /> : tab === 'students' ? <p className="rounded-xl bg-emerald-50 p-4 text-sm text-emerald-900">Học viên đăng ký khóa của giáo viên nào sẽ được đồng bộ vào CRM của giáo viên đó. Xem kết quả trong mục Khách hàng / Học viên.</p> : tab === 'reports' ? actor && <div className="space-y-5"><CrmOverview report revision={revision} onOpen={open} onTasks={value => { setTab('tasks'); setDue(value); setTaskPage(1) }} /><CrmPhaseThree key="reports" section="reports" isAdmin={actor.isAdmin} owners={owners} onChanged={() => setRevision(value => value + 1)} onOpen={open} onUnscheduled={() => { setTab('contacts'); setUnscheduled(true); setGroup('all'); setPage(1) }} /></div> : tab === 'tools' ? actor?.isAdmin && <div className="space-y-4"><p className="text-sm text-slate-500">Nhập khách, kết nối form website, chuẩn bị email và thiết lập tự động hóa.</p><CrmDataTools owners={owners} actorId={actor.id} onChanged={() => setRevision(value => value + 1)} /><CrmPhaseThree key="tools" section="tools" isAdmin owners={owners} onChanged={() => setRevision(value => value + 1)} onOpen={open} onUnscheduled={() => { setTab('contacts'); setUnscheduled(true); setGroup('all'); setPage(1) }} /></div> : tab === 'requests' ? <CrmRequests owners={owners} isAdmin={actor?.isAdmin} onChanged={() => setRevision(v => v + 1)} onOpen={open} /> : tab !== 'tasks' ? <>
      {customerSection && <div className="space-y-2"><div role="group" aria-label="Nhóm khách hàng" className="flex gap-2 overflow-x-auto pb-1 [&>button]:shrink-0">{([{ key: 'attention', label: 'Cần theo dõi' }, { key: 'all', label: 'Tất cả hồ sơ' }, { key: 'students', label: 'Học viên' }, { key: 'consultation', label: 'Khách cần tư vấn' }] as const).map(item => <button key={item.key} type="button" aria-pressed={group === item.key} className={group === item.key ? button : secondary} onClick={() => { setGroup(item.key); setPage(1) }}>{item.label}</button>)}</div><p className="text-xs text-slate-500">{group === 'attention' ? 'Có yêu cầu đang mở, công việc chưa hoàn thành hoặc cơ hội tư vấn đang theo dõi.' : group === 'students' ? 'Hồ sơ học viên đồng bộ và khách đã liên kết tài khoản có đăng ký khóa học trong phạm vi phụ trách.' : group === 'consultation' ? 'Có cơ hội tư vấn chưa kết thúc. Học viên cũng có thể thuộc nhóm này khi cần tư vấn thêm.' : 'Tất cả hồ sơ trong phạm vi phụ trách và bộ lọc hiện tại.'}</p></div>}
      <form className="grid items-end gap-3 rounded-2xl border border-slate-200 bg-white p-3 sm:p-4 lg:grid-cols-[minmax(0,1fr)_auto]" onSubmit={e => { e.preventDefault(); setSearch(query); resetPage() }}>
        <Field label="Tìm tên, email hoặc điện thoại"><div className="flex gap-2"><input className={input} value={query} onChange={e => setQuery(e.target.value)} maxLength={150} /><button aria-label="Tìm khách" className={secondary}><Search size={18} /></button></div></Field>
        <button type="button" aria-expanded={filtersOpen} aria-controls="crm-contact-filters" className={secondary + ' w-full sm:w-auto'} onClick={() => setFiltersOpen(value => !value)}>{filtersOpen ? 'Thu gọn bộ lọc' : 'Lọc thêm'}{(stage || source || tag || owner || archived || unscheduled) && ' · Đang lọc'}</button>
        <div id="crm-contact-filters" className={(filtersOpen ? 'grid' : 'hidden') + ' gap-3 sm:grid-cols-2 lg:col-span-2 xl:grid-cols-3'}>
        <Field label="Bước tư vấn"><select className={input} value={stage} onChange={e => { setStage(e.target.value); resetPage() }}><option value="">Tất cả bước</option>{CRM_STAGES.map(key => <option key={key} value={key}>{STAGE_LABELS[key]}</option>)}</select></Field>
        <Field label="Nguồn khách"><input maxLength={100} className={input} value={source} onChange={e => { setSource(e.target.value); resetPage() }} /></Field>
        <Field label="Nhãn chính xác"><input maxLength={40} className={input} value={tag} onChange={e => { setTag(e.target.value); resetPage() }} /></Field>
        {actor?.isAdmin && <Field label="Người phụ trách"><select className={input} value={owner} onChange={e => { setOwner(e.target.value); resetPage() }}><option value="">Tất cả người phụ trách</option>{owners.map(item => <option key={item.id} value={item.id}>{item.name || item.email}</option>)}</select></Field>}
        <label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" checked={archived} onChange={e => { setArchived(e.target.checked); resetPage() }} />Xem khách đã lưu trữ</label>
        <label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" checked={unscheduled} onChange={e => { setUnscheduled(e.target.checked); resetPage() }} />Đang tư vấn, chưa có lịch tiếp theo</label>
              </div>
      </form>
      {loading ? <div role="status" className="flex justify-center p-10"><Loader2 className="animate-spin" />Đang tải…</div> : contacts.length === 0 ? <p className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-slate-500">Chưa có khách phù hợp. Hãy thêm khách hoặc thay đổi bộ lọc.</p> : tab === 'contacts' ? <CrmContactList contacts={contacts} now={loadedAt} onOpen={open} onEdit={id => { open(id); setEditing(true) }} onCare={id => { open(id); setCare(true) }} onRequests={id => { open(id); setDetailTab('requests') }} onLearning={id => { open(id); setDetailTab('learning') }} /> : tab === 'cards' ? <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{contacts.map(contactCard)}</div> : <>
        <p className="text-sm text-slate-500">Bảng hiển thị các cơ hội của khách trên trang hiện tại (20 khách mỗi trang). Một khách có thể có nhiều cơ hội.</p>
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">{CRM_STAGES.map(key => {
          const items = contacts.flatMap(contact => contact.opportunities.filter(item => item.stage === key).map(item => ({ contact, item })))
          return <section key={key} className="rounded-2xl bg-slate-100 p-3"><h2 className="mb-3 flex justify-between text-sm font-bold"><span>{STAGE_LABELS[key]}</span><span>{items.length}</span></h2><div className="space-y-2">{items.map(({ contact, item }) => <button key={item.id} onClick={() => open(contact.id)} className="w-full rounded-xl border border-slate-200 bg-white p-3 text-left"><strong className="block text-sm">{item.title}</strong><span className="mt-1 block text-xs text-slate-500">{contact.name}</span><span className="mt-2 block text-sm text-emerald-800">{money(item.amount)}</span></button>)}{!items.length && <p className="text-xs text-slate-400">Chưa có cơ hội trên trang này</p>}</div></section>
        })}</div>
      </>}
      <Pagination page={page} total={total} onPage={setPage} />
    </> : <>
      <Field label="Lọc công việc"><select className={input + ' max-w-sm'} value={due} onChange={e => { setDue(e.target.value); setTaskPage(1) }}>{[['all', 'Tất cả việc chưa hoàn thành'], ['today', 'Đến hạn hôm nay'], ['overdue', 'Đã quá hạn'], ['done', 'Đã hoàn thành']].map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></Field>
      {loading ? <p role="status">Đang tải công việc…</p> : <div className="space-y-3">{tasks.tasks.map(task => <article key={task.id} className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4"><button className="min-w-0 flex-1 text-left" onClick={() => open(task.contactId)}><strong className="block break-words">{task.title}</strong><span className="text-sm text-slate-500">{task.contact.name} · {task.contact.owner?.name || 'Chưa phân công'}</span><span className={'mt-1 block text-xs ' + (!task.completedAt && new Date(task.dueAt).getTime() < loadedAt ? 'text-red-700' : 'text-slate-500')}>{formatCrmDate(task.dueAt)} · giờ Việt Nam</span></button><button disabled={busy} className={secondary} onClick={() => void mutate({ action: 'task.toggle', contactId: task.contactId, taskId: task.id, completed: !task.completedAt })}>{task.completedAt ? 'Mở lại' : 'Hoàn thành'}</button></article>)}{tasks.tasks.length === 0 && <p className="rounded-xl bg-white p-6">Không có công việc phù hợp.</p>}</div>}
      <Pagination page={taskPage} total={tasks.total} onPage={setTaskPage} />
    </>}
      </section>
    </div>

    {create && actor && <Modal title="Thêm khách tư vấn" onClose={close}>{feedback}<p className="text-sm text-slate-600">Ghi nhận người đang quan tâm đến khóa học của bạn. Thao tác này không tạo tài khoản hoặc đăng ký khóa học, và không tự cấp quyền nhận email marketing.</p><ContactEditor owners={owners} actorId={actor.id} isAdmin={actor.isAdmin} busy={busy} onCancel={close} onSave={async data => { const ok = await mutate({ action: 'contact.create', data }); if (ok) { setCreate(false); setPage(1) } return ok }} /></Modal>}
    {selected != null && <CrmDrawer title={detail?.name || 'Hồ sơ khách'} onClose={close}>{feedback}{detailLoading ? <p role="status">Đang tải hồ sơ…</p> : detail && actor ? <>
      <nav aria-label="Các phần hồ sơ CRM" className="flex gap-1 overflow-x-auto border-b pb-3">{([{ id: 'summary', label: 'Tóm tắt' }, { id: 'requests', label: 'Yêu cầu' }, { id: 'learning', label: 'Học tập' }, { id: 'history', label: 'Lịch sử' }] as const).map(item => <button key={item.id} aria-pressed={detailTab === item.id} className={(detailTab === item.id ? button : secondary) + ' shrink-0'} onClick={() => setDetailTab(item.id)}>{item.label}</button>)}</nav>
      <div hidden={detailTab !== 'summary'} className="space-y-4">
      <div className="flex flex-wrap justify-between gap-2"><span className="text-sm text-slate-500">#{detail.id} · {detail.archived ? 'Đã lưu trữ' : 'Đang chăm sóc'}</span><button disabled={busy} className={secondary} onClick={() => setEditing(!editing)}>{editing ? 'Đóng chỉnh sửa' : 'Chỉnh hồ sơ CRM'}</button></div>
      {!detail.archived && <button disabled={busy} className={button} onClick={() => setCare(!care)}>Ghi nhận trao đổi</button>}
      {care && !detail.archived && <CrmCareForm key={detail.version} contact={detail} busy={busy} onCancel={() => setCare(false)} onSave={async command => { const ok = await mutate(command); if (ok) setCare(false); return ok }} />}
      {editing ? <ContactEditor key={detail.version} contact={detail} owners={owners} actorId={actor.id} isAdmin={actor.isAdmin} busy={busy} onCancel={() => setEditing(false)} onSave={async data => { const ok = await mutate({ action: 'contact.update', contactId: detail.id, version: detail.version, data }); if (ok) setEditing(false); return ok }} /> : <section className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4">
        <div className="flex flex-wrap gap-3 text-sm">{detail.phone && <a className="text-emerald-800 underline" href={'tel:' + detail.phone}>{detail.phone}</a>}{detail.email && <a className="break-all text-emerald-800 underline" href={'mailto:' + detail.email}>{detail.email}</a>}</div>
        <p className="text-sm">Nguồn: {detail.source} · Phụ trách: {detail.owner?.name || detail.owner?.email || 'Chưa phân công'}</p>
        <p className="line-clamp-3 whitespace-pre-wrap break-words text-sm">{detail.needs || 'Chưa ghi nhận nhu cầu.'}</p><div className="flex flex-wrap gap-1">{detail.tags.map(label => <span key={label} className="rounded-md bg-emerald-50 px-2 py-1 text-xs">{label}</span>)}</div>
        <p className="text-xs text-slate-500">Liên hệ gần nhất: {detail.lastContactAt ? formatCrmDate(detail.lastContactAt) : 'Chưa ghi nhận'}</p>
      </section>}
      </div><div hidden={detailTab !== 'learning'} className="space-y-4">
      <section className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4"><h3 className="font-bold">Học tập</h3><CrmLearning contact={detail} /><p className="text-xs text-slate-500">Dùng các nút trên để mở nhật ký khóa học hoặc bài nộp của đúng học viên.</p></section>
      </div><div hidden={detailTab !== 'requests'} className="space-y-4">
      <CrmRequests key={'requests-' + detail.id} owners={owners} isAdmin={actor.isAdmin} contactId={detail.id} onChanged={() => setRevision(v => v + 1)} />
      </div><div hidden={detailTab !== 'summary'} className="space-y-4"><details className="rounded-2xl border border-slate-200 bg-white p-4"><summary className="min-h-11 cursor-pointer text-sm font-semibold">Tư vấn & liên kết tài khoản</summary><div className="space-y-4 pt-3">
      <section className="space-y-3"><div className="flex flex-wrap items-center justify-between gap-2"><h3 className="font-bold">Cơ hội tư vấn</h3>{!detail.archived && <button disabled={busy} className={secondary} onClick={() => setOpportunity('new')}><Plus size={16} />Thêm cơ hội</button>}</div>
        <p className="text-xs text-slate-500">Giá trị đang tư vấn: {money(detail.opportunities.filter(item => isOpenStage(item.stage)).reduce((sum, item) => sum + item.amount, 0))}. Giá trị này chưa phải doanh thu thanh toán.</p>
        {detail.opportunities.map(item => <article key={item.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-3"><div><strong className="text-sm">{item.title}</strong><p className="text-sm text-slate-500">{STAGE_LABELS[item.stage]} · {money(item.amount)}</p>{item.lostReason && <p className="mt-1 break-words text-xs">Lý do: {item.lostReason}</p>}</div>{!detail.archived && <button disabled={busy} className={secondary} onClick={() => setOpportunity(item)}>Sửa / chuyển bước</button>}</article>)}
        {!detail.opportunities.length && <p className="text-sm text-slate-500">Chưa có cơ hội tư vấn.</p>}
        {opportunity && !detail.archived && <OpportunityEditor key={opportunity === 'new' ? 'new' : opportunity.id} contactId={detail.id} opportunity={opportunity === 'new' ? undefined : opportunity} busy={busy} onCancel={() => setOpportunity(null)} onSave={async data => { const command = opportunity === 'new' ? { action: 'opportunity.create', contactId: detail.id, data } : { action: 'opportunity.update', contactId: detail.id, opportunityId: opportunity.id, version: opportunity.version, data }; const ok = await mutate(command); if (ok) setOpportunity(null); return ok }} />}
      </section>
      <CrmWebsitePanel key={detail.version} contactId={detail.id} version={detail.version} isAdmin={actor.isAdmin && !detail.archived} onChanged={() => setRevision(value => value + 1)} />
      <CrmEmailConsent key={'consent-' + detail.version} contactId={detail.id} version={detail.version} isAdmin={actor.isAdmin && !detail.archived} onChanged={() => setRevision(value => value + 1)} />
      </div></details></div><div hidden={detailTab !== 'summary'} className="space-y-4">
      <section className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4"><div className="flex flex-wrap items-center justify-between gap-2"><h3 className="font-bold">Việc tiếp theo</h3><button disabled={detail.archived || busy} className={secondary} onClick={() => setTaskFormOpen(value => !value)}>Hẹn liên hệ</button></div>{detail.tasks.filter(task => !task.completedAt).slice(0, 1).map(task => <div key={task.id} className="flex flex-wrap items-center justify-between gap-2 border-b pb-3 text-sm"><div><p className={task.completedAt ? 'line-through text-slate-400' : ''}>{task.title}</p><p className="text-xs text-slate-500">{formatCrmDate(task.dueAt)}{task.completedAt ? ' · Hoàn thành ' + formatCrmDate(task.completedAt) : ''}</p></div>{!detail.archived && <button disabled={busy} className={secondary} onClick={() => void mutate({ action: 'task.toggle', contactId: detail.id, taskId: task.id, completed: !task.completedAt })}>{task.completedAt ? 'Mở lại' : 'Hoàn thành'}</button>}</div>)}<details><summary className="min-h-11 cursor-pointer text-xs text-emerald-800">Xem tất cả {detail.tasks.length} công việc</summary>{detail.tasks.map(task => <div key={task.id} className="flex flex-wrap items-center justify-between gap-2 border-t py-3 text-sm"><span className="min-w-0 flex-1 break-words">{task.title} · {formatCrmDate(task.dueAt)}{task.completedAt ? ' · Hoàn thành' : ''}</span>{!detail.archived && <button disabled={busy} className={secondary} onClick={() => void mutate({ action: 'task.toggle', contactId: detail.id, taskId: task.id, completed: !task.completedAt })}>{task.completedAt ? 'Mở lại' : 'Hoàn thành'}</button>}</div>)}</details>{!detail.archived && taskFormOpen && <TaskForm busy={busy} onSave={data => mutate({ action: 'task.create', contactId: detail.id, ...data })} />}</section>
      </div><div hidden={detailTab !== 'history'} className="space-y-4">
      <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-4"><h3 className="font-bold">Nhật ký chăm sóc</h3>{!detail.archived && <button className={secondary} onClick={() => setActivityFormOpen(value => !value)}>Ghi thêm nhật ký</button>}{!detail.archived && activityFormOpen && <ActivityForm busy={busy} onSave={data => mutate({ action: 'activity.create', contactId: detail.id, ...data })} />}<div className="space-y-3">{detail.activities.map(activity => <article key={activity.id} className="border-l-2 border-emerald-200 pl-3"><p className="text-xs text-slate-500">{ACTIVITY_LABELS[activity.type] || activity.type} · {activity.authorName} · {formatCrmDate(activity.createdAt)}</p><p className="mt-1 whitespace-pre-wrap break-words text-sm">{activity.content}</p></article>)}</div><div className="flex items-center justify-between text-xs"><button disabled={activityPage === 1} className={secondary} onClick={() => setActivityPage(value => value - 1)}>Mới hơn</button><span>{detail.activityTotal} hoạt động</span><button disabled={activityPage * 30 >= detail.activityTotal} className={secondary} onClick={() => setActivityPage(value => value + 1)}>Cũ hơn</button></div></section>
      </div>
    </> : <p>Không thể mở hồ sơ này.</p>}</CrmDrawer>}
  </main>
}
