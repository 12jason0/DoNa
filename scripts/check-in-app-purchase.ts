// 인앱 결제 확인 규칙: npx tsx scripts/check-in-app-purchase.ts (DB·네트워크 안 씀)
import assert from "node:assert";
import { eventUserId, findPurchases, planIdOf } from "../src/lib/inAppPurchase";

const now = new Date("2026-01-10T00:00:00Z");
const ago = (h: number) => new Date(now.getTime() - h * 3600_000).toISOString();
const ids = (...a: Parameters<typeof findPurchases>) => findPurchases(...a).map((p) => p.transactionId);

assert.equal(planIdOf("kr.io.dona.premium_monthly:p1m"), "sub_premium");
assert.equal(planIdOf("other.app.product"), undefined);

const tickets = { non_subscriptions: { "kr.io.dona.course_basic": [
    { id: "a", store_transaction_id: "T1", purchase_date: ago(1) },
    { id: "b", store_transaction_id: 222, purchase_date: ago(48) },
    { id: "c", purchase_date: ago(1) }, // 스토어 거래 ID 없음 → 제외
] } };
assert.deepEqual(ids(tickets, "ticket_basic", "T1", now), ["T1"]);
assert.deepEqual(ids(tickets, "ticket_basic", "222", now), ["222"]);
assert.deepEqual(ids(tickets, "ticket_basic", "가짜", now), []);
assert.deepEqual(ids(tickets, "ticket_premium", "T1", now), [], "다른 상품");
assert.deepEqual(ids(tickets, "ticket_basic", null, now), ["T1"], "구버전 앱은 24시간 안 구매만");

const sub = (x: object) => ({ subscriptions: { "kr.io.dona.premium_monthly": { store_transaction_id: "S1", purchase_date: ago(1), expires_date: ago(-24), ...x } } });
assert.deepEqual(ids(sub({}), "sub_premium", null, now), ["S1"]);
assert.deepEqual(ids(sub({}), "sub_basic", null, now), [], "다른 등급");
assert.deepEqual(ids(sub({ expires_date: ago(1) }), "sub_premium", null, now), [], "만료");
assert.deepEqual(ids(sub({ refunded_at: ago(1) }), "sub_premium", null, now), [], "환불");
assert.deepEqual(ids(sub({ expires_date: ago(1), grace_period_expires_date: ago(-1) }), "sub_premium", null, now), ["S1"], "결제 유예");

assert.equal(eventUserId({ app_user_id: "12" }), 12);
assert.equal(eventUserId({ app_user_id: "$RCAnonymousID:x", aliases: ["$RCAnonymousID:x", "34"] }), 34);
assert.equal(eventUserId({ app_user_id: "$RCAnonymousID:x", aliases: ["34", "35"] }), null, "회원이 둘이면 모름");
assert.equal(eventUserId({ app_user_id: "$RCAnonymousID:99" }), null);
console.log("ok");
