import type { AppointmentStatus } from "./types";

export interface StatusStyle {
  label: string;
  shortLabel: string;
  badgeClass: string;
  calendarClass: string;
  dotColor: string;
  description: string;
}

export const APPOINTMENT_STATUS_META: Record<AppointmentStatus, StatusStyle> = {
  confirmed: {
    label: "Confirmada",
    shortLabel: "Confirmada",
    badgeClass:
      "bg-emerald-500/15 text-emerald-800 border border-emerald-600/35",
    calendarClass:
      "bg-emerald-50 border-l-4 border-emerald-600 text-emerald-950 hover:bg-emerald-100/80 shadow-xs",
    dotColor: "#059669",
    description: "Cita aprobada con pago verificado y horario reservado.",
  },
  pending_review: {
    label: "Pendiente de revisión",
    shortLabel: "Pendiente",
    badgeClass: "bg-amber-500/15 text-amber-800 border border-amber-600/35",
    calendarClass:
      "bg-amber-50 border-l-4 border-amber-500 text-amber-950 hover:bg-amber-100/80 shadow-xs",
    dotColor: "#D97706",
    description: "Solicitud recibida esperando verificación de pago.",
  },
  rejected: {
    label: "Rechazada",
    shortLabel: "Rechazada",
    badgeClass: "bg-red-500/12 text-red-800 border border-red-600/35",
    calendarClass:
      "bg-red-50 border-l-4 border-red-500 text-red-900 hover:bg-red-100/70 opacity-85",
    dotColor: "#DC2626",
    description: "Solicitud rechazada; el horario quedó liberado.",
  },
  cancelled_by_client: {
    label: "Cancelada por el cliente",
    shortLabel: "Canc. cliente",
    badgeClass: "bg-sky-500/15 text-sky-800 border border-sky-600/35",
    calendarClass:
      "bg-sky-50 border-l-4 border-sky-500 text-sky-950 hover:bg-sky-100/70 opacity-90",
    dotColor: "#0284C7",
    description: "El cliente canceló la reserva; el horario quedó liberado.",
  },
  cancelled_by_barber: {
    label: "Cancelada por barbero",
    shortLabel: "Canc. barbero",
    badgeClass: "bg-purple-500/15 text-purple-800 border border-purple-600/35",
    calendarClass:
      "bg-purple-50 border-l-4 border-purple-600 text-purple-950 hover:bg-purple-100/80",
    dotColor: "#7E22CE",
    description:
      "Cancelada por el barbero/administrador. Permite notificar al cliente por WhatsApp.",
  },
};

export const BLOCKED_STATUS_META: StatusStyle = {
  label: "Horario bloqueado",
  shortLabel: "Bloqueado",
  badgeClass: "bg-rose-500/15 text-rose-800 border border-rose-500/45",
  calendarClass: "blocked-stripe border-l-4 border-rose-500 text-rose-950",
  dotColor: "#E11D48",
  description: "Franja bloqueada por el barbero. No disponible para clientes.",
};

export function formatCurrencyCOP(amount: number): string {
  const formatted = new Intl.NumberFormat("es-CO", {
    style: "currency",
    currency: "COP",
    maximumFractionDigits: 0,
  }).format(amount);
  return `${formatted} COP`;
}
