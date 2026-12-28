import { NextResponse, NextRequest } from "next/server";
import { getS3PublicUrl, getPresignedPutUrl } from "@/lib/s3";
import { resolveUserId, verifyAdminJwt } from "@/lib/auth";
import { randomBytes } from "crypto";
import prisma from "@/lib/db";
import { captureApiError } from "@/lib/sentry";

export const runtime = "nodejs";

const MAX_BYTES = 50 * 1024 * 1024; // 50MB
const MAX_FILES = 20;
/** 올릴 수 있는 형식 → 저장할 확장자. svg·html은 스크립트가 들어갈 수 있어 제외 */
const IMAGE_TYPES: Record<string, string> = {
    "image/jpeg": "jpg",
    "image/jpg": "jpg",
    "image/png": "png",
    "image/webp": "webp",
    "image/gif": "gif",
    "image/heic": "heic",
    "image/heif": "heif",
};

/** POST /api/upload/presign
 * 로그인 필수 (장소 사진만 관리자). 사용자는 세션에서만 가져옴
 * Body: { type?, courseId?, escapeId?, files: [{ filename, contentType, size }] }
 * Returns: { uploads: [{ uploadUrl, publicUrl }] }
 */
export async function POST(request: NextRequest) {
    try {
        const body = await request.json();
        const type = (body.type as string) || null;
        const userId = await resolveUserId(request);
        const isAdmin = verifyAdminJwt(request);
        if (!userId && !(type === "place" && isAdmin)) {
            return NextResponse.json({ message: "로그인이 필요합니다.", error: "로그인이 필요합니다." }, { status: 401 });
        }
        // 저장 경로에 들어가므로 글자·숫자·-·_ 만
        const pathId = (v: unknown) => (v != null ? String(v).replace(/[^\w-]/g, "") : null) || null;
        const courseId = pathId(body.courseId);
        const escapeId = pathId(body.escapeId);
        const files = Array.isArray(body.files) ? body.files : [];

        if (!files.length) {
            return NextResponse.json(
                { message: "업로드할 파일 정보가 없습니다." },
                { status: 400 }
            );
        }

        if (files.length > MAX_FILES) {
            return NextResponse.json({ message: `한 번에 ${MAX_FILES}장까지 올릴 수 있습니다.` }, { status: 400 });
        }

        if (type === "review" && !courseId) {
            return NextResponse.json(
                { message: "리뷰 업로드에는 courseId가 필요합니다." },
                { status: 400 }
            );
        }
        if (type === "escape" && !escapeId) {
            return NextResponse.json({ message: "탈출방 업로드에는 escapeId가 필요합니다." }, { status: 400 });
        }
        if (type === "place" && !isAdmin) {
            return NextResponse.json({ message: "권한이 없습니다." }, { status: 403 });
        }

        const dateStr = new Date().toISOString().slice(0, 10).replace(/-/g, "");
        let userName: string | null = null;

        if (type === "memory" && userId) {
            try {
                const user = await prisma.user.findUnique({
                    where: { id: Number(userId) },
                    select: { username: true },
                });
                if (user?.username) {
                    userName =
                        user.username.replace(
                            /[^a-zA-Z0-9가-힣_!\-.*'()]/g,
                            "_"
                        ).trim() || `user_${userId}`;
                } else {
                    userName = `user_${userId}`;
                }
            } catch {
                userName = `user_${userId}`;
            }
        }

        const uploads: { uploadUrl: string; publicUrl: string }[] = [];

        for (const f of files) {
            const filename = (f.filename as string) || "image.jpg";
            const contentType =
                (f.contentType as string) || "image/jpeg";
            const ext = IMAGE_TYPES[contentType.toLowerCase()];
            if (!ext) {
                return NextResponse.json(
                    { message: `이미지 파일(jpg, png, webp, gif, heic)만 올릴 수 있습니다. (${filename})` },
                    { status: 400 }
                );
            }
            // 스토어에 나간 앱은 크기를 0으로 보냄 → 그때는 형식만 강제됨
            const size = Math.max(0, Math.floor(Number(f.size) || 0));

            if (size > MAX_BYTES) {
                return NextResponse.json(
                    {
                        message: `파일 크기가 너무 큽니다. 최대 50MB까지 업로드 가능합니다. (${filename})`,
                    },
                    { status: 413 }
                );
            }

            const uniqueFileName = `${Date.now()}-${randomBytes(8).toString("hex")}.${ext}`;

            let key: string;
            if (type === "memory" && userId && userName) {
                key = `courses/${userName}/${dateStr}_${uniqueFileName}`;
            } else if (type === "review" && courseId) {
                key = `reviews/course_${courseId}/${dateStr}_${uniqueFileName}`;
            } else if (type === "escape" && userId && escapeId) {
                key = `escape/user_${userId}/escape_${escapeId}/${dateStr}_${uniqueFileName}`;
            } else if (type === "suggestion" && userId) {
                key = `suggestions/user_${userId}/${dateStr}_${uniqueFileName}`;
            } else if (type === "place") {
                key = `places/${dateStr}/${uniqueFileName}`;
            } else {
                key = `uploads/${dateStr}/${uniqueFileName}`;
            }

            const uploadUrl = await getPresignedPutUrl(key, contentType, size);
            const publicUrl = getS3PublicUrl(key);
            uploads.push({ uploadUrl, publicUrl });
        }

        return NextResponse.json({ success: true, uploads });
    } catch (error: any) {

            captureApiError(error);
        console.error("[/api/upload/presign] Error:", error);
        return NextResponse.json(
            { message: error?.message || "Presign 처리 중 오류가 발생했습니다." },
            { status: 500 }
        );
    }
}
