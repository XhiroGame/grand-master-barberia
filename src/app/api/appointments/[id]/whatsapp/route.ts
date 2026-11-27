import { NextRequest, NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import { getAppointmentById, markWhatsAppNotified } from "@/lib/scheduling";
import { buildWhatsAppCancellationMessage, buildWhatsAppUrl } from "@/lib/datetime";
import { handleApiError } from "@/lib/api";

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const user = await getSessionUser();
    if (!user) {
      return NextResponse.json({ error: "No autorizado" }, { status: 401 });
    }

    const { id } = await context.params;
    const appointmentId = Number(id);
    const existing = getAppointmentById(appointmentId);
    if (!existing) {
      return NextResponse.json({ error: "Cita no encontrada" }, { status: 404 });
    }

    const body = (await req.json().catch(() => ({}))) as {
      bookingUrl?: string;
      markSent?: boolean;
    };

    const origin =
      req.headers.get("origin") ||
      `${req.nextUrl.protocol}//${req.nextUrl.host}`;
    const bookingUrl = body.bookingUrl?.trim() || `${origin}/`;

    const whatsappMessage = buildWhatsAppCancellationMessage(
      existing.client_name,
      bookingUrl
    );
    const whatsappUrl = buildWhatsAppUrl(existing.client_phone, whatsappMessage);

    const appointment = body.markSent !== false
      ? markWhatsAppNotified(appointmentId, user)
      : existing;

    return NextResponse.json({
      appointment,
      whatsappMessage,
      whatsappUrl,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
