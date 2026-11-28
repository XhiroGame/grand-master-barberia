import { NextRequest, NextResponse } from "next/server";
import {
  authenticateUser,
  createSession,
  deleteSession,
  getSessionUser,
  SESSION_COOKIE_NAME,
} from "@/lib/auth";
import { handleApiError } from "@/lib/api";

export const dynamic = "force-dynamic";

const NO_CACHE = { "Cache-Control": "no-store, no-cache, must-revalidate" };

const LOGIN_WINDOW_MS = 10 * 60 * 1000;
const MAX_FAILED_ATTEMPTS = 8;
const loginAttempts = new Map<string, { count: number; resetAt: number }>();

function getClientIp(req: NextRequest): string {
  const xff = req.headers.get("x-forwarded-for");
  if (xff) return xff.split(",")[0].trim();
  return req.headers.get("x-real-ip") || "unknown";
}

export async function GET() {
  try {
    const user = await getSessionUser();
    return NextResponse.json({ user }, { headers: NO_CACHE });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const ip = getClientIp(req);
    const now = Date.now();
    const record = loginAttempts.get(ip);
    if (record && record.resetAt > now && record.count >= MAX_FAILED_ATTEMPTS) {
      return NextResponse.json(
        { error: "Demasiados intentos fallidos. Espera unos minutos antes de intentar de nuevo." },
        { status: 429 }
      );
    }

    const body = (await req.json()) as { email?: string; password?: string };
    if (!body.email || !body.password) {
      return NextResponse.json(
        { error: "Ingresa correo y contraseña" },
        { status: 400 }
      );
    }

    const user = authenticateUser(body.email, body.password);
    if (!user) {
      const current =
        record && record.resetAt > now
          ? { count: record.count + 1, resetAt: record.resetAt }
          : { count: 1, resetAt: now + LOGIN_WINDOW_MS };
      loginAttempts.set(ip, current);
      return NextResponse.json(
        { error: "Credenciales inválidas" },
        { status: 401 }
      );
    }

    loginAttempts.delete(ip);

    const session = createSession(user.id);
    const res = NextResponse.json({ user });
    res.cookies.set(SESSION_COOKIE_NAME, session.id, {
      httpOnly: true,
      sameSite: "lax",
      path: "/",
      expires: new Date(session.expiresAt),
    });
    return res;
  } catch (err) {
    return handleApiError(err);
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const token = req.cookies.get(SESSION_COOKIE_NAME)?.value;
    if (token) deleteSession(token);
    const res = NextResponse.json({ ok: true });
    res.cookies.delete(SESSION_COOKIE_NAME);
    return res;
  } catch (err) {
    return handleApiError(err);
  }
}
