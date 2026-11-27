import { NextRequest, NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import { sendWhatsAppMessageNow } from "@/lib/whatsapp-bot";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  const user = await getSessionUser();
  if (!user) {
    return NextResponse.json({ error: "No autorizado" }, { status: 401 });
  }

  const body = (await req.json()) as { phone?: string; message?: string };
  if (!body.phone || !body.message) {
    return NextResponse.json(
      { error: "Falta el teléfono o el mensaje" },
      { status: 400 }
    );
  }

  const res = await sendWhatsAppMessageNow(body.phone, body.message);
  if (!res.sent) {
    return NextResponse.json(
      { error: res.error || "WhatsApp automático no está conectado" },
      { status: 400 }
    );
  }

  return NextResponse.json({ sent: true });
}
