import { NextResponse } from "next/server";
import { ensureSelfKeepAlive } from "@/lib/db";

export const dynamic = "force-dynamic";

export async function GET() {
  ensureSelfKeepAlive();
  return NextResponse.json(
    {
      ok: true,
      service: "grand-master-barberia",
      timestamp: new Date().toISOString(),
    },
    {
      status: 200,
      headers: { "Cache-Control": "no-store, no-cache, must-revalidate" },
    }
  );
}

export async function HEAD() {
  ensureSelfKeepAlive();
  return new NextResponse(null, {
    status: 200,
    headers: { "Cache-Control": "no-store, no-cache, must-revalidate" },
  });
}
