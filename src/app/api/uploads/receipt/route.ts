import crypto from "crypto";
import fs from "fs";
import path from "path";
import { NextRequest, NextResponse } from "next/server";
import { getDb } from "@/lib/db";

export const dynamic = "force-dynamic";

const MAX_BYTES = 15 * 1024 * 1024; // 15 MB

function resolveExtensionAndMime(file: File): { ext: string; mime: string } | null {
  const rawType = (file.type || "").toLowerCase().trim();
  const rawName = (file.name || "").toLowerCase().trim();

  if (rawType === "application/pdf" || rawName.endsWith(".pdf")) {
    return { ext: ".pdf", mime: "application/pdf" };
  }
  if (rawType === "image/png" || rawName.endsWith(".png")) {
    return { ext: ".png", mime: "image/png" };
  }
  if (rawType === "image/webp" || rawName.endsWith(".webp")) {
    return { ext: ".webp", mime: "image/webp" };
  }
  if (rawType === "image/gif" || rawName.endsWith(".gif")) {
    return { ext: ".gif", mime: "image/gif" };
  }
  if (
    rawType.startsWith("image/") ||
    /\.(jpe?g|jfif|heic|heif|bmp|avif)$/i.test(rawName)
  ) {
    return { ext: ".jpg", mime: "image/jpeg" };
  }
  return null;
}

export async function POST(req: NextRequest) {
  try {
    const formData = await req.formData();
    const file = formData.get("file");

    if (!file || typeof (file as File).arrayBuffer !== "function") {
      return NextResponse.json(
        { error: "Selecciona una imagen o PDF del comprobante de pago" },
        { status: 400 }
      );
    }

    const typedFile = file as File;
    const info = resolveExtensionAndMime(typedFile);
    if (!info) {
      return NextResponse.json(
        { error: "Formato no permitido. Sube una imagen (JPG, PNG, WEBP, HEIC) o PDF." },
        { status: 400 }
      );
    }

    if (typedFile.size > MAX_BYTES) {
      return NextResponse.json(
        { error: "El comprobante supera el límite de 15 MB." },
        { status: 400 }
      );
    }

    const buffer = Buffer.from(await typedFile.arrayBuffer());
    const uniqueName = `receipt-${Date.now()}-${crypto.randomBytes(6).toString("hex")}${info.ext}`;

    // 1. Save to SQLite table so it persists even if container filesystem resets
    try {
      const db = getDb();
      db.exec(`
        CREATE TABLE IF NOT EXISTS uploaded_receipts (
          filename TEXT PRIMARY KEY,
          mime_type TEXT NOT NULL,
          content_base64 TEXT NOT NULL,
          created_at TEXT NOT NULL
        );
      `);
      db.prepare(
        `INSERT OR REPLACE INTO uploaded_receipts (filename, mime_type, content_base64, created_at)
         VALUES (?, ?, ?, ?)`
      ).run(uniqueName, info.mime, buffer.toString("base64"), new Date().toISOString());
    } catch {
      // non-blocking fallback to disk
    }

    // 2. Also save to disk in data/uploads
    try {
      const uploadsDir = path.join(process.cwd(), "data", "uploads");
      if (!fs.existsSync(uploadsDir)) {
        fs.mkdirSync(uploadsDir, { recursive: true });
      }
      fs.writeFileSync(path.join(uploadsDir, uniqueName), buffer);
    } catch {
      // ignore if read-only fs, SQLite has it
    }

    return NextResponse.json(
      {
        url: `/api/receipts/${uniqueName}`,
        fileName: typedFile.name || uniqueName,
      },
      { status: 201 }
    );
  } catch (err) {
    console.error("[UPLOAD RECEIPT ERROR]", err);
    return NextResponse.json(
      { error: "No pudimos subir el comprobante. Intenta de nuevo." },
      { status: 500 }
    );
  }
}
