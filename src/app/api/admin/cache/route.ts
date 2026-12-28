import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth";
import { clearAllCache } from "@/lib/detailCache";

/** DELETE: 캐시 전체 비우기. DB를 직접 고친 뒤 바로 반영하고 싶을 때 (관리자 대시보드 버튼) */
export async function DELETE(req: NextRequest) {
    const denied = await requireAdmin(req);
    if (denied) return denied;
    clearAllCache();
    return NextResponse.json({ success: true });
}
