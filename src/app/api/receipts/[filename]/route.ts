import fs from "fs";
import path from "path";
import { NextRequest, NextResponse } from "next/server";
import { getDb } from "@/lib/db";

export const dynamic = "force-dynamic";

const EXT_TO_MIME: Record<string, string> = {
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".pdf": "application/pdf",
};

export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ filename: string }> }
) {
  const { filename } = await context.params;
  if (!/^[a-zA-Z0-9._-]+$/.test(filename)) {
    return NextResponse.json({ error: "Archivo inválido" }, { status: 400 });
  }

  const ext = path.extname(filename).toLowerCase();
  const fallbackMime = EXT_TO_MIME[ext] || "application/octet-stream";

  const securityHeaders = {
    "Cache-Control": "private, max-age=86400",
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; sandbox",
  };

  // 1. Try disk first
  const fullPath = path.join(process.cwd(), "data", "uploads", filename);
  if (fs.existsSync(fullPath)) {
    const fileBuffer = fs.readFileSync(fullPath);
    return new NextResponse(fileBuffer, {
      status: 200,
      headers: {
        "Content-Type": fallbackMime,
        ...securityHeaders,
      },
    });
  }

  // 2. Fallback to SQLite uploaded_receipts table
  try {
    const db = getDb();
    const row = db
      .prepare(
        `SELECT mime_type, content_base64 FROM uploaded_receipts WHERE filename = ?`
      )
      .get(filename) as
      | { mime_type: string; content_base64: string }
      | undefined;
    if (row) {
      const buf = Buffer.from(row.content_base64, "base64");
      return new NextResponse(buf, {
        status: 200,
        headers: {
          "Content-Type": row.mime_type || fallbackMime,
          ...securityHeaders,
        },
      });
    }
  } catch {
    // ignore
  }

  return NextResponse.json({ error: "Comprobante no encontrado" }, { status: 404 });
}
