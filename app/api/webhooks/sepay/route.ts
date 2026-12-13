import { NextRequest, NextResponse, after } from 'next/server';
import { timingSafeEqual, createHash } from 'crypto';
import { buildTxFingerprint, TX_FINAL_STATES } from '@/lib/payment-dedup';
import prisma from '@/lib/prisma';
import { isTestAccount } from '@/lib/test-account';
import { processEnrollmentActivation } from '@/lib/enrollment-activation';
import { readPurchase } from '@/lib/offerings/purchase-snapshot';
import { parseGieoHatContent, tryAutoConfirmGieoHat } from '@/lib/course/gieo-hat-match';

function extractInfoFromDescription(description: string) {
    let phone = null;
    const phoneMatch = description.match(/SDT[\s\._]*(\d{6,11})/i);
    if (phoneMatch) {
        phone = phoneMatch[1];
    } else {
        const mobileMatch = description.match(/\b(0\d{9,10}|[1-9]\d{8,9})\b/);
        if (mobileMatch) {
            phone = mobileMatch[1];
        }
    }

    let userId = null;
    const userIdMatch = description.match(/HV[\s\._]*(\d+)/i);
    if (userIdMatch) {
        userId = parseInt(userIdMatch[1]);
    }

    let courseCode = null;
    const courseCodeMatch = description.match(/COC[\s\._]*([A-Z0-9_-]+)/i);
    if (courseCodeMatch) {
        courseCode = courseCodeMatch[1].toUpperCase();
    } else {
        if (/BRK/i.test(description)) {
            courseCode = 'BRK';
        } else if (/MB/i.test(description)) {
            courseCode = 'MB';
        }
    }

    return { phone, userId, courseCode };
}

// So sánh timing-safe 2 chuỗi
function safeEqual(a: string, b: string): boolean {
    const ba = Buffer.from(a);
    const bb = Buffer.from(b);
    return ba.length === bb.length && timingSafeEqual(ba, bb);
}

// Lấy key từ header "Authorization: Apikey <key>" theo chuẩn SePay
function extractApiKey(req: NextRequest): string | null {
    const header = req.headers.get('authorization');
    if (!header || !header.startsWith('Apikey ')) return null;
    return header.slice('Apikey '.length).trim() || null;
}

// Xác thực webhook:
//  - Ưu tiên key RIÊNG của tài khoản ngân hàng (admin cấp cho từng GV,
//    lưu dạng SHA-256 trong UserBankAccount.webhookApiKeyHash).
//  - Fallback key CHUNG trong env SEPAY_WEBHOOK_API_KEY (cho TK của admin
//    hoặc khi TK chưa được cấp key riêng).
function isAuthorizedWebhook(providedKey: string | null, bankAccount: { webhookApiKeyHash: string | null } | null): boolean {
    if (!providedKey) return false;
    if (bankAccount?.webhookApiKeyHash) {
        const providedHash = createHash('sha256').update(providedKey).digest('hex');
        return safeEqual(providedHash, bankAccount.webhookApiKeyHash);
    }
    const globalKey = process.env.SEPAY_WEBHOOK_API_KEY?.trim();
    if (!globalKey) return false;
    return safeEqual(providedKey, globalKey);
}

export async function POST(req: NextRequest) {
    let txRecordId: number | null = null;
    try {
        const body = await req.json();

        // 0. Xác thực — chặn request giả mạo kích hoạt miễn phí.
        // Cần accountNumber trước để biết dùng key riêng của TK nào.
        // Một số tài khoản có thể có NHIỀU dòng UserBankAccount trùng số
        // (đăng ký trùng) — tra TẤT CẢ các dòng của số tài khoản đó và
        // chấp nhận key nếu khớp với bất kỳ dòng nào.
        const providedKey = extractApiKey(req);
        const bankAccounts = body?.accountNumber
            ? await prisma.userBankAccount.findMany({
                where: { accountNumber: String(body.accountNumber) },
                select: { id: true, userId: true, bankName: true, webhookApiKeyHash: true }
            })
            : [];
        const authorizedAccount = bankAccounts.find((a) => isAuthorizedWebhook(providedKey, a));
        const authorized = authorizedAccount !== undefined
            || (bankAccounts.length === 0 && isAuthorizedWebhook(providedKey, null));
        if (!authorized) {
            console.warn('⚠️ [SEPAY WEBHOOK] Unauthorized access attempt');
            return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
        }
        const authAccount = authorizedAccount ?? null;

        // SePay webhook format
        // https://docs.sepay.vn/tich-hop-he-thong/webhook
        const {
            id: sepayId,
            gateway,
            transactionDate,
            accountNumber,
            content,
            transferType,
            transferAmount
        } = body;

        console.log(`🔔 [SEPAY WEBHOOK] id=${sepayId || 'n/a'} amount=${transferAmount} type=${transferType}`);

        // Chỉ xử lý giao dịch nhận tiền
        if (transferType !== 'in' || !accountNumber || !transferAmount || !content) {
            return NextResponse.json({ success: true, message: 'Ignored or invalid payload' }, { status: 200 });
        }

        // Dedup 2 lớp:
        //  - externalId (id của SePay): chống retry của chính SePay
        //  - fingerprint (nội dung + số tiền + ngày): chống trùng LIÊN KÊNH
        //    (cùng giao dịch đã được kênh email xử lý trước đó)
        const externalId = sepayId
            ? `sepay:${sepayId}`
            : `sepay:${createHash('sha256').update(`${accountNumber}|${transferAmount}|${content}|${transactionDate || ''}`).digest('hex')}`;
        const transferTime = transactionDate ? new Date(transactionDate) : null;
        const fingerprint = buildTxFingerprint({
            content: String(content),
            amount: Number(transferAmount),
            transferTime,
        });

        // Ghi nhận giao dịch trước khi xử lý để chống retry/trùng lặp (SePay retry tối đa 7 lần)
        let txRecord;
        const existingTx = await prisma.processedTransaction.findFirst({
            where: { OR: [{ externalId }, { fingerprint }] }
        });
        if (existingTx && TX_FINAL_STATES.includes(existingTx.status)) {
            // Đã xử lý (kênh này hoặc kênh email) — bỏ qua
            return NextResponse.json({ success: true, message: 'Duplicate transaction, already processed' }, { status: 200 });
        }
        if (existingTx) {
            // UNMATCHED | FAILED | DISMISSED → cho xử lý lại, tái sử dụng bản ghi
            txRecord = await prisma.processedTransaction.update({
                where: { id: existingTx.id },
                data: { status: 'PROCESSING', reason: null, source: 'SEPAY', externalId }
            });
        } else {
            try {
                txRecord = await prisma.processedTransaction.create({
                    data: {
                        source: 'SEPAY',
                        externalId,
                        fingerprint,
                        amount: Number(transferAmount),
                        accountNumber: String(accountNumber),
                        bankName: gateway || null,
                        content: String(content),
                        transferTime,
                        status: 'PROCESSING',
                    }
                });
            } catch (dupErr: any) {
                if (dupErr?.code === 'P2002') {
                    // Race: tiến trình/kênh khác vừa ghi nhận
                    return NextResponse.json({ success: true, message: 'Duplicate transaction, already processed' }, { status: 200 });
                }
                throw dupErr;
            }
        }
        txRecordId = txRecord.id;

        const markUnmatched = async (reason: string) => {
            await prisma.processedTransaction.update({
                where: { id: txRecord.id },
                data: { status: 'UNMATCHED', reason }
            });
        };

        // 1. Tìm Teacher dựa trên accountNumber (đã tra ở bước xác thực → tái sử dụng)
        const bankAccount = authAccount;

        if (!bankAccount) {
            const reason = `Không tìm thấy tài khoản ngân hàng khớp với accountNumber: ${accountNumber}`;
            console.log(`❌ [SEPAY] ${reason}`);
            await markUnmatched(reason);
            return NextResponse.json({ success: true, message: 'Account not found' }, { status: 200 });
        }

        const teacherId = bankAccount.userId;

        // Mọi chủ sở hữu của các dòng trùng số tài khoản này: tập ứng viên
        // khớp đơn phải xét enrollment của tất cả họ — chốt bankMatch ở
        // bước 4 mới là điều kiện quyết định đúng dòng tài khoản của khóa.
        const teacherIds = Array.from(new Set(bankAccounts.map((a) => a.userId)));
        const bankAccountIds = bankAccounts.map((a) => a.id);

        // Quote references do not use the course COC/HV format. Match them first,
        // after webhook authentication and the existing cross-channel dedup claim.
        if (/SQ[A-F0-9]{20}/i.test(String(content))) {
            const { matchQuoteTransfer } = await import('@/lib/offerings/quotes');
            const result = await matchQuoteTransfer(prisma, { content: String(content), amount: Number(transferAmount), receipt: 'BANK:' + fingerprint, bankAccountId: bankAccount.id });
            await prisma.processedTransaction.update({ where: { id: txRecord.id }, data: { status: 'PROCESSED', reason: result?.commissionPending ? 'Thanh toán đã xác nhận; cần thử lại tính hoa hồng trong báo giá.' : null } });
            return NextResponse.json({ success: true, matched: 1 });
        }

        // Gieo hạt cam kết (nội dung CC): đối soát riêng tại đây, SAU khi đã
        // xác thực + ghi nhận dedup, và KHÔNG BAO GIỜ rơi xuống luồng kích
        // hoạt học phí COC bên dưới — kể cả khi không khớp được đợt chốt
        // nào (vẫn trả 200 để SePay không retry vô hạn; ProcessedTransaction
        // ghi UNMATCHED để truy vết và kênh Gmail còn cơ hội xử lý lại).
        const ghParsed = parseGieoHatContent(String(content));
        if (ghParsed) {
            const gh = await tryAutoConfirmGieoHat({
                userId: ghParsed.userId,
                courseCode: ghParsed.courseCode,
                amount: Number(transferAmount),
                transferTime,
                source: 'SEPAY',
                teacherId,
            });
            if (gh.outcome === 'MATCHED') {
                await prisma.processedTransaction.update({
                    where: { id: txRecord.id },
                    data: { status: 'PROCESSED', reason: gh.message }
                });
                return NextResponse.json({ success: true, matched: 1, gieoHat: gh.outcome }, { status: 200 });
            }
            await markUnmatched(gh.message);
            return NextResponse.json({ success: true, matched: 0, gieoHat: gh.outcome }, { status: 200 });
        }

        // 2. Trích xuất thông tin từ nội dung chuyển khoản
        const parsed = extractInfoFromDescription(String(content));
        if (parsed.userId == null && !parsed.phone) {
            const reason = `Không trích xuất được số điện thoại hoặc mã HV từ nội dung: ${content}`;
            console.log(`❌ [SEPAY] ${reason}`);
            await markUnmatched(reason);
            return NextResponse.json({ success: true, message: 'Missing user identifier in content' }, { status: 200 });
        }

        // 3. Tìm các Enrollments đang PENDING của khóa học do Teacher này dạy
        const pendingEnrollments = await prisma.enrollment.findMany({
            where: {
                status: 'PENDING',
                course: { teacherId: { in: teacherIds } }
            },
            include: {
                course: {
                    select: {
                        id_khoa: true,
                        phi_coc: true,
                        name_lop: true,
                        teacherBankAccountId: true,
                        autoVerifyConfig: { select: { alternativeCodes: true } }
                    }
                },
                user: { select: { id: true, name: true, phone: true, email: true, referrerId: true } },
                payment: { select: { amount: true } }
            }
        });

        if (pendingEnrollments.length === 0) {
            const reason = `Không có enrollment PENDING nào của giảng viên #${teacherIds.join(', #')} để khớp`;
            console.log(`❌ [SEPAY] ${reason}`);
            await markUnmatched(reason);
            return NextResponse.json({ success: true, message: 'No pending enrollments for this teacher' }, { status: 200 });
        }

        let matched = 0;
        const candidates: typeof pendingEnrollments = [];

        // 4. Tìm kiếm Enrollment phù hợp và kích hoạt
        for (const enrollment of pendingEnrollments) {
            if (isTestAccount(enrollment.userId)) continue;

            const userPhone = enrollment.user.phone?.replace(/\D/g, '') || '';
            const emailPhone = parsed.phone || '';
            const userIdMatch = parsed.userId != null && parsed.userId === enrollment.userId;
            const phoneMatch = userPhone && emailPhone && userPhone.includes(emailPhone);
            const normalizeCode = (s: string) => s.replace(/[^A-Z0-9]/gi, '').toUpperCase();

            let courseCodeMatch = parsed.courseCode && normalizeCode(enrollment.course.id_khoa) === normalizeCode(parsed.courseCode);

            if (!courseCodeMatch && parsed.courseCode) {
                const altCodes: string[] = enrollment.course.autoVerifyConfig?.alternativeCodes
                    ? JSON.parse(enrollment.course.autoVerifyConfig.alternativeCodes)
                    : [];
                if (altCodes.some(code => parsed.courseCode === code)) {
                    courseCodeMatch = true;
                }
            }

            // Số tiền phải đạt ít nhất số tiền trên bản ghi thanh toán của lượt mua
            // (đơn mua kèm gồm cả món chính và món kèm); chưa có bản ghi thanh toán
            // thì dùng phí cọc của ghi danh như trước.
            const expectedAmount = enrollment.payment?.amount ?? enrollment.phi_coc ?? enrollment.course.phi_coc ?? 0;
            const amountMatch = Number(transferAmount) >= expectedAmount;
            const snapshot = await readPurchase(prisma, enrollment.id);
            // Tài khoản kỳ vọng của enrollment chỉ cần là MỘT TRONG các
            // dòng đăng ký của đúng số tài khoản nhận tiền này — không bắt
            // buộc phải là dòng mà bước xác thực đã chọn, tránh lỗi khớp
            // khi một số tài khoản có nhiều dòng đăng ký trùng.
            const expectedBankId = snapshot ? snapshot.bank?.id : enrollment.course.teacherBankAccountId;
            const bankMatch = expectedBankId != null && bankAccountIds.includes(expectedBankId)
                && (!snapshot || snapshot.bank?.accountNumber === String(accountNumber));

            if (!((parsed.userId != null ? userIdMatch : phoneMatch) && courseCodeMatch && amountMatch && bankMatch)) continue;
            candidates.push(enrollment);
        }
        if (candidates.length > 1) {
            await markUnmatched('Nhiều đăng ký khớp cùng giao dịch. Cần đối soát thủ công.');
            return NextResponse.json({ success: true, matched: 0 }, { status: 200 });
        }
        for (const enrollment of candidates) {

            // Tiến hành kích hoạt
            console.log(`✅ [SEPAY] Khớp giao dịch! Tiến hành duyệt cho HV ${enrollment.userId}, khóa ${enrollment.course.id_khoa}`);

            const activationResult = await processEnrollmentActivation({
                enrollmentId: enrollment.id,
                method: 'AUTO_SEPAY',
                transferData: {
                    amount: transferAmount,
                    phone: parsed.phone,
                    courseCode: parsed.courseCode,
                    bankName: gateway || bankAccount.bankName || 'SePay',
                    accountNumber: String(accountNumber),
                    transferTime: transactionDate ? new Date(transactionDate) : new Date(),
                    content: String(content),
                }
            });

            if (activationResult.success) {
                matched++;
                await prisma.processedTransaction.update({
                    where: { id: txRecord.id },
                    data: { status: 'PROCESSED', enrollmentId: enrollment.id }
                });

                // Thông báo giống kênh AUTO_EMAIL (lib/auto-verify.ts): activity log
                // PAYMENT_VERIFIED + Telegram 'ACTIVATE' + email kích hoạt cho học viên.
                // [Gói M 13/12/2026] Phần phụ này chạy trong after() của Next —
                // sau khi đã trả phản hồi cho SePay — để webhook kết thúc sớm.
                // Việc chính (xác thực, dedup, kích hoạt, ghi PROCESSED) vẫn
                // đồng bộ phía trên. Mỗi khối bọc try/catch riêng: lỗi thông
                // báo KHÔNG được làm hỏng webhook.
                const notifyBankName = gateway || bankAccount.bankName || 'SePay';
                const notifyActivation = async () => {
                    try {
                        const { logActivity } = await import('@/lib/activity-logger');
                        await logActivity({
                            userId: enrollment.userId,
                            action: 'PAYMENT_VERIFIED',
                            detail: `Xác minh thanh toán tự động: ${enrollment.course.name_lop} - ${Number(transferAmount).toLocaleString()}đ`,
                            metadata: { courseId: enrollment.courseId, enrollmentId: enrollment.id, amount: Number(transferAmount), bankName: notifyBankName },
                            createdAt: transactionDate ? new Date(transactionDate) : new Date(),
                        });
                    } catch (logErr) {
                        console.error(`⚠️ [SEPAY] Không ghi được PAYMENT_VERIFIED cho HV ${enrollment.userId}:`, logErr);
                    }

                    try {
                        const appUrl = process.env.NEXT_PUBLIC_APP_URL || 'https://giautoandien.io.vn';
                        let refLink = '';
                        if (activationResult.referrerId) {
                            const affRef = await prisma.affiliateRef.findFirst({ where: { userId: activationResult.referrerId, isActive: true } });
                            const refCode = affRef?.refKey || String(activationResult.referrerId);
                            refLink = `🔗 Link ref: ${appUrl}/khoa-hoc/${enrollment.course.id_khoa}?ref=${refCode}\n`;
                        }
                        const brkPlacementMsg = activationResult.brkResult?.placement
                            ? `📍 Vị trí: Dưới <b>#${activationResult.brkResult.placement.parentId} ${activationResult.brkResult.placement.parentName}</b>\n` +
                                (activationResult.brkResult.placement.chain.length > 1
                                    ? `🔗 Tuyến trên: ${activationResult.brkResult.placement.chain.slice(1).map((a: any) => `#${a.userId} ${a.name}`).join(' → ')}\n`
                                    : '')
                            : '';
                        const msgAdmin = `✅ <b>KÍCH HOẠT TỰ ĐỘNG THÀNH CÔNG</b>\n\n` +
                            `👤 Thành viên: <b>${enrollment.user.name}</b> (#${enrollment.userId})\n` +
                            `📞 SĐT: ${enrollment.user.phone}\n` +
                            `🎓 Khóa học: <b>${enrollment.course.name_lop} (${enrollment.course.id_khoa})</b>\n` +
                            `${refLink}💰 Số tiền: ${Number(transferAmount).toLocaleString()}đ\n` +
                            `🏦 Ngân hàng: ${notifyBankName}\n` +
                            `📡 Nguồn: SePay\n` +
                            `📅 Thời gian: ${new Date().toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' })}\n` +
                            brkPlacementMsg;
                        const { sendTelegram } = await import('@/lib/notifications');
                        await sendTelegram(msgAdmin, 'ACTIVATE');
                    } catch (teleErr) {
                        console.error(`⚠️ [SEPAY] Không gửi được Telegram kích hoạt cho HV ${enrollment.userId}:`, teleErr);
                    }

                    if (enrollment.user.email) {
                        try {
                            const { sendActivationEmail } = await import('@/lib/notifications');
                            await sendActivationEmail(
                                enrollment.user.email,
                                enrollment.user.name || 'Bạn',
                                enrollment.user.id,
                                enrollment.course.name_lop || enrollment.course.id_khoa,
                                null
                            );
                        } catch (mailErr) {
                            console.error(`⚠️ [SEPAY] Không gửi được email kích hoạt cho HV ${enrollment.userId}:`, mailErr);
                        }
                    }
                };
                try {
                    after(notifyActivation);
                } catch {
                    // Ngoài request scope của Next (test/script gọi handler trực
                    // tiếp) after() ném lỗi đồng bộ — chạy thông báo ngay tại
                    // chỗ như trước gói M để không làm hỏng webhook.
                    await notifyActivation();
                }

                break; // Xử lý xong 1 enrollment, thoát khỏi loop (1 giao dịch = 1 khóa học)
            } else {
                console.error(`❌ [SEPAY] Lỗi khi kích hoạt: ${activationResult.error}`);
            }
        }

        if (matched === 0) {
            const reason = `Không khớp enrollment PENDING nào (định danh: ${parsed.userId ? 'HV ' + parsed.userId : 'SĐT ' + parsed.phone}, mã khóa: ${parsed.courseCode || 'không có'}, số tiền: ${Number(transferAmount).toLocaleString()}đ)`;
            await markUnmatched(reason);
        }

        return NextResponse.json({ success: true, matched, message: 'Processed webhook' }, { status: 200 });
    } catch (error: any) {
        console.error('❌ [SEPAY WEBHOOK ERROR]:', error);
        // Đánh dấu FAILED để lần retry sau của SePay được xử lý lại (SePay retry tối đa 7 lần)
        if (txRecordId) {
            try {
                await prisma.processedTransaction.update({
                    where: { id: txRecordId },
                    data: { status: 'FAILED', reason: error.message?.slice(0, 500) || 'Unknown error' }
                });
            } catch (markErr) {
                console.error('⚠️ [SEPAY] Không đánh dấu được FAILED:', markErr);
            }
        }
        return NextResponse.json({ success: false, error: error.message }, { status: 500 });
    }
}
