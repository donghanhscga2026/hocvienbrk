import prisma from "@/lib/prisma";
import { NextResponse } from "next/server";

interface BrevoWebhookPayload {
  event: string;
  email: string;
  "message-id"?: string;
  reason?: string;
  tag?: string;
  ts_epoch?: number;
  link?: string;
  user_agent?: string;
  contact_id?: number;
}

/**
 * [Tối ưu Vercel gói 4, 27/12/2026] Trước đây mỗi sự kiện Brevo chạy
 * updateMany theo toEmail equals insensitive trên toàn bộ bảng log chiến
 * dịch (bảng không có cột message-id hay index theo email — thêm index
 * cần migration riêng), sửa mọi dòng lịch sử của địa chỉ đó và ghi log
 * từng sự kiện. Nay chỉ cập nhật đúng dòng log mới nhất còn ở trạng thái
 * SENT của địa chỉ (sự kiện luôn thuộc về thư vừa gửi gần nhất), tra cứu
 * theo email thường hóa chữ thường trước, không khớp mới thử insensitive
 * trong cửa sổ 30 ngày. Thống kê giao/mở/click trong admin giữ nguyên
 * cách ghi errorCode như cũ. Nợ còn lại: index theo toEmail + sentAt
 * (migration chờ duyệt riêng).
 */
async function updateLatestCampaignLog(
  email: string,
  data: { status?: string; errorType?: string; errorCode: string },
) {
  const normalized = email.trim().toLowerCase();
  const since = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
  const latest =
    (await prisma.emailCampaignLog.findFirst({
      where: { toEmail: normalized, status: "SENT", sentAt: { gte: since } },
      orderBy: { sentAt: "desc" },
      select: { id: true },
    })) ??
    (await prisma.emailCampaignLog.findFirst({
      where: {
        toEmail: { equals: normalized, mode: "insensitive" },
        status: "SENT",
        sentAt: { gte: since },
      },
      orderBy: { sentAt: "desc" },
      select: { id: true },
    }));
  if (!latest) return;
  await prisma.emailCampaignLog.update({
    where: { id: latest.id },
    data,
  });
}

async function blacklist(email: string, reason: string) {
  const normalized = email.trim().toLowerCase();
  await prisma.emailBlacklist.upsert({
    where: { email: normalized },
    create: { email: normalized, reason },
    update: {},
  });
}

export async function POST(req: Request) {
  const body: BrevoWebhookPayload = await req.json().catch(() => ({}) as BrevoWebhookPayload);
  const { event, email, reason, link } = body;
  if (!event || !email) {
    return NextResponse.json({ received: true });
  }

  try {
    switch (event) {
      case "hard_bounce": {
        await updateLatestCampaignLog(email, {
          status: "BOUNCED",
          errorType: "HARD_BOUNCE",
          errorCode: reason || "Hard bounce (Brevo webhook)",
        });
        await prisma.user.updateMany({
          where: { email: email.trim().toLowerCase() },
          data: { emailVerified: null },
        });
        await blacklist(email, "HARD_BOUNCE");
        break;
      }

      case "soft_bounce": {
        await updateLatestCampaignLog(email, {
          status: "BOUNCED",
          errorType: "SOFT_BOUNCE",
          errorCode: reason || "Soft bounce (Brevo webhook)",
        });
        break;
      }

      case "delivered": {
        await updateLatestCampaignLog(email, { errorCode: "DELIVERED" });
        break;
      }

      case "opened": {
        await updateLatestCampaignLog(email, { errorCode: "OPENED" });
        break;
      }

      case "click": {
        if (link) {
          await updateLatestCampaignLog(email, {
            errorCode: `CLICKED: ${link.substring(0, 100)}`,
          });
        }
        break;
      }

      case "unsubscribed": {
        await blacklist(email, "Hủy đăng ký");
        break;
      }

      case "spam": {
        await blacklist(email, "SPAM");
        break;
      }

      default:
        break;
    }

    return NextResponse.json({ received: true });
  } catch (error: any) {
    console.error(`[Brevo Webhook] Error processing ${event}:`, error);
    return NextResponse.json({ received: true, error: error.message });
  }
}
