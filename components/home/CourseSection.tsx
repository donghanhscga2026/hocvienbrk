'use client'

import React, { useState, useEffect } from 'react'
import CourseCard from '@/components/course/CourseCard'
import { ChevronDown, ChevronUp, Clock, LayoutGrid } from 'lucide-react'
import { useExpandWithCountdown } from '@/hooks/useExpandWithCountdown'
import { loadHomepageCourses } from '@/lib/homepage-lazy-client'

interface CourseCategoryGroupProps {
    categoryName: string
    courses: any[]
    session: any
    enrollmentsMap: any
    userPhone: string | null
    userId: number | null
    darkMode?: boolean
    profileSlug?: string | null
    showAllCourses?: boolean
    perCategory?: number
    totalCount?: number
    lazyGroups?: boolean
}

function CourseCategoryGroup({
    categoryName,
    courses: initialCourses,
    session,
    enrollmentsMap,
    userPhone,
    userId,
    darkMode = false,
    profileSlug = null,
    showAllCourses = false,
    perCategory = 3,
    totalCount,
    lazyGroups = false
}: CourseCategoryGroupProps) {
    const { isExpanded, countdown, handleActivity, setIsExpanded } = useExpandWithCountdown(10)
    const groupRef = React.useRef<HTMLDivElement>(null)
    // [Tối ưu Vercel gói 3] Trang chủ chỉ gửi sẵn vài khóa đầu mỗi nhóm;
    // bấm xem thêm mới tải danh sách đầy đủ một lần qua API.
    const [fullCourses, setFullCourses] = useState<any[] | null>(null)
    const [loadingMore, setLoadingMore] = useState(false)
    const courses = fullCourses || initialCourses
    const total = totalCount ?? courses.length

    const displayCount = showAllCourses ? total : perCategory
    const visibleCourses = isExpanded ? courses : courses.slice(0, displayCount)
    const hasMore = total > displayCount

    const toggleExpanded = async () => {
        if (!isExpanded && lazyGroups && !fullCourses && total > initialCourses.length) {
            setLoadingMore(true)
            try {
                const data = await loadHomepageCourses()
                const group = data.groupedOtherCourses.find(g => g.category === categoryName)
                if (group) setFullCourses(group.courses)
            } catch { /* giữ nguyên danh sách sẵn có nếu tải lỗi */ }
            setLoadingMore(false)
        }
        setIsExpanded(!isExpanded)
    }

    return (
        <div 
            ref={groupRef}
            onMouseMove={handleActivity}
            onTouchStart={handleActivity}
            className={`relative p-3 rounded-[2rem] transition-all duration-500 bg-brk-background border-brk-outline shadow-xl ${
                isExpanded 
                ? 'ring-2 ring-yellow-400 shadow-2xl z-20 mb-8' 
                : 'mb-4'
            }`}
        >
            <div className="flex items-center justify-between mb-3">
                <div className="flex items-center gap-3">
                    <div className={`w-10 h-10 rounded-2xl flex items-center justify-center ${isExpanded ? 'bg-brk-primary text-brk-on-primary' : 'bg-brk-surface text-brk-muted shadow-sm'}`}>
                        <LayoutGrid className="w-5 h-5" />
                    </div>
                    <div>
                        <h3 className="text-sm font-black text-brk-on-surface">
                            {categoryName}
                        </h3>
                        <p className="text-[10px] font-bold text-brk-accent uppercase">
                            {total} khóa học
                        </p>
                    </div>
                </div>

                {isExpanded && (
                    <div className="flex items-center gap-2 px-3 py-1.5 bg-brk-primary/10 rounded-full border border-brk-primary/20 animate-in fade-in zoom-in duration-300">
                        <Clock className="w-3 h-3 text-brk-primary animate-pulse" />
                        <span className="text-[9px] font-black text-brk-primary uppercase">Đóng sau {countdown}s</span>
                    </div>
                )}
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {visibleCourses.map((course: any, index: number) => (
                    <div key={course.id} className="animate-in fade-in slide-in-from-bottom-2 duration-500">
                        <CourseCard
                            course={course}
                            isLoggedIn={!!session}
                            enrollment={enrollmentsMap[course.id] || null}
                            userPhone={userPhone}
                            userId={userId}
                            priority={index === 0}
                            darkMode={darkMode}
                            profileSlug={profileSlug}
                        />
                    </div>
                ))}
            </div>

            {hasMore && (
                <div className="mt-6 flex justify-end">
                    <button
                        onClick={toggleExpanded}
                        disabled={loadingMore}
                        className={`group flex items-center gap-2 px-6 py-2.5 rounded-xl font-black text-[10px] uppercase tracking-widest transition-all active:scale-95 ${
                            isExpanded 
                            ? 'bg-brk-background-dark text-brk-on-primary shadow-lg shadow-black/10' 
                            : 'bg-brk-background-dark text-brk-on-primary shadow-lg shadow-black/10'
                        }`}
                    >
                        {isExpanded ? (
                            <> Thu gọn <ChevronUp className="w-3.5 h-3.5" /> </>
                        ) : (
                            <> {loadingMore ? 'Đang tải…' : `Xem thêm ${total - displayCount} khóa`} <ChevronDown className="w-3.5 h-3.5 animate-bounce group-hover:animate-none" /> </>
                        )}
                    </button>
                </div>
            )}
        </div>
    )
}

interface CourseSectionProps {
    title: string
    courses?: any[]
    hiddenCourses?: any[]
    groupedCourses?: { category: string, courses: any[], totalCount?: number }[]
    lazyGroups?: boolean
    session: any
    enrollmentsMap: any
    userPhone: string | null
    userId: number | null
    darkMode?: boolean
    accentColor?: string
    profileSlug?: string | null
    showAllCourses?: boolean
    perCategory?: number
}

export default function CourseSection({
    title,
    courses,
    hiddenCourses,
    groupedCourses,
    session,
    enrollmentsMap,
    userPhone,
    userId,
    darkMode = false,
    accentColor = 'bg-blue-600',
    profileSlug = null,
    showAllCourses = false,
    perCategory = 3,
    lazyGroups = false
}: CourseSectionProps) {
    const { isExpanded, countdown, handleActivity, setIsExpanded } = useExpandWithCountdown(10)

    // Nếu có groupedCourses thì hiển thị theo nhóm
    if (groupedCourses && groupedCourses.length > 0) {
        return (
            <div className="mb-16 rounded-[3rem] transition-all duration-500 bg-brk-surface border-brk-outline p-2 md:p-10">
                <div className="mb-10 text-center">
                    <h2 className="text-2xl md:text-3xl font-black uppercase tracking-tight text-brk-on-surface">
                        {title}
                    </h2>
                    <div className={`mx-auto mt-3 h-1.5 w-16 rounded-full ${accentColor}`}></div>
                </div>

                <div className="space-y-3">
                    {groupedCourses.map((group, idx) => (
                        <CourseCategoryGroup 
                            key={group.category + idx}
                            categoryName={group.category}
                            courses={group.courses}
                            session={session}
                            enrollmentsMap={enrollmentsMap}
                            userPhone={userPhone}
                            userId={userId}
                            darkMode={darkMode}
                            profileSlug={profileSlug}
                            showAllCourses={showAllCourses}
                            perCategory={perCategory}
                            totalCount={group.totalCount}
                            lazyGroups={lazyGroups}
                        />
                    ))}
                </div>
            </div>
        )
    }

    // Flat mode: courses = đang học (luôn hiện), hiddenCourses = đã hoàn thành (ẩn, xem thêm mới hiện)
    const activeCourses = courses || []
    const completedCourses = hiddenCourses || []
    const hasCompleted = completedCourses.length > 0
    const visibleCourses = isExpanded ? [...activeCourses, ...completedCourses] : activeCourses

    return (
        <div 
            onMouseMove={handleActivity}
            onTouchStart={handleActivity}
            className={`mb-12 rounded-[2.5rem] transition-all duration-500 relative bg-brk-surface border-brk-outline shadow-xl p-6 md:p-10 ${
                isExpanded ? 'ring-2 ring-brk-primary z-30' : ''
            }`}
        >
            {/* Thông báo đếm ngược nổi */}
            {isExpanded && hasCompleted && (
                <div className="absolute top-6 right-6 z-50 animate-in fade-in zoom-in duration-300">
                    <div className="bg-brk-surface text-brk-primary px-4 py-2 rounded-full border border-brk-primary/30 shadow-2xl flex items-center gap-2 text-[10px] font-black uppercase tracking-widest">
                        <Clock className="w-3 h-3 animate-pulse" />
                        <span>Đóng sau {countdown}s</span>
                    </div>
                </div>
            )}

            <div className="mb-8 text-center">
                <h2 className="text-2xl font-black uppercase tracking-tight text-brk-on-surface">
                    {title}
                </h2>
                <div className={`mx-auto mt-2 h-1 w-12 rounded-full ${accentColor}`}></div>
                {title === 'Khóa học của tôi' && (
                    <p className="mt-3 text-[10px] font-black text-brk-accent uppercase tracking-widest">Theo thứ tự lộ trình riêng của bạn</p>
                )}
            </div>

            <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3">
                {visibleCourses.map((course: any, index: number) => (
                    <div key={course.id} className="animate-in fade-in slide-in-from-bottom-4 duration-500" style={{ animationDelay: `${index * 50}ms` }}>
                        <CourseCard
                            course={course}
                            isLoggedIn={!!session}
                            enrollment={enrollmentsMap[course.id] || null}
                            userPhone={userPhone}
                            userId={userId}
                            priority={index < 3}
                            darkMode={darkMode}
                            profileSlug={profileSlug}
                        />
                    </div>
                ))}
            </div>

            {/* Nút Xem thêm / Thu gọn — full width, bắt mắt */}
            {hasCompleted ? (
                <button
                    onClick={() => setIsExpanded(!isExpanded)}
                    className="group w-full mt-8 flex items-center justify-center gap-3 py-4 rounded-2xl font-black text-xs uppercase tracking-widest transition-all duration-300 active:scale-[0.98] shadow-xl hover:shadow-2xl bg-gradient-to-r from-brk-primary to-brk-accent text-brk-on-primary hover:brightness-110"
                >
                    {isExpanded ? (
                        <> Thu gọn <ChevronUp className="w-4 h-4" /> </>
                    ) : (
                        <> Xem thêm {completedCourses.length} khóa đã hoàn thành <ChevronDown className="w-4 h-4 animate-bounce group-hover:animate-none" /> </>
                    )}
                </button>
            ) : (
                <div className="w-full mt-8 py-4 rounded-2xl bg-brk-muted/20 text-brk-muted font-black text-[10px] uppercase tracking-widest text-center cursor-default select-none">
                    Đã hiển thị tất cả khóa đang học
                </div>
            )}
        </div>
    )
}
