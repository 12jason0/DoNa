-- backfill-content-updated-at.sql 되돌리기: 백업해 둔 수정일로 복구.
-- 백업 뒤에 실제로 수정된 행(수정일 > 백업 시각)은 새 수정일을 지키려고 건너뜀.
BEGIN;

UPDATE courses c
SET "updatedAt" = b.updated_at
FROM backup_courses_updated_at b
WHERE c.id = b.id AND c."updatedAt" <= b.backed_up_at;

UPDATE places p
SET updated_at = b.updated_at
FROM backup_places_updated_at b
WHERE p.id = b.id AND p.updated_at <= b.backed_up_at;

COMMIT;

-- 백업이 더 필요 없으면 직접 실행 (schema.prisma에 없는 테이블이라 prisma migrate dev / db push 전에 지우는 게 좋음):
-- DROP TABLE backup_courses_updated_at, backup_places_updated_at;
