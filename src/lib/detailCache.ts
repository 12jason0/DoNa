// 장소·코스·지역 상세 페이지의 조회 결과 캐시 (7일). DB가 크롤러 때문에 계속 깨어 있지 않게 하는 용도.
// 규칙
// - 누가 봐도 같은 값만 넣는다. 로그인·이용권에 따라 달라지는 값(잠금 여부, 등급)은 넣지 말고 페이지에서 요청마다 계산.
//   코스 원본에는 유료 코스 장소가 들어 있으므로 반드시 페이지에서 가린 뒤 내보낼 것.
// - 날짜에 따라 달라지는 값(종료일 지난 장소)도 넣지 말고 그릴 때 거른다.
// - 장소·코스·팁·지역을 바꾸는 코드는 아래 clear* 함수를 부른다. DB를 직접 고쳤으면 관리자 화면의 "캐시 전체 비우기".
import { cache } from "react";
import { revalidatePath, revalidateTag, unstable_cache } from "next/cache";
import prisma from "@/lib/db";
import { CLOSED_STATUS, isEnded, isExpiredOption } from "@/lib/placePeriod";

const WEEK_SEC = 7 * 24 * 60 * 60;
const ALL_TAG = "detail";
/** 여러 페이지가 같이 쓰는 목록(지역 이름, 공개 코스, 근처 장소 후보). 무엇이 바뀌든 비운다 */
const SHARED_TAG = "detail-shared";
const placeTag = (id: number) => `place:${id}`;
const courseTag = (id: number) => `course:${id}`;

class NoResult extends Error {}

/**
 * 결과가 null이거나 빈 배열이면 캐시하지 않고 null. DB 에러는 그대로 던짐(역시 캐시 안 됨).
 * 날짜는 항상 문자열로 돌려줌 (캐시에서 꺼낼 때와 처음 조회할 때 모양이 같게)
 */
async function cached<T>(key: string[], tags: string[], load: () => Promise<T | null>): Promise<Json<T> | null> {
    try {
        return await unstable_cache(
            async () => {
                const value = await load();
                if (value === null || (Array.isArray(value) && value.length === 0)) throw new NoResult();
                return JSON.parse(JSON.stringify(value)) as Json<T>;
            },
            ["detail-v1", ...key], // 저장하는 모양을 바꾸면 v2로 (배포해도 캐시는 남음)
            { revalidate: WEEK_SEC, tags: [ALL_TAG, ...tags] },
        )();
    } catch (e) {
        if (e instanceof NoResult) return null;
        throw e;
    }
}

export type Json<T> = T extends Date ? string : T extends (infer U)[] ? Json<U>[] : T extends object ? { [K in keyof T]: Json<T[K]> } : T;

const validId = (id: number) => Number.isInteger(id) && id > 0;

/** 장소 1곳 조회를 캐시. name: 페이지마다 조회 내용이 다르므로 구분용 */
export const cachedPlace = <T>(name: string, id: number, load: () => Promise<T | null>) =>
    validId(id) ? cached([name, String(id)], [placeTag(id)], load) : Promise.resolve(null);

/** 코스 1개 조회를 캐시 */
export const cachedCourse = <T>(id: number, load: () => Promise<T | null>) =>
    validId(id) ? cached(["course", String(id)], [courseTag(id)], load) : Promise.resolve(null);

/** regions 테이블 동네 이름 (표시 순서대로) */
export const getRegionNames = cache(
    async (): Promise<string[]> =>
        (await cached(["regions"], [SHARED_TAG], async () =>
            (await prisma.region.findMany({ orderBy: { display_order: "asc" }, select: { name: true } })).map((r) => r.name),
        )) ?? [],
);

/** 공개 코스 전체 (지역 페이지용). 유료 코스는 장소·사진·소요시간을 여기서 버려서 캐시에도 안 들어감 */
const loadPublicCourses = cache(() =>
    cached(["public-courses"], [SHARED_TAG], async () => {
        const rows = await prisma.course.findMany({
            where: { isPublic: true },
            orderBy: [{ isPopular: "desc" }, { createdAt: "desc" }],
            select: {
                id: true,
                title: true,
                sub_title: true,
                grade: true,
                imageUrl: true,
                duration: true,
                region: true,
                coursePlaces: {
                    orderBy: { order_index: "asc" },
                    select: {
                        segment: true,
                        place: { select: { id: true, name: true, category: true, status: true, place_status: true, end_date: true } },
                    },
                },
            },
        });
        return rows.map(({ coursePlaces, ...c }) => {
            const isFree = c.grade === "FREE";
            const fixed = coursePlaces.flatMap((cp) => (cp.segment === null && cp.place ? [cp.place] : []));
            return {
                ...c,
                imageUrl: isFree ? c.imageUrl : null,
                duration: isFree ? c.duration : null,
                coursePlaces: isFree ? coursePlaces : [],
                // 고정 장소가 끝났거나 폐업하면 코스를 숨김 (notExpiredCourseWhere와 같은 규칙, 날짜 비교는 그릴 때)
                hasClosedPlace: fixed.some((p) => p.status === CLOSED_STATUS),
                placeEndDates: fixed.flatMap((p) => (p.end_date ? [p.end_date] : [])),
            };
        });
    }),
);

/** 공개 코스 중 오늘 보여줄 것 + (숨긴 코스 포함) 공개 코스 지역 문자열 */
export async function getPublicCourses() {
    const all = (await loadPublicCourses()) ?? [];
    return {
        regions: all.map((c) => c.region),
        courses: all
            .filter((c) => !c.hasClosedPlace && !c.placeEndDates.some((d) => isEnded(d)))
            .map((c) => ({ ...c, coursePlaces: c.coursePlaces.filter((cp) => !isExpiredOption(cp)) })),
    };
}

/** 근처 장소 후보: 무료 공개 코스에 쓰인 장소 (유료 코스 장소 구성은 드러내지 않음), 종료일 지난 곳은 뺌 */
export const getNearbyCandidates = cache(async () => {
    const all = await cached(["nearby"], [SHARED_TAG], () =>
        prisma.place.findMany({
            where: {
                status: "published",
                NOT: { place_status: "CLOSED_PERMANENTLY" },
                latitude: { not: null },
                longitude: { not: null },
                coursePlaces: { some: { course: { isPublic: true, grade: "FREE" } } },
            },
            select: { id: true, name: true, category: true, latitude: true, longitude: true, end_date: true },
        }),
    );
    return (all ?? []).filter((p) => !isEnded(p.end_date));
});

// ---- 비우기 (라우트 핸들러·after()에서만. 요청이 끝날 때 한꺼번에 반영됨) ----

function expire(tags: string[]) {
    try {
        for (const tag of new Set(tags)) revalidateTag(tag, { expire: 0 });
    } catch (e) {
        // DB 저장은 이미 끝났으므로 요청은 실패시키지 않음 (스크립트처럼 Next 밖에서 부른 경우 포함)
        console.error("상세 캐시 비우기 실패:", e);
    }
}

/** 지역이 바뀜 / 새로 생긴 코스. courses-list: 홈·코스 목록 아래 지역 링크(AreaLinks) */
export const clearSharedCache = () => expire([SHARED_TAG, "courses-list"]);

/** 장소가 바뀜 → 그 장소, 그 장소가 들어간 코스, 지역 페이지. 삭제할 때는 지우기 전에 부를 것 (연결을 찾아야 함) */
export async function clearPlaceCache(placeId: number) {
    const links = await prisma.coursePlace
        .findMany({ where: { place_id: placeId }, select: { course_id: true } })
        .catch(() => null);
    // 연결을 못 찾으면 덜 비우는 것보다 전부 비우는 게 안전
    expire([links ? placeTag(placeId) : ALL_TAG, SHARED_TAG, "courses-list", ...(links ?? []).map((l) => courseTag(l.course_id))]);
}

/** 코스(또는 코스에 든 장소·팁)가 바뀜 → 그 코스, 코스의 장소들, 지역 페이지. 삭제할 때는 지우기 전에 부를 것 */
export async function clearCourseCache(courseId: number) {
    const links = await prisma.coursePlace
        .findMany({ where: { course_id: courseId }, select: { place_id: true } })
        .catch(() => null);
    expire([links ? courseTag(courseId) : ALL_TAG, SHARED_TAG, "courses-list", ...(links ?? []).map((l) => placeTag(l.place_id))]);
}

/** 전체 비우기 (관리자 버튼). 상세뿐 아니라 홈·목록·사이트맵 등 Next 캐시 전부 */
export function clearAllCache() {
    revalidateTag(ALL_TAG, { expire: 0 });
    revalidatePath("/", "layout");
}
