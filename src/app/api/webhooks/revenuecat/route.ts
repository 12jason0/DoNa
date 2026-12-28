import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/db";
import { Prisma } from "@prisma/client";
import { captureApiError } from "@/lib/sentry";
import { eventUserId, grantPurchase, IN_APP_PRODUCTS, planIdOf, ticketCourseId, type InAppProduct } from "@/lib/inAppPurchase";

export const dynamic = "force-dynamic";

/**
 * RevenueCat Webhook 처리
 * RevenueCat 서버에서 결제 이벤트 발생 시 호출되는 엔드포인트
 */
export async function POST(request: NextRequest) {
    try {
        // 1. 🔐 보안 검증: RevenueCat 대시보드에서 설정한 비밀 키와 대조
        const authHeader = request.headers.get("authorization");
        const webhookSecret = process.env.REVENUECAT_WEBHOOK_SECRET; // .env에 저장 권장

        // 대시보드(image_05f7a9.png)의 'Authorization header value'와 비교
        if (!webhookSecret || authHeader !== webhookSecret) {
            console.error("[RevenueCat Webhook] Unauthorized access attempt detected.");
            return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
        }

        const body = await request.json();

        // 🟢 [IN-APP PURCHASE]: RevenueCat Webhook 이벤트 구조
        const event = body.event;
        if (!event) {
            return NextResponse.json({ error: "Invalid webhook payload" }, { status: 400 });
        }

        const eventType = event.type;
        const appUserId = event.app_user_id;
        // Google Play 구독은 "상품ID:기본요금제ID"로 옴 → 콜론 앞만 사용 (앱 TicketPlansSheet와 동일)
        const revenueCatProductId = String(event.product_id ?? "").split(":")[0];
        const transactionId = event.transaction_id;

        // 대시보드 "Send test event" — 도착 확인용 로그만 남기고 200
        if (eventType === "TEST") {
            console.log("[RevenueCat Webhook] TEST event received");
            return NextResponse.json({ success: true, message: "test event" });
        }

        // RevenueCat에는 REFUND 이벤트가 없음 — 환불은 CANCELLATION + cancel_reason CUSTOMER_SUPPORT로 옴
        const isRefund = eventType === "CANCELLATION" && event.cancel_reason === "CUSTOMER_SUPPORT";

        // transactionId 없으면 중복 방지 불가 → 200 반환 후 Sentry 기록 (400이면 RC가 무한 재시도)
        if (!transactionId && (["INITIAL_PURCHASE", "NON_RENEWING_PURCHASE", "RENEWAL"].includes(eventType) || isRefund)) {
            captureApiError(new Error(`[RevenueCat Webhook] transaction_id 없음 — 수동 확인 필요: eventType=${eventType}, appUserId=${appUserId}`));
            return NextResponse.json({ success: true, message: "transaction_id missing - manual review required" });
        }

        // 🟢 RevenueCat Product ID를 plan.id로 변환
        const planId = planIdOf(revenueCatProductId) ?? revenueCatProductId;

        // 스토어 계정이 다른 회원으로 옮겨간 이벤트. 결제는 처음 쓴 계정에 묶여 있으므로 다시 지급하지 않음
        if (eventType === "TRANSFER") return NextResponse.json({ success: true, message: "transfer ignored" });

        const userId = eventUserId(event);
        if (!userId) {
            // 돈을 냈는데 누구인지 모르는 경우 — 조용히 사라지지 않게 알림 (400이면 RevenueCat이 5번까지 다시 보냄)
            captureApiError(new Error(`[RevenueCat Webhook] 회원을 알 수 없는 결제 이벤트 — 수동 확인 필요: ${eventType}, appUserId=${appUserId}, transaction=${transactionId}`));
            return NextResponse.json({ error: "Invalid user ID" }, { status: 400 });
        }

        // 🟢 상품 정보 확인 (변환된 plan.id 사용)
        const productInfo = IN_APP_PRODUCTS[planId];
        if (!productInfo) {
            console.warn("[RevenueCat Webhook] Unknown product ID:", revenueCatProductId, "→ planId:", planId);
            // 알 수 없는 상품이어도 200 반환 (중요한 오류가 아니므로)
            return NextResponse.json({ success: true, message: "Unknown product, skipping" });
        }

        console.log("[RevenueCat Webhook] Event received:", {
            eventType,
            revenueCatProductId,
            planId,
            userId,
            productName: productInfo.name,
        });

        // 🟢 이벤트 타입에 따른 처리
        if (eventType === "INITIAL_PURCHASE" || eventType === "NON_RENEWING_PURCHASE") {
            // 첫 구매 처리 (NON_RENEWING_PURCHASE = 단건 열람권)
            await handleInitialPurchase(userId, planId, event);
        } else if (eventType === "RENEWAL") {
            // 구독 갱신 처리
            await handleRenewal(userId, productInfo, event);
        } else if (isRefund) {
            // 🟢 환불 처리 (스토어에서 실제 환불됨: CANCELLATION + CUSTOMER_SUPPORT)
            await handleRefund(userId, productInfo, event);
        } else if (eventType === "CANCELLATION") {
            // 구독 해지(자동갱신 끔) — 만료일까지는 사용 가능
            await handleCancellation(userId, event);
        } else if (eventType === "UNCANCELLATION") {
            // 취소 복구 처리
            await handleUncancellation(userId, productInfo, event);
        } else if (eventType === "EXPIRATION") {
            // 구독 만료 → FREE
            await handleExpiration(userId, productInfo, event);
        } else {
            // 기타 이벤트는 무시
            console.log("[RevenueCat Webhook] Unhandled event type:", eventType);
        }

        return NextResponse.json({ success: true });
    } catch (error: any) {
            captureApiError(error);
        console.error("[RevenueCat Webhook] Error:", error);
        return NextResponse.json({ error: error?.message || "Internal server error" }, { status: 500 });
    }
}

/**
 * 첫 구매 처리
 */
async function handleInitialPurchase(userId: number, planId: string, event: any) {
    const transactionId = String(event.transaction_id);
    const purchasedAt = new Date(event.purchased_at_ms || Date.now());
    const isTicket = IN_APP_PRODUCTS[planId].type === "COURSE_TICKET";
    const courseId = isTicket
        ? await ticketCourseId(userId, planId, event.subscriber_attributes?.pending_course_id?.value, purchasedAt)
        : null;
    const result = await grantPurchase({
        userId,
        planId,
        courseId,
        transactionId,
        purchasedAt,
        expiresAt: eventExpiration(event), // 없으면 지금+30일
        isSandbox: event.environment === "SANDBOX",
    });
    console.log("[RevenueCat Webhook] 구매 처리:", result, { userId, planId, courseId });
    if ((isTicket && !courseId && result === "granted") || result === "other-user") {
        // 앱 confirm이 코스를 채우면 해결됨. 안 오면 결제만 있고 이용권이 없는 상태라 사람이 확인해야 함
        captureApiError(new Error(`[RevenueCat Webhook] ${result === "other-user" ? "다른 계정에 이미 쓰인 결제" : "열람권을 쓸 코스를 모름"} — 확인 필요: userId=${userId}, transaction=${transactionId}`));
    }
}

/**
 * 구독 갱신 처리
 */
async function handleRenewal(
    userId: number,
    productInfo: InAppProduct,
    event: any,
) {
    if (productInfo.type !== "SUBSCRIPTION" || !productInfo.tier) {
        return; // 구독이 아닌 경우 무시
    }

    await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
        // 같은 갱신 거래가 다시 오면(RC 재시도) 만료일·기록 모두 건드리지 않음
        const transactionId = String(event.transaction_id);
        const isSandbox = event.environment === "SANDBOX";
        const existing = await tx.payment.findUnique({ where: { orderId: transactionId }, select: { id: true } });
        if (existing) {
            if (isSandbox) await tx.payment.update({ where: { id: existing.id }, data: { isTest: true } });
            return;
        }

        // 만료일: 스토어가 알려준 이번 갱신의 만료 시각 우선, 없으면 남은 기간 + 30일
        let newExpireDate = eventExpiration(event);
        if (!newExpireDate) {
            const currentUser = await tx.user.findUnique({ where: { id: userId }, select: { subscriptionExpiresAt: true } });
            const now = new Date();
            const base = currentUser?.subscriptionExpiresAt && currentUser.subscriptionExpiresAt > now ? currentUser.subscriptionExpiresAt : now;
            newExpireDate = addDays(base, productInfo.value);
        }

        await tx.user.update({
            where: { id: userId },
            data: {
                subscriptionTier: productInfo.tier,
                subscriptionExpiresAt: newExpireDate,
                isAutoRenewal: true,
            },
        });

        // 갱신마다 결제 기록 1건 (order_id = 스토어 거래 ID, 유니크)
        await tx.payment.create({
            data: {
                orderId: transactionId,
                userId,
                orderName: `${productInfo.name} 자동갱신`,
                amount: productInfo.price,
                status: "PAID",
                method: "IN_APP",
                approvedAt: new Date(event.purchased_at_ms || Date.now()),
                isTest: isSandbox,
            },
        });
    });
}

/**
 * 구독 만료 → FREE. 아래를 모두 만족할 때만 (하나라도 아니면 유지, 로그만)
 * - 이벤트의 만료 시각이 실제로 지남
 * - 사용자 현재 등급이 이 구독 등급과 같음 (다른 등급으로 옮겼으면 그쪽이 유효)
 * - 사용자 만료일이 있고, 이 만료보다 늦지 않음 (만료일 없음 = 무기한 부여로 보고 유지)
 */
async function handleExpiration(
    userId: number,
    productInfo: InAppProduct,
    event: any,
) {
    if (productInfo.type !== "SUBSCRIPTION") return;
    const expiredAt = eventExpiration(event) ?? new Date();
    const user = await prisma.user.findUnique({
        where: { id: userId },
        select: { subscriptionTier: true, subscriptionExpiresAt: true },
    });
    const keepReason = !user
        ? "사용자 없음"
        : expiredAt.getTime() > Date.now()
          ? "만료 시각이 아직 안 지남"
          : user.subscriptionTier !== productInfo.tier
            ? "현재 등급이 다름"
            : !user.subscriptionExpiresAt
              ? "만료일 없음(무기한)"
              : user.subscriptionExpiresAt.getTime() > expiredAt.getTime() + 60_000
                ? "더 늦은 만료일이 있음"
                : null;
    if (keepReason) {
        console.log("[RevenueCat Webhook] EXPIRATION: 등급 유지 —", keepReason, { userId });
        return;
    }
    await prisma.user.update({
        where: { id: userId },
        data: { subscriptionTier: "FREE", isAutoRenewal: false },
    });
}

function eventExpiration(event: any): Date | null {
    const ms = Number(event?.expiration_at_ms);
    return Number.isFinite(ms) && ms > 0 ? new Date(ms) : null;
}

function addDays(base: Date, days: number): Date {
    const d = new Date(base);
    d.setDate(d.getDate() + days);
    return d;
}

/**
 * 구독 취소 처리
 */
async function handleCancellation(userId: number, event: any) {
    // 🟢 구독 취소 시 즉시 등급을 다운그레이드하지 않음
    // subscriptionExpiresAt이 지나면 자동으로 FREE로 변경되도록 함
    // (RevenueCat의 정책에 따라 실제 만료일까지는 사용 가능)

    await prisma.user.update({
        where: { id: userId },
        data: {
            isAutoRenewal: false,
        },
    });
}

/**
 * 취소 복구 처리
 */
async function handleUncancellation(
    userId: number,
    productInfo: InAppProduct,
    event: any,
) {
    if (productInfo.type !== "SUBSCRIPTION" || !productInfo.tier) {
        return;
    }

    await prisma.user.update({
        where: { id: userId },
        data: {
            isAutoRenewal: true,
        },
    });
}

/**
 * 🟢 환불 처리 (플랫폼에서 실제 환불이 처리된 경우)
 * RevenueCat 웹훅이 REFUND 이벤트를 보내면 호출됨
 */
async function handleRefund(
    userId: number,
    productInfo: InAppProduct,
    event: any,
) {
    // 🟢 transaction_id로 결제 기록 찾기
    const transactionId = event.transaction_id || event.original_transaction_id;
    if (!transactionId) {
        console.error("[RevenueCat Webhook] REFUND: transaction_id가 없습니다.");
        return;
    }

    // 결제 기록 찾기 (orderId가 transactionId와 일치하는 경우)
    const payment = await prisma.payment.findFirst({
        where: {
            userId: userId,
            orderId: transactionId.toString(),
            method: "IN_APP",
        },
        select: { id: true, status: true },
    });

    // COURSE_TICKET(단건 열람권): 환불 시 열람 권한 회수하지 않음 (정책상 환불 불가이나 스토어 환불은 통제 불가)
    const isTicket = productInfo.type === "COURSE_TICKET";

    // 결제 기록이 없어도(구버전 앱 rc_ 기록 등) 구독은 강등 — 기록 유무로 환불 반영이 갈리지 않게
    if (!payment) {
        console.warn("[RevenueCat Webhook] REFUND: 해당 결제 기록을 찾을 수 없습니다:", transactionId);
        if (isTicket) return;
    }

    // 🟢 DB 업데이트 (트랜잭션으로 일관성 보장)
    await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
        // 결제 상태 변경 (이미 CANCELLED면 그대로)
        if (payment && payment.status !== "CANCELLED") {
            await tx.payment.update({
                where: { id: payment.id },
                data: { status: "CANCELLED" },
            });
        }

        if (isTicket) {
            // 단건 열람권: 결제 상태만 CANCELLED. CourseUnlock은 유지 (정책상 환불 불가이나 스토어 환불은 통제 불가)
            return;
        }
        // 구독 강등은 현재 등급이 환불된 구독 등급과 같고, 만료일이 있을 때만 (만료일 없음 = 무기한 부여로 보고 유지)
        const user = await tx.user.findUnique({
            where: { id: userId },
            select: { subscriptionTier: true, subscriptionExpiresAt: true },
        });
        if (!user || user.subscriptionTier !== productInfo.tier || !user.subscriptionExpiresAt) {
            console.log("[RevenueCat Webhook] REFUND: 등급 유지 —", !user ? "사용자 없음" : user.subscriptionTier !== productInfo.tier ? "현재 등급이 다름" : "만료일 없음(무기한)", { userId });
            return;
        }
        {
            // 구독 등급 강등 및 만료 처리
            await tx.user.update({
                where: { id: userId },
                data: {
                    subscriptionTier: "FREE",
                    subscriptionExpiresAt: null,
                    isAutoRenewal: false,
                },
            });
        }
    });

    console.log("[RevenueCat Webhook] REFUND: 환불 처리 완료", {
        userId,
        transactionId,
        productName: productInfo.name,
        isTicket,
    });
}
