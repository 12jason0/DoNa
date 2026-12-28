import { NextRequest, NextResponse } from "next/server";
import { verifyAdminJwt } from "@/lib/auth";
import { clearAllCache } from "@/lib/detailCache";

/** DELETE: 캐시 전체 비우기. DB를 직접 고친 뒤 바로 반영하고 싶을 때 (관리자 대시보드 버튼) */
export async function DELETE(req: NextRequest) {
    if (!verifyAdminJwt(req)) return NextResponse.json({ error: "관리자 인증이 필요합니다." }, { status: 401 });
    clearAllCache();
    return NextResponse.json({ success: true });
}
