import { NextRequest, NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import { listAuditLogs, listCancellationHistory } from "@/lib/scheduling";
import { handleApiError } from "@/lib/api";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const user = await getSessionUser();
    if (!user) {
      return NextResponse.json({ error: "No autorizado" }, { status: 401 });
    }

    const { searchParams } = new URL(req.url);
    const appointmentId = searchParams.get("appointmentId")
      ? Number(searchParams.get("appointmentId"))
      : undefined;

    const cancellations = listCancellationHistory(appointmentId);
    const auditLogs = listAuditLogs(80);
    return NextResponse.json(
      { cancellations, auditLogs },
      { headers: { "Cache-Control": "no-store, no-cache, must-revalidate" } }
    );
  } catch (err) {
    return handleApiError(err);
  }
}
