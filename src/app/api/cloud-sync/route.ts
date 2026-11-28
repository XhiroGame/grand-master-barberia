import { NextRequest, NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import { getDb, getDbPath } from "@/lib/db";
import {
  getCloudSyncConfig,
  setInMemorySyncToken,
  uploadSnapshotToGitHub,
} from "@/lib/db-sync";
import { handleApiError } from "@/lib/api";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const user = await getSessionUser();
    if (!user) {
      return NextResponse.json({ error: "No autorizado" }, { status: 401 });
    }
    const db = getDb();
    const cfg = getCloudSyncConfig(db);
    return NextResponse.json({
      enabled: cfg.enabled,
      repo: cfg.repo,
      branch: cfg.branch,
      lastSyncAt: cfg.lastSyncAt,
      lastSyncError: cfg.lastSyncError,
      hasEnvToken: Boolean(process.env.GITHUB_SYNC_TOKEN?.trim()),
    });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const user = await getSessionUser();
    if (!user) {
      return NextResponse.json({ error: "No autorizado" }, { status: 401 });
    }

    const body = (await req.json().catch(() => ({}))) as {
      token?: string;
      syncNow?: boolean;
    };

    const db = getDb();
    if (typeof body.token === "string") {
      const clean = body.token.trim();
      const now = new Date().toISOString();
      if (clean.length > 0) {
        db.prepare(
          `INSERT INTO cloud_sync_meta (key, value, updated_at)
           VALUES ('github_sync_token', ?, ?)
           ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
        ).run(clean, now);
        setInMemorySyncToken(clean);
      } else {
        db.prepare(`DELETE FROM cloud_sync_meta WHERE key = 'github_sync_token'`).run();
        setInMemorySyncToken(null);
      }
    }

    let synced = false;
    const cfgBefore = getCloudSyncConfig(db);
    if ((body.syncNow || typeof body.token === "string") && cfgBefore.enabled) {
      synced = await uploadSnapshotToGitHub(db, getDbPath());
    }

    const cfg = getCloudSyncConfig(db);
    return NextResponse.json({
      ok: true,
      synced,
      enabled: cfg.enabled,
      repo: cfg.repo,
      branch: cfg.branch,
      lastSyncAt: cfg.lastSyncAt,
      lastSyncError: cfg.lastSyncError,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
