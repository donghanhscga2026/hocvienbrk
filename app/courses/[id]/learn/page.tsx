import { getSession } from "@/lib/get-session"
import prisma from "@/lib/prisma"
import { redirect } from "next/navigation"
import CoursePlayer from "@/components/course/CoursePlayer"
import CareQaWidget from "@/components/course/CareQaWidget"
import { requireDomainCourse } from '@/lib/website/domain-context'
import { getCurrentDeploymentBrand } from '@/lib/site-profile/deployment-runtime'
import Wi300Breadcrumb from '@/components/wi300/Wi300Breadcrumb'
import { offeringWorkspaceHref } from '@/lib/offerings/shared'
import { studentImageModesForCourse } from '@/lib/assignment-images/server'
import { studentAssignmentContentsForCourse } from '@/lib/assignment-default/server'
import { ensureAutoLessonForCourse, hiddenAutoLessonIdsForStudent } from '@/lib/auto-lesson/server'

type PlaylistItem = {
  type: 'video' | 'doc'
  title: string
  url: string
  id?: string | null
}

function extractVideoId(url: string) {
  if (!url) return null
  const regExp = /^.*((youtu.be\/)|(v\/)|(\/u\/\w\/)|(embed\/)|(watch\?v=)|(shorts\/)|(live\/)|(\&v=))([^#\&\?]*).*/
  const match = url.match(regExp)
  if (match && match.length > 0) {
    const id = match[match.length - 1]
    return (id && id.length === 11) ? id : null
  }
  return null
}

function parsePlaylist(videoUrl: string | null): PlaylistItem[] {
  if (!videoUrl) return []
  return videoUrl.split('|').map((item, index) => {
    const videoMatch = item.match(/^\[(.*?)\](.*)$/)
    if (videoMatch) return { type: 'video' as const, title: videoMatch[1], url: videoMatch[2].trim(), id: extractVideoId(videoMatch[2].trim()) }
    const docMatch = item.match(/^\((.*?)\)(.*)$/)
    if (docMatch) return { type: 'doc' as const, title: docMatch[1], url: docMatch[2].trim() }
    return { type: 'video' as const, title: `Phần ${index + 1}`, url: item.trim(), id: extractVideoId(item.trim()) }
  })
}

export default async function CourseLearnPage({
  params,
}: {
  params: Promise<{ id: string }>
}) {
  const { id } = await params
  await requireDomainCourse(id)
  const session = await getSession()
  if (!session?.user?.id) redirect("/login")

  const userId = Number(session.user.id)

  // Lấy course trước (để kiểm tra tồn tại) — lấy đủ field ngay từ đây để
  // enrollment bên dưới không phải fetch lại cùng 1 dòng course lần nữa.
  const course = await prisma.course.findUnique({
    where: { id_khoa: id },
    select: { id: true, type: true, id_khoa: true, name_lop: true, teacherId: true, productGroup: true, gieoHatEnabled: true },
  })

  if (!course) redirect(`/courses/${id}`)
  // Sản phẩm/dịch vụ dùng trang nội dung riêng, kiểm tra quyền và hạn dùng ở server.
  if (course.productGroup !== 'COURSE') redirect(offeringWorkspaceHref(course.productGroup, course.id_khoa))

  if (course.type === 'LIB') {
    if (!session?.user?.email) redirect(`/courses/${id}?error=lib_access_denied`)
    const hasAccess = await prisma.courseLibAccess.findUnique({
      where: {
        courseId_email: {
          courseId: course.id,
          email: session.user.email
        }
      }
    })
    if (!hasAccess) redirect(`/courses/${id}?error=lib_access_denied`)
  }

  // Tự tạo bài giảng mỗi ngày (chỉ khóa chủ sở hữu): kiểm tra lười trước
  // khi tải danh sách bài để bài hôm nay kịp có mặt; khóa khác trả về ngay.
  await ensureAutoLessonForCourse(course.id).catch(error => {
    console.error('[auto-lesson] lazy ensure error:', error)
  })

  // [PERF] enrollment và lessons độc lập với nhau (chỉ cần course.id) — chạy
  // song song thay vì lồng lessons vào trong course để tránh fetch lại
  // id/id_khoa/name_lop của course lần thứ 2.
  const [enrollment, lessons] = await Promise.all([
    prisma.enrollment.findUnique({
      where: {
        userId_courseId: {
          userId,
          courseId: course.id,
        },
      },
      select: {
        id: true,
        status: true,
        studyMode: true,
        startedAt: true,
        resetAt: true,
        lastLessonId: true,

        lessonProgress: {
          where: {
            status: { not: "RESET" },
          },
          select: {
            lessonId: true,
            status: true,
            totalScore: true,
            maxTime: true,
            duration: true,
            submittedAt: true,
            assignment: true,
            scores: true,
          },
        },
      },
    }),
    prisma.lesson.findMany({
      where: { courseId: course.id },
      select: {
        id: true,
        title: true,
        order: true,
        type: true, // [FIX] Cần field type để check TEXT type
        videoUrl: true,
        content: true,
        imageUrl: true,
        isDailyChallenge: true,
      },
      orderBy: { order: "asc" },
    }),
  ])

  if (!enrollment || enrollment.status !== "ACTIVE") {
    redirect(`/khoa-hoc/${id}`)
  }

  // Bài tự tạo ẩn với học viên đến giờ hiện bài của ngày bài (mặc định
  // 04:00); giảng viên phụ trách và quản trị vẫn thấy để sửa trước.
  const isCourseManager = session?.user?.role === 'ADMIN' || course.teacherId === userId
  const hiddenLessonIds = isCourseManager
    ? new Set<string>()
    : await hiddenAutoLessonIdsForStudent(course.id)
  const visibleLessons = hiddenLessonIds.size
    ? lessons.filter(lesson => !hiddenLessonIds.has(lesson.id))
    : lessons

  // Mục up ảnh nộp bài: chỉ có dữ liệu khi khóa thuộc chủ sở hữu, đang truy
  // cập qua giautoandien và kho lưu trữ đã cấu hình; ngoài ra trả rỗng và
  // form nộp bài giữ nguyên như trước.
  const assignmentImageModes = await studentImageModesForCourse({
    courseId: course.id,
    lessonIds: visibleLessons.map(lesson => lesson.id),
  })

  // Nội dung bài tập mặc định: chỉ có dữ liệu khi khóa thuộc chủ sở hữu và
  // đang truy cập qua giautoandien; ngoài ra trả rỗng và form giữ nguyên.
  const assignmentContents = await studentAssignmentContentsForCourse({
    courseId: course.id,
    lessonIds: visibleLessons.map(lesson => lesson.id),
  })

  const brand = await getCurrentDeploymentBrand()
  return (
    <div className={brand ? 'h-dvh min-h-0 overflow-hidden flex flex-col bg-brk-background' : 'h-screen h-dvh website:h-full website:min-h-0 bg-black website:bg-brk-background overflow-hidden flex flex-col'}>
      {brand && <Wi300Breadcrumb title={course.name_lop} courseSlug={course.id_khoa} learning />}
      <div className={brand ? 'min-h-0 flex-1' : 'contents'}>
      <CoursePlayer
        course={{ id: course.id, id_khoa: course.id_khoa, name_lop: course.name_lop, type: course.type, teacherId: course.teacherId, gieoHatEnabled: course.gieoHatEnabled, lessons: visibleLessons, assignmentImageModes, assignmentContents }}
        enrollment={enrollment}
        session={session}
      />
      </div>
      <CareQaWidget courseId={course.id} />
    </div>
  )
}
