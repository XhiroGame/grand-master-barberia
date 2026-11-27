import { NextRequest, NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import {
  createScheduleBlock,
  getBarberSettings,
  listScheduleBlocks,
  markWhatsAppNotified,
  type ScheduleBlockInput,
} from "@/lib/scheduling";
import { handleApiError } from "@/lib/api";
import {
  queueWhatsAppMessage,
  setWhatsAppPublicBaseUrl,
} from "@/lib/whatsapp-bot";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const user = await getSessionUser();
    if (!user) {
      return NextResponse.json({ error: "No autorizado" }, { status: 401 });
    }

    const { searchParams } = new URL(req.url);
    const barberId = searchParams.get("barberId")
      ? Number(searchParams.get("barberId"))
      : undefined;
    const includeInactive = searchParams.get("includeInactive") === "true";

    const blocks = listScheduleBlocks({ barberId, includeInactive });
    return NextResponse.json(
      { blocks },
      { headers: { "Cache-Control": "no-store, no-cache, must-revalidate" } }
    );
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const user = await getSessionUser();
    if (!user) {
      return NextResponse.json({ error: "No autorizado" }, { status: 401 });
    }

    const body = (await req.json()) as Partial<ScheduleBlockInput>;
    if (
      !body.barberId ||
      !body.blockScope ||
      !body.blockType ||
      !body.startDatetime ||
      !body.endDatetime
    ) {
      return NextResponse.json(
        { error: "Faltan datos obligatorios del bloqueo" },
        { status: 400 }
      );
    }

    const origin =
      req.headers.get("origin") ||
      `${req.nextUrl.protocol}//${req.nextUrl.host}`;

    const result = createScheduleBlock(
      {
        barberId: Number(body.barberId),
        blockScope: body.blockScope,
        blockType: body.blockType,
        startDatetime: body.startDatetime,
        endDatetime: body.endDatetime,
        recurrencePattern: body.recurrencePattern ?? null,
        recurrenceDays: body.recurrenceDays ?? null,
        recurrenceUntil: body.recurrenceUntil ?? null,
        reason: body.reason ?? null,
        forceWithWarning: Boolean(body.forceWithWarning),
        cancelAffectedAppointments: Boolean(body.cancelAffectedAppointments),
        cancellationReason: body.cancellationReason ?? null,
        bookingUrl: body.bookingUrl?.trim() || `${origin}/`,
      },
      user
    );

    if (result.requiresConfirmation) {
      return NextResponse.json(result, { status: 409 });
    }

    let autoWhatsappQueuedCount = 0;
    if (result.batchNotifications && result.batchNotifications.length > 0) {
      setWhatsAppPublicBaseUrl(body.bookingUrl?.trim() || `${origin}/`);
      const settings = getBarberSettings(Number(body.barberId));
      if (settings.wa_auto_send_cancel) {
        for (const item of result.batchNotifications) {
          const queued = queueWhatsAppMessage(
            item.appointment.client_phone,
            item.whatsappMessage,
            () => {
              try {
                markWhatsAppNotified(item.appointment.id, user);
              } catch {
                // ignore
              }
            }
          ).queued;
          if (queued) autoWhatsappQueuedCount += 1;
        }
      }
    }

    return NextResponse.json({ ...result, autoWhatsappQueuedCount }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
