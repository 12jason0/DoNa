import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/db";
import { resolveUserId } from "@/lib/auth";
import { isExcludedStatsUser } from "@/lib/statsExclude";
import { captureApiError } from "@/lib/sentry";
import { defaultCache } from "@/lib/cache";
import { getIdentifierFromRequest } from "@/lib/rateLimit";
import { isCrawler } from "@/lib/crawler";

const VIEW_DEDUPE_MS = 30 * 60 * 1000; // 같은 사람·같은 코스는 30분에 1번만 (웹·앱 공통)

export const dynamic = "force-dynamic";

// 현재 조회수 가져오기
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
    try {
        const { id } = await params;
        const courseId = Number(id);
        if (!Number.isFinite(courseId)) {
            return NextResponse.json({ success: false, error: "Invalid course id" }, { status: 400 });
        }

        const row = await prisma.course.findUnique({ where: { id: courseId }, select: { id: true, view_count: true } });
        if (!row) return NextResponse.json({ success: false, error: "Course not found" }, { status: 404 });
        return NextResponse.json({ success: true, view_count: row.view_count });
    } catch (e) {
            captureApiError(e);
        console.error("GET /api/courses/[id]/view error", e);
        return NextResponse.json({ success: false, error: "Failed to fetch view count" }, { status: 500 });
    }
}

// 조회수 증가 (비로그인 포함) + user_interactions에 view 기록 (로그인 사용자만)
// 🟢 테스트/내부 계정(승용, 오승용, 아아아아, 용용)은 조회수·집계에서 제외
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
    try {
        const { id } = await params;
        const courseId = Number(id);
        if (!Number.isFinite(courseId)) {
            return NextResponse.json({ success: false, error: "Invalid course id" }, { status: 400 });
        }

        // 크롤러는 DB를 아예 건드리지 않음 (조회수 부풀림 + DB 깨우기 방지)
        if (isCrawler(request.headers.get("user-agent"))) return NextResponse.json({ success: true, skipped: true });

        const userId = await resolveUserId(request);

        // 제외 대상 로그인 유저면 증가·기록 없이 현재 조회수만 반환
        if (userId) {
            const excluded = await isExcludedStatsUser(prisma, userId);
            if (excluded) {
                const row = await prisma.course.findUnique({
                    where: { id: courseId },
                    select: { id: true, view_count: true },
                });
                if (!row) return NextResponse.json({ success: false, error: "Course not found" }, { status: 404 });
                return NextResponse.json({ success: true, view_count: row.view_count });
            }
        }

        // 같은 사람이 30분 안에 다시 열면 증가·기록 없이 현재 조회수만 (앱은 열 때마다 호출함)
        // ponytail: get→set이라 동시에 두 번 오면 둘 다 셀 수 있음. 문제 되면 Redis SET NX로
        const viewer = userId
            ? `u:${userId}`
            : `g:${getIdentifierFromRequest(request)}:${(request.headers.get("user-agent") || "").slice(0, 80)}`;
        const dedupeKey = `course_view:${courseId}:${viewer}`;
        if (await defaultCache.get<number>(dedupeKey)) {
            const row = await prisma.course.findUnique({ where: { id: courseId }, select: { id: true, view_count: true } });
            if (!row) return NextResponse.json({ success: false, error: "Course not found" }, { status: 404 });
            return NextResponse.json({ success: true, view_count: row.view_count, deduped: true });
        }

        // 1. view_count 증가 (모든 사용자, 제외 계정 제외)
        // raw SQL: prisma.update는 @updatedAt까지 바꿔서 조회할 때마다 "수정일"(sitemap lastmod)이 오늘이 됨
        const [updated] = await prisma.$queryRaw<{ view_count: number }[]>`
            UPDATE courses SET view_count = view_count + 1 WHERE id = ${courseId} RETURNING view_count`;
        if (!updated) return NextResponse.json({ success: false, error: "Course not found" }, { status: 404 });
        await defaultCache.set(dedupeKey, 1, VIEW_DEDUPE_MS);

        // 2. 로그인 사용자인 경우 user_interactions에도 기록
        if (userId) {
            try {
                await prisma.userInteraction.create({
                    data: {
                        userId: userId,
                        courseId: courseId,
                        action: "view",
                    },
                });
            } catch (interactionError) {
                    captureApiError(interactionError);
                console.error("user_interactions 기록 실패:", interactionError);
            }
        }

        return NextResponse.json({ success: true, view_count: updated.view_count });
    } catch (error) {
            captureApiError(error);
        console.error("API: Error incrementing view count:", error);
        const errorMessage = error instanceof Error ? error.message : "Unknown error";
        return NextResponse.json({ success: false, error: errorMessage }, { status: 500 });
    }
}
