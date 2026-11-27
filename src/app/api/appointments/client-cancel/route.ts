import { NextRequest, NextResponse } from "next/server";
import { cancelAppointmentByClient } from "@/lib/scheduling";
import { handleApiError } from "@/lib/api";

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

    return NextResponse.json(result);
  } catch (err) {
    return handleApiError(err);
  }
}
