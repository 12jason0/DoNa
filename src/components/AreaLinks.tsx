// 홈·/courses 하단 "지역별 데이트 코스" 내부 링크 (서버 컴포넌트: 첫 HTML에 <a href>로 나감)
import Link from "next/link";
import { unstable_cache } from "next/cache";
import prisma from "@/lib/db";
import { notExpiredCourseWhere } from "@/lib/placePeriod";
import { areaLabel, areaPath, areasByCourseCount } from "@/lib/regionIntro";

/** /area/[area]가 열리는 동네만 (공개 + 안 끝난 코스가 있는 곳), 코스 많은 순 */
const getAreas = unstable_cache(
    async () => {
        const [regions, courses] = await Promise.all([
            prisma.region.findMany({ orderBy: { display_order: "asc" }, select: { name: true } }),
            prisma.course.findMany({ where: { isPublic: true, ...notExpiredCourseWhere() }, select: { region: true } }),
        ]);
        return areasByCourseCount(
            regions.map((r) => r.name),
            courses.map((c) => c.region),
        ).map((a) => a.name);
    },
    ["area-links"],
    { revalidate: 3600, tags: ["courses-list"] },
);

export default async function AreaLinks() {
    // 조회 실패해도 홈·목록 화면은 그대로 뜨게 (가이드 링크만 남음)
    const areas = await getAreas().catch((e) => {
        console.error("[AreaLinks] 조회 실패:", e);
        return [] as string[];
    });

    return (
        <nav aria-labelledby="area-links-title" className="bg-white dark:bg-[#0f1710] px-5 py-8">
            <h2 id="area-links-title" className="mb-3 text-lg font-medium tracking-tight text-gray-900 dark:text-white">
                지역별 데이트 코스
            </h2>
            <ul className="flex flex-wrap gap-2">
                {areas.map((name) => (
                    <li key={name}>
                        <Link
                            href={areaPath(name)}
                            prefetch={false}
                            className="inline-block rounded-full bg-gray-100 dark:bg-white/10 px-3 py-2 text-xs font-medium text-gray-700 dark:text-gray-200"
                        >
                            {areaLabel(name)} 데이트 코스
                        </Link>
                    </li>
                ))}
            </ul>
            <Link
                href="/guide"
                prefetch={false}
                className="mt-4 inline-block py-2 text-sm font-medium text-emerald-700 dark:text-emerald-400"
            >
                두나 이용 가이드 →
            </Link>
        </nav>
    );
}
