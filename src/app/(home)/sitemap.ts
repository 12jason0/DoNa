// app/sitemap.ts
import { MetadataRoute } from "next";
// 요청마다 새 PrismaClient를 만들면 커넥션이 누수되므로 프로젝트 공용 싱글톤을 사용
import prisma from "@/lib/db";
import { CLOSED_STATUS } from "@/lib/placePeriod";
import { areaPath, areasByCourseCount, courseInRegion } from "@/lib/regionIntro";

// 빌드 때 한 번만 만들지 않고 1시간마다 다시 생성 → 새 코스·지역·장소가 배포 없이 반영
export const revalidate = 3600;

const baseUrl = process.env.NEXT_PUBLIC_SITE_URL || "https://dona.io.kr";

/** 가장 최근 날짜. 없으면 undefined → lastmod 생략 */
const latest = (dates: (Date | null | undefined)[]): Date | undefined => {
    const times = dates.flatMap((d) => (d ? [d.getTime()] : []));
    return times.length ? new Date(Math.max(...times)) : undefined;
};

/** 고정 페이지. 수정일을 아는 페이지(코스·팝업 목록)만 lastmod를 넣고 나머지는 뺌 */
const staticPages = (coursesModified?: Date, popupsModified?: Date): MetadataRoute.Sitemap => [
    { url: baseUrl, lastModified: coursesModified, changeFrequency: "daily", priority: 1.0 },
    { url: `${baseUrl}/courses`, lastModified: coursesModified, changeFrequency: "daily", priority: 0.9 },
    { url: `${baseUrl}/escape`, changeFrequency: "daily", priority: 0.9 },
    // AEO 허브 페이지 (두나 공식 설명서) — 크롤러가 빠르게 발견하도록 상위 우선순위
    { url: `${baseUrl}/guide`, changeFrequency: "weekly", priority: 0.9 },
    // 팝업·전시 모음 (기간 한정 장소)
    { url: `${baseUrl}/popups`, lastModified: popupsModified, changeFrequency: "daily", priority: 0.8 },
    { url: `${baseUrl}/map`, changeFrequency: "weekly", priority: 0.7 },
];

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
    try {
        // 공개 코스만 (비공개 코스는 페이지가 열려도 검색에 올리지 않음)
        const rows = await prisma.course.findMany({
            where: { isPublic: true },
            select: { id: true, region: true, updatedAt: true, coursePlaces: { select: { updated_at: true } } },
            orderBy: { createdAt: "desc" },
        });
        // 코스 장소·팁만 고치면 courses.updatedAt은 안 바뀌므로 course_places 수정일도 같이 봄
        const courses = rows.map((c) => ({
            id: c.id,
            region: c.region,
            modified: latest([c.updatedAt, ...c.coursePlaces.map((cp) => cp.updated_at)]),
        }));

        // 동적 코스 페이지들
        const coursePages: MetadataRoute.Sitemap = courses.map((course) => ({
            url: `${baseUrl}/courses/${course.id}`,
            lastModified: course.modified,
            changeFrequency: "weekly",
            priority: 0.8,
        }));

        // 동네 페이지: regions 테이블 동네 중 공개 코스가 있는 곳, 코스 많은 순 (/area/[area]와 같은 조건)
        const [regions, places, popups] = await Promise.all([
            prisma.region.findMany({ select: { name: true } }),
            // 장소 페이지: 공개 코스에 쓰인 published 장소, 영구 폐업 제외 (/places/[id]와 같은 조건 + 폐업 noindex)
            prisma.place.findMany({
                where: {
                    status: "published",
                    NOT: { place_status: "CLOSED_PERMANENTLY" },
                    coursePlaces: { some: { course: { isPublic: true } } },
                },
                select: { id: true, updated_at: true },
            }),
            // /popups에 나오는 기간 한정 장소의 마지막 수정일
            prisma.place.aggregate({
                _max: { updated_at: true },
                where: {
                    status: { notIn: ["draft", CLOSED_STATUS] },
                    latitude: { not: null },
                    OR: [{ start_date: { not: null } }, { end_date: { not: null } }],
                },
            }),
        ]);
        const regionPages: MetadataRoute.Sitemap = areasByCourseCount(
            regions.map((r) => r.name),
            courses.map((c) => c.region),
        ).map(({ name }) => {
            return {
                url: `${baseUrl}${areaPath(name)}`,
                lastModified: latest(courses.filter((c) => courseInRegion(c.region, name)).map((c) => c.modified)),
                changeFrequency: "weekly" as const,
                priority: 0.8,
            };
        });
        const placePages: MetadataRoute.Sitemap = places.map((p) => ({
            url: `${baseUrl}/places/${p.id}`,
            lastModified: p.updated_at,
            changeFrequency: "monthly",
            priority: 0.6,
        }));

        return [
            ...staticPages(latest(courses.map((c) => c.modified)), popups._max.updated_at ?? undefined),
            ...coursePages,
            ...regionPages,
            ...placePages,
        ];
    } catch (error) {
        console.error("Sitemap generation error:", error);
        // DB 연결 실패 시 고정 페이지만 반환
        return staticPages();
    }
}
