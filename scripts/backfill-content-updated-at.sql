-- 1회용. 조회수 증가·주간 폐업 점검이 덮어쓴 수정일을 되돌림 (sitemap lastmod, 코스 상세 "업데이트" 날짜).
-- 반드시 관련 코드(view/route.ts, place-status-check/route.ts) 배포 "후"에 실행. 먼저 돌리면 다시 덮어써짐.
-- 원래 수정일은 남아 있지 않아서, 남은 기록 중 가장 최근 것으로 맞춤.
-- 되돌리기: scripts/restore-content-updated-at.sql
BEGIN;

-- 0. 실행 전 수정일 백업. 이미 백업 테이블이 있으면 여기서 에러 → 전체 취소 (두 번 돌려 백업을 덮어쓰는 것 방지)
CREATE TABLE backup_courses_updated_at AS
SELECT id, "updatedAt" AS updated_at, now() AT TIME ZONE 'UTC' AS backed_up_at FROM courses;

CREATE TABLE backup_places_updated_at AS
SELECT id, updated_at, now() AT TIME ZONE 'UTC' AS backed_up_at FROM places;

-- 1. 코스: 생성일과 코스 장소(순서·팁) 수정일 중 최근 것
UPDATE courses c
SET "updatedAt" = GREATEST(c."createdAt", (SELECT max(cp.updated_at) FROM course_places cp WHERE cp.course_id = c.id));

-- 2. 장소: 마지막 폐업 점검이 덮어쓴 것만(점검 시작 후 1시간 이내) 생성일로
UPDATE places
SET updated_at = created_at
WHERE updated_at BETWEEN status_checked_at AND status_checked_at + interval '1 hour';

COMMIT;
