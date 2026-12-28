// 인앱 결제(RevenueCat) 지급 규칙. 앱 confirm과 웹훅이 같이 쓴다.
// - 스토어 거래 ID 1개 = 결제 기록 1건(payments.order_id 유니크) = 지급 1번. 어느 쪽이 먼저 와도 결과가 같음
// - 열람권이 어느 코스에 쓰였는지는 payments.payment_key에 "course:{id}"로 남김 (인앱 결제는 이 칸을 안 씀, 토스만 사용)
import { Prisma } from "@prisma/client";
import prisma from "@/lib/db";
import type { RcSubscriber } from "@/lib/subscriptionExpiry";

type Tier = "BASIC" | "PREMIUM";
export type InAppProduct = { type: "COURSE_TICKET" | "SUBSCRIPTION"; value: number; name: string; tier: Tier; price: number };

export const IN_APP_PRODUCTS: Record<string, InAppProduct> = {
    ticket_basic: { type: "COURSE_TICKET", value: 1, name: "BASIC 코스 열람권", tier: "BASIC", price: 990 },
    ticket_premium: { type: "COURSE_TICKET", value: 1, name: "PREMIUM 코스 열람권", tier: "PREMIUM", price: 1990 },
    sub_basic: { type: "SUBSCRIPTION", value: 30, name: "베이직 구독", tier: "BASIC", price: 4900 },
    sub_premium: { type: "SUBSCRIPTION", value: 30, name: "프리미엄 구독", tier: "PREMIUM", price: 9900 },
};

const PLAN_BY_PRODUCT: Record<string, string> = {
    "kr.io.dona.course_basic": "ticket_basic",
    "kr.io.dona.course_premium": "ticket_premium",
    course_basic: "ticket_basic",
    course_premium: "ticket_premium",
    "kr.io.dona.ai_basic_monthly": "sub_basic",
    "kr.io.dona.premium_monthly": "sub_premium",
};

/** 스토어 상품 ID → 우리 플랜 ID. Google Play 구독은 "상품:기본요금제"로 올 수 있어 콜론 앞만 봄 */
export const planIdOf = (productId: unknown): string | undefined => PLAN_BY_PRODUCT[String(productId ?? "").split(":")[0]];

/**
 * 웹훅 이벤트의 사용자 ID. 앱이 RevenueCat 로그인에 실패한 채 결제하면 app_user_id가 익명이라 별칭도 확인.
 * 별칭에 서로 다른 회원이 섞여 있으면 누구 결제인지 알 수 없으므로 null
 */
export function eventUserId(event: { app_user_id?: unknown; original_app_user_id?: unknown; aliases?: unknown }): number | null {
    const parse = (v: unknown) => {
        const m = /^(?:user_)?([1-9]\d*)$/.exec(String(v ?? ""));
        return m ? Number(m[1]) : null;
    };
    const direct = parse(event.app_user_id);
    if (direct) return direct;
    const others = [event.original_app_user_id, ...(Array.isArray(event.aliases) ? event.aliases : [])].map(parse).filter((n): n is number => n !== null);
    return new Set(others).size === 1 ? others[0] : null;
}

export type VerifiedPurchase = { transactionId: string; purchasedAt: Date; expiresAt: Date | null; isSandbox: boolean };

/** 거래 ID를 안 보내는 구버전 앱: 방금 산 것만 인정 */
const NO_ID_WINDOW_MS = 24 * 3600_000;

/**
 * RevenueCat 응답에서 이 플랜의 유효한 구매를 찾음 (최신순).
 * - 구독: 지금 활성(만료 전·환불 안 됨)인 것. 앱이 보낸 거래 ID는 안 봄 — RevenueCat이 준 값이 기준
 * - 열람권: 앱이 보낸 거래 ID와 일치하는 것. 안 보냈으면 최근 24시간 구매
 * 스토어 거래 ID가 없는 항목은 웹훅 기록과 짝지을 수 없어(두 번 지급 위험) 제외
 */
export function findPurchases(sub: RcSubscriber, planId: string, clientTransactionId: string | null, now = new Date()): VerifiedPurchase[] {
    const found: VerifiedPurchase[] = [];
    const date = (d?: string | null) => (d ? new Date(d) : null);
    if (IN_APP_PRODUCTS[planId]?.type === "SUBSCRIPTION") {
        for (const [productId, s] of Object.entries(sub.subscriptions ?? {})) {
            if (planIdOf(productId) !== planId || !s.store_transaction_id || s.refunded_at) continue;
            const until = Math.max(date(s.expires_date)?.getTime() ?? 0, date(s.grace_period_expires_date)?.getTime() ?? 0);
            if (until <= now.getTime()) continue;
            found.push({ transactionId: String(s.store_transaction_id), purchasedAt: date(s.purchase_date) ?? now, expiresAt: new Date(until), isSandbox: !!s.is_sandbox });
        }
    } else {
        for (const [productId, list] of Object.entries(sub.non_subscriptions ?? {})) {
            if (planIdOf(productId) !== planId) continue;
            for (const t of list) {
                const purchasedAt = date(t.purchase_date);
                if (!t.store_transaction_id || !purchasedAt) continue;
                const matches = clientTransactionId
                    ? [String(t.store_transaction_id), t.id].includes(clientTransactionId)
                    : now.getTime() - purchasedAt.getTime() < NO_ID_WINDOW_MS;
                if (matches) found.push({ transactionId: String(t.store_transaction_id), purchasedAt, expiresAt: null, isSandbox: !!t.is_sandbox });
            }
        }
    }
    return found.sort((a, b) => b.purchasedAt.getTime() - a.purchasedAt.getTime());
}

export type GrantResult =
    | "granted" // 이번에 지급
    | "already" // 같은 결제로 이미 지급됨
    | "other-user" // 다른 계정에 쓰인 결제
    | "other-course" // 다른 코스에 쓰인 열람권
    | "refunded"; // 환불된 결제

/** 확인된 결제 1건을 지급. courseId: 열람권을 쓸 코스 (웹훅이 모르면 null → 기록만 남기고 앱 confirm이 코스를 채움) */
export async function grantPurchase(p: VerifiedPurchase & { userId: number; planId: string; courseId: number | null }): Promise<GrantResult> {
    const product = IN_APP_PRODUCTS[p.planId];
    const isTicket = product.type === "COURSE_TICKET";
    const courseKey = `course:${p.courseId ?? "none"}`;

    return prisma.$transaction(async (tx: Prisma.TransactionClient) => {
        // 같은 거래의 confirm과 웹훅이 동시에 와도 하나씩 처리
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${p.transactionId}))`;
        const unlock = (courseId: number) =>
            tx.courseUnlock.createMany({ data: [{ userId: p.userId, courseId }], skipDuplicates: true });

        const existing = await tx.payment.findUnique({
            where: { orderId: p.transactionId },
            select: { id: true, userId: true, status: true, paymentKey: true },
        });
        if (existing) {
            if (existing.userId !== p.userId) return "other-user";
            // 샌드박스(테스트) 결제는 매출 집계에서 빠지게 표시만. false로 되돌리지 않음 (수동 표시 보존)
            if (p.isSandbox) await tx.payment.update({ where: { id: existing.id }, data: { isTest: true }, select: { id: true } });
            if (existing.status !== "PAID") return "refunded";
            if (!isTicket || !p.courseId) return "already";
            if (existing.paymentKey === "course:none") {
                await tx.payment.update({ where: { id: existing.id }, data: { paymentKey: courseKey }, select: { id: true } });
                await unlock(p.courseId);
                return "granted";
            }
            const has = await tx.courseUnlock.findUnique({
                where: { userId_courseId: { userId: p.userId, courseId: p.courseId } },
                select: { id: true },
            });
            return has ? "already" : "other-course";
        }

        await tx.payment.create({
            data: {
                orderId: p.transactionId,
                userId: p.userId,
                orderName: product.name,
                amount: product.price,
                status: "PAID",
                method: "IN_APP",
                paymentKey: isTicket ? courseKey : null,
                approvedAt: p.purchasedAt,
                isTest: p.isSandbox,
            },
            select: { id: true },
        });
        if (isTicket) {
            if (p.courseId) await unlock(p.courseId);
        } else {
            await tx.user.update({
                where: { id: p.userId },
                data: {
                    subscriptionTier: product.tier,
                    subscriptionExpiresAt: p.expiresAt ?? new Date(Date.now() + product.value * 86400_000),
                    isAutoRenewal: true,
                },
                select: { id: true },
            });
        }
        return "granted";
    });
}

/**
 * 웹훅용: 열람권을 쓸 코스. 앱이 결제 직전에 넣은 pending_course_id → 없거나 못 쓰는 값이면 최근 구매 시도(unlock_intents).
 * BASIC 열람권으로 PREMIUM 코스는 못 엶 (pending_course_id는 앱이 보낸 값이라 그대로 믿지 않음)
 */
export async function ticketCourseId(userId: number, planId: string, pendingCourseId: unknown, purchasedAt: Date): Promise<number | null> {
    const usable = async (id: number) => {
        if (!Number.isInteger(id) || id <= 0) return false;
        const c = await prisma.course.findUnique({ where: { id }, select: { grade: true } });
        return !!c && (planId === "ticket_premium" || c.grade !== "PREMIUM");
    };
    const pending = Number(pendingCourseId);
    if (await usable(pending)) return pending;
    const intent = await prisma.unlockIntent.findFirst({
        where: { userId, planId, status: "PENDING", createdAt: { gte: new Date(purchasedAt.getTime() - NO_ID_WINDOW_MS) } },
        orderBy: { createdAt: "desc" },
        select: { courseId: true },
    });
    return intent && (await usable(intent.courseId)) ? intent.courseId : null;
}
