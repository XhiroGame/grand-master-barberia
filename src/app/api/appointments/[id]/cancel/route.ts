import { NextRequest, NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import {
  cancelAppointmentByBarber,
  getBarberSettings,
  markWhatsAppNotified,
} from "@/lib/scheduling";
import { handleApiError } from "@/lib/api";
import {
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

    const body = (await req.json()) as { reason?: string; bookingUrl?: string };
    const origin =
      req.headers.get("origin") ||
      `${req.nextUrl.protocol}//${req.nextUrl.host}`;
    const bookingUrl = body.bookingUrl?.trim() || `${origin}/`;

    const result = cancelAppointmentByBarber({
      appointmentId,
      reason: body.reason ?? "",
      actor: user,
      bookingUrl,
    });

    setWhatsAppPublicBaseUrl(bookingUrl);
    const settings = getBarberSettings(result.appointment.barber_id);
    let autoWhatsappQueued = false;
    if (settings.wa_auto_send_cancel) {
      autoWhatsappQueued = queueWhatsAppMessage(
        result.appointment.client_phone,
        result.whatsappMessage,
        () => {
          try {
            markWhatsAppNotified(result.appointment.id, user);
          } catch {
            // ignore
          }
        }
      ).queued;
    }

    if (result.slotFreed) {
      notifyWaitlistOnlyOnSlotFreed({
        barberId: result.appointment.barber_id,
        freedStartDatetime: result.appointment.start_datetime,
        bookingUrl,
      });
    }

    return NextResponse.json({ ...result, autoWhatsappQueued });
  } catch (err) {
    return handleApiError(err);
  }
}
