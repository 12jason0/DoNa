import { NextRequest, NextResponse } from "next/server";
import { readPeriodInput } from "@/lib/placePeriod";
import { checkCategory, checkOpeningHours, normalizeOpeningHours } from "@/lib/contentRules";
import { normalizeCostRange } from "@/lib/costRange";
import { translateAddress } from "@/lib/placeAutofill";
import prisma from "@/lib/db";
import { resolveUserId, verifyAdminJwt } from "@/lib/auth";
import { captureApiError } from "@/lib/sentry";
import { clearPlaceCache } from "@/lib/detailCache";

export const dynamic = "force-dynamic";

async function ensureAdminOrUser(req: NextRequest): Promise<boolean> {
    if (verifyAdminJwt(req)) return true;
    return await resolveUserId(req) !== null;
}

function normalizeClosedDays(
    raw: unknown
): { day_of_week: number | null; specific_date: Date | null; note: string | null }[] {
    if (!Array.isArray(raw) || raw.length === 0) return [];
    return raw
        .map((item: any) => {
            const dayOfWeek = item?.day_of_week;
            const specificDate = item?.specific_date;
            const note = item?.note;
            const day =
                typeof dayOfWeek === "number" && dayOfWeek >= 0 && dayOfWeek <= 6 ? dayOfWeek : null;
            let date: Date | null = null;
            if (specificDate != null && specificDate !== "") {
                const d = new Date(specificDate);
                if (!isNaN(d.getTime())) date = d;
            }
            const noteStr = note != null && String(note).trim() !== "" ? String(note).trim() : null;
            if (day === null && date === null && noteStr === null) return null;
            return { day_of_week: day, specific_date: date, note: noteStr };
        })
        .filter((x): x is { day_of_week: number | null; specific_date: Date | null; note: string | null } => x != null);
}

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
    try {
        if (!await ensureAdminOrUser(request)) {
            return NextResponse.json({ error: "인증이 필요합니다." }, { status: 401 });
        }
        const { id } = await params;
        const placeId = Number(id);
        if (!placeId || isNaN(placeId)) return NextResponse.json({ error: "Invalid place ID" }, { status: 400 });

        const place = await (prisma as any).place.findUnique({
            where: { id: placeId },
            select: {
                id: true,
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
                website: true,
                reservation_required: true,
                reservationUrl: true,
                parking_available: true,
                start_date: true,
                end_date: true,
                latitude: true,
                longitude: true,
                imageUrl: true,
                tags: true,
                closed_days: {
                    select: {
                        id: true,
                        day_of_week: true,
                        specific_date: true,
                        note: true,
                    },
                },
            },
        });
        if (!place) return NextResponse.json({ error: "장소를 찾을 수 없습니다." }, { status: 404 });
        return NextResponse.json({ success: true, place });
    } catch (error) {

            captureApiError(error);
        console.error("API: 장소 단건 조회 오류:", error);
        return NextResponse.json({ error: "장소 조회 실패" }, { status: 500 });
    }
}

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
    try {
        if (!await ensureAdminOrUser(request)) {
            return NextResponse.json({ error: "인증이 필요합니다." }, { status: 401 });
        }

        const { id } = await params;
        const placeId = Number(id);
        if (!placeId || isNaN(placeId)) return NextResponse.json({ error: "Invalid place ID" }, { status: 400 });

        const body = await request.json();
        const {
            name,
            name_en,
            name_ja,
            name_zh,
            address,
            address_en,
            address_ja,
            address_zh,
            description,
            description_en,
            description_ja,
            description_zh,
            category,
            avg_cost_range,
            opening_hours,
            phone,
            website,
            reservation_required,
            reservationUrl,
            parking_available,
            status,
            latitude,
            longitude,
            imageUrl,
            tags,
            closed_days: rawClosedDays,
            start_date,
            end_date,
        } = body || {};
        const period = readPeriodInput(start_date, end_date);
        if (period.error) return NextResponse.json({ error: period.error }, { status: 400 });

        const coerceTags = (val: any) => {
            if (val == null) return null;
            if (typeof val === "string") {
                try {
                    const parsed = JSON.parse(val);
                    return parsed;
                } catch {
                    if (val.includes(",")) {
                        return val
                            .split(",")
                            .map((s) => s.trim())
                            .filter(Boolean);
                    }
                    return val; // JSON string 값으로 저장
                }
            }
            if (typeof val === "object") return val;
            return val;
        };

        // 바뀐 칸만 검사
        const openingHours = normalizeOpeningHours(opening_hours);
        if (category !== undefined || opening_hours !== undefined) {
            const prev = await prisma.place.findUnique({ where: { id: placeId }, select: { category: true, opening_hours: true } });
            const ruleError = checkCategory(category, prev?.category) || checkOpeningHours(openingHours, prev?.opening_hours);
            if (ruleError) return NextResponse.json({ error: ruleError }, { status: 400 });
        }

        const prevAddr =
            address !== undefined
                ? await prisma.place.findUnique({ where: { id: placeId }, select: { address: true, address_en: true, address_ja: true, address_zh: true } })
                : null;

        const updated = await (prisma as any).place.update({
            where: { id: placeId },
            data: {
                ...(name !== undefined ? { name } : {}),
                ...(name_en !== undefined ? { name_en: name_en || null } : {}),
                ...(name_ja !== undefined ? { name_ja: name_ja || null } : {}),
                ...(name_zh !== undefined ? { name_zh: name_zh || null } : {}),
                ...(address !== undefined ? { address } : {}),
                ...(address_en !== undefined ? { address_en } : {}),
                ...(address_ja !== undefined ? { address_ja } : {}),
                ...(address_zh !== undefined ? { address_zh } : {}),
                ...(description !== undefined ? { description } : {}),
                ...(description_en !== undefined ? { description_en: description_en || null } : {}),
                ...(description_ja !== undefined ? { description_ja: description_ja || null } : {}),
                ...(description_zh !== undefined ? { description_zh: description_zh || null } : {}),
                ...(category !== undefined ? { category } : {}),
                ...(avg_cost_range !== undefined ? { avg_cost_range: normalizeCostRange(avg_cost_range) } : {}),
                ...(opening_hours !== undefined ? { opening_hours: openingHours } : {}),
                ...(phone !== undefined ? { phone } : {}),
                ...(website !== undefined ? { website: website || null } : {}),
                ...(reservation_required !== undefined ? { reservation_required: Boolean(reservation_required) } : {}),
                ...(reservationUrl !== undefined ? { reservationUrl: reservationUrl || null } : {}),
                ...(parking_available !== undefined ? { parking_available: Boolean(parking_available) } : {}),
                ...(latitude !== undefined ? { latitude } : {}),
                ...(longitude !== undefined ? { longitude } : {}),
                ...(imageUrl !== undefined ? { imageUrl } : {}),
                ...(tags !== undefined ? { tags: coerceTags(tags) } : {}),
                ...(status !== undefined ? { status } : {}),
                ...period,
            },
            select: {
                id: true,
                name: true,
                address: true,
                description: true,
                category: true,
                latitude: true,
                longitude: true,
                imageUrl: true,
                tags: true,
            },
        });

        await clearPlaceCache(placeId); // 실제로 비워지는 건 요청이 끝날 때라 아래에서 더 바꾸는 것도 포함

        // 주소 다국어 자동 채우기: 주소가 바뀌었는데 번역 칸은 그대로면 다시 번역, 번역 칸이 비었으면 채움
        // (관리자 화면이 번역 전에 열려 있던 경우 빈 칸으로 덮어써도 여기서 다시 채워짐)
        if (prevAddr && typeof address === "string" && address.trim()) {
            const cols = ["address_en", "address_ja", "address_zh"] as const;
            const sent = { address_en, address_ja, address_zh } as Record<(typeof cols)[number], unknown>;
            const untouched = cols.every((c) => sent[c] === undefined || (sent[c] || null) === (prevAddr[c] || null));
            const now = Object.fromEntries(cols.map((c) => [c, sent[c] !== undefined ? sent[c] : prevAddr[c]])) as Record<(typeof cols)[number], unknown>;
            const retranslateAll = address !== prevAddr.address && untouched;
            const empty = cols.filter((c) => !String(now[c] ?? "").trim());
            if (retranslateAll || empty.length) {
                const tr = await translateAddress(address);
                if (tr) {
                    const fill = Object.fromEntries((retranslateAll ? cols : empty).map((c) => [c, tr[c]]));
                    await prisma.place.update({ where: { id: placeId }, data: fill });
                }
            }
        }

        if (rawClosedDays !== undefined) {
            await (prisma as any).placeClosedDay.deleteMany({ where: { place_id: placeId } });
            const closedDaysList = normalizeClosedDays(rawClosedDays);
            if (closedDaysList.length > 0) {
                await (prisma as any).placeClosedDay.createMany({
                    data: closedDaysList.map((d: { day_of_week: number | null; specific_date: Date | null; note: string | null }) => ({
                        place_id: placeId,
                        day_of_week: d.day_of_week,
                        specific_date: d.specific_date,
                        note: d.note || null,
                    })),
                });
            }
        }

        return NextResponse.json({ success: true, place: updated });
    } catch (error) {

            captureApiError(error);
        console.error("API: 장소 수정 오류:", error);
        return NextResponse.json({ error: "장소 수정 실패" }, { status: 500 });
    }
}

export async function DELETE(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
    try {
        if (!await ensureAdminOrUser(request)) {
            return NextResponse.json({ error: "인증이 필요합니다." }, { status: 401 });
        }

        const { id } = await params;
        const placeId = Number(id);
        if (!placeId || isNaN(placeId)) return NextResponse.json({ error: "Invalid place ID" }, { status: 400 });

        await clearPlaceCache(placeId); // 지운 뒤에는 어떤 코스에 있었는지 알 수 없어서 먼저
        await (prisma as any).place.delete({ where: { id: placeId } });
        return NextResponse.json({ success: true });
    } catch (error) {

            captureApiError(error);
        console.error("API: 장소 삭제 오류:", error);
        return NextResponse.json({ error: "장소 삭제 실패" }, { status: 500 });
    }
}
