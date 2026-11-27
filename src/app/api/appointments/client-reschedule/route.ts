import { NextRequest, NextResponse } from "next/server";
import {
  getAppointmentByCode,
  rescheduleAppointmentByClient,
} from "@/lib/scheduling";
import { handleApiError } from "@/lib/api";
import {
  notifyOwnerAndWaitlistOnSlotFreed,
  setWhatsAppPublicBaseUrl,
} from "@/lib/whatsapp-bot";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as {
      bookingCode?: string;
      clientPhone?: string;
      newStartDatetime?: string;
    };

    if (!body.bookingCode || !body.clientPhone || !body.newStartDatetime) {
      return NextResponse.json(
        { error: "Ingresa tu código de reserva, WhatsApp y el nuevo horario deseado" },
        { status: 400 }
      );
    }

    const before = getAppointmentByCode(body.bookingCode);
    const previousStart = before?.start_datetime ?? null;

    const appointment = rescheduleAppointmentByClient({
      bookingCode: body.bookingCode,
      clientPhone: body.clientPhone,
      newStartDatetime: body.newStartDatetime,
    });

    if (previousStart && previousStart !== appointment.start_datetime) {
      const origin =
        req.headers.get("origin") ||
        `${req.nextUrl.protocol}//${req.nextUrl.host}`;
      const bookingUrl = `${origin}/`;
      setWhatsAppPublicBaseUrl(bookingUrl);
      notifyOwnerAndWaitlistOnSlotFreed({
        eventType: "rescheduled",
        appointment,
        freedStartDatetime: previousStart,
        bookingUrl,
      });
    }

    return NextResponse.json(
      { appointment },
      { headers: { "Cache-Control": "no-store, no-cache, must-revalidate" } }
    );
  } catch (err) {
    return handleApiError(err);
  }
}
