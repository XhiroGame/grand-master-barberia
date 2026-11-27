import { NextRequest, NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import { getBarberSettings, reviewAppointmentPayment } from "@/lib/scheduling";
import { handleApiError } from "@/lib/api";
import {
  buildClientConfirmedMessage,
  buildClientRejectedMessage,
  notifyWaitlistOnlyOnSlotFreed,
  queueWhatsAppMessage,
  setWhatsAppPublicBaseUrl,
} from "@/lib/whatsapp-bot";

export const dynamic = "force-dynamic";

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
    if (!appointmentId) {
      return NextResponse.json({ error: "ID de cita inválido" }, { status: 400 });
    }

    const body = (await req.json()) as {
      decision?: "confirm" | "reject";
      reason?: string;
    };

    if (body.decision !== "confirm" && body.decision !== "reject") {
      return NextResponse.json(
        { error: "Decisión inválida (confirm o reject)" },
        { status: 400 }
      );
    }

    const appointment = reviewAppointmentPayment({
      appointmentId,
      decision: body.decision,
      reason: body.reason,
      actor: user,
    });

    const origin =
      req.headers.get("origin") ||
      `${req.nextUrl.protocol}//${req.nextUrl.host}`;
    setWhatsAppPublicBaseUrl(`${origin}/`);
    const settings = getBarberSettings(appointment.barber_id);
    let autoWhatsappQueued = false;

    if (body.decision === "confirm" && settings.wa_auto_send_confirm) {
      autoWhatsappQueued = queueWhatsAppMessage(
        appointment.client_phone,
        buildClientConfirmedMessage(appointment, `${origin}/`)
      ).queued;
    } else if (body.decision === "reject") {
      if (settings.wa_auto_send_cancel) {
        autoWhatsappQueued = queueWhatsAppMessage(
          appointment.client_phone,
          buildClientRejectedMessage(appointment, body.reason, `${origin}/`)
        ).queued;
      }
      notifyWaitlistOnlyOnSlotFreed({
        barberId: appointment.barber_id,
        freedStartDatetime: appointment.start_datetime,
        bookingUrl: `${origin}/`,
      });
    }

    return NextResponse.json({ appointment, autoWhatsappQueued });
  } catch (err) {
    return handleApiError(err);
  }
}
