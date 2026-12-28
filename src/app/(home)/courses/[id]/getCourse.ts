import { cache } from "react";
import prisma from "@/lib/db";
import { isExpiredOption } from "@/lib/placePeriod";
import { COURSE_DETAIL_SENTINELS } from "@/lib/courseDetailSentinels";
import { cachedCourse } from "@/lib/detailCache";
import type { CourseData } from "./CourseDetailClient";

// 🟢 [Fix]: 데이터베이스 연결 재시도 헬퍼 (아이패드 연결 풀 타임아웃 문제 해결)
async function retryDatabaseOperation<T>(
    operation: () => Promise<T>,
    maxRetries: number = 2,
    delayMs: number = 300,
): Promise<T> {
    let lastError: Error | null = null;

    for (let attempt = 1; attempt <= maxRetries; attempt++) {
        try {
            return await operation();
        } catch (error: any) {
            lastError = error;

            // 🟢 연결 풀 타임아웃이나 연결 실패 에러인 경우에만 재시도
            const isRetryableError =
                error?.code === "P2024" || // Connection pool timeout
                error?.message?.includes("Can't reach database server") ||
                error?.message?.includes("connection pool");

            if (!isRetryableError || attempt === maxRetries) {
                throw error;
            }

            // 🟢 지수 백오프 (exponential backoff)
            const delay = delayMs * Math.pow(2, attempt - 1);
            console.warn(`[Database Retry] 시도 ${attempt}/${maxRetries} 실패, ${delay}ms 후 재시도...`);
            await new Promise((resolve) => setTimeout(resolve, delay));
        }
    }

    throw lastError || new Error("Database operation failed after retries");
}

type CachedCourse = { course: CourseData; isPublic: boolean };

/** DB 조회. 없는 코스는 null, DB 에러는 던짐 (둘 다 캐시되지 않음). 장소를 가리기 전 원본이므로 그대로 내보내지 말 것 */
async function fetchCourseFromDb(courseId: number): Promise<CachedCourse | null> {
    const course = await retryDatabaseOperation(async () => {
        return await (prisma as any).course.findUnique({
            where: { id: courseId },
            select: {
                id: true,
                title: true,
                title_en: true,
                title_ja: true,
                title_zh: true,
                description: true,
                region: true,
                sub_title: true,
                target_situation: true,
                duration: true,
                imageUrl: true,
                concept: true,
                rating: true,
                isPopular: true,
                isPublic: true,
                grade: true,
                isSelectionType: true,
                createdAt: true,
                updatedAt: true,
                mood: true,
                goal: true,
                budget_range: true,
                tags: true,
                highlights: {
                    select: { id: true, title: true, description: true, icon: true },
                },
                coursePlaces: {
                    orderBy: { order_index: "asc" },
                    select: {
                        id: true,
                        course_id: true,
                        place_id: true,
                        order_index: true,
                        segment: true,
                        order_in_segment: true,
                        estimated_duration: true,
                        recommended_time: true,
                        tips: true,
                        tips_en: true,
                        tips_ja: true,
                        tips_zh: true,
                        place: {
                            select: {
                                id: true,
                                end_date: true, // 끝났거나 폐업 처리한 선택지 숨김 (isExpiredOption)
                                status: true,
                                name: true,
                                name_en: true,
                                name_ja: true,
                                name_zh: true,
                                address: true,
                                address_en: true,
                                address_ja: true,
                                address_zh: true,
                                description: true,
                                description_en: true,
                                description_ja: true,
                                description_zh: true,
                                category: true,
                                avg_cost_range: true,
                                opening_hours: true,
                                phone: true,
                                parking_available: true,
                                reservation_required: true,
                                reservationUrl: true,
                                latitude: true,
                                longitude: true,
                                imageUrl: true,
                                closed_days: {
                                    select: { day_of_week: true, specific_date: true, note: true },
                                },
                            },
                        },
                    },
                },
                courseDetail: {
                    select: {
                        recommended_start_time: true,
                        season: true,
                        course_type: true,
                        transportation: true,
                    },
                },
                _count: { select: { coursePlaces: true } },
            },
        });
    });

    if (!course) return null;

    const courseDetail = course.courseDetail || null;
    const highlights = course.highlights || [];
    const coursePlaces = course.coursePlaces || [];

    return {
        isPublic: !!course.isPublic,
        course: {
            id: String(course.id),
            title: course.title,
            title_en: course.title_en || null,
            title_ja: course.title_ja || null,
            title_zh: course.title_zh || null,
            description: course.description || "",
            region: course.region || null,
            sub_title: course.sub_title || null,
            target_situation: course.target_situation || null,
            budget_range: course.budget_range || null,
            duration: course.duration || COURSE_DETAIL_SENTINELS.duration,
            price: "",
            imageUrl: course.imageUrl || "",
            concept: course.concept || "",
            rating: Number(course.rating),
            isPopular: course.isPopular,
            grade: course.grade || "FREE",
            isSelectionType: !!course.isSelectionType,
            recommended_start_time:
                courseDetail?.recommended_start_time || COURSE_DETAIL_SENTINELS.recommended_start_time,
            season: courseDetail?.season || COURSE_DETAIL_SENTINELS.season,
            courseType: courseDetail?.course_type || COURSE_DETAIL_SENTINELS.courseType,
            transportation: courseDetail?.transportation || COURSE_DETAIL_SENTINELS.transportation,
            reservationRequired: false, // 종료된 선택지를 뺀 뒤 getCourse에서 계산
            createdAt: course.createdAt.toISOString(),
            updatedAt: course.updatedAt.toISOString(),
            highlights: highlights,
            tags: {
                ...((course.tags as any) || {}),
                mood: course.mood || [],
                goal: course.goal || undefined,
                budget: course.budget_range || undefined,
                target: (course.tags as any)?.target || [],
            },
            coursePlaces: coursePlaces.map((cp: any) => ({
                ...cp,
                segment: cp.segment ?? null,
                order_in_segment: cp.order_in_segment ?? null,
                place: cp.place
                    ? {
                          ...cp.place,
                          reservationUrl: cp.place.reservationUrl || null,
                          latitude: cp.place.latitude ? Number(cp.place.latitude) : null,
                          longitude: cp.place.longitude ? Number(cp.place.longitude) : null,
                          closed_days: cp.place.closed_days || [],
                      }
                    : null,
            })),
        },
    };
}

/**
 * 코스 원본(7일 캐시) + 오늘 기준으로 끝났거나 폐업한 선택지 제거. cache(): 레이아웃·메타데이터·본문이 한 번만 조회
 * 유료 코스의 장소가 들어 있으니 잠금 처리(secureCourseData) 전에는 화면에 넘기지 말 것
 */
export const getCourse = cache(async (courseId: number): Promise<CachedCourse | null> => {
    const data = (await cachedCourse(courseId, () => fetchCourseFromDb(courseId))) as CachedCourse | null;
    if (!data) return null;
    const coursePlaces = (data.course.coursePlaces || []).filter((cp: any) => !isExpiredOption(cp));
    return {
        isPublic: data.isPublic,
        course: {
            ...data.course,
            coursePlaces,
            reservationRequired: coursePlaces.some((cp: any) => cp.place?.reservation_required),
        },
    };
});
