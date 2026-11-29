import { NextRequest, NextResponse } from "next/server";
import {
  getAvailabilityRangeSummary,
  getAvailableSlots,
  getPublicClientNotice,
  getPublicPaymentAccounts,
  getWorkingHours,
  isValidVipPassCode,
  listBarbers,
  listServices,
} from "@/lib/scheduling";
import { handleApiError } from "@/lib/api";

export const dynamic = "force-dynamic";

const NO_CACHE_HEADERS = {
  "Cache-Control": "no-store, no-cache, must-revalidate",
};

export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const barberId = Number(searchParams.get("barberId") || 0);
    const date = searchParams.get("date");
    const startDate = searchParams.get("startDate");
    const endDate = searchParams.get("endDate");
    const serviceId = Number(searchParams.get("serviceId") || 0);

    const barbers = listBarbers();
    const services = listServices();
    const effectiveBarberId = barberId || barbers[0]?.id || 1;
    const effectiveServiceId = serviceId || services[0]?.id || 1;

    if (startDate && endDate) {
      if (
        !/^\d{4}-\d{2}-\d{2}$/.test(startDate) ||
        !/^\d{4}-\d{2}-\d{2}$/.test(endDate)
      ) {
        return NextResponse.json(
          { error: "Rango de fechas inválido (esperado YYYY-MM-DD)" },
          { status: 400 }
        );
      }
      const days = getAvailabilityRangeSummary({
        barberId: effectiveBarberId,
        serviceId: effectiveServiceId,
        startDate,
        endDate,
      });
      return NextResponse.json({ days }, { headers: NO_CACHE_HEADERS });
    }

    if (!date) {
      const workingHours = getWorkingHours(effectiveBarberId);
      const paymentAccounts = getPublicPaymentAccounts(effectiveBarberId);
      const clientNotice = getPublicClientNotice(effectiveBarberId);
      const vipParam = searchParams.get("vip");
      const vipValid = isValidVipPassCode(effectiveBarberId, vipParam);
      return NextResponse.json(
        { barbers, services, workingHours, paymentAccounts, clientNotice, vipValid },
        { headers: NO_CACHE_HEADERS }
      );
    }

    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      return NextResponse.json(
        { error: "Fecha inválida (esperado YYYY-MM-DD)" },
        { status: 400 }
      );
    }

    const result = getAvailableSlots({
      barberId: effectiveBarberId,
      date,
      serviceId: effectiveServiceId,
    });

    return NextResponse.json(result, { headers: NO_CACHE_HEADERS });
  } catch (err) {
    return handleApiError(err);
  }
}
