import { NextRequest, NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import {
  createAppointment,
  getAppointmentByCode,
  getBarberSettings,
  isValidVipPassCode,
  listAppointments,
} from "@/lib/scheduling";
import { handleApiError } from "@/lib/api";
import {
  buildClientConfirmedMessage,
  buildOwnerNewBookingMessage,
  queueWhatsAppMessage,
  setWhatsAppPublicBaseUrl,
} from "@/lib/whatsapp-bot";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const bookingCode = searchParams.get("bookingCode");

    if (bookingCode) {
      const appt = getAppointmentByCode(bookingCode);
      if (!appt) {
        return NextResponse.json(
          { error: "No encontramos una reserva con ese código" },
          { status: 404 }
        );
      }
      const user = await getSessionUser();
      if (!user) {
        const maskedPhone =
          appt.client_phone.length >= 7
            ? `${appt.client_phone.slice(0, 3)}****${appt.client_phone.slice(-3)}`
            : "**********";
        return NextResponse.json({
          appointment: {
            ...appt,
            client_phone: maskedPhone,
            client_email: null,
            payment_receipt_url: appt.payment_receipt_url ? "adjunto" : null,
          },
        });
      }
      return NextResponse.json({ appointment: appt });
    }

    const user = await getSessionUser();
    if (!user) {
      return NextResponse.json({ error: "No autorizado" }, { status: 401 });
    }

    const barberId = searchParams.get("barberId")
      ? Number(searchParams.get("barberId"))
      : undefined;
    const status = searchParams.get("status") ?? undefined;
    const startDate = searchParams.get("startDate") ?? undefined;
    const endDate = searchParams.get("endDate") ?? undefined;
    const search = searchParams.get("search") ?? undefined;

    const appointments = listAppointments({
      barberId,
      status,
      startDate,
      endDate,
      search,
    });

    return NextResponse.json(
      { appointments },
      { headers: { "Cache-Control": "no-store, no-cache, must-revalidate" } }
    );
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as {
      barberId?: number;
      serviceId?: number;
      clientName?: string;
      clientPhone?: string;
      clientEmail?: string | null;
      startDatetime?: string;
      paymentMethod?: string;
      paymentReference?: string | null;
      paymentReceiptUrl?: string | null;
      paymentReceiptName?: string | null;
      notes?: string | null;
      confirmImmediately?: boolean;
      vipCode?: string | null;
    };

    if (
      !body.barberId ||
      !body.serviceId ||
      !body.clientName ||
      !body.clientPhone ||
      !body.startDatetime
    ) {
      return NextResponse.json(
        { error: "Completa todos los campos obligatorios para agendar tu cita" },
        { status: 400 }
      );
    }

    const sessionUser = await getSessionUser();
    const isAdminCashBooking = Boolean(sessionUser && body.confirmImmediately);
    const isVipBooking = isValidVipPassCode(Number(body.barberId), body.vipCode);
    const chosenMethod = (body.paymentMethod || "Nequi").trim();

    if (!isAdminCashBooking && !isVipBooking) {
      if (chosenMethod === "Efectivo en barbería" || chosenMethod.includes("al finalizar")) {
        return NextResponse.json(
          {
            error:
              "Para asegurar tu cupo desde la página debes realizar el pago anticipado y subir tu comprobante (o acércate a la barbería para pagar en persona).",
          },
          { status: 400 }
        );
      }
      const receiptUrl = body.paymentReceiptUrl?.trim() || "";
      if (!receiptUrl) {
        return NextResponse.json(
          {
            error: `Debes subir el comprobante de pago de ${chosenMethod} para asegurar tu cupo.`,
          },
          { status: 400 }
        );
      }
      if (!/^\/api\/receipts\/receipt-[a-zA-Z0-9._-]+$/.test(receiptUrl)) {
        return NextResponse.json(
          { error: "La ruta del comprobante de pago no es válida." },
          { status: 400 }
        );
      }
    }

    const finalNotes =
      isVipBooking && !body.notes
        ? "Pase VIP / Pago en barbería (autorizado por barbero)"
        : body.notes;

    const appointment = createAppointment({
      barberId: Number(body.barberId),
      serviceId: Number(body.serviceId),
      clientName: body.clientName,
      clientPhone: body.clientPhone,
      clientEmail: body.clientEmail,
      startDatetime: body.startDatetime,
      paymentMethod: chosenMethod,
      paymentReference: body.paymentReference,
      paymentReceiptUrl: body.paymentReceiptUrl,
      paymentReceiptName: body.paymentReceiptName,
      notes: finalNotes,
      confirmImmediately: isAdminCashBooking,
    });

    // Non-blocking automatic WhatsApp notifications (if business WhatsApp is linked)
    const origin =
      req.headers.get("origin") ||
      `${req.nextUrl.protocol}//${req.nextUrl.host}`;
    setWhatsAppPublicBaseUrl(`${origin}/`);
    const settings = getBarberSettings(appointment.barber_id);

    if (settings.wa_notify_owner_new_booking && settings.owner_whatsapp) {
      queueWhatsAppMessage(
        settings.owner_whatsapp,
        buildOwnerNewBookingMessage(appointment, `${origin}/admin`)
      );
    }

    if (appointment.status === "confirmed" && settings.wa_auto_send_confirm) {
      queueWhatsAppMessage(
        appointment.client_phone,
        buildClientConfirmedMessage(appointment, `${origin}/`)
      );
    }

    return NextResponse.json({ appointment }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
