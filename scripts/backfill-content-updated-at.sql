-- 1회용. 조회수 증가·주간 폐업 점검이 덮어쓴 수정일을 되돌림 (sitemap lastmod, 코스 상세 "업데이트" 날짜).
-- 반드시 관련 코드(view/route.ts, place-status-check/route.ts) 배포 "후"에 실행. 먼저 돌리면 다시 덮어써짐.
-- 원래 수정일은 남아 있지 않아서, 남은 기록 중 가장 최근 것으로 맞춤.
BEGIN;

-- 코스: 생성일과 코스 장소(순서·팁) 수정일 중 최근 것
UPDATE courses c
SET "updatedAt" = GREATEST(c."createdAt", (SELECT max(cp.updated_at) FROM course_places cp WHERE cp.course_id = c.id));

-- 장소: 마지막 폐업 점검이 덮어쓴 것만(점검 시작 후 1시간 이내) 생성일로
UPDATE places
SET updated_at = created_at
WHERE updated_at BETWEEN status_checked_at AND status_checked_at + interval '1 hour';

COMMIT;
