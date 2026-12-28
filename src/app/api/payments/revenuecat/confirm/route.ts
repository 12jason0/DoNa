import { NextRequest, NextResponse } from "next/server";
import { revalidateTag } from "next/cache";
import prisma from "@/lib/db";
import { resolveUserId } from "@/lib/auth";
import { captureApiError } from "@/lib/sentry";
import { fetchRevenueCatSubscriber } from "@/lib/subscriptionExpiry";
import { findPurchases, grantPurchase, IN_APP_PRODUCTS, type GrantResult } from "@/lib/inAppPurchase";

export const dynamic = "force-dynamic";

const fail = (status: number, error: string, retryable = false) =>
    NextResponse.json({ error, retryable }, { status, ...(retryable && { headers: { "Retry-After": "5" } }) });

/**
 * 앱 결제 직후 호출. 앱이 보낸 결제 정보는 믿지 않고, RevenueCat 서버에서 로그인한 본인의 구매를 확인한 뒤에만 지급.
 * 여기서 실패해도 웹훅(/api/webhooks/revenuecat)이 같은 규칙으로 지급함.
 * 성공 응답 모양(success, message, subscriptionTier, courseId)은 스토어에 나간 앱이 쓰므로 유지
 */
export async function POST(request: NextRequest) {
    try {
        const userId = await resolveUserId(request);
        if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

        const body = await request.json().catch(() => ({}));
        const planId = String(body?.planId ?? "");
        const clientTransactionId = body?.transactionId ? String(body.transactionId) : null;
        if (!Object.hasOwn(IN_APP_PRODUCTS, planId)) return fail(400, "Invalid product");
        const isTicket = IN_APP_PRODUCTS[planId].type === "COURSE_TICKET";

        // 열람권: 어느 코스에 쓸지는 서버가 만든 intent 기준 (body의 courseId는 안 씀)
        // 완료·만료된 intent도 받음 — 실제 구매는 아래에서 확인하고, 앱이 다시 보내도 같은 결과가 나오게
        let courseId: number | null = null;
        const intentId = body?.intentId ? String(body.intentId) : null;
        if (isTicket) {
            if (!intentId) return fail(400, "intentId required for course ticket");
            const intent = await prisma.unlockIntent.findUnique({ where: { id: intentId } });
            if (!intent || intent.userId !== userId) return fail(400, "Invalid or expired intent");
            if (intent.planId !== planId) return fail(400, "Intent plan mismatch");
            courseId = intent.courseId;
        }

        // 스토어에 나간 앱은 재시도를 안 하므로 서버에서 한 번 더 시도 (앱 제한 20초 안)
        const subscriber = (await fetchRevenueCatSubscriber(String(userId))) ?? (await fetchRevenueCatSubscriber(String(userId)));
        if (!subscriber) {
            captureApiError(new Error("[RevenueCat Confirm] 조회 실패 — 지급 보류, 웹훅이 처리해야 함"), { userId, planId });
            return fail(503, "결제를 확인하는 중이에요. 잠시 후 다시 시도해주세요.", true);
        }
        let purchases = findPurchases(subscriber, planId, clientTransactionId);

        // 앱이 RevenueCat 로그인에 실패한 채 결제한 경우: 그 기기의 익명 ID(추측 불가능한 값)로 산 거래를 확인
        const anonymousId = String(body?.customerInfo?.originalAppUserId ?? "");
        if (!purchases.length && clientTransactionId && anonymousId.startsWith("$RCAnonymousID:")) {
            const anonymous = await fetchRevenueCatSubscriber(anonymousId);
            if (!anonymous) return fail(503, "결제를 확인하는 중이에요. 잠시 후 다시 시도해주세요.", true);
            purchases = findPurchases(anonymous, planId, clientTransactionId).filter((p) => p.transactionId === clientTransactionId);
        }
        if (!purchases.length) {
            console.warn("[RevenueCat Confirm] 본인 구매를 찾지 못함", { userId, planId });
            return fail(403, "결제 내역을 확인할 수 없습니다.");
        }

        // 거래 ID를 안 보내는 구버전 앱은 후보가 여럿일 수 있어, 아직 안 쓴 결제가 나올 때까지 확인
        let result: GrantResult = "other-course";
        for (const p of purchases) {
            result = await grantPurchase({ ...p, userId, planId, courseId });
            if (result === "granted" || result === "already") break;
        }
        if (result !== "granted" && result !== "already") {
            console.warn("[RevenueCat Confirm] 이미 쓰인 결제:", result, { userId, planId });
            return fail(409, "이미 사용된 결제입니다.");
        }

        if (intentId && isTicket) await prisma.unlockIntent.update({ where: { id: intentId }, data: { status: "COMPLETED" } });
        if (courseId != null) (revalidateTag as Function)("course-user-permission");

        const user = await prisma.user.findUnique({ where: { id: userId }, select: { subscriptionTier: true } });
        return NextResponse.json({
            success: true,
            ...(result === "already" && { message: "Already processed" }),
            subscriptionTier: user?.subscriptionTier,
            ...(courseId != null && { courseId }),
        });
    } catch (error) {
        captureApiError(error);
        console.error("[RevenueCat Confirm] Error:", error);
        return fail(500, "Internal server error", true);
    }
}
