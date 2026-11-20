// 코스 장소(course_places)에 빠진 승인 팁(place_tips) 채우기. 기존 팁은 그대로 두고 뒤에 추가만.
// 미리보기: npx tsx scripts/backfill-course-tips.ts
// 실제 저장: npx tsx scripts/backfill-course-tips.ts --apply
import prisma from "../src/lib/db";
import { withApprovedTips } from "../src/lib/tipPipeline";

const apply = process.argv.includes("--apply");

async function main() {
    const placeIds = (await prisma.placeTip.findMany({ distinct: ["place_id"], select: { place_id: true } })).map((t) => t.place_id);
    const cps = await prisma.coursePlace.findMany({
        where: { place_id: { in: placeIds } },
        select: { id: true, place_id: true, tips: true, tips_en: true, tips_ja: true, tips_zh: true, course: { select: { title: true } }, place: { select: { name: true } } },
        orderBy: [{ course_id: "asc" }, { order_index: "asc" }],
    });
    let rows = 0, tips = 0;
    for (const cp of cps) {
        const { added, data } = await withApprovedTips(cp.place_id, cp);
        if (!added.length) continue;
        rows++;
        tips += added.length;
        const langs = (["tips_en", "tips_ja", "tips_zh"] as const).filter((k) => data[k] !== cp[k]).map((k) => k.slice(5));
        console.log(`\n[${cp.course.title}] ${cp.place.name} (course_place ${cp.id}, 번역 같이 추가: ${langs.join("/") || "없음"})`);
        for (const t of added) console.log(`  + ${t.category}${t.official ? " (공식)" : ""}: ${t.content}`);
        if (apply) await prisma.coursePlace.update({ where: { id: cp.id }, data });
    }
    console.log(`\n${apply ? "저장 완료" : "미리보기(dry-run)"}: 코스 장소 ${rows}곳, 팁 ${tips}개${apply ? "" : " — 저장하려면 --apply"}`);
    if (apply && rows) console.log("코스 상세 캐시(course-detail)는 최대 5분 뒤 갱신돼요.");
}

main()
    .catch((e) => {
        console.error(e);
        process.exitCode = 1;
    })
    .finally(() => prisma.$disconnect());
