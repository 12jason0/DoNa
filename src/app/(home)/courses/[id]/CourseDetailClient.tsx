"use client";

import React, { useEffect, useState, useCallback, useMemo, useRef } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import Image from "@/components/ImageFallback";
import dynamic from "next/dynamic";
import TicketPlans from "@/components/TicketPlans";
import LoginModal from "@/components/LoginModal";
import { type LoginModalPresetKey } from "@/constants/loginModalPresets";
import { Place as MapPlace, UserLocation } from "@/types/map";
import { apiFetch, authenticatedFetch } from "@/lib/authClient";
import { getS3StaticUrl } from "@/lib/s3Static";
import { paidCourseShareDescription } from "@/lib/courseShareDescription";
import { useAuth } from "@/context/AuthContext";
import TapFeedback from "@/components/TapFeedback";
import { TipSection, TipCategoryIcon } from "@/components/TipSection";
import { parseTipsFromDbForLocale, getTipCategoryLabel } from "@/types/tip";
import { pickPlaceAddress, pickPlaceDescription, pickPlaceName, translatePlaceCategory } from "@/lib/placeLocalized";
import { pickCourseTitle } from "@/lib/courseLocalized";
import {
    translateCourseConcept,
    translateCourseRegion,
    translateCourseFreeformKoText,
    localizeParsedTipsForUi,
    type CourseUiTranslate,
} from "@/lib/courseTranslate";
import { getPlaceStatus } from "@/lib/placeStatus";
import PlaceStatusBadge from "@/components/PlaceStatusBadge";
import CourseInfoDetails from "./CourseInfoDetails";
import { isAndroid, isIOS, isMobileApp } from "@/lib/platform";
import { useLocale } from "@/context/LocaleContext";
import { useAppLayout } from "@/context/AppLayoutContext";
import { useTranslatedTitle } from "@/hooks/useTranslatedTitle";
import { useRegions } from "@/hooks/useRegions";
import HorizontalScrollContainer from "@/components/HorizontalScrollContainer";
import { COURSE_DETAIL_SENTINELS } from "@/lib/courseDetailSentinels";
import { courseRestDaysLabel } from "@/lib/courseRestDays";
import type { TranslationKeys } from "@/types/i18n";
import {
    PLACE_STATUS_CLOSED,
    PLACE_STATUS_NO_INFO,
    type PlaceStatus,
} from "@/lib/placeStatus";
import {
    placeStatusBadgeClass,
    placeStatusTranslationKey,
} from "@/lib/placeStatusUi";

function resolveCourseDefault(
    value: string,
    field: keyof typeof COURSE_DETAIL_SENTINELS,
    t: (key: TranslationKeys, params?: Record<string, string | number>) => string,
): string {
    if (value === COURSE_DETAIL_SENTINELS[field]) {
        return t(`courseDetail.defaults.${field}` as TranslationKeys);
    }
    return value;
}

function translateDurationChip(raw: string, locale: "ko" | "en" | "ja" | "zh"): string {
    const v = (raw || "").trim();
    if (!v || locale === "ko") return v;
    const map: Record<string, { en: string; ja: string; zh: string }> = {
        "2시간": { en: "2 hours", ja: "2時間", zh: "2小時" },
        "3시간": { en: "3 hours", ja: "3時間", zh: "3小時" },
        "4시간": { en: "4 hours", ja: "4時間", zh: "4小時" },
        "5시간": { en: "5 hours", ja: "5時間", zh: "5小時" },
        "6시간+": { en: "6+ hours", ja: "6時間以上", zh: "6小時以上" },
    };
    const hit = map[v];
    if (hit) return hit[locale];

    const m = v.match(/^(\d+)\s*시간$/);
    if (m) {
        const n = m[1];
        if (locale === "en") return `${n} hours`;
        if (locale === "ja") return `${n}時間`;
        return `${n}小时`;
    }
    return v;
}

// 🟢 [Optimization] API 요청 중복 방지 전역 변수
let globalFavoritesPromise: Promise<any[] | null> | null = null;
let globalFavoritesCache: any[] | null = null;

// --- 아이콘 (SVG) 정의 (유지) ---
const Icons = {
    LikeOutline: () => (
        <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth="2"
                d="M4.318 6.318a4.5 4.5 0 000 6.364L12 20.364l7.682-7.682a4.5 4.5 0 00-6.364-6.364L12 7.636l-1.318-1.318a4.5 4.5 0 00-6.364 0z"
            />
        </svg>
    ),
    LikeSolid: () => (
        <svg className="w-6 h-6 text-rose-500" fill="currentColor" stroke="none" viewBox="0 0 24 24">
            <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth="2"
                d="M4.318 6.318a4.5 4.5 0 000 6.364L12 20.364l7.682-7.682a4.5 4.5 0 00-6.364-6.364L12 7.636l-1.318-1.318a4.5 4.5 0 00-6.364 0z"
            />
        </svg>
    ),
    Share: () => (
        <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth="2"
                d="M8.684 13.342C8.886 12.938 9 12.482 9 12c0-.482-.114-.938-.316-1.342m0 2.684a3 3 0 110-2.684m0 2.684l6.632 3.316m-6.632-6l6.632-3.316m0 0a3 3 0 105.367-2.684 3 3 0 00-5.367 2.684zm0 9.316a3 3 0 105.368 2.684 3 3 0 00-5.368-2.684z"
            />
        </svg>
    ),
    Map: ({ className }: { className?: string }) => (
        <svg className={className || "w-4 h-4"} fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth="2"
                d="M17.657 16.657L13.414 20.9a1.998 1.998 0 01-2.827 0l-4.244-4.243a8 8 0 1111.314 0z"
            />
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M15 11a3 3 0 11-6 0 3 3 0 016 0z" />
        </svg>
    ),
    Close: ({ className }: { className?: string }) => (
        <svg className={className || "w-6 h-6"} fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M6 18L18 6M6 6l12 12" />
        </svg>
    ),
    Bulb: ({ className }: { className?: string }) => (
        <svg
            className={className || "w-4 h-4 text-emerald-500 shrink-0"}
            fill="none"
            stroke="currentColor"
            viewBox="0 0 24 24"
        >
            <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth="2"
                d="M9.663 17h4.673M12 3v1m6.364 1.636l-.707.707M21 12h-1M4 12H3m3.343-5.657l-.707-.707m2.828 9.9a5 5 0 117.072 0l-.548.547A3.374 3.374 0 0014 18.469V19a2 2 0 11-4 0v-.531c0-.895-.356-1.754-.988-2.386l-.548-.547z"
            />
        </svg>
    ),
    Lock: ({ className }: { className?: string }) => (
        <svg className={className || "w-4 h-4"} fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth="2"
                d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z"
            />
        </svg>
    ),
    Crown: ({ className }: { className?: string }) => (
        <svg className={className || "w-4 h-4"} fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M2 17h20" />
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M5 17V8l5-4 5 4v9" />
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M3 17l3-6 3 4 3-6 3 4 3-6" />
        </svg>
    ),
    Kakao: () => (
        <svg className="w-6 h-6 text-black" viewBox="0 0 24 24" fill="currentColor">
            <path d="M12 3C5.373 3 0 6.663 0 11.182C0 14.07 1.83 16.63 4.67 18.11C4.54 18.57 3.82 21.05 3.77 21.23C3.73 21.46 3.98 21.58 4.15 21.46C4.19 21.43 7.84 18.96 8.35 18.63C9.52 18.82 10.74 18.92 12 18.92C18.627 18.92 24 15.257 24 10.738C24 6.219 18.627 3 12 3Z" />
        </svg>
    ),
    Link: () => (
        <svg className="w-6 h-6 text-gray-600" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth="2"
                d="M13.828 10.172a4 4 0 00-5.656 0l-4 4a4 4 0 105.656 5.656l1.102-1.101m-.758-4.899a4 4 0 005.656 0l4-4a4 4 0 00-5.656-5.656l-1.1 1.1"
            />
        </svg>
    ),
    ExternalLink: ({ className }: { className?: string }) => (
        <svg className={className || "w-5 h-5"} fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth="2"
                d="M10 6H6a2 2 0 00-2 2v10a2 2 0 002 2h10a2 2 0 002-2v-4M14 4h6m0 0v6m0-6L10 14"
            />
        </svg>
    ),
    ToastSuccess: ({ className }: { className?: string }) => (
        <svg className={className || "w-6 h-6"} fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.5" d="M5 13l4 4L19 7" />
        </svg>
    ),
    ToastError: ({ className }: { className?: string }) => (
        <svg className={className || "w-6 h-6"} fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.5" d="M6 18L18 6M6 6l12 12" />
        </svg>
    ),
    ToastInfo: ({ className }: { className?: string }) => (
        <svg className={className || "w-6 h-6"} fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth="2.5"
                d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z"
            />
        </svg>
    ),
    ArrowLeft: ({ className }: { className?: string }) => (
        <svg
            width="32"
            height="32"
            viewBox="0 0 24 24"
            fill="none"
            className="drop-shadow-[0_2px_4px_rgba(0,0,0,0.4)]" // 그림자로 가독성 확보
        >
            <path d="M15 18L9 12L15 6" stroke="white" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
    ),
};

const ReviewModal = dynamic(() => import("@/components/ReviewModal"), { ssr: false, loading: () => null });

function MapLoadingPlaceholder() {
    const { t } = useLocale();
    return (
        <div className="w-full h-full bg-gray-100 rounded-lg animate-pulse flex items-center justify-center text-gray-400">
            {t("courseDetail.mapLoading")}
        </div>
    );
}
const NaverMap = dynamic(() => import("@/components/NaverMap"), {
    ssr: false,
    loading: () => <MapLoadingPlaceholder />,
});

// --- 타입 정의 (Export 추가) ---
export interface PlaceClosedDay {
    day_of_week: number | null;
    specific_date: Date | string | null;
    note?: string | null;
}
export interface Place {
    id: number;
    name: string;
    name_en?: string | null;
    name_ja?: string | null;
    name_zh?: string | null;
    address: string;
    address_en?: string | null;
    address_ja?: string | null;
    address_zh?: string | null;
    description: string;
    description_en?: string | null;
    description_ja?: string | null;
    description_zh?: string | null;
    category: string;
    avg_cost_range: string;
    opening_hours: string;
    phone?: string;
    website?: string;
    parking_available: boolean;
    reservation_required: boolean;
    reservationUrl?: string | null; // 🟢 예약 주소 추가
    latitude: number;
    longitude: number;
    imageUrl?: string;
    closed_days?: PlaceClosedDay[];
}
export interface CoursePlace {
    id: number;
    course_id: number;
    place_id: number;
    order_index: number;
    segment?: string | null;
    order_in_segment?: number | null;
    estimated_duration: number;
    recommended_time: string;
    tips?: string | null;
    tips_en?: string | null;
    tips_ja?: string | null;
    tips_zh?: string | null;
    place: Place;
}

// 🟢 [Fix] page.tsx에서 사용 가능하도록 export 추가
export interface CourseData {
    id: string;
    title: string;
    title_en?: string | null;
    title_ja?: string | null;
    title_zh?: string | null;
    description: string;
    region?: string | null;
    sub_title?: string | null;
    target_situation?: string | null;
    budget_range?: string | null;
    duration: string;
    price?: string;
    imageUrl: string;
    concept: string;
    rating: number;
    isPopular: boolean;
    grade?: "FREE" | "BASIC" | "PREMIUM";
    isLocked?: boolean;
    /** 잠긴 유료 코스: "식당 · 카페 4곳" (장소 데이터 대신) */
    lockedPlaceSummary?: string;
    isSelectionType?: boolean;
    recommended_start_time: string;
    season: string;
    courseType: string;
    transportation: string;
    reservationRequired: boolean;
    createdAt: string;
    updatedAt: string;
    highlights?: any[];
    coursePlaces?: CoursePlace[];
    tags?: {
        mood?: string[];
        goal?: string;
        budget?: string;
        target?: string[];
        [key: string]: any;
    };
}

export interface Review {
    id: number;
    rating: number;
    userName: string;
    createdAt: string;
    content: string;
    imageUrls?: string[];
}

// 선택형 코스 세그먼트 순서·라벨 (Admin과 동일)
const SEGMENT_ORDER = ["brunch", "lunch", "cafe", "dinner", "bar", "date"];
// 세그먼트별 섹션 헤더 아이콘(이모지) - 이미지 레이아웃용
const SEGMENT_ICONS: Record<string, string> = {
    brunch: "🥐",
    lunch: "🍽",
    cafe: "☕",
    dinner: "🍷",
    bar: "🍸",
    date: "💑",
};

/** 직선 거리 기반 도보 소요시간 추정 (분). ~80m/min, 경로 보정 1.4배 */
function getWalkingMinutes(lat1: number, lng1: number, lat2: number, lng2: number): number {
    const R = 6371000; // 지구 반경(m)
    const dLat = ((lat2 - lat1) * Math.PI) / 180;
    const dLng = ((lng2 - lng1) * Math.PI) / 180;
    const a =
        Math.sin(dLat / 2) ** 2 +
        Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) * Math.sin(dLng / 2) ** 2;
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    const distM = R * c;
    return Math.max(1, Math.round((distM * 1.4) / 80));
}

// 🟢 [Fix] 이름 충돌 해결: Toast -> ToastPopup
const ToastPopup = ({
    message,
    type,
    onClose,
}: {
    message: string;
    type: "success" | "error" | "info";
    onClose: () => void;
}) => {
    useEffect(() => {
        const timer = setTimeout(onClose, 1000);
        return () => clearTimeout(timer);
    }, [onClose]);
    const bgColor = type === "error" ? "bg-rose-600/90" : "bg-[#1A1A1A]/90";
    const IconComponent = { success: Icons.ToastSuccess, error: Icons.ToastError, info: Icons.ToastInfo }[type];
    return (
        <div
            className={`fixed bottom-28 left-1/2 -translate-x-1/2 ${bgColor} backdrop-blur-md text-white pl-5 pr-6 py-3.5 rounded-full shadow-lg z-9999 animate-slide-up-mobile flex items-center gap-3 border border-white/10`}
        >
            <div className={`shrink-0 ${type === "success" ? "text-emerald-400" : "text-white/90"}`}>
                <IconComponent className="w-5 h-5" />
            </div>
            <span className="font-medium text-[15px] tracking-tight pt-0.5">{message}</span>
        </div>
    );
};

interface CourseDetailClientProps {
    courseData: CourseData | null | undefined; // 🟢 [Fix] 로그인 과정에서 일시적으로 undefined가 될 수 있음
    initialReviews: Review[];
    courseId: string;
    userTier?: string;
    /** 서버에서 만든 동네·장소 페이지 링크 (검색 내부 링크용) */
    relatedLinks?: React.ReactNode;
}

export default function CourseDetailClient({
    courseData,
    initialReviews,
    courseId,
    userTier = "FREE",
    relatedLinks,
}: CourseDetailClientProps) {
    const router = useRouter();
    const { t, locale } = useLocale();
    const hasTitleDbTranslation = locale === "ko"
        || (locale === "en" && !!courseData?.title_en?.trim())
        || (locale === "ja" && !!courseData?.title_ja?.trim())
        || (locale === "zh" && !!courseData?.title_zh?.trim());
    const apiTitle = useTranslatedTitle(hasTitleDbTranslation ? null : courseData?.title, locale);
    const translatedTitle = hasTitleDbTranslation
        ? (courseData ? pickCourseTitle(courseData, locale) : "")
        : (apiTitle || courseData?.title || "");
    const regionMap = useRegions();
    const translatedRegion = translateCourseRegion(courseData?.region || "", t as (k: string) => string, locale, regionMap);
    const translatedTargetSituation = useMemo(() => {
        const raw = (courseData?.target_situation || "").trim();
        if (!raw) return "";
        return raw
            .split(",")
            .map((v) => v.trim())
            .filter(Boolean)
            .map((v) =>
                v === "SOME" ? t("courseDetail.someEscape") : translateCourseConcept(v, t as (k: string) => string),
            )
            .join(" · ");
    }, [courseData?.target_situation, t]);
    const translatedBudgetRange = useMemo(() => {
        const raw = (courseData?.budget_range || "").trim();
        if (!raw) return "";
        if (locale === "ko") return raw;
        const map: Record<string, string> =
            locale === "ja"
                ? {
                      "3만원 이하": "3万ウォン以下",
                      "3~6만원": "3〜6万ウォン",
                      "6~10만원": "6〜10万ウォン",
                      "10~20만원": "10〜20万ウォン",
                      "20만원 이상": "20万ウォン以上",
                  }
                : locale === "zh"
                  ? {
                        "3만원 이하": "3万韩元以下",
                        "3~6만원": "3~6万韩元",
                        "6~10만원": "6~10万韩元",
                        "10~20만원": "10~20万韩元",
                        "20만원 이상": "20万韩元以上",
                    }
                  : {
                        "3만원 이하": "Up to KRW 30,000",
                        "3~6만원": "KRW 30,000 - 60,000",
                        "6~10만원": "KRW 60,000 - 100,000",
                        "10~20만원": "KRW 100,000 - 200,000",
                        "20만원 이상": "KRW 200,000+",
                    };
        return map[raw] || raw;
    }, [courseData?.budget_range, locale]);
    const translatedSubTitle = useTranslatedTitle(courseData?.sub_title || "", locale);
    // 🟢 [Fix]: 로그인 확인 중이거나 데이터가 유실된 경우를 대비한 가드 클로즈(Guard Clause)
    if (!courseData) {
        return (
            <div className="flex items-center justify-center min-h-screen bg-gray-50">
                <div className="text-center">
                    <p className="text-gray-500">{t("courseDetail.loading")}</p>
                </div>
            </div>
        );
    }
    const { isAuthenticated, isLoading: authLoading } = useAuth();
    const [platform, setPlatform] = useState<"ios" | "android" | "web">("web");
    const [inApp, setInApp] = useState(false);
    const { containInPhone, modalContainerRef, iosIgnoreSafeAreaBottom } = useAppLayout();

    // 🟢 플랫폼 감지 (iOS / Android / web) + 앱 WebView 여부 (하단바·지도버튼 위로 올리기)
    useEffect(() => {
        setPlatform(isIOS() ? "ios" : isAndroid() ? "android" : "web");
        setInApp(isMobileApp());
    }, []);
    // 🟢 앱에서 onLoadEnd 후 donaAppReady 이벤트로 재반영
    useEffect(() => {
        const onReady = () => setInApp(isMobileApp());
        window.addEventListener("donaAppReady", onReady);
        return () => window.removeEventListener("donaAppReady", onReady);
    }, []);

    // 🟢 성능 최적화: 코스 상세 페이지 진입 시 메인 페이지를 미리 로드하여 빠른 전환 보장
    useEffect(() => {
        router.prefetch("/");
    }, [router]);

    // 🟢 나만의 추억 클릭 시 빠른 진입: start 페이지 미리 prefetch
    useEffect(() => {
        if (courseId) router.prefetch(`/courses/${courseId}/start`);
    }, [courseId, router]);

    // 🟢 나만의 추억: 로그인 시 한도 체크 API 미리 요청 → 클릭 시 대기 없이 진입
    useEffect(() => {
        if (!isAuthenticated || authLoading || memoryCountPromiseRef.current) return;
        memoryCountPromiseRef.current = (async () => {
            return authenticatedFetch<{
                count: number;
                limit: number | null;
                tier: string;
            }>("/api/users/me/memory-count");
        })();
    }, [isAuthenticated, authLoading]);

    // --- State ---
    const [reviews, setReviews] = useState<Review[]>(initialReviews);
    const [isSaved, setIsSaved] = useState(false);
    const [toast, setToast] = useState<{ message: string; type: "success" | "error" | "info" } | null>(null);
    const [showShareModal, setShowShareModal] = useState(false);
    const [showReviewModal, setShowReviewModal] = useState(false);
    const [showPlaceModal, setShowPlaceModal] = useState(false);
    const [placeModalSlideUp, setPlaceModalSlideUp] = useState(false);
    const [placeModalDragY, setPlaceModalDragY] = useState(0);
    const placeModalDragStartY = useRef(0);
    const placeModalDragYRef = useRef(0);
    const placeModalHandleRef = useRef<HTMLElement | null>(null);
    const placeModalPointerIdRef = useRef<number | null>(null);
    const placeModalScrollRef = useRef<HTMLDivElement | null>(null);
    const [shareModalSlideUp, setShareModalSlideUp] = useState(false);
    // 🔒 [접근 제어] 잠긴 코스는 useEffect에서 인증 상태 확인 후 모달 표시 (미로그인 → 로그인 모달, 로그인 → TicketPlans)
    const [showSubscriptionModal, setShowSubscriptionModal] = useState(false);
    const [subscriptionModalContext] = useState<"COURSE">("COURSE");
    const [showLoginModal, setShowLoginModal] = useState(false);
    const [loginModalPreset, setLoginModalPreset] = useState<LoginModalPresetKey>("courseDetail");
    const [showMemoryLimitModal, setShowMemoryLimitModal] = useState(false);
    const [memoryLimitModalSlideUp, setMemoryLimitModalSlideUp] = useState(false);
    const [showFavoriteAddedModal, setShowFavoriteAddedModal] = useState(false);
    const [favoriteSheetType, setFavoriteSheetType] = useState<"added" | "removed">("added");
    const [favoriteIsClosing, setFavoriteIsClosing] = useState(false);
    const [favoriteSheetKey, setFavoriteSheetKey] = useState(0);
    const favoriteAfterCloseRef = useRef<(() => void) | null>(null);
    // 🟢 예약/네이버 지도 하단 시트 (아래에서 위로, 헤더 아래까지)
    const [showWebSheet, setShowWebSheet] = useState(false);
    const [webSheetType, setWebSheetType] = useState<"reservation" | "directions">("reservation");
    const [webSheetUrl, setWebSheetUrl] = useState<string>("");
    const [webSheetPlaceName, setWebSheetPlaceName] = useState<string>("");
    const [webSheetSlideUp, setWebSheetSlideUp] = useState(false);
    const [webSheetDragY, setWebSheetDragY] = useState(0);
    const [webSheetIframeLoaded, setWebSheetIframeLoaded] = useState(false);
    const webSheetDragStartY = useRef(0);
    const webSheetDragYRef = useRef(0);
    const webSheetHandleRef = useRef<HTMLElement | null>(null);
    const webSheetPointerIdRef = useRef<number | null>(null);

    // 🔒 [접근 제어] 인증 상태 확인 후 잠긴 코스의 모달 타입 결정
    useEffect(() => {
        if (authLoading || !courseData.isLocked) return;

        // 🟢 비로그인 유저 → 로그인 모달만 표시 (상세 보기용)
        if (!isAuthenticated) {
            setLoginModalPreset("courseDetail");
            setShowLoginModal(true);
            setShowSubscriptionModal(false);
        } else {
            setShowSubscriptionModal(true);
            setShowLoginModal(false);
        }
    }, [courseData.isLocked, isAuthenticated, authLoading]);

    const [isLoggedIn, setIsLoggedIn] = useState<boolean | null>(null);
    const [activeCourse, setActiveCourse] = useState<{
        courseId: number;
        courseTitle: string;
        hasMemory: boolean;
    } | null>(null);
    // 선택형 코스: 유저가 저장한 선택 조합 (null = 아직 선택 안 함)
    const [mySelection, setMySelection] = useState<{
        id: string;
        templateCourseId: number;
        selectedPlaceIds: number[];
        createdAt: string;
    } | null>(null);
    const [selectionLoading, setSelectionLoading] = useState(false);
    const [showSelectionUI, setShowSelectionUI] = useState(false); // "코스 수정" 시 true
    // 세그먼트별 선택된 place_id (선택 UI용)
    const [selectedBySegment, setSelectedBySegment] = useState<Record<string, number>>({});
    const [previewImage, setPreviewImage] = useState<string | null>(null);
    const [previewImages, setPreviewImages] = useState<string[]>([]);
    const [previewImageIndex, setPreviewImageIndex] = useState(0);
    const [showFullMapModal, setShowFullMapModal] = useState(false);
    const [showFullMapModalSlideUp, setShowFullMapModalSlideUp] = useState(false);
    const [fullMapModalDragY, setFullMapModalDragY] = useState(0);
    const fullMapModalDragStartY = useRef(0);
    const fullMapModalDragYRef = useRef(0);
    const fullMapModalHandleRef = useRef<HTMLElement | null>(null);
    const fullMapModalPointerIdRef = useRef<number | null>(null);
    const [modalSelectedPlace, setModalSelectedPlace] = useState<MapPlace | null>(null);
    const [userLocation, setUserLocation] = useState<UserLocation | null>(null);
    const [selectedPlace, setSelectedPlace] = useState<Place | null>(null);
    const mapSectionRef = useRef<HTMLDivElement | null>(null);
    // 🟢 나만의 추억: 터치/마우스 다운 시 한도 체크 미리 요청해 클릭 시 대기 최소화
    const memoryCountPromiseRef = useRef<Promise<{ count: number; limit: number | null; tier: string } | null> | null>(
        null,
    );

    // 🟢 나만의 추억 한도 모달 하단 시트: 열릴 때 slideUp
    useEffect(() => {
        if (!showMemoryLimitModal) return;
        setMemoryLimitModalSlideUp(false);
        const t = requestAnimationFrame(() => {
            requestAnimationFrame(() => setMemoryLimitModalSlideUp(true));
        });
        return () => cancelAnimationFrame(t);
    }, [showMemoryLimitModal]);

    // 🟢 장소 모달 하단 시트: 열릴 때 slideUp 애니메이션 + 드래그 초기화
    useEffect(() => {
        if (!showPlaceModal || !selectedPlace) return;
        setPlaceModalDragY(0);
        placeModalDragYRef.current = 0;
        const t = requestAnimationFrame(() => {
            requestAnimationFrame(() => setPlaceModalSlideUp(true));
        });
        return () => cancelAnimationFrame(t);
    }, [showPlaceModal, selectedPlace]);

    // 🟢 예약/네이버 지도 시트: 열릴 때 slideUp + 드래그·로딩 초기화
    useEffect(() => {
        if (!showWebSheet) return;
        setWebSheetDragY(0);
        setWebSheetIframeLoaded(false);
        webSheetDragYRef.current = 0;
        setWebSheetSlideUp(false);
        const t = requestAnimationFrame(() => {
            requestAnimationFrame(() => setWebSheetSlideUp(true));
        });
        return () => cancelAnimationFrame(t);
    }, [showWebSheet]);

    const webSheetClose = useCallback(() => {
        setWebSheetSlideUp(false);
        setWebSheetDragY(0);
        setWebSheetIframeLoaded(false);
        setTimeout(() => {
            setShowWebSheet(false);
            setWebSheetUrl("");
            setWebSheetType("reservation");
            setWebSheetPlaceName("");
        }, 300);
    }, []);

    const handleWebSheetPointerDown = useCallback(
        (e: React.PointerEvent) => {
            const target = e.target as HTMLElement;
            webSheetDragStartY.current = e.clientY;
            webSheetHandleRef.current = target;
            webSheetPointerIdRef.current = e.pointerId;
            target.setPointerCapture(e.pointerId);
            const onMove = (ev: PointerEvent) => {
                const dy = Math.max(0, ev.clientY - webSheetDragStartY.current);
                setWebSheetDragY(dy);
                webSheetDragYRef.current = dy;
            };
            const onUp = () => {
                const handle = webSheetHandleRef.current;
                const pid = webSheetPointerIdRef.current;
                if (handle && pid !== null) {
                    try {
                        handle.releasePointerCapture(pid);
                    } catch (_) {}
                }
                webSheetHandleRef.current = null;
                webSheetPointerIdRef.current = null;
                window.removeEventListener("pointermove", onMove);
                window.removeEventListener("pointerup", onUp);
                window.removeEventListener("pointercancel", onUp);
                if (webSheetDragYRef.current > 80) {
                    webSheetClose();
                } else {
                    setWebSheetDragY(0);
                    webSheetDragYRef.current = 0;
                }
            };
            window.addEventListener("pointermove", onMove);
            window.addEventListener("pointerup", onUp);
            window.addEventListener("pointercancel", onUp);
        },
        [webSheetClose],
    );

    // 🟢 장소 모달: 위에서 잡고 내리면 닫기
    const placeModalClose = useCallback(() => {
        setPlaceModalSlideUp(false);
        setPlaceModalDragY(0);
        setTimeout(() => setShowPlaceModal(false), 300);
    }, []);
    const handlePlaceModalPointerDown = useCallback(
        (e: React.PointerEvent) => {
            const target = e.target as HTMLElement;
            placeModalDragStartY.current = e.clientY;
            placeModalHandleRef.current = target;
            placeModalPointerIdRef.current = e.pointerId;
            target.setPointerCapture(e.pointerId);
            const onMove = (ev: PointerEvent) => {
                const dy = Math.max(0, ev.clientY - placeModalDragStartY.current);
                setPlaceModalDragY(dy);
                placeModalDragYRef.current = dy;
            };
            const onUp = () => {
                const handle = placeModalHandleRef.current;
                const pid = placeModalPointerIdRef.current;
                if (handle && pid !== null) {
                    try {
                        handle.releasePointerCapture(pid);
                    } catch (_) {}
                }
                placeModalHandleRef.current = null;
                placeModalPointerIdRef.current = null;
                window.removeEventListener("pointermove", onMove);
                window.removeEventListener("pointerup", onUp);
                window.removeEventListener("pointercancel", onUp);
                if (placeModalDragYRef.current > 80) {
                    placeModalClose();
                } else {
                    setPlaceModalDragY(0);
                    placeModalDragYRef.current = 0;
                }
            };
            window.addEventListener("pointermove", onMove);
            window.addEventListener("pointerup", onUp);
            window.addEventListener("pointercancel", onUp);
        },
        [placeModalClose],
    );

    // 🟢 공유 모달 하단 시트: 열릴 때 slideUp 애니메이션
    useEffect(() => {
        if (!showShareModal) return;
        const t = requestAnimationFrame(() => {
            requestAnimationFrame(() => setShareModalSlideUp(true));
        });
        return () => cancelAnimationFrame(t);
    }, [showShareModal]);

    // 🟢 지도 모달 하단 시트: 열릴 때 slideUp 애니메이션 + 드래그 초기화
    useEffect(() => {
        if (!showFullMapModal) {
            setShowFullMapModalSlideUp(false);
            setFullMapModalDragY(0);
            fullMapModalDragYRef.current = 0;
            return;
        }
        setFullMapModalDragY(0);
        fullMapModalDragYRef.current = 0;
        const t = requestAnimationFrame(() => {
            requestAnimationFrame(() => setShowFullMapModalSlideUp(true));
        });
        return () => cancelAnimationFrame(t);
    }, [showFullMapModal]);

    const fullMapModalClose = useCallback(() => {
        setShowFullMapModalSlideUp(false);
        setFullMapModalDragY(0);
        fullMapModalDragYRef.current = 0;
        setTimeout(() => {
            setShowFullMapModal(false);
            setModalSelectedPlace(null);
        }, 300);
    }, []);

    const handleFullMapModalPointerDown = useCallback(
        (e: React.PointerEvent) => {
            const target = e.target as HTMLElement;
            fullMapModalDragStartY.current = e.clientY;
            fullMapModalHandleRef.current = target;
            fullMapModalPointerIdRef.current = e.pointerId;
            target.setPointerCapture(e.pointerId);
            const onMove = (ev: PointerEvent) => {
                const dy = Math.max(0, ev.clientY - fullMapModalDragStartY.current);
                setFullMapModalDragY(dy);
                fullMapModalDragYRef.current = dy;
            };
            const onUp = () => {
                const handle = fullMapModalHandleRef.current;
                const pid = fullMapModalPointerIdRef.current;
                if (handle && pid !== null) {
                    try {
                        handle.releasePointerCapture(pid);
                    } catch (_) {}
                }
                fullMapModalHandleRef.current = null;
                fullMapModalPointerIdRef.current = null;
                window.removeEventListener("pointermove", onMove);
                window.removeEventListener("pointerup", onUp);
                window.removeEventListener("pointercancel", onUp);
                if (fullMapModalDragYRef.current > 80) {
                    fullMapModalClose();
                } else {
                    setFullMapModalDragY(0);
                    fullMapModalDragYRef.current = 0;
                }
            };
            window.addEventListener("pointermove", onMove);
            window.addEventListener("pointerup", onUp);
            window.addEventListener("pointercancel", onUp);
        },
        [fullMapModalClose],
    );

    const closeFavoriteSheet = useCallback((afterClose?: () => void) => {
        if (afterClose) favoriteAfterCloseRef.current = afterClose;
        setFavoriteIsClosing(true);
    }, []);

    // 찜 시트: 1초 후 자동 닫기
    useEffect(() => {
        if (!showFavoriteAddedModal || favoriteIsClosing) return;
        const t = setTimeout(() => closeFavoriteSheet(), 1000);
        return () => clearTimeout(t);
    }, [showFavoriteAddedModal, favoriteIsClosing, closeFavoriteSheet]);

    // 🟢 [Fix]: 지도 랙(Lag) 및 preventDefault 에러 원천 차단 패치
    useEffect(() => {
        if (typeof window === "undefined" || (EventTarget.prototype as any)._isPatched) return;

        const originalAddEventListener = EventTarget.prototype.addEventListener;
        (EventTarget.prototype as any)._isPatched = true;

        // 브라우저의 'Passive' 인터벤션을 무력화하고 지도의 제어권을 복구함
        EventTarget.prototype.addEventListener = function (type: string, listener: any, options: any) {
            let updatedOptions = options;

            // 지도의 핵심 조작 이벤트(휠, 터치) 감지
            if (["wheel", "mousewheel", "touchstart", "touchmove"].includes(type)) {
                if (typeof options === "object") {
                    // 🟢 핵심: 브라우저가 뭐라든 passive를 false로 강제하여 지도 조작권 확보
                    updatedOptions = { ...options, passive: false };
                } else {
                    updatedOptions = { capture: !!options, passive: false };
                }
            }

            return originalAddEventListener.call(this, type, listener, updatedOptions);
        };

        // 🛡️ [추가] releasePointerCapture 브라우저 에러 방어
        if (window.Element && Element.prototype.releasePointerCapture) {
            const originalRelease = Element.prototype.releasePointerCapture;
            Element.prototype.releasePointerCapture = function (pointerId) {
                try {
                    originalRelease.call(this, pointerId);
                } catch (e) {
                    // 포인터 ID가 유효하지 않아 발생하는 NotFoundError를 조용히 무시하여 비정상 종료 방지
                }
            };
        }

        // 🔴 중요: 전역 패치이므로 컴포넌트가 언마운트되어도 유지되는 것이 성능상 유리함 (원복 생략)
    }, []);

    // 🟢 [Performance]: 사용자 제스처(버튼 클릭)에 의해서만 위치 정보 요청
    const handleMapActivation = useCallback(() => {
        if (typeof window === "undefined" || !navigator.geolocation || userLocation) return;
        const geoOptions = { enableHighAccuracy: false, timeout: 5000, maximumAge: 300000 }; // 🟢 성능 최적화: 정확도 낮춤, 타임아웃 단축
        navigator.geolocation.getCurrentPosition(
            (pos) => setUserLocation({ lat: pos.coords.latitude, lng: pos.coords.longitude }),
            (err) => console.warn("Failed to request location:", err.message),
            geoOptions,
        );
    }, [userLocation]);

    // 🟢 [Fix]: IntersectionObserver에서 자동 위치 요청 제거 (브라우저 보안 정책 준수)
    // 위치 정보는 사용자 제스처(버튼 클릭)에 의해서만 요청됩니다.

    useEffect(() => {
        if (authLoading) return;
        setIsLoggedIn(isAuthenticated);
    });

    // 🟢 activeCourse: 오늘 데이트 진행 중인 코스
    useEffect(() => {
        if (!isAuthenticated || authLoading) return;
        (async () => {
            try {
                const data = await authenticatedFetch<{
                    courseId: number;
                    courseTitle: string;
                    hasMemory: boolean;
                } | null>("/api/users/active-course");
                setActiveCourse(data ?? null);
            } catch {
                setActiveCourse(null);
            }
        })();

        // 🟢 [Performance]: favorites 동기화를 requestIdleCallback으로 지연
        const syncFavorites = async () => {
            if (!isAuthenticated) {
                setIsSaved(false);
                return;
            }
            // 🟢 [Fix]: 캐시가 있으면 캐시 우선 사용 (사용자가 방금 변경한 상태 반영)
            if (globalFavoritesCache) {
                setIsSaved(globalFavoritesCache.some((fav: any) => String(fav.course_id) === courseId));
                return;
            }
            if (!globalFavoritesPromise) {
                globalFavoritesPromise = authenticatedFetch<any[]>("/api/users/favorites");
            }
            try {
                const data = await globalFavoritesPromise;
                globalFavoritesCache = data;
                if (data) setIsSaved(data.some((fav: any) => String(fav.course_id) === courseId));
            } catch {
                globalFavoritesPromise = null;
            }
        };

        // 🟢 [Performance]: 유휴 시간에 favorites 로드
        const ric = (window as any).requestIdleCallback || ((cb: () => void) => setTimeout(cb, 100));
        ric(syncFavorites);

        // 🟢 [Fix]: favoritesChanged 이벤트 리스너 추가하여 다른 컴포넌트에서 찜하기 변경 시 동기화
        const handleFavoritesChanged = () => {
            // 🟢 [Fix]: 캐시를 무효화하지 않고 현재 캐시 상태 유지 (방금 변경한 상태 보존)
            if (globalFavoritesCache) {
                setIsSaved(globalFavoritesCache.some((fav: any) => String(fav.course_id) === courseId));
            } else {
                // 캐시가 없으면 서버에서 다시 가져오기
                globalFavoritesPromise = null;
                ric(syncFavorites);
            }
        };

        window.addEventListener("favoritesChanged", handleFavoritesChanged);

        return () => {
            window.removeEventListener("favoritesChanged", handleFavoritesChanged);
        };
    }, [courseId, isAuthenticated, authLoading]);

    // 조회수: 같은 코스는 30분에 1번, 3초 이상 머문 경우만 (로그인 상태 변화로 재실행되지 않게 분리)
    useEffect(() => {
        const key = `course_view_${courseId}`;
        const lastView = Number(localStorage.getItem(key) || 0);
        if (Date.now() - lastView < 1800000) return;
        const timer = setTimeout(() => {
            fetch(`/api/courses/${courseId}/view`, { method: "POST", keepalive: true })
                .then((r) => r.ok && localStorage.setItem(key, String(Date.now())))
                .catch(() => {});
        }, 3000);
        return () => clearTimeout(timer);
    }, [courseId]);

    // 혜택 알림 동의 모달은 코스 상세를 1개 본 뒤에만 홈에서 노출
    useEffect(() => {
        try {
            localStorage.setItem("courseDetailViewed", "1");
        } catch {}
    }, []);

    // 선택형 코스: 내 선택 조합 조회
    useEffect(() => {
        if (!courseData?.isSelectionType || !isAuthenticated || authLoading) {
            if (!courseData?.isSelectionType) setMySelection(null);
            return;
        }
        let cancelled = false;
        setSelectionLoading(true);
        (async () => {
            try {
                const data = await authenticatedFetch<{
                    selection: {
                        id: string;
                        templateCourseId: number;
                        selectedPlaceIds: number[];
                        createdAt: string;
                    } | null;
                }>(`/api/courses/${courseId}/my-selection`);
                if (!cancelled && data?.selection) setMySelection(data.selection);
                else if (!cancelled) setMySelection(null);
            } catch {
                if (!cancelled) setMySelection(null);
            } finally {
                if (!cancelled) setSelectionLoading(false);
            }
        })();
        return () => {
            cancelled = true;
        };
    }, [courseId, courseData?.isSelectionType, isAuthenticated, authLoading]);

    // 선택 UI 표시 시 세그먼트별 기본 선택 초기화
    const placesBySegment = useMemo(() => {
        const list = courseData?.coursePlaces ?? [];
        const map: Record<string, CoursePlace[]> = {};
        for (const cp of list) {
            const seg = (cp as CoursePlace).segment ?? "";
            if (!seg) continue;
            if (!map[seg]) map[seg] = [];
            map[seg].push(cp);
        }
        for (const seg of Object.keys(map)) {
            map[seg].sort((a, b) => (a.order_in_segment ?? 0) - (b.order_in_segment ?? 0));
        }
        return map;
    }, [courseData?.coursePlaces]);

    const segmentOrderInCourse = useMemo(() => {
        return SEGMENT_ORDER.filter((seg) => placesBySegment[seg]?.length);
    }, [placesBySegment]);

    // 선택형 코스 선택 UI용: order_index 순으로 "고정 장소" + "세그먼트 블록" 혼합 (고정 장소도 보이도록)
    const selectionOrderedSteps = useMemo(() => {
        const places = courseData?.coursePlaces ?? [];
        const sorted = [...places].sort((a, b) => a.order_index - b.order_index);
        const steps: (
            | { type: "fixed"; coursePlace: CoursePlace }
            | { type: "segment"; segment: string; options: CoursePlace[] }
        )[] = [];
        const seenSeg = new Set<string>();
        for (const cp of sorted) {
            const seg = (cp as CoursePlace).segment ?? "";
            if (!seg) {
                steps.push({ type: "fixed", coursePlace: cp });
            } else if (!seenSeg.has(seg)) {
                seenSeg.add(seg);
                steps.push({ type: "segment", segment: seg, options: placesBySegment[seg] ?? [] });
            }
        }
        return steps;
    }, [courseData?.coursePlaces, placesBySegment]);

    useEffect(() => {
        if (!courseData?.isSelectionType || selectionOrderedSteps.length === 0) return;
        if (!showSelectionUI && mySelection) return; // 저장된 코스 보기 중이면 초기화 안 함
        if (mySelection && showSelectionUI && mySelection.selectedPlaceIds.length === selectionOrderedSteps.length) {
            const next: Record<string, number> = {};
            selectionOrderedSteps.forEach((step, i) => {
                if (step.type === "segment") next[step.segment] = mySelection!.selectedPlaceIds[i];
            });
            setSelectedBySegment(next);
            return;
        }
        const next: Record<string, number> = {};
        selectionOrderedSteps.forEach((step) => {
            if (step.type === "segment" && step.options?.[0]) next[step.segment] = step.options[0].place_id;
        });
        setSelectedBySegment(next);
    }, [courseData?.isSelectionType, showSelectionUI, mySelection, selectionOrderedSteps, placesBySegment]);

    // 🟢 [Performance]: 지도 컴포넌트 지연 로딩을 위한 상태
    const [shouldLoadMap, setShouldLoadMap] = useState(false);

    // 🟢 [Performance]: 지도 섹션이 보일 때만 NaverMap 로드
    useEffect(() => {
        if (!mapSectionRef.current || shouldLoadMap) return;
        const observer = new IntersectionObserver(
            (entries) => {
                if (entries[0]?.isIntersecting) {
                    setShouldLoadMap(true);
                    observer.disconnect();
                }
            },
            { threshold: 0.1, rootMargin: "200px" }, // 🟢 200px 전에 미리 로드
        );
        observer.observe(mapSectionRef.current);
        return () => observer.disconnect();
    }, [shouldLoadMap]);

    // 🟢 [Fix] 데이터 메모이제이션 (참조값 고정으로 지도 SDK 리셋 방지)
    const sortedCoursePlaces = useMemo(() => {
        const places = courseData?.coursePlaces ?? [];
        return [...places].sort((a, b) => a.order_index - b.order_index);
    }, [courseData?.coursePlaces]);

    // 선택형 코스: 저장된 선택이 있으면 그 순서로, 없으면 템플릿 순서
    const displayCoursePlaces = useMemo(() => {
        if (!courseData?.isSelectionType) return sortedCoursePlaces;
        if (showSelectionUI || !mySelection || mySelection.selectedPlaceIds.length === 0) return sortedCoursePlaces;
        const places = courseData.coursePlaces ?? [];
        const byPlaceId = new Map(places.map((cp) => [cp.place_id, cp]));
        const resolved: CoursePlace[] = [];
        for (let i = 0; i < mySelection.selectedPlaceIds.length; i++) {
            const cp = byPlaceId.get(mySelection.selectedPlaceIds[i]);
            if (cp) resolved.push({ ...cp, order_index: i });
        }
        return resolved;
    }, [courseData?.isSelectionType, courseData?.coursePlaces, mySelection, showSelectionUI, sortedCoursePlaces]);

    // 세그먼트별 섹션 그룹 (이미지 스타일 레이아웃: 브런치 / 산책·기타 / 저녁·바)
    // 🟢 place가 null인 coursePlace 제외 (3번째 장소부터 렌더 실패 방지)
    const displaySections = useMemo(() => {
        const list = displayCoursePlaces.filter((cp) => cp?.place != null);
        if (list.length === 0) return [];
        const orderToSegment = new Map<number, string>();
        list.forEach((cp) => {
            const seg = (cp as CoursePlace).segment ?? "";
            orderToSegment.set(cp.order_index, seg);
        });
        const sections: { segmentKey: string; label: string; icon: string; places: CoursePlace[] }[] = [];
        let currentSegment: string | null = null;
        let currentSection: { segmentKey: string; label: string; icon: string; places: CoursePlace[] } | null = null;
        for (const cp of list) {
            const seg = (cp as CoursePlace).segment ?? "";
            const segmentKey = seg || "fixed";
            const label = seg
                ? SEGMENT_ORDER.includes(seg)
                    ? t(`courseDetail.segment.${seg}` as TranslationKeys)
                    : seg
                : t("courseDetail.segmentCourseFallback");
            const icon = seg ? (SEGMENT_ICONS[seg] ?? "📍") : "📍";
            if (segmentKey !== currentSegment) {
                currentSegment = segmentKey;
                currentSection = { segmentKey, label, icon, places: [] };
                sections.push(currentSection);
            }
            currentSection!.places.push(cp);
        }
        return sections;
    }, [displayCoursePlaces, t]);

    // 🟢 getPlaceStatus 결과 메모이제이션 (3번째 장소 이후 렉 감소)
    const placeStatusMap = useMemo(() => {
        const m = new Map<number, PlaceStatus>();
        for (const cp of displayCoursePlaces) {
            if (cp?.place?.id != null) {
                m.set(
                    Number(cp.place.id),
                    getPlaceStatus(cp.place.opening_hours ?? null, cp.place.closed_days ?? []).status,
                );
            }
        }
        return m;
    }, [displayCoursePlaces]);

    // DB order_index: 1-based(1,2,3) → 0-based 변환. resolved는 이미 0-based(0,1,2)
    const mapPlaces = useMemo(() => {
        const list = displayCoursePlaces.filter((cp) => cp?.place != null);
        const minOrder = list.length > 0 ? Math.min(...list.map((cp) => cp.order_index ?? 0)) : 0;
        const toZeroBased = minOrder >= 1; // 1-based면 -1, 0-based면 그대로
        return list.map((cp) => ({
            id: cp.place.id,
            name: pickPlaceName(cp.place, locale),
            latitude: cp.place.latitude,
            longitude: cp.place.longitude,
            address: pickPlaceAddress(cp.place, locale),
            imageUrl: cp.place.imageUrl,
            description: pickPlaceDescription(cp.place, locale) ?? cp.place.description ?? undefined,
            orderIndex: toZeroBased ? Math.max(0, (cp.order_index ?? 1) - 1) : (cp.order_index ?? 0),
        }));
    }, [displayCoursePlaces, locale]);

    // 선택형 코스 선택 모드: 고정(녹색) + 선택된 후보(녹색) + 미선택 후보(흐린 회색), 같은 스텝은 동일 번호
    const selectionMapPlaces = useMemo(() => {
        if (!courseData?.isSelectionType || (mySelection && !showSelectionUI) || selectionOrderedSteps.length === 0)
            return [];
        const result: (MapPlace & {
            markerVariant?: "confirmed" | "candidate-selected" | "candidate";
            segmentKey?: string;
        })[] = [];
        let orderIdx = 0;
        for (const step of selectionOrderedSteps) {
            if (step.type === "fixed") {
                const p = step.coursePlace.place;
                result.push({
                    id: p.id,
                    name: pickPlaceName(p, locale),
                    latitude: p.latitude,
                    longitude: p.longitude,
                    address: pickPlaceAddress(p, locale),
                    imageUrl: p.imageUrl,
                    description: pickPlaceDescription(p, locale) ?? p.description ?? undefined,
                    orderIndex: orderIdx++,
                    markerVariant: "confirmed",
                });
            } else {
                const selectedId = selectedBySegment[step.segment];
                const stepOrder = orderIdx++;
                step.options.forEach((cp, optIdx) => {
                    result.push({
                        id: cp.place.id,
                        name: pickPlaceName(cp.place, locale),
                        latitude: cp.place.latitude,
                        longitude: cp.place.longitude,
                        address: pickPlaceAddress(cp.place, locale),
                        imageUrl: cp.place.imageUrl,
                        description: pickPlaceDescription(cp.place, locale) ?? cp.place.description ?? undefined,
                        orderIndex: stepOrder,
                        markerVariant: Number(cp.place_id) === Number(selectedId) ? "candidate-selected" : "candidate",
                        segmentKey: step.segment,
                        markerLabel: `${stepOrder + 1}${String.fromCharCode(65 + optIdx)}`,
                    });
                });
            }
        }
        return result;
    }, [courseData?.isSelectionType, mySelection, showSelectionUI, selectionOrderedSteps, selectedBySegment, locale]);

    // 선택 모드: 메인 경로(실선) = 고정 + 선택된 후보 순서
    const selectionPathPlaces = useMemo(() => {
        if (!courseData?.isSelectionType || (mySelection && !showSelectionUI) || selectionOrderedSteps.length === 0)
            return [];
        const path: MapPlace[] = [];
        let orderIdx = 0;
        for (const step of selectionOrderedSteps) {
            if (step.type === "fixed") {
                const p = step.coursePlace.place;
                path.push({
                    id: p.id,
                    name: pickPlaceName(p, locale),
                    latitude: p.latitude,
                    longitude: p.longitude,
                    address: pickPlaceAddress(p, locale),
                    imageUrl: p.imageUrl,
                    description: pickPlaceDescription(p, locale) ?? p.description ?? undefined,
                    orderIndex: orderIdx++,
                });
            } else {
                const selectedId = selectedBySegment[step.segment];
                const selected = step.options.find((o) => Number(o.place_id) === Number(selectedId));
                if (selected) {
                    const sp = selected.place;
                    path.push({
                        id: sp.id,
                        name: pickPlaceName(sp, locale),
                        latitude: sp.latitude,
                        longitude: sp.longitude,
                        address: pickPlaceAddress(sp, locale),
                        imageUrl: sp.imageUrl,
                        description: pickPlaceDescription(sp, locale) ?? sp.description ?? undefined,
                        orderIndex: orderIdx++,
                    });
                }
            }
        }
        return path;
    }, [courseData?.isSelectionType, mySelection, showSelectionUI, selectionOrderedSteps, selectedBySegment, locale]);

    // 🟢 선택 모드: 비선택 장소 클릭 시 해당 장소 기준 경로 임시 표시 (경로↔모달 일치)
    const effectivePathPlaces = useMemo(() => {
        if (
            !courseData?.isSelectionType ||
            (mySelection && !showSelectionUI) ||
            selectionPathPlaces.length === 0 ||
            !modalSelectedPlace?.segmentKey
        )
            return selectionPathPlaces;
        const inPath = selectionPathPlaces.some((p) => Number(p.id) === Number(modalSelectedPlace!.id));
        if (inPath) return selectionPathPlaces;
        const stepIdx = selectionOrderedSteps.findIndex(
            (s) => s.type === "segment" && s.segment === (modalSelectedPlace as { segmentKey?: string }).segmentKey,
        );
        if (stepIdx < 0) return selectionPathPlaces;
        const before = selectionPathPlaces.slice(0, stepIdx);
        const after = selectionPathPlaces.slice(stepIdx + 1);
        const replaced: MapPlace = {
            ...modalSelectedPlace,
            orderIndex: stepIdx,
        };
        return [...before, replaced, ...after];
    }, [
        courseData?.isSelectionType,
        mySelection,
        showSelectionUI,
        selectionPathPlaces,
        selectionOrderedSteps,
        modalSelectedPlace,
    ]);

    // 선택 모드: 미선택 후보 점선용 [{from: 이전스텝, to: 미선택후보}]
    const selectionDottedSegments = useMemo(() => {
        if (!courseData?.isSelectionType || (mySelection && !showSelectionUI) || selectionOrderedSteps.length === 0)
            return [];
        const segments: { from: MapPlace; to: MapPlace }[] = [];
        let prevPlace: MapPlace | null = null;
        for (const step of selectionOrderedSteps) {
            if (step.type === "fixed") {
                const fp = step.coursePlace.place;
                prevPlace = {
                    id: fp.id,
                    name: pickPlaceName(fp, locale),
                    latitude: fp.latitude,
                    longitude: fp.longitude,
                    address: pickPlaceAddress(fp, locale),
                    imageUrl: fp.imageUrl,
                    description: pickPlaceDescription(fp, locale) ?? fp.description ?? undefined,
                };
            } else {
                const selectedId = selectedBySegment[step.segment];
                const fromPlace = prevPlace;
                for (const cp of step.options) {
                    if (Number(cp.place_id) !== Number(selectedId) && fromPlace) {
                        segments.push({
                            from: fromPlace,
                            to: {
                                id: cp.place.id,
                                name: pickPlaceName(cp.place, locale),
                                latitude: cp.place.latitude,
                                longitude: cp.place.longitude,
                                address: pickPlaceAddress(cp.place, locale),
                                imageUrl: cp.place.imageUrl,
                                description: pickPlaceDescription(cp.place, locale) ?? cp.place.description ?? undefined,
                            },
                        });
                    }
                    if (Number(cp.place_id) === Number(selectedId)) {
                        prevPlace = {
                            id: cp.place.id,
                            name: pickPlaceName(cp.place, locale),
                            latitude: cp.place.latitude,
                            longitude: cp.place.longitude,
                            address: pickPlaceAddress(cp.place, locale),
                            imageUrl: cp.place.imageUrl,
                            description: pickPlaceDescription(cp.place, locale) ?? cp.place.description ?? undefined,
                        };
                    }
                }
            }
        }
        return segments;
    }, [courseData?.isSelectionType, mySelection, showSelectionUI, selectionOrderedSteps, selectedBySegment, locale]);

    const showMapButtonAndModal =
        !!courseData &&
        (sortedCoursePlaces.length > 0 || (courseData.isSelectionType && selectionOrderedSteps.length > 0));

    useEffect(() => {
        if (!showMapButtonAndModal && showFullMapModal) {
            setShowFullMapModalSlideUp(false);
            setFullMapModalDragY(0);
            fullMapModalDragYRef.current = 0;
            setTimeout(() => {
                setShowFullMapModal(false);
                setModalSelectedPlace(null);
            }, 300);
        }
    }, [showMapButtonAndModal, showFullMapModal]);

    useEffect(() => {
        if (displayCoursePlaces.length > 0 && !selectedPlace) {
            setSelectedPlace(displayCoursePlaces[0].place);
        }
    }, [displayCoursePlaces, selectedPlace]);

    // 🟢 페이지 진입 시 모든 장소 이미지 미리 로드 (모달이 열릴 때 즉시 표시를 위해)
    useEffect(() => {
        if (displayCoursePlaces.length > 0) {
            // 모든 장소의 이미지를 미리 로드
            displayCoursePlaces.forEach((coursePlace) => {
                if (coursePlace.place.imageUrl) {
                    // link preload
                    const link = document.createElement("link");
                    link.rel = "preload";
                    link.as = "image";
                    link.href = coursePlace.place.imageUrl;
                    document.head.appendChild(link);

                    // Image 객체로도 미리 로드 (더 빠른 로딩)
                    const img = document.createElement("img");
                    img.src = coursePlace.place.imageUrl;
                }
            });
        }
    }, [displayCoursePlaces]);

    const handleMapPlaceClick = useCallback(
        (mapPlace: MapPlace) => {
            if (showFullMapModal) {
                setModalSelectedPlace(mapPlace);
                return;
            }
            const fullPlace = displayCoursePlaces.find((cp) => cp.place.id === mapPlace.id)?.place;
            if (fullPlace) setSelectedPlace(fullPlace);
        },
        [displayCoursePlaces, showFullMapModal],
    );

    const heroImageUrl = useMemo(() => {
        if (courseData?.imageUrl) return courseData.imageUrl;
        if (displayCoursePlaces.length > 0) return displayCoursePlaces[0].place.imageUrl || "";
        return "";
    }, [courseData?.imageUrl, displayCoursePlaces]);

    // 🟢 Hero 이미지 미리 로드 (성능 최적화)
    useEffect(() => {
        if (heroImageUrl) {
            const link = document.createElement("link");
            link.rel = "preload";
            link.as = "image";
            link.href = heroImageUrl;
            document.head.appendChild(link);
            return () => {
                document.head.removeChild(link);
            };
        }
    }, [heroImageUrl]);

    const showToast = useCallback(
        (message: string, type: "success" | "error" | "info" = "info") => setToast({ message, type }),
        [],
    );

    const handleTimelinePlaceClick = (coursePlace: CoursePlace) => {
        setSelectedPlace(coursePlace.place);
        if (mapSectionRef.current) {
            const rect = mapSectionRef.current.getBoundingClientRect();
            const top = (window.scrollY || window.pageYOffset) + rect.top - 120;
            window.scrollTo({ top, behavior: "smooth" });
        }
    };

    const fetchReviews = useCallback(async () => {
        if (!courseId) return;
        try {
            const url = `/api/reviews?courseId=${courseId}`;
            const response = await fetch(url, {
                cache: "no-store",
                credentials: "include",
            });
            const data = await response.json().catch(() => null);
            if (!response.ok) {
                console.error("[Review fetch failed]", response.status, url, data);
                return;
            }
            if (Array.isArray(data)) {
                setReviews(
                    data.map((r: any) => ({
                        id: r.id,
                        rating: r.rating,
                        userName: r.user?.nickname || t("courses.anonymous"),
                        createdAt: r.createdAt,
                        content: r.comment,
                        imageUrls: r.imageUrls || [],
                    })),
                );
            } else {
                console.warn("[Review fetch] Response is not an array", typeof data, data);
            }
        } catch (e) {
            console.error("[Review fetch error]", e);
        }
    }, [courseId]);

    const reviewsSectionRef = useRef<HTMLElement | null>(null);

    // 🟢 리뷰는 첫 페인트 후 지연 로드 (초기 로딩 체감 개선)
    useEffect(() => {
        if (!courseId) return;
        const timer = window.setTimeout(fetchReviews, 200);
        return () => clearTimeout(timer);
    }, [courseId, fetchReviews]);

    // 🟢 후기 작성 성공 시 바로 목록 갱신
    useEffect(() => {
        const handleReviewSubmitted = () => {
            setTimeout(() => fetchReviews(), 100); // DB 반영 후 갱신
        };
        window.addEventListener("reviewSubmitted", handleReviewSubmitted);
        return () => window.removeEventListener("reviewSubmitted", handleReviewSubmitted);
    }, [fetchReviews]);

    const handleSaveCourse = async () => {
        if (!isLoggedIn) {
            setLoginModalPreset("saveRecord");
            setShowLoginModal(true);
            return;
        }
        // 🟢 [Fix]: API 호출 전에 현재 상태 저장 (상태 변경 전)
        const currentSavedState = isSaved;
        const nextState = !isSaved;

        // 클릭 즉시 하단 시트 표시 (찜 추가/취소 둘 다, 1초 후 자동 닫힘)
        setIsSaved(nextState);
        setFavoriteSheetType(nextState ? "added" : "removed");
        setFavoriteIsClosing(false);
        setFavoriteSheetKey((k) => k + 1);
        setShowFavoriteAddedModal(true);

        try {
            // 🟢 [Fix]: API 호출 시 변경 전 상태(currentSavedState) 사용
            const method = currentSavedState ? "DELETE" : "POST";
            const url = currentSavedState ? `/api/users/favorites?courseId=${courseId}` : `/api/users/favorites`;
            const response = await authenticatedFetch(url, {
                method,
                body: currentSavedState ? undefined : JSON.stringify({ courseId }),
            });

            if (response === null) {
                setIsSaved(currentSavedState);
                closeFavoriteSheet();
                showToast(t("courseDetail.errorRetry"), "error");
                return;
            }

            // 🟢 API 호출 성공 시에만 캐시 업데이트
            if (response !== null) {
                // 🟢 [Fix]: 캐시에 새로운 상태를 즉시 반영하여 favoritesChanged 이벤트 후에도 상태 유지
                if (!globalFavoritesCache) {
                    globalFavoritesCache = [];
                }
                if (nextState) {
                    // 찜하기 추가: 캐시에 추가
                    if (!globalFavoritesCache.some((fav: any) => String(fav.course_id) === courseId)) {
                        globalFavoritesCache.push({ course_id: Number(courseId) });
                    }
                } else {
                    // 찜하기 제거: 캐시에서 제거
                    globalFavoritesCache = globalFavoritesCache.filter(
                        (fav: any) => String(fav.course_id) !== courseId,
                    );
                }
                globalFavoritesPromise = null;
                window.dispatchEvent(new CustomEvent("favoritesChanged"));
            } else {
                // 🟢 API 호출 실패 시 상태 롤백
                setIsSaved(currentSavedState);
            }
        } catch {
            // 🟢 에러 발생 시 상태 롤백
            setIsSaved(currentSavedState);
        }
    };

    // 선택형 코스: 고정 장소 + 세그먼트 선택 후 "이 코스로 시작" 저장
    const handleStartSelectionCourse = async () => {
        if (!isLoggedIn) {
            setLoginModalPreset("saveRecord");
            setShowLoginModal(true);
            return;
        }
        const selectedPlaceIds = selectionOrderedSteps
            .map((step) => (step.type === "fixed" ? step.coursePlace.place_id : selectedBySegment[step.segment]))
            .filter((id): id is number => id != null && id > 0);
        if (selectedPlaceIds.length !== selectionOrderedSteps.length) {
            setToast({ message: t("courseDetail.selectEachSegment"), type: "info" });
            return;
        }
        setSelectionLoading(true);
        try {
            const data = await authenticatedFetch<{
                success?: boolean;
                selection?: { id: string; templateCourseId: number; selectedPlaceIds: number[] };
            }>(`/api/courses/${courseId}/my-selection`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ selectedPlaceIds }),
            });
            if (data?.success && data?.selection) {
                setMySelection({
                    id: data.selection.id,
                    templateCourseId: data.selection.templateCourseId,
                    selectedPlaceIds: data.selection.selectedPlaceIds,
                    createdAt: new Date().toISOString(),
                });
                setShowSelectionUI(false);
                setActiveCourse({
                    courseId: Number(courseId),
                    courseTitle: courseData?.title ?? "",
                    hasMemory: false,
                });
                setToast({ message: t("courseDetail.courseSavedToast"), type: "success" });
                handleMapActivation();
            } else {
                setToast({ message: t("courseDetail.startFailed"), type: "error" });
            }
        } catch {
            setToast({ message: t("courseDetail.startFailed"), type: "error" });
        } finally {
            setSelectionLoading(false);
        }
    };

    // 카카오 SDK 로드 및 초기화 함수
    const ensureKakaoSdk = async (): Promise<any | null> => {
        if (typeof window === "undefined") return null;
        if (!(window as any).Kakao) {
            await new Promise<void>((resolve, reject) => {
                const script = document.createElement("script");
                script.src = "https://t1.kakaocdn.net/kakao_js_sdk/2.7.2/kakao.min.js";
                script.async = true;
                script.onload = () => resolve();
                script.onerror = () => reject(new Error("Kakao SDK load failed"));
                document.head.appendChild(script);
            });
        }
        const Kakao = (window as any).Kakao;
        try {
            if (Kakao && !Kakao.isInitialized?.()) {
                const jsKey =
                    process.env.NEXT_PUBLIC_KAKAO_JS_KEY ||
                    process.env.NEXT_PUBLIC_KAKAO_JAVASCRIPT_KEY ||
                    process.env.NEXT_PUBLIC_KAKAO_MAP_API_KEY;
                if (!jsKey) {
                    console.warn("Kakao JS Key is not configured.");
                    return Kakao;
                }
                Kakao.init(jsKey);
            }
        } catch (error) {
            console.error("Failed to initialize Kakao SDK:", error);
        }
        return Kakao || null;
    };

    const shareUrlCacheRef = useRef<{ key: string; url: string } | null>(null);
    const shareSelectedPlaceIds = () =>
        courseData.isSelectionType
            ? mySelection
                ? mySelection.selectedPlaceIds
                : [] // 선택 전 공유 시 빈 배열 → 공유받은 사람은 고르기 화면(점선·?핀)으로 표시
            : displayCoursePlaces.map((cp) => cp.place_id);
    /** 지금 선택 상태로 이미 만든 공유 링크 (없으면 null) — await 없이 꺼낼 수 있어야 iOS 공유창이 열림 */
    const cachedShareUrl = () => {
        const c = shareUrlCacheRef.current;
        return c && c.key === `${courseId}:${shareSelectedPlaceIds().join(",")}` ? c.url : null;
    };
    const getShareUrl = async (): Promise<string> => {
        const baseUrl =
            typeof window !== "undefined" && window.location.origin.includes("dona.io.kr")
                ? "https://dona.io.kr"
                : typeof window !== "undefined"
                  ? window.location.origin.replace(/\/$/, "")
                  : "https://dona.io.kr";

        const selectedPlaceIds = shareSelectedPlaceIds();

        // 같은 화면에서 다시 공유하면 만든 링크 재사용 (탭마다 새 링크·새 3일 열람권이 생기지 않게, 하루 5개 한도 보호)
        const cacheKey = `${courseId}:${selectedPlaceIds.join(",")}`;
        if (shareUrlCacheRef.current?.key === cacheKey) return shareUrlCacheRef.current.url;

        const res = await fetch("/api/share/create", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                templateCourseId: Number(courseId),
                selectedPlaceIds,
            }),
        });
        const data = await res.json().catch(() => ({}));
        const shareId = data?.shareId;
        if (!shareId) return `${baseUrl}/courses/${courseId}`;
        const url = `${baseUrl}/share/course/${shareId}`;
        shareUrlCacheRef.current = { key: cacheKey, url };
        return url;
    };

    const handleKakaoShare = async () => {
        try {
            const cleanShareUrl = await getShareUrl();
            console.log("[Kakao share] URL:", cleanShareUrl);

            const Kakao = await ensureKakaoSdk();
            if (!Kakao) {
                throw new Error("Kakao SDK 로드 실패");
            }

            // 🟢 카카오톡 공유 4002 오류 해결: 패킷 사이즈 제한(10K) 준수
            // title 최대 200자, description 최대 200자로 제한
            const shareTitle =
                translatedTitle.length > 200 ? translatedTitle.substring(0, 197) + "..." : translatedTitle;
            // 유료 코스는 장소 이름을 빼고 "지역 · 시간 · 장소 N곳"만 (OG 설명과 동일)
            const paidDescription =
                courseData.grade === "BASIC" || courseData.grade === "PREMIUM"
                    ? paidCourseShareDescription({
                          region: courseData.region,
                          duration: courseData.duration,
                          placeCount: (courseData.coursePlaces || []).length,
                      }) || t("courseDetail.shareDesc")
                    : null;
            const shareDescription = paidDescription
                ? paidDescription
                : courseData.description
                ? courseData.description.length > 200
                    ? courseData.description.substring(0, 197) + "..."
                    : courseData.description
                : t("courseDetail.shareDesc");

            let shareImageUrl = heroImageUrl || courseData.imageUrl;
            if (shareImageUrl) {
                // 이미 절대 경로인 경우 그대로 사용
                if (!shareImageUrl.startsWith("http")) {
                    // 상대 경로인 경우 운영 도메인과 결합
                    shareImageUrl = shareImageUrl.startsWith("/")
                        ? `https://dona.io.kr${shareImageUrl}`
                        : `https://dona.io.kr/${shareImageUrl}`;
                }
            } else {
                // 기본 로고 사용 (절대 경로)
                shareImageUrl = getS3StaticUrl("logo/donalogo_512.png");
            }

            Kakao.Share.sendDefault({
                objectType: "feed",
                content: {
                    title: shareTitle,
                    description: shareDescription,
                    imageUrl: shareImageUrl,
                    link: {
                        mobileWebUrl: cleanShareUrl,
                        webUrl: cleanShareUrl,
                    },
                },
                buttons: [
                    {
                        title: t("courseDetail.shareTitle"),
                        link: {
                            mobileWebUrl: cleanShareUrl,
                            webUrl: cleanShareUrl,
                        },
                    },
                ],
            });

            setShowShareModal(false);
        } catch (error: any) {
            console.error("[Kakao share] failed:", error);
            if (error?.message) console.error("[Kakao share] message:", error.message);
            if (error?.code) console.error("[Kakao share] code:", error.code);
            try {
                const fallbackUrl = await getShareUrl();
                await navigator.clipboard.writeText(fallbackUrl);
                showToast(t("courseDetail.linkCopied"), "success");
            } catch {
                showToast(t("courseDetail.shareFailed"), "error");
            }
        }
    };

    // 모바일 웹: 기본 공유창(카카오톡 포함 앱 선택) → 미지원 브라우저는 링크 복사
    const handleNativeShare = async () => {
        let shareUrl = "";
        try {
            // 이미 만든 링크가 있으면 await 없이 바로 공유창 — iOS Safari는 await 뒤 공유창을 막음 (사용자 탭 효과 소멸)
            shareUrl = cachedShareUrl() ?? (await getShareUrl());
            if (typeof navigator.share === "function") {
                await navigator.share({ title: translatedTitle || courseData.title, url: shareUrl });
                return;
            }
            await navigator.clipboard.writeText(shareUrl);
            showToast(t("courseDetail.linkCopySuccess"), "success");
        } catch (error: any) {
            if (error?.name === "AbortError") return; // 사용자가 공유창을 닫음
            // iOS Safari는 링크 생성(await) 뒤 공유창·복사를 막을 수 있음 → 기존 공유 시트로 (다시 탭하면 동작)
            setShowShareModal(true);
        }
    };

    const handleCopyLink = async () => {
        try {
            const shareUrl = await getShareUrl();
            await navigator.clipboard.writeText(shareUrl);
            setShowShareModal(false);
            showToast(t("courseDetail.linkCopySuccess"), "success");
        } catch {
            showToast(t("courseDetail.linkCopyFail"), "error");
        }
    };

    // 🔒 [조건부 렌더링] isUnlocked 상태를 기준으로 콘텐츠 렌더링
    const isUnlocked = !courseData.isLocked;
    // 🔒 모달이 표시될 때는 코스 콘텐츠를 완전히 숨김
    const shouldShowContent = isUnlocked && !showSubscriptionModal && !showLoginModal;

    return (
        <>
            {/* 🟢 [Fix] 컴포넌트명 수정 반영 */}
            {toast && <ToastPopup message={toast.message} type={toast.type} onClose={() => setToast(null)} />}
            {shouldShowContent ? (
                // 🟢 잠금 해제된 경우: 전체 코스 상세 콘텐츠 렌더링
                <div className="min-h-screen bg-[#F8F9FA] dark:bg-[#0f1710] font-sans text-gray-900 dark:text-white relative pb-24">
                    <header
                        className={`relative w-full max-w-[900px] mx-auto overflow-hidden ${inApp ? "h-[400px]" : "h-[450px]"}`}
                    >
                        <Image
                            src={heroImageUrl || ""}
                            alt={translatedTitle || courseData.title}
                            fill
                            className="object-cover"
                            priority
                            loading="eager"
                            quality={75}
                            fetchPriority="high"
                            sizes="(max-width: 768px) 100vw, 33vw"
                        />
                        {/* 🔥 진한 그라데이션 오버레이 */}
                        <div className="absolute inset-0 bg-linear-to-t from-black/80 via-black/30 to-transparent" />

                        {/* 🔥 뒤로 가기 버튼: 배경 없이 강한 그림자 */}
                        <TapFeedback>
                            <button
                                onClick={() => router.back()}
                                className="absolute top-4 left-4 z-50 p-2 text-white drop-shadow-[0_2px_4px_rgba(0,0,0,0.5)] hover:opacity-80 transition-all"
                                aria-label={t("courseDetail.back")}
                            >
                                <svg
                                    xmlns="http://www.w3.org/2000/svg"
                                    fill="none"
                                    viewBox="0 0 24 24"
                                    strokeWidth={2.5}
                                    stroke="currentColor"
                                    className="w-7 h-7"
                                >
                                    <path
                                        strokeLinecap="round"
                                        strokeLinejoin="round"
                                        d="M15.75 19.5L8.25 12l7.5-7.5"
                                    />
                                </svg>
                            </button>
                        </TapFeedback>

                        <div className="absolute bottom-0 left-0 w-full p-6 pb-20 text-white z-10">
                            {/* 🔥 Row 1: 핵심 정보 (불투명 태그) + 가격 칩 */}
                            <div className="flex flex-wrap gap-2.5 mb-4">
                                {translatedTargetSituation && (
                                    <span className="px-2.5 py-1 text-[11px] font-bold text-white bg-gray-900 border border-gray-700 rounded-lg tracking-wide">
                                        #{translatedTargetSituation}
                                    </span>
                                )}
                                {translatedBudgetRange && (
                                    <span className="px-2.5 py-1 text-[11px] font-bold text-white bg-gray-900 border border-gray-700 rounded-lg tracking-wide">
                                        💸 {translatedBudgetRange}
                                    </span>
                                )}
                            </div>

                            {/* 🔥 제목 구조: title이 메인, sub_title이 부제목 (locale별 번역) */}
                            <h1 className={`text-xl md:text-xl font-extrabold drop-shadow-lg ${courseData.sub_title ? "mb-1" : "mb-5"}`}>
                                {translatedTitle || courseData.title}
                            </h1>
                            {courseData.sub_title && (
                                <p className="text-[13px] text-white/80 mb-4 truncate drop-shadow-md">
                                    {translatedSubTitle || courseData.sub_title}
                                </p>
                            )}

                            {/* 🔥 Row 2: 메타 정보 (칩 형태, 살짝 테두리) */}
                            <div className="flex flex-wrap items-center gap-x-2 gap-y-3 text-[13px] font-medium drop-shadow-md mt-2">
                                <span className="px-2.5 py-1 rounded-full bg-white/15 text-white border border-white/40">
                                    📍 {translatedRegion || t("courses.regionSeoul")}
                                </span>
                                <span className="px-2.5 py-1 rounded-full bg-white/15 text-white border border-white/40">
                                    👣{" "}
                                    {courseData?.isSelectionType
                                        ? selectionOrderedSteps.length
                                        : displayCoursePlaces.length}{" "}
                                    {t("courseDetail.spots")}
                                </span>
                                <span className="px-2.5 py-1 rounded-full bg-white/15 text-white border border-white/40">
                                    ⏳{" "}
                                    {translateDurationChip(
                                        resolveCourseDefault(courseData.duration, "duration", t),
                                        locale,
                                    )}
                                </span>
                                {courseData.rating > 0 && (
                                    <span className="px-2.5 py-1 rounded-full bg-white/15 text-white border border-white/40">
                                        <span className="text-yellow-400">★</span> {courseData.rating}
                                    </span>
                                )}
                            </div>
                            {/* 잠긴 코스는 장소가 비어 있어 표시 안 함 */}
                            {isUnlocked && (courseData.coursePlaces?.length ?? 0) > 0 && (
                                <p className="mt-3 text-[13px] font-medium text-white/90 drop-shadow-md">
                                    🗓️ {courseRestDaysLabel(courseData.coursePlaces ?? [], t)}
                                </p>
                            )}
                        </div>
                    </header>

                    <main
                        className="max-w-[600px] mx-auto mb-1 mt-4 relative z-10 px-5 space-y-10"
                        style={{
                            touchAction: "pan-y", // 수직 스크롤 성능 최적화
                            WebkitOverflowScrolling: "touch", // iOS 부드러운 스크롤 보장
                        }}
                    >
                        <section className="relative pt-5 px-4 pb-20 rounded-2xl bg-white dark:bg-[#1a241b] shadow-sm border border-gray-100 dark:border-gray-800 overflow-hidden">
                            {/* 선택형 선택 UI: 세로 타임라인(원 뒤에 표시) */}
                            {courseData.isSelectionType &&
                                selectionOrderedSteps.length > 0 &&
                                (!mySelection || showSelectionUI) && (
                                    <div className="absolute left-5 top-4 bottom-0 w-[2px] border-l-2 border-dashed border-gray-200 dark:border-gray-700 z-0" />
                                )}
                            <div className="space-y-8">
                                {/* 선택형 코스: 첫 방문 또는 "코스 수정" 시 고정 장소 + 세그먼트 선택 UI (order_index 순) */}
                                {courseData.isSelectionType &&
                                    selectionOrderedSteps.length > 0 &&
                                    (!mySelection || showSelectionUI) && (
                                        <div className="space-y-6 relative z-10">
                                            {selectionOrderedSteps.map((step, stepIdx) => {
                                                const getPrevResolvedPlace = (): {
                                                    lat: number;
                                                    lng: number;
                                                } | null => {
                                                    for (let i = stepIdx - 1; i >= 0; i--) {
                                                        const s = selectionOrderedSteps[i];
                                                        if (s.type === "fixed")
                                                            return s.coursePlace.place.latitude != null &&
                                                                s.coursePlace.place.longitude != null
                                                                ? {
                                                                      lat: s.coursePlace.place.latitude,
                                                                      lng: s.coursePlace.place.longitude,
                                                                  }
                                                                : null;
                                                        if (s.type === "segment") {
                                                            const opt = s.options.find(
                                                                (o) =>
                                                                    Number(o.place_id) ===
                                                                    Number(selectedBySegment[s.segment]),
                                                            );
                                                            if (
                                                                opt?.place.latitude != null &&
                                                                opt.place.longitude != null
                                                            )
                                                                return {
                                                                    lat: opt.place.latitude,
                                                                    lng: opt.place.longitude,
                                                                };
                                                        }
                                                    }
                                                    return null;
                                                };
                                                const prev = getPrevResolvedPlace();
                                                if (step.type === "fixed") {
                                                    const coursePlace = step.coursePlace;
                                                    const isSelected = selectedPlace?.id === coursePlace.place.id;
                                                    const circleBg = "bg-[#99c08e]";
                                                    const walkingMin =
                                                        prev &&
                                                        coursePlace.place.latitude != null &&
                                                        coursePlace.place.longitude != null
                                                            ? getWalkingMinutes(
                                                                  prev.lat,
                                                                  prev.lng,
                                                                  coursePlace.place.latitude,
                                                                  coursePlace.place.longitude,
                                                              )
                                                            : null;
                                                    return (
                                                        <div
                                                            key={`fixed-${coursePlace.id}`}
                                                            className="mb-6 flex gap-4"
                                                        >
                                                            <div
                                                                className={`shrink-0 w-10 h-10 rounded-full ${circleBg} flex items-center justify-center text-white font-bold text-sm`}
                                                            >
                                                                {stepIdx + 1}
                                                            </div>
                                                            <div className="flex-1 min-w-0 pt-1">
                                                                {walkingMin != null && (
                                                                    <div className="flex items-center gap-2 mb-2">
                                                                        <div className="h-px flex-1 bg-gray-200 dark:bg-gray-600" />
                                                                        <span className="text-xs text-gray-500 dark:text-gray-400 font-medium shrink-0">
                                                                            {t("courseDetail.walkingMinutes", {
                                                                                minutes: walkingMin,
                                                                            })}
                                                                        </span>
                                                                        <div className="h-px flex-1 bg-gray-200 dark:bg-gray-600" />
                                                                    </div>
                                                                )}
                                                                <div
                                                                    onClick={() => {
                                                                        setSelectedPlace(coursePlace.place);
                                                                        setShowPlaceModal(true);
                                                                    }}
                                                                    className={`relative bg-white/95 dark:bg-[#1a241b]/95 backdrop-blur-md rounded-xl p-4 transition-all duration-300 cursor-pointer ${
                                                                        isSelected ? "shadow-sm" : ""
                                                                    }`}
                                                                >
                                                                    <div className="flex gap-4">
                                                                        <div className="relative w-24 h-24 rounded-lg overflow-hidden shrink-0 bg-gray-100">
                                                                            {coursePlace.place.imageUrl && (
                                                                                <Image
                                                                                    src={coursePlace.place.imageUrl}
                                                                                    alt={pickPlaceName(coursePlace.place, locale)}
                                                                                    fill
                                                                                    className="object-cover"
                                                                                    loading="lazy"
                                                                                    sizes="96px"
                                                                                />
                                                                            )}
                                                                        </div>
                                                                        <div className="flex-1 min-w-0">
                                                                            <span className="text-[10px] font-bold text-gray-400 uppercase">
                                                                                {translatePlaceCategory(coursePlace.place.category, t)}
                                                                            </span>
                                                                            <h3 className="font-bold text-lg text-gray-900 dark:text-white truncate mt-1">
                                                                                {pickPlaceName(coursePlace.place, locale)}
                                                                            </h3>
                                                                            <p className="text-xs text-gray-500 truncate">
                                                                                {pickPlaceAddress(coursePlace.place, locale)}
                                                                            </p>
                                                                            <div className="mt-2 inline-flex items-center gap-1 px-2 py-1 rounded-full bg-emerald-100 dark:bg-emerald-900/40 text-emerald-700 dark:text-emerald-300 text-[11px] font-bold">
                                                                                <Icons.Bulb className="w-3.5 h-3.5" />
                                                                                {t("courseDetail.confirmed")}
                                                                            </div>
                                                                        </div>
                                                                    </div>
                                                                    <TipChips coursePlace={coursePlace} locale={locale} t={t} />
                                                                </div>
                                                            </div>
                                                        </div>
                                                    );
                                                }
                                                const { segment: seg, options } = step;
                                                const selectedPlaceId = selectedBySegment[seg];
                                                const selectedOpt = options.find(
                                                    (o) => Number(o.place_id) === Number(selectedPlaceId),
                                                );
                                                const walkingMinSeg =
                                                    prev &&
                                                    selectedOpt?.place.latitude != null &&
                                                    selectedOpt.place.longitude != null
                                                        ? getWalkingMinutes(
                                                              prev.lat,
                                                              prev.lng,
                                                              selectedOpt.place.latitude,
                                                              selectedOpt.place.longitude,
                                                          )
                                                        : null;
                                                return (
                                                    <div key={`seg-${seg}`} className="mb-6 flex gap-4">
                                                        <div className="shrink-0 w-10 h-10 rounded-full bg-[#99c08e] flex items-center justify-center text-white font-bold text-sm">
                                                            {stepIdx + 1}
                                                        </div>
                                                        <div className="flex-1 min-w-0">
                                                            <p className="text-sm text-gray-500 dark:text-gray-400 mb-1">
                                                                {t("courseDetail.selectSegmentPrompt")}
                                                            </p>
                                                            <p className="text-base font-bold text-gray-900 dark:text-white mb-3">
                                                                {t("courseDetail.whereDoYouWant")}
                                                            </p>
                                                            {walkingMinSeg != null && (
                                                                <div className="flex items-center gap-2 mb-2">
                                                                    <div className="h-px flex-1 bg-gray-200 dark:bg-gray-600" />
                                                                    <span className="text-xs text-gray-500 dark:text-gray-400 font-medium shrink-0">
                                                                        {t("courseDetail.walkingMinutes", {
                                                                            minutes: walkingMinSeg,
                                                                        })}
                                                                    </span>
                                                                    <div className="h-px flex-1 bg-gray-200 dark:bg-gray-600" />
                                                                </div>
                                                            )}
                                                            <HorizontalScrollContainer
                                                                scrollMode="drag"
                                                                className="flex gap-3 overflow-x-auto pt-2 pb-2 -mx-4 px-4 scroll-smooth snap-x snap-mandatory scrollbar-hide select-none"
                                                            >
                                                                {options.map((cp) => {
                                                                    const isSelected = selectedPlaceId === cp.place_id;
                                                                    return (
                                                                        <div
                                                                            key={cp.id}
                                                                            onClick={() =>
                                                                                setSelectedBySegment((prev) => ({
                                                                                    ...prev,
                                                                                    [seg]: cp.place_id,
                                                                                }))
                                                                            }
                                                                            className={`shrink-0 min-w-[200px] w-[200px] snap-center relative rounded-xl border overflow-hidden bg-white dark:bg-[#1a241b] cursor-pointer transition-all ${
                                                                                isSelected
                                                                                    ? "ring-2 ring-emerald-500 border-emerald-400 dark:border-emerald-600"
                                                                                    : "border border-gray-300 dark:border-gray-600"
                                                                            }`}
                                                                        >
                                                                            <div className="relative flex">
                                                                                <div className="relative w-20 h-20 shrink-0 bg-gray-100 dark:bg-gray-800">
                                                                                    {cp.place.imageUrl && (
                                                                                        <Image
                                                                                            src={cp.place.imageUrl}
                                                                                            alt={pickPlaceName(cp.place, locale)}
                                                                                            fill
                                                                                            className="object-cover"
                                                                                            sizes="80px"
                                                                                        />
                                                                                    )}
                                                                                </div>
                                                                                <div className="flex-1 min-w-0 p-2 flex flex-col justify-start">
                                                                                    <h4 className="font-bold text-sm text-gray-900 dark:text-white line-clamp-2 leading-tight">
                                                                                        {pickPlaceName(cp.place, locale)}
                                                                                    </h4>
                                                                                    <p className="text-[11px] text-gray-500 dark:text-gray-400 truncate mt-0.5">
                                                                                        {(cp as CoursePlace).recommended_time?.trim()
                                                                                            ? translateCourseFreeformKoText(
                                                                                                  (cp as CoursePlace).recommended_time,
                                                                                                  locale,
                                                                                                  t as CourseUiTranslate,
                                                                                              )
                                                                                            : pickPlaceAddress(cp.place, locale)}
                                                                                    </p>
                                                                                </div>
                                                                            </div>
                                                                            <div className="px-2 pb-2">
                                                                                <TipChips coursePlace={cp} locale={locale} t={t} oneLine />
                                                                            </div>
                                                                            <button
                                                                                type="button"
                                                                                onClick={(e) => {
                                                                                    e.stopPropagation();
                                                                                    setSelectedPlace(cp.place);
                                                                                    setShowPlaceModal(true);
                                                                                }}
                                                                                className="w-full py-2 px-2 rounded-b-lg bg-emerald-50 dark:bg-emerald-900/30 text-emerald-700 dark:text-emerald-300 text-[11px] font-bold flex items-center justify-center gap-1 border-t border-gray-100 dark:border-gray-700"
                                                                            >
                                                                                <svg
                                                                                    className="w-3.5 h-3.5"
                                                                                    fill="none"
                                                                                    stroke="currentColor"
                                                                                    viewBox="0 0 24 24"
                                                                                >
                                                                                    <path
                                                                                        strokeLinecap="round"
                                                                                        strokeLinejoin="round"
                                                                                        strokeWidth={2}
                                                                                        d="M9.663 17h4.673M12 3v1m6.364 1.636l-.707.707M21 12h-1M4 12H3m3.343-5.657l-.707-.707m2.828 9.9a5 5 0 117.072 0l-.548.547A3.374 3.374 0 0014 18.469V19a2 2 0 11-4 0v-.531c0-.895-.356-1.754-.988-2.386l-.548-.547z"
                                                                                    />
                                                                                </svg>
                                                                                {t("courseDetail.infoShort")}
                                                                            </button>
                                                                        </div>
                                                                    );
                                                                })}
                                                            </HorizontalScrollContainer>
                                                        </div>
                                                    </div>
                                                );
                                            })}
                                        </div>
                                    )}

                                {/* 고정 코스, 또는 선택형이지만 세그먼트 없음, 또는 저장된 선택: 장소 일자 표시 */}
                                {(!courseData.isSelectionType || segmentOrderInCourse.length === 0 || mySelection) &&
                                    !showSelectionUI && (
                                        <>
                                            {mySelection && courseData.isSelectionType && (
                                                <div className="flex justify-end mb-2">
                                                    <button
                                                        type="button"
                                                        onClick={() => setShowSelectionUI(true)}
                                                        className="text-sm font-medium text-emerald-600 dark:text-emerald-400 hover:underline"
                                                    >
                                                        {t("courseDetail.editCourse")}
                                                    </button>
                                                </div>
                                            )}
                                            {displaySections.map((sec, secIdx) => {
                                                const placeStartIndex = displaySections
                                                    .slice(0, secIdx)
                                                    .reduce((acc, s) => acc + s.places.length, 0);
                                                return (
                                                    <div key={`${sec.segmentKey}-${secIdx}`} className="mb-8">
                                                        {sec.places.map((coursePlace: CoursePlace, idx: number) => {
                                                            if (!coursePlace?.place) return null;
                                                            const placeNumber = placeStartIndex + idx + 1;
                                                            const isSelected =
                                                                selectedPlace?.id === coursePlace.place.id;
                                                            const prevPlace: CoursePlace | undefined =
                                                                idx > 0
                                                                    ? sec.places[idx - 1]
                                                                    : secIdx > 0
                                                                      ? displaySections[secIdx - 1].places[
                                                                            displaySections[secIdx - 1].places.length -
                                                                                1
                                                                        ]
                                                                      : undefined;
                                                            const walkingMin =
                                                                prevPlace &&
                                                                prevPlace.place.latitude != null &&
                                                                prevPlace.place.longitude != null
                                                                    ? getWalkingMinutes(
                                                                          prevPlace.place.latitude,
                                                                          prevPlace.place.longitude,
                                                                          coursePlace.place.latitude ?? 0,
                                                                          coursePlace.place.longitude ?? 0,
                                                                      )
                                                                    : null;
                                                            return (
                                                                <div
                                                                    key={coursePlace.id}
                                                                    className="relative flex gap-4 mb-6"
                                                                >
                                                                    <div className="shrink-0 w-10 h-10 rounded-full bg-[#99c08e] flex items-center justify-center text-white font-bold text-sm">
                                                                        {placeNumber}
                                                                    </div>
                                                                    <div className="flex-1 min-w-0">
                                                                        {walkingMin != null && (
                                                                            <div className="flex items-center gap-2 mt-2 mb-1 ml-0">
                                                                                <div className="h-px flex-1 bg-gray-200 dark:bg-gray-600" />
                                                                                <span className="text-xs text-gray-500 dark:text-gray-400 font-medium shrink-0">
                                                                                    {t("courseDetail.walkingMinutes", {
                                                                                        minutes: walkingMin,
                                                                                    })}
                                                                                </span>
                                                                                <div className="h-px flex-1 bg-gray-200 dark:bg-gray-600" />
                                                                            </div>
                                                                        )}
                                                                        <div
                                                                            onClick={() => {
                                                                                setSelectedPlace(coursePlace.place);
                                                                                setShowPlaceModal(true);
                                                                            }}
                                                                            className={`relative ml-0 mt-3 bg-white/95 dark:bg-[#1a241b]/95 backdrop-blur-md rounded-xl p-4 transition-all duration-300 border cursor-pointer ${
                                                                                isSelected
                                                                                    ? "shadow-sm border-emerald-500 border-2 scale-[1.01]"
                                                                                    : "border-white/40 dark:border-gray-700/40 opacity-90 hover:opacity-100"
                                                                            }`}
                                                                        >
                                                                            <div className="flex gap-4">
                                                                                <div className="relative w-20 h-20 rounded-lg overflow-hidden shrink-0 bg-gray-100">
                                                                                    {coursePlace.place.imageUrl && (
                                                                                        <Image
                                                                                            src={
                                                                                                coursePlace.place
                                                                                                    .imageUrl
                                                                                            }
                                                                                            alt={pickPlaceName(coursePlace.place, locale)}
                                                                                            fill
                                                                                            className="object-cover"
                                                                                            loading="lazy"
                                                                                            quality={60}
                                                                                            sizes="96px"
                                                                                            placeholder="blur"
                                                                                            blurDataURL="data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/2wBDAQkJCQwLDBgNDRgyIRwhMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjL/wAARCAAIAAoDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAv/xAAhEAACAQMDBQAAAAAAAAAAAAABAgMABAUGIWEREiMxUf/EABUBAQEAAAAAAAAAAAAAAAAAAAMF/8QAGhEAAgIDAAAAAAAAAAAAAAAAAAECEgMRkf/aAAwDAQACEQMRAD8AltJagyeH0AthI5xdrLcNM91BF5pX2HaH9bcfaSXWGaRmknyJckliyjqTzSlT54b6bk+h0R//2Q=="
                                                                                            // 🟢 priority 제거: 작은 썸네일이므로 lazy 로딩
                                                                                        />
                                                                                    )}
                                                                                </div>
                                                                                <div className="flex-1 min-w-0 flex flex-col justify-center">
                                                                                    <div className="flex items-center gap-2 mb-1">
                                                                                        <span className="text-[10px] font-bold text-gray-400 uppercase">
                                                                                            {translatePlaceCategory(coursePlace.place.category, t)}
                                                                                        </span>
                                                                                        {(() => {
                                                                                            const status =
                                                                                                placeStatusMap.get(
                                                                                                    Number(
                                                                                                        coursePlace.place
                                                                                                            .id,
                                                                                                    ),
                                                                                                ) ?? PLACE_STATUS_NO_INFO;
                                                                                            return (
                                                                                                <span
                                                                                                    className={`text-[10px] font-bold px-2 py-0.5 rounded shrink-0 ${placeStatusBadgeClass(
                                                                                                        status,
                                                                                                    )}`}
                                                                                                >
                                                                                                    {t(
                                                                                                        placeStatusTranslationKey(
                                                                                                            status,
                                                                                                        ) as TranslationKeys,
                                                                                                    )}
                                                                                                </span>
                                                                                            );
                                                                                        })()}
                                                                                    </div>
                                                                                    <h4 className="font-bold text-sm text-gray-900 dark:text-white truncate mb-0.5">
                                                                                        {pickPlaceName(coursePlace.place, locale)}
                                                                                    </h4>
                                                                                    <p className="text-xs text-gray-500 dark:text-gray-400 truncate mb-2">
                                                                                        {coursePlace.recommended_time?.trim()
                                                                                            ? translateCourseFreeformKoText(
                                                                                                  coursePlace.recommended_time,
                                                                                                  locale,
                                                                                                  t as CourseUiTranslate,
                                                                                              )
                                                                                            : pickPlaceAddress(coursePlace.place, locale)}
                                                                                    </p>
                                                                                    {/* 🟢 예약 버튼 - 하단 시트로 열기 (선택형 코스에서는 숨김) */}
                                                                                    {!courseData?.isSelectionType &&
                                                                                        coursePlace.place
                                                                                            .reservationUrl && (
                                                                                            <button
                                                                                                type="button"
                                                                                                onClick={(e) => {
                                                                                                    e.stopPropagation();
                                                                                                    const url =
                                                                                                        coursePlace
                                                                                                            .place
                                                                                                            .reservationUrl!;
                                                                                                    const isNaver =
                                                                                                        /naver\.com|map\.naver|place\.naver/i.test(
                                                                                                            url,
                                                                                                        );
                                                                                                    if (
                                                                                                        !inApp &&
                                                                                                        isNaver
                                                                                                    ) {
                                                                                                        window.open(
                                                                                                            url,
                                                                                                            "_blank",
                                                                                                            "noopener,noreferrer",
                                                                                                        );
                                                                                                    } else {
                                                                                                        setWebSheetType(
                                                                                                            "reservation",
                                                                                                        );
                                                                                                        setWebSheetUrl(
                                                                                                            url,
                                                                                                        );
                                                                                                        setShowWebSheet(
                                                                                                            true,
                                                                                                        );
                                                                                                    }
                                                                                                }}
                                                                                                className="inline-flex items-center gap-1.5 bg-emerald-500 hover:bg-emerald-600 text-white text-[11px] px-3 py-1.5 rounded-md font-bold shadow-sm transition-all active:scale-95 whitespace-nowrap shrink-0"
                                                                                            >
                                                                                                {(placeStatusMap.get(
                                                                                                    Number(
                                                                                                        coursePlace.place
                                                                                                            .id,
                                                                                                    ),
                                                                                                ) ?? PLACE_STATUS_NO_INFO) ===
                                                                                                PLACE_STATUS_CLOSED
                                                                                                    ? t(
                                                                                                          "courses.reserveInAdvance",
                                                                                                      )
                                                                                                    : t(
                                                                                                          "courses.reserve",
                                                                                                      )}
                                                                                            </button>
                                                                                        )}
                                                                                </div>
                                                                            </div>
                                                                            {/* 🟢 보유 꿀팁: 아이콘 + 카테고리명만 (주차, 시그니처 등), 내용은 모달에서 */}
                                                                            <TipChips coursePlace={coursePlace} locale={locale} t={t} />
                                                                        </div>
                                                                    </div>
                                                                </div>
                                                            );
                                                        })}
                                                    </div>
                                                );
                                            })}
                                        </>
                                    )}
                            </div>
                        </section>

                        <section
                            ref={reviewsSectionRef}
                            className="rounded-2xl bg-gray-50 dark:bg-gray-900/60 border border-gray-200 dark:border-gray-700/60 p-6 md:p-8 mb-6"
                        >
                            <div className={`flex justify-between items-center ${reviews.length > 0 ? "mb-6" : ""}`}>
                                <h2 className="text-xl font-bold text-gray-900 dark:text-white">
                                    {t("courseDetail.reviews")}{" "}
                                    <span className="text-emerald-500 ml-1">{reviews.length}</span>
                                </h2>
                                <button
                                    onClick={() => setShowReviewModal(true)}
                                    className="text-sm font-bold text-emerald-600 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-900/30 px-4 py-2 rounded-lg border border-emerald-100 dark:border-emerald-800/50 transition-colors"
                                >
                                    {t("courseDetail.writeReview")}
                                </button>
                            </div>
                            {reviews.length > 0 ? (
                                <div className="space-y-4">
                                    {reviews.map((review) => (
                                        <div key={review.id} className="bg-gray-50 dark:bg-gray-800/50 p-5 rounded-2xl">
                                            <div className="flex justify-between items-center mb-2">
                                                <div className="flex items-center gap-2">
                                                    <div className="w-8 h-8 rounded-full bg-gray-200 dark:bg-gray-700 flex items-center justify-center text-sm">
                                                        👤
                                                    </div>
                                                    <span className="font-bold text-sm text-gray-800 dark:text-gray-200">
                                                        {review.userName}
                                                    </span>
                                                </div>
                                                <span className="text-xs text-gray-400 dark:text-gray-500">
                                                    {new Date(review.createdAt).toLocaleDateString()}
                                                </span>
                                            </div>
                                            {review.rating > 0 && (
                                                <div className="flex items-center gap-0.5 mb-3">
                                                    {[...Array(5)].map((_, i) => (
                                                        <span
                                                            key={i}
                                                            className={`text-sm ${
                                                                i < review.rating
                                                                    ? "text-yellow-400"
                                                                    : "text-gray-200 dark:text-gray-600"
                                                            }`}
                                                        >
                                                            ★
                                                        </span>
                                                    ))}
                                                </div>
                                            )}
                                            <p className="text-[15px] text-gray-600 dark:text-gray-300 leading-relaxed mb-3">
                                                {review.content}
                                            </p>
                                            {review.imageUrls && review.imageUrls.length > 0 && (
                                                <div className="grid grid-cols-3 gap-2 mt-3">
                                                    {review.imageUrls.map((imageUrl, idx) => (
                                                        <div
                                                            key={idx}
                                                            className="relative aspect-square rounded-lg overflow-hidden bg-gray-100 cursor-pointer"
                                                            onClick={() => {
                                                                setPreviewImages(review.imageUrls || []);
                                                                setPreviewImageIndex(idx);
                                                                setPreviewImage(imageUrl);
                                                            }}
                                                        >
                                                            <Image
                                                                src={imageUrl}
                                                                alt={t("courseDetail.reviewImageAltNumbered", {
                                                                    n: idx + 1,
                                                                })}
                                                                fill
                                                                className="object-cover"
                                                                loading="lazy"
                                                                quality={65}
                                                                sizes="(max-width: 768px) 33vw, 150px"
                                                                placeholder="blur"
                                                                blurDataURL="data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/2wBDAQkJCQwLDBgNDRgyIRwhMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjL/wAARCAAIAAoDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAv/xAAhEAACAQMDBQAAAAAAAAAAAAABAgMABAUGIWEREiMxUf/EABUBAQEAAAAAAAAAAAAAAAAAAAMF/8QAGhEAAgIDAAAAAAAAAAAAAAAAAAECEgMRkf/aAAwDAQACEQMRAD8AltJagyeH0AthI5xdrLcNM91BF5pX2HaH9bcfaSXWGaRmknyJckliyjqTzSlT54b6bk+h0R//2Q=="
                                                                // 🟢 priority 제거: 후기 이미지는 lazy 로딩
                                                            />
                                                        </div>
                                                    ))}
                                                </div>
                                            )}
                                        </div>
                                    ))}
                                </div>
                            ) : null}
                        </section>

                        <CourseInfoDetails course={courseData} locale={locale} t={t} />
                        {relatedLinks}
                    </main>

                    {/* 찜하기·공유 하단바: 폰 프레임에 transform 있으면 fixed가 폰 안에만 적용됨 */}
                    <div
                        className={`fixed left-0 right-0 z-40 bg-white dark:bg-[#1a241b] border-t border-gray-100 dark:border-gray-800 px-6 py-4 shadow-lg flex items-center justify-between gap-4 max-w-[900px] mx-auto ${iosIgnoreSafeAreaBottom ? "bottom-0" : "bottom-3"}`}
                        style={
                            inApp && !containInPhone && !iosIgnoreSafeAreaBottom
                                ? { paddingBottom: "max(env(safe-area-inset-bottom, 0px), 0.5rem)" }
                                : undefined
                        }
                    >
                        <div className="flex gap-4">
                            <TapFeedback>
                                <button
                                    onClick={handleSaveCourse}
                                    className="flex flex-col items-center justify-center gap-0.5 text-gray-400 transition-all"
                                >
                                    {isSaved ? <Icons.LikeSolid /> : <Icons.LikeOutline />}
                                    <span
                                        className={`text-[10px] font-medium ${
                                            isSaved ? "text-rose-500" : "text-gray-500"
                                        }`}
                                    >
                                        {t("courseDetail.favorite")}
                                    </span>
                                </button>
                            </TapFeedback>
                            <TapFeedback>
                                <button
                                    // 휴대폰: 기본 공유창(그 안에서 카카오톡 선택). PC: 기존 공유 시트(카카오 웹 공유·링크 복사)
                                    onClick={() => (isIOS() || isAndroid() ? handleNativeShare() : setShowShareModal(true))}
                                    className="flex flex-col items-center justify-center gap-0.5 text-gray-400 transition-all"
                                >
                                    <Icons.Share />
                                    <span className="text-[10px] font-medium text-gray-500">
                                        {t("courseDetail.share")}
                                    </span>
                                </button>
                            </TapFeedback>
                        </div>
                        <div className="flex-1 min-w-0 flex flex-col gap-1">
                            {courseData.isSelectionType &&
                            segmentOrderInCourse.length > 0 &&
                            (!mySelection || showSelectionUI) ? (
                                <TapFeedback className="w-full">
                                    <button
                                        onClick={handleStartSelectionCourse}
                                        disabled={selectionLoading}
                                        className="w-full h-14 bg-[#99c08e] text-white rounded-lg font-bold text-[16px] shadow-lg hover:bg-[#85ad78] flex items-center justify-center disabled:opacity-60"
                                    >
                                        {selectionLoading
                                            ? t("courseDetail.confirming")
                                            : t("courseDetail.confirmThisCourse")}
                                    </button>
                                </TapFeedback>
                            ) : activeCourse && activeCourse.courseId === Number(courseId) ? (
                                <>
                                    <p className="text-xs text-gray-500 dark:text-gray-400 text-center">
                                        {t("courseDetail.dateInProgress")}
                                    </p>
                                    <TapFeedback className="w-full">
                                        <button
                                            onPointerDown={() => {
                                                if (!isLoggedIn) return;
                                                if (memoryCountPromiseRef.current) return;
                                                memoryCountPromiseRef.current = (async () => {
                                                    return authenticatedFetch<{
                                                        count: number;
                                                        limit: number | null;
                                                        tier: string;
                                                    }>("/api/users/me/memory-count");
                                                })();
                                            }}
                                            onClick={async () => {
                                                if (!isLoggedIn) {
                                                    setLoginModalPreset("saveRecord");
                                                    setShowLoginModal(true);
                                                    return;
                                                }
                                                try {
                                                    const promise =
                                                        memoryCountPromiseRef.current ??
                                                        (memoryCountPromiseRef.current = authenticatedFetch<{
                                                            count: number;
                                                            limit: number | null;
                                                            tier: string;
                                                        }>("/api/users/me/memory-count"));
                                                    const data = await promise;
                                                    memoryCountPromiseRef.current = null;
                                                    if (data && data.limit != null && data.count >= data.limit) {
                                                        setShowMemoryLimitModal(true);
                                                        return;
                                                    }
                                                } catch {
                                                    memoryCountPromiseRef.current = null;
                                                }
                                                router.push(`/courses/${courseId}/start`);
                                                handleMapActivation();
                                            }}
                                            className="w-full h-10 bg-[#99c08e] text-white rounded-lg font-bold text-[16px] shadow-lg hover:bg-[#85ad78] flex items-center justify-center"
                                        >
                                            {t("courseDetail.memoryRecordCta")}
                                        </button>
                                    </TapFeedback>
                                </>
                            ) : activeCourse && activeCourse.courseId !== Number(courseId) ? (
                                <>
                                    <p className="text-xs text-gray-500 dark:text-gray-400 text-center">
                                        {t("courseDetail.alreadyOtherCourse")}
                                    </p>
                                    <TapFeedback className="w-full">
                                        <button
                                            onClick={async () => {
                                                if (!isLoggedIn) {
                                                    setLoginModalPreset("saveRecord");
                                                    setShowLoginModal(true);
                                                    return;
                                                }
                                                try {
                                                    await authenticatedFetch("/api/users/active-course", {
                                                        method: "POST",
                                                        headers: { "Content-Type": "application/json" },
                                                        body: JSON.stringify({ courseId: Number(courseId) }),
                                                    });
                                                    setActiveCourse({
                                                        courseId: Number(courseId),
                                                        courseTitle: courseData?.title ?? "",
                                                        hasMemory: false,
                                                    });
                                                } catch {
                                                    setToast({
                                                        message: t("courseDetail.changeFailed"),
                                                        type: "error",
                                                    });
                                                }
                                            }}
                                            className="w-full h-14 bg-[#99c08e] text-white rounded-lg font-bold text-[16px] shadow-lg hover:bg-[#85ad78] flex items-center justify-center"
                                        >
                                            {t("courseDetail.changeCourse")}
                                        </button>
                                    </TapFeedback>
                                </>
                            ) : (
                                <>
                                    <TapFeedback className="w-full">
                                        <button
                                            onClick={async () => {
                                                if (!isLoggedIn) {
                                                    setLoginModalPreset("saveRecord");
                                                    setShowLoginModal(true);
                                                    return;
                                                }
                                                try {
                                                    await authenticatedFetch("/api/users/active-course", {
                                                        method: "POST",
                                                        headers: { "Content-Type": "application/json" },
                                                        body: JSON.stringify({ courseId: Number(courseId) }),
                                                    });
                                                    setActiveCourse({
                                                        courseId: Number(courseId),
                                                        courseTitle: courseData?.title ?? "",
                                                        hasMemory: false,
                                                    });
                                                    handleMapActivation();
                                                } catch {
                                                    setToast({ message: t("courseDetail.startFailed"), type: "error" });
                                                }
                                            }}
                                            className="w-full h-14 bg-[#99c08e] text-white rounded-lg font-bold text-[16px] shadow-lg hover:bg-[#85ad78] flex items-center justify-center"
                                        >
                                            {t("courseDetail.startCourse")}
                                        </button>
                                    </TapFeedback>
                                </>
                            )}
                        </div>
                    </div>
                </div>
            ) : (
                // 🔒 잠긴 경우: BlurComponent (흐릿한 이미지와 요약 정보만 표시)
                <div className="min-h-screen bg-[#F8F9FA] dark:bg-[#0f1710] font-sans text-gray-900 dark:text-white relative">
                    <header
                        className={`relative w-full max-w-[900px] mx-auto overflow-hidden ${inApp ? "h-[400px]" : "h-[450px]"}`}
                    >
                        <div className="relative w-full h-full">
                            {heroImageUrl && (
                                <Image
                                    src={heroImageUrl}
                                    alt={translatedTitle || courseData.title}
                                    fill
                                    className="object-cover blur-md grayscale"
                                    priority
                                    loading="eager"
                                    quality={60}
                                    sizes="(max-width: 768px) 100vw, 33vw"
                                />
                            )}
                            {/* 🔥 락 화면 그라데이션도 진하게 */}
                            <div className="absolute inset-0 bg-linear-to-t from-black/80 via-black/40 to-black/20" />
                            {/* 🔥 뒤로 가기 버튼: 배경 없이 강한 그림자 */}
                            <TapFeedback>
                                <button
                                    onClick={() => router.back()}
                                    className="absolute top-4 left-4 md:top-6 md:left-6 z-50 p-2 text-white drop-shadow-[0_2px_4px_rgba(0,0,0,0.5)] hover:opacity-80 transition-all"
                                    aria-label={t("courseDetail.back")}
                                >
                                    <svg
                                        xmlns="http://www.w3.org/2000/svg"
                                        fill="none"
                                        viewBox="0 0 24 24"
                                        strokeWidth={2.5}
                                        stroke="currentColor"
                                        className="w-7 h-7"
                                    >
                                        <path
                                            strokeLinecap="round"
                                            strokeLinejoin="round"
                                            d="M15.75 19.5L8.25 12l7.5-7.5"
                                        />
                                    </svg>
                                </button>
                            </TapFeedback>
                            <div className="absolute inset-0 flex items-center justify-center">
                                <div className="text-center text-white px-6">
                                    <div className="mb-4">
                                        <svg
                                            className="w-16 h-16 mx-auto text-white/80"
                                            fill="none"
                                            stroke="currentColor"
                                            viewBox="0 0 24 24"
                                        >
                                            <path
                                                strokeLinecap="round"
                                                strokeLinejoin="round"
                                                strokeWidth={2}
                                                d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z"
                                            />
                                        </svg>
                                    </div>
                                    {/* 🔥 제목 구조: title이 메인, sub_title이 부제목 (locale별 번역) */}
                                    <h1 className="text-2xl md:text-3xl font-extrabold mb-2">
                                        {translatedTitle || courseData.title}
                                    </h1>
                                    {courseData.sub_title && (
                                        <p className="text-sm text-white/80 mb-3 leading-relaxed">
                                            {translatedSubTitle || courseData.sub_title}
                                        </p>
                                    )}
                                    {/* 잠금 시 장소 이름 대신 카테고리·개수만 (서버가 장소 데이터를 안 보냄) */}
                                    {courseData.lockedPlaceSummary && (
                                        <p className="text-sm font-medium text-white/90 mb-3">
                                            {courseData.lockedPlaceSummary}
                                        </p>
                                    )}
                                    {/* 🟢 [iOS/Android]: iOS/Android에서는 등급 안내 텍스트 숨김 */}
                                    {platform === "web" && (
                                        <p className="text-white/80 text-sm">
                                            {t("courseDetail.gradeUnlock", {
                                                grade: courseData.grade === "BASIC" ? "BASIC" : "PREMIUM",
                                            })}
                                        </p>
                                    )}
                                </div>
                            </div>
                        </div>
                    </header>
                    {/* 유료 코스 공개 정보(소요시간·예산·수정일)만 — 장소·팁 없음 */}
                    <div className="max-w-[600px] mx-auto px-5 mt-4">
                        <CourseInfoDetails course={courseData} locale={locale} t={t} />
                    </div>
                </div>
            )}

            {/* 🔵 지도 보기: 완성된 코스에서만 표시 (장소 선택 중에는 숨김) */}
            {showMapButtonAndModal && (
                <>
                    <div
                        className={`right-6 z-50 ${containInPhone && !inApp ? "absolute" : "fixed"} ${inApp ? "bottom-44" : "bottom-28"}`}
                    >
                        <TapFeedback>
                            <button
                                onClick={() => {
                                    setModalSelectedPlace(null);
                                    setShowFullMapModal(true);
                                }}
                                aria-label={t("courseDetail.mapView")}
                                className="flex items-center justify-center w-12 h-12 rounded-full bg-[#99c08e] hover:bg-[#85ad78] shadow-lg text-white font-bold text-sm transition-all duration-200 ease-out hover:scale-105 active:scale-95"
                            >
                                <Icons.Map className="w-6 h-6 text-white" />
                            </button>
                        </TapFeedback>
                    </div>

                    {showFullMapModal &&
                        (() => {
                            const posClass = containInPhone && !inApp ? "absolute" : "fixed";
                            const modalContent = (
                                <div
                                    className={`${posClass} inset-0 bg-black/60 dark:bg-black/70 z-6000 flex flex-col justify-end animate-fade-in full-map-modal ${inApp && isAndroid() ? "pb-[env(safe-area-inset-bottom,0px)]" : ""}`}
                                    onClick={fullMapModalClose}
                                >
                                    <div
                                        className="flex flex-col bg-white dark:bg-[#1a241b] rounded-t-2xl border-t border-x border-gray-100 dark:border-gray-800 w-full max-w-md mx-auto h-[75vh] overflow-hidden relative naver-map-container"
                                        style={{
                                            transform: showFullMapModalSlideUp
                                                ? `translateY(${fullMapModalDragY}px)`
                                                : "translateY(100%)",
                                            transition: fullMapModalDragY === 0 ? "transform 0.3s ease-out" : "none",
                                        }}
                                        onClick={(e) => e.stopPropagation()}
                                    >
                                        {/* 드래그 핸들바: 위에서 잡고 내리면 닫기 */}
                                        <div
                                            role="button"
                                            tabIndex={0}
                                            aria-label={t("courseDetail.mapSheetClose")}
                                            onPointerDown={handleFullMapModalPointerDown}
                                            className="flex items-center justify-center shrink-0 pt-3 pb-2 touch-none cursor-grab active:cursor-grabbing"
                                        >
                                            <span className="w-12 h-2 rounded-full bg-gray-300 dark:bg-gray-600" />
                                        </div>
                                        {/* 🟢 상단 1 → 2 → 3 순번: 클릭 시 해당 핀 정보 표시 */}
                                        {(() => {
                                            const pathPlacesForBar =
                                                courseData?.isSelectionType && (!mySelection || showSelectionUI)
                                                    ? effectivePathPlaces
                                                    : mapPlaces;
                                            const stepCount = pathPlacesForBar.length;
                                            if (stepCount === 0) return null;
                                            return (
                                                <div className="flex items-center justify-center gap-1.5 shrink-0 py-2 border-b border-gray-100 dark:border-gray-800">
                                                    {Array.from({ length: stepCount }, (_, i) => {
                                                        const place = pathPlacesForBar[i];
                                                        const isSelected = modalSelectedPlace?.id === place?.id;
                                                        const stepLabel =
                                                            selectionMapPlaces.find((sp) => sp.id === place?.id)?.markerLabel ?? String(i + 1);
                                                        return (
                                                            <React.Fragment key={i}>
                                                                {i > 0 && (
                                                                    <span className="text-gray-400 dark:text-gray-500 font-bold">
                                                                        →
                                                                    </span>
                                                                )}
                                                                <button
                                                                    type="button"
                                                                    onClick={() =>
                                                                        place && setModalSelectedPlace(place)
                                                                    }
                                                                    className={`flex items-center justify-center w-8 h-8 rounded-full font-bold text-sm transition-all ${
                                                                        isSelected
                                                                            ? "bg-[#5347AA] text-white ring-2 ring-[#5347AA] ring-offset-2"
                                                                            : "bg-[#047857] text-white hover:opacity-90"
                                                                    }`}
                                                                >
                                                                    {stepLabel}
                                                                </button>
                                                            </React.Fragment>
                                                        );
                                                    })}
                                                </div>
                                            );
                                        })()}
                                        {/* 🟢 [Fix]: 지도 보기 모달에서도 지도가 제대로 표시되도록 키 추가 */}
                                        <div className="flex-1 min-h-0 relative">
                                            <NaverMap
                                                key={`full-map-modal-${!mySelection || showSelectionUI ? "select" : "path"}-${modalSelectedPlace?.id ?? "none"}`}
                                                places={(() => {
                                                    const allPlaces =
                                                        courseData?.isSelectionType && (!mySelection || showSelectionUI)
                                                            ? selectionMapPlaces
                                                            : mapPlaces;
                                                    const fullPath =
                                                        courseData?.isSelectionType && (!mySelection || showSelectionUI)
                                                            ? effectivePathPlaces
                                                            : mapPlaces;
                                                    if (!modalSelectedPlace || fullPath.length === 0) return allPlaces;
                                                    const idx = fullPath.findIndex(
                                                        (p) => p.id === modalSelectedPlace.id,
                                                    );
                                                    const orderIdx =
                                                        idx >= 0
                                                            ? idx
                                                            : ((modalSelectedPlace as { orderIndex?: number })
                                                                  .orderIndex ?? 0);
                                                    if (orderIdx <= 0) return allPlaces;
                                                    const minOrd = orderIdx - 1;
                                                    const maxOrd = orderIdx;
                                                    return allPlaces.filter((p) => {
                                                        const ord =
                                                            p.orderIndex ??
                                                            (p as { order_index?: number }).order_index ??
                                                            0;
                                                        return ord >= minOrd && ord <= maxOrd;
                                                    });
                                                })()}
                                                pathPlaces={(() => {
                                                    const fullPath =
                                                        courseData?.isSelectionType && (!mySelection || showSelectionUI)
                                                            ? effectivePathPlaces
                                                            : mapPlaces;
                                                    if (!modalSelectedPlace) {
                                                        return fullPath.length > 0 ? fullPath : undefined;
                                                    }
                                                    const idx = fullPath.findIndex(
                                                        (p) => p.id === modalSelectedPlace.id,
                                                    );
                                                    const orderIdx =
                                                        idx >= 0
                                                            ? idx
                                                            : ((modalSelectedPlace as { orderIndex?: number })
                                                                  .orderIndex ?? 0);
                                                    if (orderIdx <= 0)
                                                        return fullPath.length > 0 ? fullPath : undefined;
                                                    if (fullPath.length < 2) return undefined;
                                                    return [fullPath[orderIdx - 1], fullPath[orderIdx]];
                                                })()}
                                                dottedPathSegments={
                                                    courseData?.isSelectionType && (!mySelection || showSelectionUI)
                                                        ? selectionDottedSegments
                                                        : undefined
                                                }
                                                userLocation={null}
                                                selectedPlace={modalSelectedPlace}
                                                onPlaceClick={handleMapPlaceClick}
                                                onMapClick={() => setModalSelectedPlace(null)}
                                                drawPath={
                                                    (courseData?.isSelectionType &&
                                                        (!mySelection || showSelectionUI) &&
                                                        selectionPathPlaces.length > 0) ||
                                                    ((mySelection || !courseData?.isSelectionType) &&
                                                        displayCoursePlaces.length > 0)
                                                }
                                                pathStraightOnly={false}
                                                numberedMarkers={true}
                                                className="w-full h-full"
                                                style={{ minHeight: "400px" }}
                                                showControls={false}
                                            />
                                        </div>
                                        {modalSelectedPlace ? (
                                            <div className="absolute bottom-0 w-full bg-white dark:bg-[#1a241b] p-5 border-t-4 border-[#99c08e] rounded-t-lg shadow-2xl z-20">
                                                <div className="flex gap-4 items-center mb-3">
                                                    <div className="w-16 h-16 bg-gray-100 dark:bg-gray-800 rounded-lg overflow-hidden relative shrink-0">
                                                        {modalSelectedPlace.imageUrl && (
                                                            <Image
                                                                src={modalSelectedPlace.imageUrl}
                                                                alt={pickPlaceName(modalSelectedPlace, locale)}
                                                                fill
                                                                className="object-cover"
                                                                sizes="(max-width: 768px) 100vw, 33vw"
                                                                // 🟢 모달이 열릴 때만 렌더링되므로 priority 적용 (즉시 로드)
                                                                priority
                                                                loading="eager"
                                                            />
                                                        )}
                                                    </div>
                                                    <div className="flex-1 min-w-0">
                                                        <h4 className="font-bold text-gray-900 dark:text-white">
                                                            {pickPlaceName(modalSelectedPlace, locale)}
                                                        </h4>
                                                        {/* 🟢 2→3 도보 20분: 크고 진하게, 거리 위로, 주소 아래로 */}
                                                        {(() => {
                                                            const pathPlaces =
                                                                courseData?.isSelectionType &&
                                                                (!mySelection || showSelectionUI)
                                                                    ? effectivePathPlaces
                                                                    : mapPlaces;
                                                            const idxById = pathPlaces.findIndex(
                                                                (p) => p.id === modalSelectedPlace.id,
                                                            );
                                                            const orderIdx =
                                                                idxById >= 0
                                                                    ? idxById
                                                                    : ((modalSelectedPlace as { orderIndex?: number })
                                                                          .orderIndex ?? 0);
                                                            const prevPlace =
                                                                orderIdx > 0 &&
                                                                pathPlaces[orderIdx - 1]?.latitude != null &&
                                                                pathPlaces[orderIdx - 1]?.longitude != null
                                                                    ? pathPlaces[orderIdx - 1]
                                                                    : null;
                                                            const walkingMin =
                                                                prevPlace &&
                                                                modalSelectedPlace.latitude != null &&
                                                                modalSelectedPlace.longitude != null
                                                                    ? getWalkingMinutes(
                                                                          prevPlace.latitude,
                                                                          prevPlace.longitude,
                                                                          modalSelectedPlace.latitude,
                                                                          modalSelectedPlace.longitude,
                                                                      )
                                                                    : null;
                                                            const getPlaceLabel = (p: typeof modalSelectedPlace) => {
                                                                const ord =
                                                                    p.orderIndex ??
                                                                    (p as { order_index?: number }).order_index ??
                                                                    0;
                                                                const base = ord + 1;
                                                                return (p as { markerVariant?: string })
                                                                    .markerVariant === "candidate"
                                                                    ? `${base}B`
                                                                    : String(base);
                                                            };
                                                            return walkingMin != null ? (
                                                                <div className="mt-2 inline-block rounded-lg bg-gray-100 dark:bg-gray-800/80 px-2.5 py-1">
                                                                    <p className="text-sm font-medium text-gray-600 dark:text-gray-400">
                                                                        ⏱️
                                                                        {" "}
                                                                        {prevPlace
                                                                            ? t(
                                                                                  "courseDetail.walkingMinutesWithRoute",
                                                                                  {
                                                                                      prev: getPlaceLabel(prevPlace),
                                                                                      curr: getPlaceLabel(
                                                                                          modalSelectedPlace,
                                                                                      ),
                                                                                      minutes: walkingMin,
                                                                                  },
                                                                              )
                                                                            : t("courseDetail.walkingMinutes", {
                                                                                  minutes: walkingMin,
                                                                              })}
                                                                    </p>
                                                                </div>
                                                            ) : null;
                                                        })()}
                                                        <p className="text-sm text-gray-500 dark:text-gray-400 truncate mt-1">
                                                            {modalSelectedPlace.address}
                                                        </p>
                                                    </div>
                                                    <button
                                                        onClick={() => setModalSelectedPlace(null)}
                                                        className="text-gray-400 dark:text-gray-500 hover:text-gray-600 dark:hover:text-gray-300 transition-colors"
                                                    >
                                                        <Icons.Close className="w-5 h-5" />
                                                    </button>
                                                </div>
                                                <div className="flex flex-col gap-2">
                                                    {/* 🟢 길찾기: 웹=네이버 지도 웹(현재위치→장소), 앱=하단 시트→네이버 지도 앱 */}
                                                    <button
                                                        type="button"
                                                        onClick={() => {
                                                            const dlat = modalSelectedPlace.latitude ?? 0;
                                                            const dlng = modalSelectedPlace.longitude ?? 0;
                                                            const destination =
                                                                pickPlaceName(modalSelectedPlace, locale) ||
                                                                (modalSelectedPlace as { address?: string }).address ||
                                                                t("courseDetail.destinationFallback");
                                                            if (Number.isNaN(dlat) || Number.isNaN(dlng)) {
                                                                showToast(t("courseDetail.noLocationInfo"), "error");
                                                                return;
                                                            }
                                                            const appname = encodeURIComponent(
                                                                typeof window !== "undefined"
                                                                    ? window.location.origin
                                                                    : "donacourse.com",
                                                            );
                                                            const searchOnlyUrl = `https://map.naver.com/p/search/${encodeURIComponent(destination)}`;
                                                            const openWebDirections = () => {
                                                                if (!navigator.geolocation) {
                                                                    window.open(
                                                                        searchOnlyUrl,
                                                                        "_blank",
                                                                        "noopener,noreferrer",
                                                                    );
                                                                    return;
                                                                }
                                                                navigator.geolocation.getCurrentPosition(
                                                                    (pos) => {
                                                                        const slng = pos.coords.longitude;
                                                                        const slat = pos.coords.latitude;
                                                                        const directionsUrl = `https://map.naver.com/index.nhn?slng=${slng}&slat=${slat}&stext=${encodeURIComponent(t("courseDetail.currentLocationLabel"))}&elng=${dlng}&elat=${dlat}&etext=${encodeURIComponent(destination)}&menu=route`;
                                                                        window.open(
                                                                            directionsUrl,
                                                                            "_blank",
                                                                            "noopener,noreferrer",
                                                                        );
                                                                    },
                                                                    () =>
                                                                        window.open(
                                                                            searchOnlyUrl,
                                                                            "_blank",
                                                                            "noopener,noreferrer",
                                                                        ),
                                                                    {
                                                                        enableHighAccuracy: false,
                                                                        timeout: 8000,
                                                                        maximumAge: 60000,
                                                                    },
                                                                );
                                                            };
                                                            if (inApp) {
                                                                const nmapUrl = `nmap://route/public?dlat=${dlat}&dlng=${dlng}&dname=${encodeURIComponent(destination)}&appname=${appname}`;
                                                                setWebSheetType("directions");
                                                                setWebSheetUrl(nmapUrl);
                                                                setWebSheetPlaceName(destination);
                                                                setShowWebSheet(true);
                                                            } else {
                                                                openWebDirections();
                                                            }
                                                        }}
                                                        className="w-full py-2.5 rounded-lg bg-gray-400 text-white font-bold text-xs hover:bg-gray-500 active:scale-95 transition-all flex items-center justify-center gap-1.5"
                                                    >
                                                        <Icons.Map className="w-4 h-4" />
                                                        {t("courseDetail.navigation")}
                                                    </button>
                                                    <div className="flex gap-2">
                                                        {(modalSelectedPlace as { segmentKey?: string })?.segmentKey ? (
                                                            <button
                                                                onClick={() => {
                                                                    const seg = (
                                                                        modalSelectedPlace as { segmentKey?: string }
                                                                    ).segmentKey!;
                                                                    setSelectedBySegment((prev) => ({
                                                                        ...prev,
                                                                        [seg]: modalSelectedPlace.id,
                                                                    }));
                                                                    setModalSelectedPlace(null);
                                                                }}
                                                                className="flex-1 py-2.5 rounded-lg bg-[#99c08e] text-white font-bold text-xs hover:bg-[#85ad78] active:scale-95 transition-all"
                                                            >
                                                                {t("courseDetail.selectPlace")}
                                                            </button>
                                                        ) : null}
                                                        <button
                                                            onClick={() => {
                                                                const cp = sortedCoursePlaces.find(
                                                                    (c) => c.place.id === modalSelectedPlace.id,
                                                                );
                                                                if (cp) {
                                                                    setSelectedPlace(cp.place);
                                                                    setShowPlaceModal(true);
                                                                }
                                                            }}
                                                            className="flex-1 py-2.5 rounded-lg bg-gray-900 dark:bg-gray-600 dark:hover:bg-gray-500 text-white font-bold text-xs hover:bg-gray-800 active:scale-95 transition-all"
                                                        >
                                                            {t("courseDetail.viewDetail")}
                                                        </button>
                                                        {(() => {
                                                            const fullPlace = sortedCoursePlaces.find(
                                                                (c) => c.place.id === modalSelectedPlace.id,
                                                            )?.place;
                                                            const isClosedToday =
                                                                fullPlace &&
                                                                (placeStatusMap.get(Number(fullPlace.id)) ??
                                                                    PLACE_STATUS_NO_INFO) === PLACE_STATUS_CLOSED;
                                                            return !courseData?.isSelectionType &&
                                                                fullPlace?.reservationUrl ? (
                                                                <button
                                                                    type="button"
                                                                    onClick={() => {
                                                                        const url = fullPlace.reservationUrl!;
                                                                        const isNaver =
                                                                            /naver\.com|map\.naver|place\.naver/i.test(
                                                                                url,
                                                                            );
                                                                        if (!inApp && isNaver) {
                                                                            window.open(
                                                                                url,
                                                                                "_blank",
                                                                                "noopener,noreferrer",
                                                                            );
                                                                        } else {
                                                                            setWebSheetType("reservation");
                                                                            setWebSheetUrl(url);
                                                                            setShowWebSheet(true);
                                                                        }
                                                                    }}
                                                                    className="flex-1 py-2.5 rounded-lg bg-gray-400 text-white font-bold text-xs hover:bg-gray-500 active:scale-95 transition-all flex items-center justify-center gap-1"
                                                                >
                                                                    <Icons.ExternalLink className="w-3.5 h-3.5" />
                                                                    {isClosedToday
                                                                        ? t("courses.reserveOtherDay")
                                                                        : t("courses.reserve")}
                                                                </button>
                                                            ) : null;
                                                        })()}
                                                    </div>
                                                </div>
                                            </div>
                                        ) : null}
                                    </div>
                                </div>
                            );
                            const portalTarget =
                                containInPhone && !inApp && modalContainerRef?.current
                                    ? modalContainerRef.current
                                    : document.body;
                            return createPortal(modalContent, portalTarget);
                        })()}
                </>
            )}

            {/* 공유 모달 - 하단 시트 + 다크모드 - 웹 폰 목업에서는 폰 안으로 */}
            {showShareModal &&
                (() => {
                    const posClass = containInPhone && !inApp ? "absolute" : "fixed";
                    const modalContent = (
                        <div
                            className={`${posClass} inset-0 bg-black/60 dark:bg-black/70 z-9999 flex flex-col justify-end animate-fade-in`}
                            onClick={() => {
                                setShareModalSlideUp(false);
                                setTimeout(() => setShowShareModal(false), 300);
                            }}
                        >
                            <div
                                className={`bg-white dark:bg-[#1a241b] rounded-t-2xl border-t border-x border-gray-100 dark:border-gray-800 w-full max-w-sm mx-auto p-6 shadow-2xl transition-transform duration-300 ease-out ${iosIgnoreSafeAreaBottom ? "pb-6" : "pb-[calc(1.5rem+env(safe-area-inset-bottom))]"}`}
                                style={{
                                    transform: shareModalSlideUp ? "translateY(0)" : "translateY(100%)",
                                }}
                                onClick={(e) => e.stopPropagation()}
                            >
                                <div className="flex items-center justify-between mb-6">
                                    <h3 className="text-xl font-bold text-gray-900 dark:text-white">
                                        {t("courseDetail.shareModalTitle")}
                                    </h3>
                                    <button
                                        onClick={() => {
                                            setShareModalSlideUp(false);
                                            setTimeout(() => setShowShareModal(false), 300);
                                        }}
                                        className="text-gray-400 dark:text-gray-500 hover:text-gray-600 dark:hover:text-gray-300 transition-colors"
                                    >
                                        <Icons.Close className="w-6 h-6" />
                                    </button>
                                </div>
                                <div className="flex flex-col gap-3">
                                    <button
                                        onClick={handleKakaoShare}
                                        className="flex items-center gap-4 p-4 bg-[#FEE500] rounded-xl hover:bg-[#FDD835] transition-colors active:scale-95"
                                    >
                                        <Icons.Kakao />
                                        <span className="font-bold text-gray-900">{t("courseDetail.shareKakao")}</span>
                                    </button>
                                    <button
                                        onClick={handleCopyLink}
                                        className="flex items-center gap-4 p-4 bg-gray-100 dark:bg-gray-800 rounded-xl hover:bg-gray-200 dark:hover:bg-gray-700 transition-colors active:scale-95"
                                    >
                                        <Icons.Link />
                                        <span className="font-bold text-gray-900 dark:text-white">
                                            {t("courseDetail.copyLink")}
                                        </span>
                                    </button>
                                </div>
                            </div>
                        </div>
                    );
                    const portalTarget =
                        containInPhone && !inApp && modalContainerRef?.current
                            ? modalContainerRef.current
                            : document.body;
                    return createPortal(modalContent, portalTarget);
                })()}

            <ReviewModal
                isOpen={showReviewModal}
                onClose={() => setShowReviewModal(false)}
                courseId={parseInt(courseId)}
                courseName={translatedTitle || courseData.title}
                onLoginRequired={
                    isLoggedIn === false
                        ? () => {
                              setShowReviewModal(false); // 쓰던 내용은 창을 다시 열면 그대로 있음
                              setLoginModalPreset("courseDetail");
                              setShowLoginModal(true);
                          }
                        : undefined
                }
            />
            {/* 🟢 [IN-APP PURCHASE]: 모바일 앱에서만 표시 (TicketPlans 컴포넌트 내부에서도 체크) */}
            {showSubscriptionModal && (
                <TicketPlans
                    courseId={parseInt(courseId)}
                    courseGrade={(courseData.grade || "FREE").toUpperCase() === "PREMIUM" ? "PREMIUM" : "BASIC"}
                    context={subscriptionModalContext}
                    onClose={() => {
                        // 🔒 잠금된 코스에서 모달을 닫으면 즉시 홈으로 이동 (딜레이 없이)
                        if (courseData.isLocked) {
                            router.replace("/");
                            return; // 모달 상태 변경 없이 바로 이탈
                        }
                        setShowSubscriptionModal(false);
                    }}
                />
            )}
            {showLoginModal && (
                <LoginModal
                    onClose={() => {
                        // 🔒 잠금된 코스에서 모달을 닫으면 즉시 홈으로 이동 (딜레이 없이)
                        if (courseData.isLocked) {
                            router.replace("/");
                            return; // 모달 상태 변경 없이 바로 이탈
                        }
                        setShowLoginModal(false);
                    }}
                    // 🔒 잠긴 코스의 경우 next prop을 전달하지 않음 (자동 리다이렉트 방지)
                    next={courseData.isLocked ? undefined : `/courses/${courseId}`}
                    preset={loginModalPreset}
                />
            )}
            {/* 🟢 찜 추가/취소 하단 시트: 클릭 즉시 아래에서 올라옴, 1초 뒤 자동 사라짐 */}
            {showFavoriteAddedModal && (
                <>
                    <div
                        className="fixed inset-0 z-5000 bg-black/40 backdrop-blur-sm"
                        style={{ pointerEvents: "none" }}
                        aria-hidden
                    />
                    <div
                        key={favoriteSheetKey}
                        className={`fixed left-0 right-0 z-5001 flex justify-center px-4 pointer-events-auto ${iosIgnoreSafeAreaBottom ? "bottom-0 pb-4" : "bottom-3 pb-[calc(1rem+env(safe-area-inset-bottom))]"} ${favoriteIsClosing ? "animate-fav-sheet-out" : "animate-fav-sheet-in"}`}
                        onAnimationEnd={() => {
                            if (favoriteIsClosing) {
                                setShowFavoriteAddedModal(false);
                                setFavoriteIsClosing(false);
                                favoriteAfterCloseRef.current?.();
                                favoriteAfterCloseRef.current = null;
                            }
                        }}
                    >
                        <div
                            className="bg-white dark:bg-[#1a241b] rounded-t-2xl rounded-b-2xl px-6 py-4 shadow-2xl border border-gray-100 dark:border-gray-700 w-full max-w-sm flex items-center gap-3 cursor-pointer"
                            onClick={() =>
                                closeFavoriteSheet(
                                    favoriteSheetType === "added" ? () => router.push("/mypage") : undefined,
                                )
                            }
                        >
                            <span className="w-6 h-6 shrink-0 text-red-500 dark:text-red-400 [&_svg]:size-full">
                                {favoriteSheetType === "added" ? (
                                    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor">
                                        <path d="M12.001 4.52853C14.35 2.42 17.98 2.49 20.2426 4.75736C22.5053 7.02472 22.583 10.637 20.4786 12.993L11.9999 21.485L3.52138 12.993C1.41705 10.637 1.49571 7.01901 3.75736 4.75736C6.02157 2.49315 9.64519 2.41687 12.001 4.52853Z"></path>
                                    </svg>
                                ) : (
                                    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor">
                                        <path d="M12.001 4.52853C14.35 2.42 17.98 2.49 20.2426 4.75736C22.5053 7.02472 22.583 10.637 20.4786 12.993L11.9999 21.485L3.52138 12.993C1.41705 10.637 1.49571 7.01901 3.75736 4.75736C6.02157 2.49315 9.64519 2.41687 12.001 4.52853ZM18.827 6.1701C17.3279 4.66794 14.9076 4.60701 13.337 6.01687L12.0019 7.21524L10.6661 6.01781C9.09098 4.60597 6.67506 4.66808 5.17157 6.17157C3.68183 7.66131 3.60704 10.0473 4.97993 11.6232L11.9999 18.6543L19.0201 11.6232C20.3935 10.0467 20.319 7.66525 18.827 6.1701Z"></path>
                                    </svg>
                                )}
                            </span>
                            <p className="text-sm font-medium text-gray-900 dark:text-white flex-1">
                                {favoriteSheetType === "added"
                                    ? t("courseDetail.favoriteAdded")
                                    : t("courseDetail.favoriteRemoved")}
                            </p>
                        </div>
                    </div>
                </>
            )}
            {/* 🟢 나만의 추억 한도 초과 하단 시트 (아래에서 위로 올라옴) - 웹 폰 목업에서는 폰 안으로 */}
            {showMemoryLimitModal &&
                (() => {
                    const posClass = containInPhone && !inApp ? "absolute" : "fixed";
                    const modalContent = (
                        <>
                            <div
                                className={`${posClass} inset-0 z-5000 bg-black/60 backdrop-blur-sm animate-fade-in`}
                                style={containInPhone && !inApp ? { width: "100%", height: "100%" } : undefined}
                                onClick={() => setShowMemoryLimitModal(false)}
                                aria-hidden
                            />
                            <div
                                className={`${posClass} left-0 right-0 z-5001 w-full ${iosIgnoreSafeAreaBottom ? "bottom-0" : "bottom-3"}`}
                            >
                                <div
                                    className="bg-white dark:bg-[#1a241b] rounded-t-2xl border-t border-gray-100 dark:border-gray-800 w-full shadow-2xl transition-transform duration-300 ease-out"
                                    style={{
                                        transform: memoryLimitModalSlideUp ? "translateY(0)" : "translateY(100%)",
                                    }}
                                    onClick={(e) => e.stopPropagation()}
                                >
                                    <div
                                        className={`p-6 pt-8 text-center ${iosIgnoreSafeAreaBottom ? "pb-6" : "pb-[calc(1rem+env(safe-area-inset-bottom))]"}`}
                                    >
                                        <div className="mb-4 flex justify-center">
                                            <svg
                                                xmlns="http://www.w3.org/2000/svg"
                                                viewBox="0 0 24 24"
                                                fill="currentColor"
                                                className="w-12 h-12 text-gray-600 dark:text-gray-300"
                                            >
                                                <path d="M19 10H20C20.5523 10 21 10.4477 21 11V21C21 21.5523 20.5523 22 20 22H4C3.44772 22 3 21.5523 3 21V11C3 10.4477 3.44772 10 4 10H5V9C5 5.13401 8.13401 2 12 2C15.866 2 19 5.13401 19 9V10ZM5 12V20H19V12H5ZM11 14H13V18H11V14ZM17 10V9C17 6.23858 14.7614 4 12 4C9.23858 4 7 6.23858 7 9V10H17Z" />
                                            </svg>
                                        </div>
                                        <h2 className="text-xl font-bold text-gray-900 dark:text-white mb-3">
                                            {t("courseDetail.memoryLimitReached")}
                                        </h2>
                                        <p className="text-sm text-gray-600 dark:text-gray-400 leading-relaxed mb-6">
                                            {t("courseDetail.upgradeToSaveMore")}
                                        </p>
                                        <div className="flex flex-col gap-3">
                                            <button
                                                onClick={() => {
                                                    setShowMemoryLimitModal(false);
                                                    setShowSubscriptionModal(true);
                                                }}
                                                className="w-full py-4 text-white rounded-xl font-bold shadow-lg hover:opacity-90 transition-all"
                                                style={{ backgroundColor: "#99c08e" }}
                                            >
                                                {t("courseDetail.subscriptionUpgrade")}
                                            </button>
                                            <button
                                                onClick={() => setShowMemoryLimitModal(false)}
                                                className="w-full py-3 text-gray-600 dark:text-gray-400 font-medium rounded-xl hover:bg-gray-100 dark:hover:bg-gray-800 transition-colors"
                                            >
                                                {t("common.close")}
                                            </button>
                                        </div>
                                    </div>
                                </div>
                            </div>
                        </>
                    );
                    const portalTarget =
                        containInPhone && !inApp && modalContainerRef?.current
                            ? modalContainerRef.current
                            : document.body;
                    return createPortal(modalContent, portalTarget);
                })()}
            {showPlaceModal &&
                selectedPlace &&
                (() => {
                    const posClass = containInPhone && !inApp ? "absolute" : "fixed";
                    const modalContent = (
                        <div
                            className={`${posClass} inset-0 bg-black/60 z-9999 flex flex-col justify-end animate-fade-in`}
                            onClick={() => {
                                setPlaceModalSlideUp(false);
                                setTimeout(() => setShowPlaceModal(false), 300);
                            }}
                        >
                            <div
                                className={`${posClass} left-0 right-0 top-14 bottom-0 flex flex-col pointer-events-none`}
                            >
                                <div
                                    className={`pointer-events-auto bg-white dark:bg-[#1a241b] rounded-t-2xl w-full max-w-md h-full overflow-hidden flex flex-col shadow-2xl mx-auto ${iosIgnoreSafeAreaBottom ? "pb-0" : "pb-[env(safe-area-inset-bottom)]"}`}
                                    style={{
                                        transform: placeModalSlideUp
                                            ? `translateY(${placeModalDragY}px)`
                                            : "translateY(100%)",
                                        transition: placeModalDragY === 0 ? "transform 0.3s ease-out" : "none",
                                    }}
                                    onClick={(e) => e.stopPropagation()}
                                >
                                    <div className="relative h-72 shrink-0 bg-gray-100 dark:bg-gray-800">
                                        {selectedPlace.imageUrl && (
                                            <Image
                                                src={selectedPlace.imageUrl}
                                                alt={pickPlaceName(selectedPlace, locale)}
                                                fill
                                                className="object-cover pointer-events-none"
                                                priority
                                                quality={60}
                                                sizes="(max-width: 768px) 95vw, 448px"
                                                placeholder="blur"
                                                blurDataURL="data:image/svg+xml;base64,PHN2ZyB3aWR0aD0iNDQ4IiBoZWlnaHQ9IjE5MiIgeG1sbnM9Imh0dHA6Ly93d3cudzMub3JnLzIwMDAvc3ZnIj48cmVjdCB3aWR0aD0iNDQ4IiBoZWlnaHQ9IjE5MiIgZmlsbD0iI2VlZSIvPjwvc3ZnPg=="
                                            />
                                        )}
                                        {/* 이미지 위 장소 이름 오버레이 */}
                                        <div className="absolute inset-x-0 bottom-0 bg-linear-to-t from-black/80 to-transparent pt-12 pb-4 px-4 z-1">
                                            <h3 className="text-lg font-bold text-white drop-shadow-md">
                                                {pickPlaceName(selectedPlace, locale)}
                                            </h3>
                                        </div>
                                        {/* 이미지 전체 영역: 잡고 내리면 모달 닫힘 */}
                                        <div
                                            role="button"
                                            tabIndex={0}
                                            aria-label={t("courseDetail.modalClose")}
                                            onPointerDown={handlePlaceModalPointerDown}
                                            className="absolute inset-0 flex flex-col items-center pt-3 touch-none cursor-grab active:cursor-grabbing z-10"
                                        >
                                            <span className="w-12 h-1.5 rounded-full bg-white/90 shadow-md shrink-0" />
                                        </div>
                                    </div>
                                    <div
                                        ref={placeModalScrollRef}
                                        className="p-5 text-black dark:text-white flex-1 min-h-0 overflow-y-auto scrollbar-hide"
                                    >
                                        <h3 className="text-xl font-bold mb-2 dark:text-white">
                                            {pickPlaceName(selectedPlace, locale)}
                                        </h3>
                                        <div className="mb-3">
                                            <PlaceStatusBadge
                                                place={{
                                                    opening_hours: selectedPlace.opening_hours ?? null,
                                                    closed_days: selectedPlace.closed_days ?? [],
                                                }}
                                                closedDays={selectedPlace.closed_days}
                                                showHours={false}
                                                size="sm"
                                            />
                                        </div>
                                        <p className="text-gray-600 dark:text-gray-300 text-sm mb-4 font-medium truncate">
                                            {pickPlaceAddress(selectedPlace, locale)}
                                        </p>
                                        <p className="text-gray-600 dark:text-gray-300 text-sm leading-relaxed whitespace-pre-wrap mb-6">
                                            {pickPlaceDescription(selectedPlace, locale) ||
                                                t("courseDetail.noDescription")}
                                        </p>
                                        {/* 팁: 통합 표시 (권한 있으면 전체, FREE 유저는 잠금 UI) */}
                                        {(() => {
                                            const coursePlace = sortedCoursePlaces.find(
                                                (cp) => cp.place.id === selectedPlace.id,
                                            );
                                            const tips = localizeParsedTipsForUi(
                                                parseTipsFromDbForLocale(coursePlace ?? {}, locale),
                                                locale,
                                                t as CourseUiTranslate,
                                            );
                                            if (tips.length === 0) return null;
                                            if (userTier === "FREE" && courseData.grade !== "FREE") {
                                                return (
                                                    <div className="mb-4 flex items-center gap-2 p-3 rounded-lg bg-gray-50 dark:bg-gray-800 border border-gray-100 dark:border-gray-700">
                                                        <Icons.Lock className="w-4 h-4 text-gray-400 shrink-0" />
                                                        <span className="flex-1 text-xs text-gray-500 dark:text-gray-400">
                                                            {t("mobile.courseScreen.tipLockedLabel")}
                                                        </span>
                                                        <button
                                                            type="button"
                                                            onClick={() => setShowSubscriptionModal(true)}
                                                            className="text-xs font-semibold text-emerald-600 dark:text-emerald-400 shrink-0"
                                                        >
                                                            {t("mobile.courseScreen.tipLockedBtn")}
                                                        </button>
                                                    </div>
                                                );
                                            }
                                            return (
                                                <div className="mb-4 flex flex-col gap-2">
                                                    <TipSection tips={tips} variant="free" compact={false} />
                                                </div>
                                            );
                                        })()}
                                        <div className="flex flex-col gap-2">
                                            {/* 🟢 예약하기: 하단 시트로 열기 (선택형 코스에서는 숨김) */}
                                            {!courseData?.isSelectionType && selectedPlace.reservationUrl && (
                                                <button
                                                    type="button"
                                                    onClick={() => {
                                                        const url = selectedPlace.reservationUrl!;
                                                        const isNaver = /naver\.com|map\.naver|place\.naver/i.test(url);
                                                        if (!inApp && isNaver) {
                                                            window.open(url, "_blank", "noopener,noreferrer");
                                                        } else {
                                                            setWebSheetType("reservation");
                                                            setWebSheetUrl(url);
                                                            setShowWebSheet(true);
                                                        }
                                                    }}
                                                    className="w-full py-3 rounded-lg bg-emerald-500 text-white font-bold shadow-lg hover:bg-emerald-600 active:scale-95 transition-all flex items-center justify-center gap-2 text-sm"
                                                >
                                                    <Icons.ExternalLink className="w-4 h-4" />
                                                    {(placeStatusMap.get(Number(selectedPlace.id)) ??
                                                        PLACE_STATUS_NO_INFO) === PLACE_STATUS_CLOSED
                                                        ? t("courses.reserveOtherDay")
                                                        : t("courses.reserve")}
                                                </button>
                                            )}
                                            <button
                                                type="button"
                                                className="text-sm text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-300 transition-colors"
                                                onClick={() => {
                                                    setPlaceModalSlideUp(false);
                                                    setTimeout(() => setShowPlaceModal(false), 300);
                                                }}
                                            >
                                                {t("courseDetail.justClose")}
                                            </button>
                                        </div>
                                    </div>
                                </div>
                            </div>
                        </div>
                    );
                    const portalTarget =
                        containInPhone && !inApp && modalContainerRef?.current
                            ? modalContainerRef.current
                            : document.body;
                    return createPortal(modalContent, portalTarget);
                })()}

            {/* 🟢 예약하기 / 네이버 지도 바텀 시트 (헤더 아래~하단 전체, 핸들바만) - 웹 폰 목업에서는 폰 안으로 */}
            {showWebSheet &&
                (webSheetUrl || webSheetType === "directions") &&
                (() => {
                    const posClass = containInPhone && !inApp ? "absolute" : "fixed";
                    const isDirections = webSheetType === "directions";
                    const modalContent = (
                        <>
                            <div
                                className={`${posClass} inset-0 bg-black/60 z-10000 animate-fade-in`}
                                onClick={webSheetClose}
                                aria-hidden
                            />
                            <div className={`${posClass} top-14 left-0 right-0 bottom-0 z-10010 pointer-events-none`}>
                                <div
                                    className="pointer-events-auto h-full bg-white dark:bg-[#1a241b] rounded-t-2xl border-t border-gray-100 dark:border-gray-800 w-full overflow-hidden flex flex-col shadow-2xl transition-transform duration-300 ease-out"
                                    style={{
                                        transform: webSheetSlideUp
                                            ? `translateY(${webSheetDragY}px)`
                                            : "translateY(100%)",
                                        transition: webSheetDragY === 0 ? "transform 0.3s ease-out" : "none",
                                    }}
                                    onClick={(e) => e.stopPropagation()}
                                >
                                    {/* 핸들바 영역 전체 드래그로 닫기 */}
                                    <div
                                        role="button"
                                        tabIndex={0}
                                        aria-label={t("courseDetail.sheetClose")}
                                        onPointerDown={handleWebSheetPointerDown}
                                        className="flex items-center justify-center shrink-0 pt-3 pb-3 touch-none cursor-grab active:cursor-grabbing"
                                    >
                                        <span className="w-12 h-2 rounded-full bg-gray-300 dark:bg-gray-600" />
                                    </div>
                                    {isDirections ? (
                                        <div className="flex-1 flex flex-col items-center justify-center px-6 pb-12">
                                            <p className="text-base font-medium text-gray-800 dark:text-gray-100 mb-1">
                                                {t("courseDetail.naverDirectionsTitle")}
                                            </p>
                                            {webSheetPlaceName && (
                                                <p className="text-sm text-gray-600 dark:text-gray-400 mb-6">
                                                    {webSheetPlaceName}
                                                </p>
                                            )}
                                            <button
                                                type="button"
                                                onClick={() => {
                                                    if (webSheetUrl) window.location.href = webSheetUrl;
                                                }}
                                                className="w-full max-w-[280px] py-3 rounded-xl bg-[#03C75A] text-white font-bold text-base hover:bg-[#02b351] active:scale-95 transition-all flex items-center justify-center gap-2"
                                            >
                                                <Icons.Map className="w-5 h-5" />
                                                {t("courseDetail.openNaverMapApp")}
                                            </button>
                                        </div>
                                    ) : /naver\.com|map\.naver|place\.naver|catchtable\.co\.kr/i.test(webSheetUrl || "") ? (
                                        <div className="flex-1 flex flex-col items-center justify-center px-6 pb-12">
                                            <p className="text-base font-medium text-gray-800 dark:text-gray-100 mb-1">
                                                {t("courseDetail.reservationPageTitle")}
                                            </p>
                                            <p className="text-sm text-gray-600 dark:text-gray-400 mb-6 text-center">
                                                {t("courseDetail.reservationPageHint")}
                                            </p>
                                            <button
                                                type="button"
                                                onClick={() => {
                                                    if (webSheetUrl)
                                                        window.open(webSheetUrl, "_blank", "noopener,noreferrer");
                                                }}
                                                className="w-full max-w-[280px] py-3 rounded-xl bg-[#03C75A] text-white font-bold text-base hover:bg-[#02b351] active:scale-95 transition-all flex items-center justify-center gap-2"
                                            >
                                                <Icons.ExternalLink className="w-5 h-5" />
                                                {t("courseDetail.openReservationPage")}
                                            </button>
                                        </div>
                                    ) : (
                                        <div className="flex-1 min-h-0 relative flex flex-col">
                                            {!webSheetIframeLoaded && (
                                                <div className="absolute inset-0 flex flex-col items-center justify-center bg-gray-50 dark:bg-gray-900/50 z-10">
                                                    <div className="w-10 h-10 border-2 border-emerald-500/30 border-t-emerald-500 rounded-full animate-spin" />
                                                    <p className="mt-3 text-sm text-gray-500 dark:text-gray-400">
                                                        {t("courseDetail.sheetLoading")}
                                                    </p>
                                                </div>
                                            )}
                                            <iframe
                                                src={webSheetUrl}
                                                title={t("courseDetail.reservationMap")}
                                                className={`flex-1 w-full min-h-0 border-0 transition-opacity duration-300 ${webSheetIframeLoaded ? "opacity-100" : "opacity-0"}`}
                                                sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox"
                                                onLoad={() => setWebSheetIframeLoaded(true)}
                                            />
                                        </div>
                                    )}
                                </div>
                            </div>
                        </>
                    );
                    const portalTarget =
                        containInPhone && !inApp && modalContainerRef?.current
                            ? modalContainerRef.current
                            : document.body;
                    return createPortal(modalContent, portalTarget);
                })()}

            {/* 이미지 미리보기 모달 */}
            {previewImage && (
                <div
                    className="fixed inset-0 z-9999 bg-black/90 flex items-center justify-center p-4"
                    onClick={() => {
                        setPreviewImage(null);
                        setPreviewImages([]);
                        setPreviewImageIndex(0);
                    }}
                >
                    <button
                        className="absolute top-4 right-4 text-white bg-black/50 rounded-full p-2 z-10"
                        onClick={() => {
                            setPreviewImage(null);
                            setPreviewImages([]);
                            setPreviewImageIndex(0);
                        }}
                    >
                        <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path
                                strokeLinecap="round"
                                strokeLinejoin="round"
                                strokeWidth={2}
                                d="M6 18L18 6M6 6l12 12"
                            />
                        </svg>
                    </button>
                    {previewImages.length > 1 && (
                        <>
                            <button
                                className="absolute left-4 top-1/2 -translate-y-1/2 text-white bg-black/50 rounded-full p-2 z-10"
                                onClick={(e) => {
                                    e.stopPropagation();
                                    const prevIndex =
                                        previewImageIndex > 0 ? previewImageIndex - 1 : previewImages.length - 1;
                                    setPreviewImageIndex(prevIndex);
                                    setPreviewImage(previewImages[prevIndex]);
                                }}
                            >
                                <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                    <path
                                        strokeLinecap="round"
                                        strokeLinejoin="round"
                                        strokeWidth={2}
                                        d="M15 19l-7-7 7-7"
                                    />
                                </svg>
                            </button>
                            <button
                                className="absolute right-4 top-1/2 -translate-y-1/2 text-white bg-black/50 rounded-full p-2 z-10"
                                onClick={(e) => {
                                    e.stopPropagation();
                                    const nextIndex =
                                        previewImageIndex < previewImages.length - 1 ? previewImageIndex + 1 : 0;
                                    setPreviewImageIndex(nextIndex);
                                    setPreviewImage(previewImages[nextIndex]);
                                }}
                            >
                                <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                    <path
                                        strokeLinecap="round"
                                        strokeLinejoin="round"
                                        strokeWidth={2}
                                        d="M9 5l7 7-7 7"
                                    />
                                </svg>
                            </button>
                            <div className="absolute bottom-4 left-1/2 -translate-x-1/2 text-white text-sm bg-black/50 px-3 py-1 rounded-full z-10">
                                {previewImageIndex + 1} / {previewImages.length}
                            </div>
                        </>
                    )}
                    <div
                        className="relative w-full h-full flex items-center justify-center"
                        onClick={(e) => e.stopPropagation()}
                    >
                        <img
                            src={previewImage}
                            alt={t("courseDetail.reviewImageAlt")}
                            className="max-w-full max-h-full object-contain"
                        />
                    </div>
                </div>
            )}
        </>
    );
}

/** 보유 꿀팁 칩: 카테고리 아이콘 + 이름만, 내용은 장소 모달에서 */
function TipChips({ coursePlace, locale, t, max = 3, oneLine = false }: { coursePlace: any; locale: any; t: any; max?: number; oneLine?: boolean }) {
    const categories = [...new Set(parseTipsFromDbForLocale(coursePlace, locale).map((tip) => tip.category))];
    if (categories.length === 0) return null;
    return (
        <div className="mt-2 flex flex-col gap-1.5">
            <span className="text-[11px] font-bold text-gray-600 dark:text-gray-400">✨ {t("courseDetail.freeTips")}</span>
            {/* oneLine: 칩을 inline으로 흘려 넘치는 칩은 truncate의 '…'로 대체 */}
            <div className={oneLine ? "truncate" : "flex flex-wrap gap-1.5"}>
                {(oneLine ? categories : categories.slice(0, max)).map((cat) => (
                    <span
                        key={cat}
                        className={`${oneLine ? "mr-1.5 align-middle " : ""}inline-flex items-center gap-1 py-0.5 px-2 rounded-md text-[11px] font-medium bg-[#F3F4F6] dark:bg-gray-700 text-emerald-700 dark:text-emerald-400 border border-emerald-100 dark:border-emerald-800/40`}
                    >
                        <TipCategoryIcon
                            category={cat}
                            className="[&_svg]:w-3.5 [&_svg]:h-3.5 text-emerald-600 dark:text-emerald-400"
                        />
                        {getTipCategoryLabel(cat, t)}
                    </span>
                ))}
                {!oneLine && categories.length > max && (
                    <span className="inline-flex items-center py-0.5 px-2 rounded-md text-[11px] font-medium text-gray-500 dark:text-gray-400">
                        ...
                    </span>
                )}
            </div>
        </div>
    );
}
