import { NextRequest, NextResponse } from "next/server";
import { submitClientVipPayment } from "@/lib/scheduling";
import { handleApiError } from "@/lib/api";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as {
      bookingCode?: string;
      clientPhone?: string;
      paymentMethod?: string;
      paymentReceiptUrl?: string | null;
      paymentReceiptName?: string | null;
    };

    if (!body.bookingCode || !body.clientPhone || !body.paymentMethod) {
      return NextResponse.json(
        { error: "Ingresa tu WhatsApp y selecciona cómo deseas pagar." },
        { status: 400 }
      );
    }

    const appointment = submitClientVipPayment({
      bookingCode: body.bookingCode,
      clientPhone: body.clientPhone,
      paymentMethod: body.paymentMethod,
      paymentReceiptUrl: body.paymentReceiptUrl,
      paymentReceiptName: body.paymentReceiptName,
    });

    return NextResponse.json({ appointment });
  } catch (err) {
    return handleApiError(err);
  }
}
