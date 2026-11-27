import { NextRequest, NextResponse } from "next/server";
import { getSessionUser, updateAdminCredentials } from "@/lib/auth";

export const dynamic = "force-dynamic";

export async function PUT(req: NextRequest) {
  try {
    const user = await getSessionUser();
    if (!user) {
      return NextResponse.json({ error: "No autorizado" }, { status: 401 });
    }

    const body = (await req.json()) as {
      currentPassword?: string;
      newEmail?: string;
      newPassword?: string;
    };

    if (!body.currentPassword) {
      return NextResponse.json(
        { error: "Ingresa tu contraseña actual para confirmar los cambios" },
        { status: 400 }
      );
    }

    const updated = updateAdminCredentials({
      userId: user.id,
      currentPassword: body.currentPassword,
      newEmail: body.newEmail,
      newPassword: body.newPassword,
    });

    return NextResponse.json(
      { user: updated },
      { headers: { "Cache-Control": "no-store, no-cache, must-revalidate" } }
    );
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "No se pudieron actualizar las credenciales";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
