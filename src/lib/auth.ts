import crypto from "crypto";
import bcrypt from "bcryptjs";
import { cookies } from "next/headers";
import { getDb } from "./db";
import type { User } from "./types";

export const SESSION_COOKIE_NAME = "barberia_session";
const SESSION_TTL_HOURS = 24 * 7;

function getSessionSecret(): string {
  return process.env.SESSION_SECRET || "grand-master-barberia-session-secret-v1";
}

function signSessionPayload(payload: string, userPasswordHash: string): string {
  return crypto
    .createHmac("sha256", `${getSessionSecret()}:${userPasswordHash}`)
    .update(payload)
    .digest("base64url");
}

function buildSignedSessionToken(
  userId: number,
  expiresMs: number,
  userPasswordHash: string
): string {
  const nonce = crypto.randomBytes(16).toString("hex");
  const payload = `gm1.${userId}.${expiresMs}.${nonce}`;
  const sig = signSessionPayload(payload, userPasswordHash);
  return `${payload}.${sig}`;
}

function verifySignedSessionToken(
  token: string,
  lookupPasswordHash: (userId: number) => string | null
): { userId: number; expiresMs: number } | null {
  const parts = token.split(".");
  if (parts.length !== 5 || parts[0] !== "gm1") return null;
  const userId = Number(parts[1]);
  const expiresMs = Number(parts[2]);
  if (!Number.isInteger(userId) || userId <= 0 || !Number.isFinite(expiresMs)) return null;
  if (expiresMs < Date.now()) return null;

  const passwordHash = lookupPasswordHash(userId);
  if (!passwordHash) return null;

  const payload = `${parts[0]}.${parts[1]}.${parts[2]}.${parts[3]}`;
  const expectedSig = signSessionPayload(payload, passwordHash);
  const actualBuf = Buffer.from(parts[4]);
  const expectedBuf = Buffer.from(expectedSig);
  if (actualBuf.length !== expectedBuf.length) return null;
  if (!crypto.timingSafeEqual(actualBuf, expectedBuf)) return null;

  return { userId, expiresMs };
}

export function authenticateUser(email: string, password: string): User | null {
  const db = getDb();
  const row = db
    .prepare(
      `SELECT id, name, email, password_hash, role, phone, specialty, active, created_at, updated_at
       FROM users WHERE lower(email) = lower(?) AND active = 1`
    )
    .get(email.trim()) as (User & { password_hash: string }) | undefined;

  if (!row) return null;
  const ok = bcrypt.compareSync(password, row.password_hash);
  if (!ok) return null;

  const { password_hash: _ph, ...user } = row;
  void _ph;
  return user;
}

export function createSession(userId: number): { id: string; expiresAt: string } {
  const db = getDb();
  const userRow = db
    .prepare(`SELECT password_hash FROM users WHERE id = ? AND active = 1`)
    .get(userId) as { password_hash: string } | undefined;
  const now = new Date();
  const expires = new Date(now.getTime() + SESSION_TTL_HOURS * 3600 * 1000);
  const id = buildSignedSessionToken(
    userId,
    expires.getTime(),
    userRow?.password_hash || "no-user"
  );
  db.prepare(`INSERT INTO sessions (id, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)`).run(
    id,
    userId,
    expires.toISOString(),
    now.toISOString()
  );
  return { id, expiresAt: expires.toISOString() };
}

export function deleteSession(sessionId: string): void {
  const db = getDb();
  db.prepare(`DELETE FROM sessions WHERE id = ?`).run(sessionId);
}

export function getUserBySessionId(sessionId: string | undefined): User | null {
  if (!sessionId) return null;
  const db = getDb();
  const row = db
    .prepare(
      `SELECT u.id, u.name, u.email, u.role, u.phone, u.specialty, u.active, u.created_at, u.updated_at, s.expires_at
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.id = ? AND u.active = 1`
    )
    .get(sessionId) as (User & { expires_at: string }) | undefined;

  if (row) {
    if (new Date(row.expires_at).getTime() < Date.now()) {
      deleteSession(sessionId);
      return null;
    }
    const { expires_at: _exp, ...user } = row;
    void _exp;
    return user;
  }

  // Fallback for Render/container restarts where the ephemeral SQLite sessions table resets:
  // verify HMAC-signed session cookie bound to user's password_hash and resolve active user.
  const verified = verifySignedSessionToken(sessionId, (uid) => {
    const u = db
      .prepare(`SELECT password_hash FROM users WHERE id = ? AND active = 1`)
      .get(uid) as { password_hash: string } | undefined;
    return u?.password_hash ?? null;
  });
  if (!verified) return null;

  const user = db
    .prepare(
      `SELECT id, name, email, role, phone, specialty, active, created_at, updated_at
       FROM users WHERE id = ? AND active = 1`
    )
    .get(verified.userId) as unknown as User | undefined;

  return user ?? null;
}

export async function getSessionUser(): Promise<User | null> {
  const cookieStore = await cookies();
  const token = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  return getUserBySessionId(token);
}

export function updateAdminCredentials(input: {
  userId: number;
  currentPassword: string;
  newEmail?: string;
  newPassword?: string;
}): User {
  const db = getDb();
  const row = db
    .prepare(
      `SELECT id, name, email, password_hash, role, phone, specialty, active, created_at, updated_at
       FROM users WHERE id = ? AND active = 1`
    )
    .get(input.userId) as (User & { password_hash: string }) | undefined;

  if (!row) {
    throw new Error("Usuario no encontrado");
  }
  if (!bcrypt.compareSync(input.currentPassword, row.password_hash)) {
    throw new Error("La contraseña actual es incorrecta");
  }

  const nextEmail = input.newEmail?.trim() ? input.newEmail.trim().toLowerCase() : row.email;
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(nextEmail)) {
    throw new Error("Ingresa un correo electrónico válido");
  }

  let nextHash = row.password_hash;
  if (input.newPassword && input.newPassword.trim().length > 0) {
    if (input.newPassword.trim().length < 6) {
      throw new Error("La nueva contraseña debe tener al menos 6 caracteres");
    }
    nextHash = bcrypt.hashSync(input.newPassword.trim(), 10);
  }

  const now = new Date().toISOString();
  db.prepare(
    `UPDATE users SET email = ?, password_hash = ?, updated_at = ? WHERE id = ?`
  ).run(nextEmail, nextHash, now, row.id);

  const updated = db
    .prepare(
      `SELECT id, name, email, role, phone, specialty, active, created_at, updated_at
       FROM users WHERE id = ?`
    )
    .get(row.id) as unknown as User;
  return updated;
}
