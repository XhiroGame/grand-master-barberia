import { NextRequest, NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import { getCalendarSnapshot } from "@/lib/scheduling";
import { addDaysYMD, formatDateYMD, getWeekStartMonday } from "@/lib/datetime";
import { handleApiError } from "@/lib/api";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const user = await getSessionUser();
    if (!user) {
      return NextResponse.json({ error: "No autorizado" }, { status: 401 });
    }

    const { searchParams } = new URL(req.url);
    const defaultStart = getWeekStartMonday(formatDateYMD(new Date()));
    const startDate = searchParams.get("startDate") || defaultStart;
    const endDate = searchParams.get("endDate") || addDaysYMD(startDate, 6);
    const barberId = searchParams.get("barberId")
      ? Number(searchParams.get("barberId"))
      : undefined;

    const snapshot = getCalendarSnapshot({ startDate, endDate, barberId });
    return NextResponse.json(snapshot, {
      headers: { "Cache-Control": "no-store, no-cache, must-revalidate" },
    });
  } catch (err) {
    return handleApiError(err);
  }
}
