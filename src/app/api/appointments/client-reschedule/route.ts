import { NextRequest, NextResponse } from "next/server";
import { rescheduleAppointmentByClient } from "@/lib/scheduling";
import { handleApiError } from "@/lib/api";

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

    const appointment = rescheduleAppointmentByClient({
      bookingCode: body.bookingCode,
      clientPhone: body.clientPhone,
      newStartDatetime: body.newStartDatetime,
    });

    return NextResponse.json(
      { appointment },
      { headers: { "Cache-Control": "no-store, no-cache, must-revalidate" } }
    );
  } catch (err) {
    return handleApiError(err);
  }
}
