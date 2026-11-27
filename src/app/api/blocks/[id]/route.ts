import { NextRequest, NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import {
  deleteScheduleBlock,
  getScheduleBlockById,
  updateScheduleBlock,
  type ScheduleBlockInput,
} from "@/lib/scheduling";
import { handleApiError } from "@/lib/api";

export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const user = await getSessionUser();
    if (!user) {
      return NextResponse.json({ error: "No autorizado" }, { status: 401 });
    }
    const { id } = await context.params;
    const block = getScheduleBlockById(Number(id));
    if (!block) {
      return NextResponse.json({ error: "Bloqueo no encontrado" }, { status: 404 });
    }
    return NextResponse.json({ block });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function PUT(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const user = await getSessionUser();
    if (!user) {
      return NextResponse.json({ error: "No autorizado" }, { status: 401 });
    }

    const { id } = await context.params;
    const blockId = Number(id);
    const body = (await req.json()) as Partial<ScheduleBlockInput>;

    if (
      !blockId ||
      !body.barberId ||
      !body.blockScope ||
      !body.blockType ||
      !body.startDatetime ||
      !body.endDatetime
    ) {
      return NextResponse.json(
        { error: "Faltan datos obligatorios para actualizar el bloqueo" },
        { status: 400 }
      );
    }

    const result = updateScheduleBlock(
      blockId,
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
      },
      user
    );

    if (result.requiresConfirmation) {
      return NextResponse.json(result, { status: 409 });
    }

    return NextResponse.json(result);
  } catch (err) {
    return handleApiError(err);
  }
}

export async function DELETE(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const user = await getSessionUser();
    if (!user) {
      return NextResponse.json({ error: "No autorizado" }, { status: 401 });
    }
    const { id } = await context.params;
    const result = deleteScheduleBlock(Number(id), user);
    return NextResponse.json(result);
  } catch (err) {
    return handleApiError(err);
  }
}
