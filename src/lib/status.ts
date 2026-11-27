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
      "bg-emerald-500/15 text-emerald-300 border border-emerald-500/40",
    calendarClass:
      "bg-emerald-500/18 border-l-4 border-emerald-400 text-emerald-100 hover:bg-emerald-500/28",
    dotColor: "#10B981",
    description: "Cita aprobada con pago verificado y horario reservado.",
  },
  pending_review: {
    label: "Pendiente de revisión",
    shortLabel: "Pendiente",
    badgeClass: "bg-amber-500/15 text-amber-300 border border-amber-500/40",
    calendarClass:
      "bg-amber-500/18 border-l-4 border-amber-400 text-amber-100 hover:bg-amber-500/28",
    dotColor: "#F59E0B",
    description: "Solicitud recibida esperando verificación de pago.",
  },
  rejected: {
    label: "Rechazada",
    shortLabel: "Rechazada",
    badgeClass: "bg-red-500/15 text-red-300 border border-red-500/40",
    calendarClass:
      "bg-red-500/15 border-l-4 border-red-400 text-red-200/90 hover:bg-red-500/25 opacity-80",
    dotColor: "#EF4444",
    description: "Solicitud rechazada; el horario quedó liberado.",
  },
  cancelled_by_client: {
    label: "Cancelada por el cliente",
    shortLabel: "Canc. cliente",
    badgeClass: "bg-sky-500/15 text-sky-300 border border-sky-500/40",
    calendarClass:
      "bg-sky-500/15 border-l-4 border-sky-400 text-sky-200/90 hover:bg-sky-500/25 opacity-85",
    dotColor: "#38BDF8",
    description: "El cliente canceló la reserva; el horario quedó liberado.",
  },
  cancelled_by_barber: {
    label: "Cancelada por barbero",
    shortLabel: "Canc. barbero",
    badgeClass: "bg-purple-500/15 text-purple-300 border border-purple-500/40",
    calendarClass:
      "bg-purple-500/18 border-l-4 border-purple-400 text-purple-100 hover:bg-purple-500/28",
    dotColor: "#A855F7",
    description:
      "Cancelada por el barbero/administrador. Permite notificar al cliente por WhatsApp.",
  },
};

export const BLOCKED_STATUS_META: StatusStyle = {
  label: "Horario bloqueado",
  shortLabel: "Bloqueado",
  badgeClass: "bg-rose-500/15 text-rose-300 border border-rose-400/50",
  calendarClass: "blocked-stripe border-l-4 border-rose-400 text-rose-100",
  dotColor: "#FB7185",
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
