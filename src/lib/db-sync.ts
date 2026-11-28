import crypto from "crypto";
import fs from "fs";
import path from "path";
import zlib from "zlib";
import { execFileSync } from "child_process";
import type { DatabaseSync } from "node:sqlite";

const DEFAULT_REPO = "XhiroGame/grand-master-barberia";
const BACKUP_BRANCH = "db-backup";
const BACKUP_FILE_PATH = "barberia.db.enc";

const globalForSync = globalThis as unknown as {
  __barberiaSyncTimer?: ReturnType<typeof setTimeout>;
  __barberiaSyncInFlight?: boolean;
  __barberiaSyncPending?: boolean;
  __barberiaLastSyncAt?: string | null;
  __barberiaLastSyncError?: string | null;
  __barberiaDbToken?: string | null;
};

function getEncryptionKey(tokenOverride?: string): Buffer {
  const secret =
    (tokenOverride || process.env.GITHUB_SYNC_TOKEN || "").trim() ||
    process.env.SESSION_SECRET ||
    "grand-master-barberia-cloud-sync-key-v1";
  return crypto.scryptSync(secret, "gm-barberia-db-salt-v1", 32);
}

export function encryptBuffer(plain: Buffer, tokenOverride?: string): Buffer {
  const key = getEncryptionKey(tokenOverride);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const enc = Buffer.concat([cipher.update(plain), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([Buffer.from("GMDB1"), iv, tag, enc]);
}

export function decryptBuffer(payload: Buffer, tokenOverride?: string): Buffer {
  if (payload.length < 33 || payload.slice(0, 5).toString("utf8") !== "GMDB1") {
    throw new Error("Formato de respaldo inválido");
  }
  const key = getEncryptionKey(tokenOverride);
  const iv = payload.slice(5, 17);
  const tag = payload.slice(17, 33);
  const enc = payload.slice(33);
  const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(enc), decipher.final()]);
}

export function setInMemorySyncToken(token: string | null): void {
  globalForSync.__barberiaDbToken = token ? token.trim() : null;
}

export function getCloudSyncConfig(db?: DatabaseSync | null) {
  let token = (
    process.env.GITHUB_SYNC_TOKEN ||
    globalForSync.__barberiaDbToken ||
    ""
  ).trim();

  if (!token && db) {
    try {
      const row = db
        .prepare(
          `SELECT value FROM cloud_sync_meta WHERE key = 'github_sync_token'`
        )
        .get() as { value?: string } | undefined;
      if (row?.value) {
        token = row.value.trim();
        globalForSync.__barberiaDbToken = token;
      }
    } catch {
      // table may not exist yet
    }
  }

  const repo = (process.env.GITHUB_SYNC_REPO || DEFAULT_REPO).trim();
  return {
    enabled: token.length > 0,
    token,
    repo,
    branch: BACKUP_BRANCH,
    lastSyncAt: globalForSync.__barberiaLastSyncAt ?? null,
    lastSyncError: globalForSync.__barberiaLastSyncError ?? null,
  };
}

/**
 * Runs synchronously once on container startup when local `data/barberia.db`
 * does not exist yet. Downloads the latest AES-256-GCM encrypted SQLite snapshot
 * from the `db-backup` branch on GitHub so deployments and container restarts
 * never lose appointments, working hours, blocks, or receipts.
 */
export function restoreDbFromCloudSyncIfMissing(targetPath: string): boolean {
  if (targetPath === ":memory:") return false;
  if (process.env.VITEST) return false;
  if (fs.existsSync(targetPath) && fs.statSync(targetPath).size > 4096) {
    return false;
  }

  const { token, repo, branch } = getCloudSyncConfig();
  const dir = path.dirname(targetPath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }

  const secret =
    token ||
    process.env.SESSION_SECRET ||
    "grand-master-barberia-cloud-sync-key-v1";

  const script = `
    const crypto = require("crypto");
    const fs = require("fs");
    const zlib = require("zlib");
    const repo = process.env.SYNC_REPO;
    const branch = process.env.SYNC_BRANCH;
    const token = process.env.SYNC_TOKEN;
    const outPath = process.env.SYNC_OUT;
    const secret = process.env.SYNC_SECRET;

    async function run() {
      const headers = {
        "User-Agent": "GrandMaster-DBSync/1.0",
        "Accept": "application/vnd.github.raw+json"
      };
      if (token) {
        headers["Authorization"] = "Bearer " + token;
      }
      const apiUrl = "https://api.github.com/repos/" + repo + "/contents/${BACKUP_FILE_PATH}?ref=" + branch + "&t=" + Date.now();
      let res = await fetch(apiUrl, { headers, cache: "no-store" });
      if (!res.ok) {
        const rawUrl = "https://raw.githubusercontent.com/" + repo + "/" + branch + "/${BACKUP_FILE_PATH}?t=" + Date.now();
        res = await fetch(rawUrl, { cache: "no-store" });
      }
      if (!res.ok) {
        process.exit(2);
      }
      const payload = Buffer.from(await res.arrayBuffer());
      if (payload.length < 33 || payload.slice(0, 5).toString("utf8") !== "GMDB1") {
        process.exit(3);
      }
      const key = crypto.scryptSync(secret, "gm-barberia-db-salt-v1", 32);
      const iv = payload.slice(5, 17);
      const tag = payload.slice(17, 33);
      const enc = payload.slice(33);
      const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
      decipher.setAuthTag(tag);
      const gzBuf = Buffer.concat([decipher.update(enc), decipher.final()]);
      const sqliteBuf = zlib.gunzipSync(gzBuf);
      if (sqliteBuf.slice(0, 15).toString("utf8") !== "SQLite format 3") {
        process.exit(4);
      }
      fs.writeFileSync(outPath, sqliteBuf);
      process.exit(0);
    }
    run().catch(() => process.exit(1));
  `;

  try {
    execFileSync(process.execPath, ["-e", script], {
      env: {
        ...process.env,
        SYNC_REPO: repo,
        SYNC_BRANCH: branch,
        SYNC_TOKEN: token,
        SYNC_OUT: targetPath,
        SYNC_SECRET: secret,
      },
      timeout: 15000,
      stdio: "ignore",
    });
    return fs.existsSync(targetPath) && fs.statSync(targetPath).size > 4096;
  } catch {
    return false;
  }
}

export async function uploadSnapshotToGitHub(
  db: DatabaseSync,
  dbPath: string
): Promise<boolean> {
  const { enabled, token, repo, branch } = getCloudSyncConfig(db);
  if (!enabled || dbPath === ":memory:" || process.env.VITEST) return false;

  const snapPath = `${dbPath}.snapshot-${Date.now()}.db`;
  try {
    const escaped = snapPath.replace(/'/g, "''");
    db.exec(`VACUUM INTO '${escaped}';`);
    const rawBytes = fs.readFileSync(snapPath);
    const gzBytes = zlib.gzipSync(rawBytes, { level: 9 });
    const encBytes = encryptBuffer(gzBytes, token);
    const contentBase64 = encBytes.toString("base64");

    const commonHeaders: Record<string, string> = {
      Authorization: `Bearer ${token}`,
      "User-Agent": "GrandMaster-DBSync/1.0",
      Accept: "application/vnd.github+json",
      "Content-Type": "application/json",
    };

    const fileUrl = `https://api.github.com/repos/${repo}/contents/${BACKUP_FILE_PATH}?ref=${branch}`;
    let sha: string | undefined;
    const getRes = await fetch(fileUrl, {
      method: "GET",
      headers: commonHeaders,
      cache: "no-store",
    });

    if (getRes.ok) {
      const meta = (await getRes.json()) as { sha?: string };
      sha = meta.sha;
    } else if (getRes.status === 404) {
      const branchRes = await fetch(
        `https://api.github.com/repos/${repo}/git/ref/heads/${branch}`,
        { method: "GET", headers: commonHeaders, cache: "no-store" }
      );
      if (branchRes.status === 404) {
        const mainRes = await fetch(
          `https://api.github.com/repos/${repo}/git/ref/heads/main`,
          { method: "GET", headers: commonHeaders, cache: "no-store" }
        );
        if (mainRes.ok) {
          const mainData = (await mainRes.json()) as {
            object?: { sha?: string };
          };
          if (mainData.object?.sha) {
            await fetch(`https://api.github.com/repos/${repo}/git/refs`, {
              method: "POST",
              headers: commonHeaders,
              body: JSON.stringify({
                ref: `refs/heads/${branch}`,
                sha: mainData.object.sha,
              }),
            });
          }
        }
      }
    }

    const putRes = await fetch(
      `https://api.github.com/repos/${repo}/contents/${BACKUP_FILE_PATH}`,
      {
        method: "PUT",
        headers: commonHeaders,
        body: JSON.stringify({
          message: `chore(db): encrypted SQLite snapshot ${new Date().toISOString()}`,
          content: contentBase64,
          branch,
          ...(sha ? { sha } : {}),
        }),
      }
    );

    if (!putRes.ok) {
      const errText = await putRes.text().catch(() => "");
      globalForSync.__barberiaLastSyncError = `HTTP ${putRes.status}: ${errText.slice(0, 120)}`;
      return false;
    } else {
      globalForSync.__barberiaLastSyncAt = new Date().toISOString();
      globalForSync.__barberiaLastSyncError = null;
      return true;
    }
  } catch (err) {
    globalForSync.__barberiaLastSyncError =
      err instanceof Error ? err.message : "Error sincronizando BD";
    return false;
  } finally {
    try {
      if (fs.existsSync(snapPath)) fs.unlinkSync(snapPath);
    } catch {
      // ignore cleanup error
    }
  }
}

export function scheduleCloudDbSync(
  getDbInstance: () => { db: DatabaseSync; dbPath: string } | null
): void {
  if (process.env.VITEST) return;

  if (globalForSync.__barberiaSyncTimer) {
    clearTimeout(globalForSync.__barberiaSyncTimer);
  }

  globalForSync.__barberiaSyncTimer = setTimeout(async () => {
    globalForSync.__barberiaSyncTimer = undefined;
    if (globalForSync.__barberiaSyncInFlight) {
      globalForSync.__barberiaSyncPending = true;
      return;
    }
    const inst = getDbInstance();
    if (!inst || inst.dbPath === ":memory:") return;
    const cfg = getCloudSyncConfig(inst.db);
    if (!cfg.enabled) return;

    globalForSync.__barberiaSyncInFlight = true;
    try {
      await uploadSnapshotToGitHub(inst.db, inst.dbPath);
    } finally {
      globalForSync.__barberiaSyncInFlight = false;
      if (globalForSync.__barberiaSyncPending) {
        globalForSync.__barberiaSyncPending = false;
        scheduleCloudDbSync(getDbInstance);
      }
    }
  }, 800);
}
