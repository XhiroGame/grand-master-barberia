import { NextRequest, NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import { listServices, saveServices } from "@/lib/scheduling";
import { handleApiError } from "@/lib/api";

export const dynamic = "force-dynamic";

const NO_CACHE = { "Cache-Control": "no-store, no-cache, must-revalidate" };

export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const includeAll = searchParams.get("all") === "true";
    if (includeAll) {
      const user = await getSessionUser();
      if (!user) {
        return NextResponse.json({ error: "No autorizado" }, { status: 401 });
      }
      return NextResponse.json({ services: listServices(true) }, { headers: NO_CACHE });
    }
    return NextResponse.json({ services: listServices(false) }, { headers: NO_CACHE });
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
      services?: Array<{
        id?: number;
        name: string;
        description?: string;
        price: number;
        duration_minutes: number;
        active: number | boolean;
      }>;
    };

    if (!Array.isArray(body.services)) {
      return NextResponse.json(
        { error: "Lista de servicios inválida" },
        { status: 400 }
      );
    }

    const services = saveServices(body.services, user);
    return NextResponse.json({ services }, { headers: NO_CACHE });
  } catch (err) {
    return handleApiError(err);
  }
}
