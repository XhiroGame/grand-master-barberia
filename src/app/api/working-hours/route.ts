import { NextRequest, NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import { getWorkingHours, updateWorkingHours } from "@/lib/scheduling";
import { handleApiError } from "@/lib/api";

export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const barberId = Number(searchParams.get("barberId") || 1);
    const hours = getWorkingHours(barberId);
    return NextResponse.json({ workingHours: hours });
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
      hours?: Array<{
        day_of_week: number;
        start_time: string;
        end_time: string;
        is_working: number;
      }>;
    };

    if (!body.barberId || !Array.isArray(body.hours)) {
      return NextResponse.json({ error: "Datos inválidos" }, { status: 400 });
    }

    const updated = updateWorkingHours(Number(body.barberId), body.hours, user);
    return NextResponse.json({ workingHours: updated });
  } catch (err) {
    return handleApiError(err);
  }
}
