import { NextRequest, NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import {
  getBarberSettings,
  regenerateVipPassCode,
  updateBarberSettings,
} from "@/lib/scheduling";
import { handleApiError } from "@/lib/api";

export const dynamic = "force-dynamic";

const NO_CACHE = { "Cache-Control": "no-store, no-cache, must-revalidate" };

export async function GET(req: NextRequest) {
  try {
    const user = await getSessionUser();
    if (!user) {
      return NextResponse.json({ error: "No autorizado" }, { status: 401 });
    }
    const { searchParams } = new URL(req.url);
    const barberId = Number(searchParams.get("barberId") || user.id || 1);
    const settings = getBarberSettings(barberId);
    return NextResponse.json({ settings }, { headers: NO_CACHE });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function PUT(req: NextRequest) {
  try {
    const user = await getSessionUser();
    if (!user) {
      return NextResponse.json({ error: "No autorizado" }, { status: 401 });
    }

    const body = (await req.json()) as {
      barberId?: number;
      auto_confirm_bookings?: number | boolean;
      auto_expire_unpaid_minutes?: number;
      reschedule_min_hours?: number;
      owner_whatsapp?: string;
      nequi_account?: string;
      bancolombia_account?: string;
      daviplata_account?: string;
      account_holder_name?: string;
      wa_notify_owner_new_booking?: number | boolean;
      wa_auto_send_confirm?: number | boolean;
      wa_auto_send_cancel?: number | boolean;
      wa_auto_send_reminder?: number | boolean;
      reminder_hours_before?: number;
      client_notice_enabled?: number | boolean;
      client_notice_title?: string;
      client_notice_body?: string;
      regenerate_vip?: boolean;
    };

    const barberId = Number(body.barberId || user.id || 1);
    if (body.regenerate_vip) {
      const settings = regenerateVipPassCode(barberId, user);
      return NextResponse.json({ settings }, { headers: NO_CACHE });
    }
    const settings = updateBarberSettings(
      barberId,
      {
        auto_confirm_bookings: body.auto_confirm_bookings,
        auto_expire_unpaid_minutes: body.auto_expire_unpaid_minutes,
        reschedule_min_hours: body.reschedule_min_hours,
        owner_whatsapp: body.owner_whatsapp,
        nequi_account: body.nequi_account,
        bancolombia_account: body.bancolombia_account,
        daviplata_account: body.daviplata_account,
        account_holder_name: body.account_holder_name,
        wa_notify_owner_new_booking: body.wa_notify_owner_new_booking,
        wa_auto_send_confirm: body.wa_auto_send_confirm,
        wa_auto_send_cancel: body.wa_auto_send_cancel,
        wa_auto_send_reminder: body.wa_auto_send_reminder,
        reminder_hours_before: body.reminder_hours_before,
        client_notice_enabled: body.client_notice_enabled,
        client_notice_title: body.client_notice_title,
        client_notice_body: body.client_notice_body,
      },
      user
    );

    return NextResponse.json({ settings }, { headers: NO_CACHE });
  } catch (err) {
    return handleApiError(err);
  }
}
