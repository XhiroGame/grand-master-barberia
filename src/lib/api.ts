import { NextResponse } from "next/server";
import { DomainError } from "./scheduling";

export function handleApiError(err: unknown) {
  if (err instanceof DomainError) {
    return NextResponse.json(
      {
        error: err.message,
        code: err.code,
        details: err.details ?? null,
      },
      { status: err.statusCode }
    );
  }
  console.error("[API ERROR]", err);
  return NextResponse.json(
    {
      error: err instanceof Error ? err.message : "Error interno del servidor",
      code: "INTERNAL_ERROR",
    },
    { status: 500 }
  );
}
