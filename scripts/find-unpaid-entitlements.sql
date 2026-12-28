-- 결제 기록 없이 이용권(코스 열람권·구독)을 가진 계정 찾기. 조회 전용: SELECT만 있음
-- 결과는 "의심"이지 확정이 아님. likely_reason을 보고 사람이 판단할 것
-- 예전 결제 기록에는 어느 코스를 샀는지가 없어서, 결제 시각과 이용권 생성 시각(앞뒤 1시간)으로 짝을 맞춤

-- 1) 결제와 짝이 안 맞는 유료 코스 열람권
SELECT
    cu.user_id,
    u.nickname,
    u.email,
    cu.course_id,
    c.title,
    c.grade::text AS grade,
    cu.unlocked_at,
    CASE
        WHEN EXISTS (
            SELECT 1 FROM course_places cp
            JOIN places p ON p.id = cp.place_id
            JOIN course_suggestions s ON s.id = p.suggestion_id
            WHERE cp.course_id = cu.course_id AND s.user_id = cu.user_id
        ) THEN '정상: 장소 제보 보상'
        WHEN EXISTS (
            SELECT 1 FROM saved_courses sc
            WHERE sc.user_id = cu.user_id AND sc.course_id = cu.course_id
              AND sc.saved_at BETWEEN cu.unlocked_at - interval '10 seconds' AND cu.unlocked_at + interval '10 seconds'
        ) THEN '코스 저장 API로 받음 (앱 AI 추천에서 저장만 한 일반 사용자일 수 있음)'
        ELSE '원인 모름: 결제 확인 API 악용 또는 수동 지급'
    END AS likely_reason,
    (SELECT count(*) FROM payments p
      WHERE p.user_id = cu.user_id AND p.status = 'PAID' AND p.order_name LIKE '%열람권%') AS paid_tickets,
    (SELECT count(*) FROM course_unlocks x JOIN courses xc ON xc.id = x.course_id
      WHERE x.user_id = cu.user_id AND xc.grade::text <> 'FREE') AS paid_course_unlocks
FROM course_unlocks cu
JOIN courses c ON c.id = cu.course_id
JOIN users u ON u.id = cu.user_id
WHERE c.grade::text <> 'FREE'
  AND NOT EXISTS (
      SELECT 1 FROM payments p
      WHERE p.user_id = cu.user_id
        AND p.status IN ('PAID', 'CANCELLED') -- 환불돼도 열람권은 회수하지 않는 정책
        AND p.order_name LIKE '%열람권%'
        AND (
            p.payment_key = 'course:' || cu.course_id
            OR COALESCE(p.approved_at, p.requested_at)
               BETWEEN cu.unlocked_at - interval '1 hour' AND cu.unlocked_at + interval '1 hour'
        )
  )
ORDER BY likely_reason, cu.user_id, cu.unlocked_at;

-- 2) 유료 등급인데 구독 결제 기록이 없는 계정
SELECT
    u.id AS user_id,
    u.nickname,
    u.email,
    u.subscription_tier::text AS tier,
    u.subscription_expires_at,
    u.is_auto_renewal,
    u."createdAt" AS joined_at,
    CASE
        WHEN u.subscription_expires_at IS NULL THEN '만료일 없음: 관리자가 준 무기한 등급일 수 있음'
        WHEN u.subscription_expires_at < now() AT TIME ZONE 'UTC' THEN '이미 만료됨'
        ELSE '원인 모름: 확인 필요'
    END AS likely_reason
FROM users u
WHERE u.subscription_tier::text <> 'FREE'
  AND NOT EXISTS (
      SELECT 1 FROM payments p
      WHERE p.user_id = u.id AND p.status = 'PAID'
        AND (p.order_name LIKE '%구독%' OR p.order_name LIKE '%멤버십%')
  )
ORDER BY u.id;

-- 3) 결제 기록은 있지만 스토어 거래 번호가 없는 인앱 결제 (rc_회원번호_시각)
--    구버전 앱의 정상 결제이거나, 결제 없이 확인 API만 호출한 것. RevenueCat 대시보드에서 회원번호로 대조할 것
SELECT
    p.user_id,
    u.nickname,
    u.email,
    p.order_id,
    p.order_name,
    p.amount,
    p.status::text AS status,
    p.approved_at,
    count(*) OVER (PARTITION BY p.user_id) AS same_kind_count
FROM payments p
JOIN users u ON u.id = p.user_id
WHERE p.method = 'IN_APP' AND p.order_id LIKE 'rc\_%' AND NOT p.is_test
ORDER BY same_kind_count DESC, p.user_id, p.approved_at;

-- 4) 거래 번호 모양이 스토어 것이 아닌 인앱 결제 (구글: GPA.로 시작, 애플: 숫자만)
SELECT p.user_id, u.nickname, u.email, p.order_id, p.order_name, p.status::text AS status, p.approved_at
FROM payments p
JOIN users u ON u.id = p.user_id
WHERE p.method = 'IN_APP' AND NOT p.is_test
  AND p.order_id NOT LIKE 'rc\_%' AND p.order_id !~ '^(GPA\.[0-9.-]+|[0-9]+)$'
ORDER BY p.approved_at;
