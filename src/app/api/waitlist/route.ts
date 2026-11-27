import { NextRequest, NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import {
  addWaitlistEntry,
  deleteWaitlistEntry,
  listWaitlistEntries,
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
    const barberId = searchParams.get("barberId")
      ? Number(searchParams.get("barberId"))
      : undefined;
    const desiredDate = searchParams.get("date") ?? undefined;
    const onlyActive = searchParams.get("onlyActive") !== "false";

    const entries = listWaitlistEntries({ barberId, desiredDate, onlyActive });
    return NextResponse.json({ entries }, { headers: NO_CACHE });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as {
      barberId?: number;
      serviceId?: number;
      desiredDate?: string;
      clientName?: string;
      clientPhone?: string;
      preferredTimeNote?: string | null;
    };

    if (
      !body.barberId ||
      !body.serviceId ||
      !body.desiredDate ||
      !body.clientName ||
      !body.clientPhone
    ) {
      return NextResponse.json(
        { error: "Completa tu nombre, WhatsApp y la fecha deseada" },
        { status: 400 }
      );
    }

    const entry = addWaitlistEntry({
      barberId: Number(body.barberId),
      serviceId: Number(body.serviceId),
      desiredDate: body.desiredDate,
      clientName: body.clientName,
      clientPhone: body.clientPhone,
      preferredTimeNote: body.preferredTimeNote,
    });

    return NextResponse.json({ entry }, { status: 201, headers: NO_CACHE });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const user = await getSessionUser();
    if (!user) {
      return NextResponse.json({ error: "No autorizado" }, { status: 401 });
    }
    const { searchParams } = new URL(req.url);
    const id = Number(searchParams.get("id") || 0);
    if (!id) {
      return NextResponse.json({ error: "ID inválido" }, { status: 400 });
    }
    deleteWaitlistEntry(id);
    return NextResponse.json({ deleted: true }, { headers: NO_CACHE });
  } catch (err) {
    return handleApiError(err);
  }
}
