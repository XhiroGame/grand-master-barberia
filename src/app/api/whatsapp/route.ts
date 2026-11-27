import { NextRequest, NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import { getBarberSettings } from "@/lib/scheduling";
import {
  connectWhatsApp,
  disconnectWhatsApp,
  getWhatsAppStatus,
  hasSavedWhatsAppSession,
  runRemindersOnce,
  sendWhatsAppMessageNow,
  setWhatsAppPublicBaseUrl,
} from "@/lib/whatsapp-bot";

export const dynamic = "force-dynamic";

const NO_CACHE = { "Cache-Control": "no-store, no-cache, must-revalidate" };

export async function GET(req: NextRequest) {
  const user = await getSessionUser();
  if (!user) {
    return NextResponse.json({ error: "No autorizado" }, { status: 401 });
  }

  const origin =
    req.headers.get("origin") || `${req.nextUrl.protocol}//${req.nextUrl.host}`;
  setWhatsAppPublicBaseUrl(`${origin}/`);

  return NextResponse.json(
    {
      bot: getWhatsAppStatus(),
      hasSavedSession: hasSavedWhatsAppSession(),
    },
    { headers: NO_CACHE }
  );
}

export async function POST(req: NextRequest) {
  const user = await getSessionUser();
  if (!user) {
    return NextResponse.json({ error: "No autorizado" }, { status: 401 });
  }

  const origin =
    req.headers.get("origin") || `${req.nextUrl.protocol}//${req.nextUrl.host}`;
  setWhatsAppPublicBaseUrl(`${origin}/`);

  const body = (await req.json()) as {
    action?: "connect" | "disconnect" | "reset" | "test" | "run_reminders";
    phone?: string;
    barberId?: number;
  };

  switch (body.action) {
    case "connect": {
      const bot = await connectWhatsApp();
      return NextResponse.json(
        { bot, hasSavedSession: hasSavedWhatsAppSession() },
        { headers: NO_CACHE }
      );
    }
    case "disconnect": {
      const bot = await disconnectWhatsApp(false);
      return NextResponse.json(
        { bot, hasSavedSession: hasSavedWhatsAppSession() },
        { headers: NO_CACHE }
      );
    }
    case "reset": {
      const bot = await disconnectWhatsApp(true);
      return NextResponse.json(
        { bot, hasSavedSession: hasSavedWhatsAppSession() },
        { headers: NO_CACHE }
      );
    }
    case "test": {
      const settings = getBarberSettings(Number(body.barberId || user.id || 1));
      const targetPhone = body.phone?.trim() || settings.owner_whatsapp;
      if (!targetPhone) {
        return NextResponse.json(
          { error: "Configura primero un número de WhatsApp destino" },
          { status: 400 }
        );
      }
      const res = await sendWhatsAppMessageNow(
        targetPhone,
        "Prueba exitosa · Grand Master Barbería está conectado y enviando mensajes automáticos por WhatsApp."
      );
      if (!res.sent) {
        return NextResponse.json(
          { error: res.error || "No se pudo enviar el mensaje de prueba" },
          { status: 400 }
        );
      }
      return NextResponse.json(
        { sent: true, phone: targetPhone, bot: getWhatsAppStatus() },
        { headers: NO_CACHE }
      );
    }
    case "run_reminders": {
      const queued = await runRemindersOnce(`${origin}/`);
      return NextResponse.json(
        { queued, bot: getWhatsAppStatus() },
        { headers: NO_CACHE }
      );
    }
    default:
      return NextResponse.json({ error: "Acción inválida" }, { status: 400 });
  }
}
