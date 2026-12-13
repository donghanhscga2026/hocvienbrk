import { auth } from "@/auth";
import prisma from "@/lib/prisma";
import { getTeacherEmailStatus } from "@/lib/teacher-email";
import { NextResponse } from "next/server";

/**
 * [Gói M tối ưu CPU Vercel 13/12/2026] Xếp hàng gửi chiến dịch email:
 * chỉ đặt trạng thái RUNNING để hàng đợi nền process-email-campaigns
 * (GitHub Actions, nhịp 15 phút, scripts/cron-actions/run.ts nhặt mọi
 * campaign RUNNING) tự gửi, thay cho vòng lặp send-batch phía trình
 * duyệt giữ request Vercel chạy suốt quá trình gửi.
 *
 * Cổng quyền giữ nguyên 1-1 với send-batch tại thời điểm bấm gửi:
 * ADMIN gửi mọi chiến dịch; TEACHER chỉ chiến dịch của mình, không
 * gửi DB_ALL/DB_ALL_INCLUDING_UNVERIFIED, DB_ACTIVE chỉ khóa mình
 * dạy, phải có Gmail cá nhân đã kết nối và còn hạn mức ngày.
 * Chiến dịch đã COMPLETED không xếp hàng lại ở đây (dùng gửi lại
 * email lỗi / gửi lại toàn bộ như trước).
 */
export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const session = await auth();
  const { id: idStr } = await params;
  const campaignId = parseInt(idStr);

  if (!session) return new NextResponse("Unauthorized", { status: 401 });
  const role = session.user.role;
  if (role !== "ADMIN" && role !== "TEACHER") {
    return new NextResponse("Unauthorized", { status: 401 });
  }
  const userId = parseInt(session.user.id || "0");
  if (!Number.isFinite(campaignId)) {
    return new NextResponse("ID chiến dịch không hợp lệ", { status: 400 });
  }

  try {
    const campaign = await prisma.emailCampaign.findUnique({ where: { id: campaignId } });
    if (!campaign) return new NextResponse("Campaign not found", { status: 404 });
    if (campaign.status === "COMPLETED") {
      return NextResponse.json(
        { error: "Chiến dịch đã hoàn thành. Hãy dùng gửi lại email lỗi hoặc gửi lại toàn bộ." },
        { status: 409 }
      );
    }

    if (role === "TEACHER") {
      if (campaign.createdBy !== userId) {
        return new NextResponse("Không có quyền gửi chiến dịch này", { status: 403 });
      }
      if (campaign.recipientSource === "DB_ALL" || campaign.recipientSource === "DB_ALL_INCLUDING_UNVERIFIED") {
        return new NextResponse("Không có quyền gửi đến tất cả thành viên", { status: 403 });
      }
      if (campaign.recipientSource === "DB_ACTIVE") {
        const courseId = Number((campaign.recipientFilter as any)?.courseId);
        const ownCourse = courseId
          ? await prisma.course.findFirst({ where: { id: courseId, teacherId: userId }, select: { id: true } })
          : null;
        if (!ownCourse) {
          return new NextResponse("Bạn chỉ được gửi email cho học viên trong khóa học của mình", { status: 403 });
        }
      }
      const emailStatus = await getTeacherEmailStatus(userId);
      if (!emailStatus.sender) {
        return new NextResponse("Bạn chưa kết nối Gmail cá nhân nên chưa gửi được email. Hãy vào Email MKT → Hộp thư của tôi để kết nối Gmail của bạn.", { status: 400 });
      }
      if (emailStatus.remaining <= 0) {
        return new NextResponse(`Bạn đã đạt hạn mức ${emailStatus.dailyLimit} email trong hôm nay. Hãy gửi tiếp vào ngày mai.`, { status: 429 });
      }
    }

    const updated = await prisma.emailCampaign.update({
      where: { id: campaignId },
      data: {
        status: "RUNNING",
        startedAt: campaign.startedAt || new Date(),
        completedAt: null,
      },
      select: { id: true, status: true },
    });

    return NextResponse.json({ success: true, queued: true, campaign: updated });
  } catch (error: any) {
    console.error("Start campaign error:", error);
    return new NextResponse(error.message, { status: 500 });
  }
}
