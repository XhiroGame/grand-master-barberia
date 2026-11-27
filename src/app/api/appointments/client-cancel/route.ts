import { NextRequest, NextResponse } from "next/server";
import { cancelAppointmentByClient } from "@/lib/scheduling";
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
      reason?: string;
    };

    if (!body.bookingCode || !body.clientPhone) {
      return NextResponse.json(
        { error: "Ingresa el código de reserva y el número de teléfono" },
        { status: 400 }
      );
    }

    const result = cancelAppointmentByClient({
      bookingCode: body.bookingCode,
      clientPhone: body.clientPhone,
      reason: body.reason,
    });

    if (result.slotFreed) {
      const origin =
        req.headers.get("origin") ||
        `${req.nextUrl.protocol}//${req.nextUrl.host}`;
      const bookingUrl = `${origin}/`;
      setWhatsAppPublicBaseUrl(bookingUrl);
      notifyOwnerAndWaitlistOnSlotFreed({
        eventType: "cancelled_by_client",
        appointment: result.appointment,
        freedStartDatetime: result.appointment.start_datetime,
        bookingUrl,
      });
    }

    return NextResponse.json(result, {
      headers: { "Cache-Control": "no-store, no-cache, must-revalidate" },
    });
  } catch (err) {
    return handleApiError(err);
  }
}
