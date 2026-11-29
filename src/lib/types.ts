export type UserRole = "admin" | "barber";

export type AppointmentStatus =
  | "pending_review"
  | "confirmed"
  | "rejected"
  | "cancelled_by_client"
  | "cancelled_by_barber";

export type PaymentStatus = "pending" | "verified" | "rejected" | "refunded";

export type BlockScope = "full_day" | "time_range";
export type BlockType = "one_time" | "recurring";
export type RecurrencePattern = "daily" | "weekly";

export interface User {
  id: number;
  name: string;
  email: string;
  role: UserRole;
  phone: string | null;
  specialty: string | null;
  active: number;
  created_at: string;
  updated_at: string;
}

export interface Service {
  id: number;
  name: string;
  description: string;
  duration_minutes: number;
  price: number;
  active: number;
  created_at: string;
}

export interface WorkingHour {
  id: number;
  barber_id: number;
  day_of_week: number; // 0 = Domingo ... 6 = Sábado
  start_time: string; // HH:mm
  end_time: string; // HH:mm
  is_working: number; // 0 | 1
  updated_at: string;
}

export interface ScheduleBlock {
  id: number;
  barber_id: number;
  barber_name?: string;
  block_scope: BlockScope;
  block_type: BlockType;
  start_datetime: string; // YYYY-MM-DDTHH:mm
  end_datetime: string; // YYYY-MM-DDTHH:mm
  recurrence_pattern: RecurrencePattern | null;
  recurrence_days: number[] | null;
  recurrence_until: string | null; // YYYY-MM-DD
  reason: string | null;
  is_active: number;
  created_by_user_id: number;
  created_by_name?: string;
  updated_by_user_id: number;
  updated_by_name?: string;
  created_at: string;
  updated_at: string;
}

export interface ExpandedBlockOccurrence {
  block_id: number;
  barber_id: number;
  barber_name?: string;
  block_scope: BlockScope;
  block_type: BlockType;
  date: string; // YYYY-MM-DD
  start_datetime: string; // YYYY-MM-DDTHH:mm
  end_datetime: string; // YYYY-MM-DDTHH:mm
  reason: string | null;
  recurrence_pattern: RecurrencePattern | null;
  recurrence_days: number[] | null;
  recurrence_until: string | null;
  created_by_name?: string;
}

export interface Appointment {
  id: number;
  booking_code: string;
  barber_id: number;
  barber_name?: string;
  service_id: number;
  service_name?: string;
  service_duration?: number;
  client_name: string;
  client_phone: string;
  client_email: string | null;
  start_datetime: string;
  end_datetime: string;
  status: AppointmentStatus;
  payment_status: PaymentStatus;
  payment_method: string;
  payment_reference: string | null;
  payment_receipt_url: string | null;
  payment_receipt_name: string | null;
  payment_amount: number;
  notes: string | null;
  expires_at: string | null;
  reschedule_count: number;
  cancelled_at: string | null;
  cancelled_by_user_id: number | null;
  cancelled_by_name?: string | null;
  cancelled_by_role: "admin" | "barber" | "client" | null;
  cancellation_reason: string | null;
  whatsapp_notified_at: string | null;
  reminder_sent_at?: string | null;
  created_at: string;
  updated_at: string;
}

export interface AppointmentCancellation {
  id: number;
  appointment_id: number;
  booking_code?: string;
  client_name?: string;
  client_phone?: string;
  start_datetime?: string;
  service_name?: string;
  previous_status: string;
  new_status: string;
  reason: string | null;
  cancelled_by_user_id: number | null;
  cancelled_by_name: string;
  cancelled_by_role: "admin" | "barber" | "client";
  cancelled_at: string;
  whatsapp_message: string | null;
  whatsapp_opened_at: string | null;
}

export interface AuditLog {
  id: number;
  entity_type: "appointment" | "schedule_block" | "working_hours";
  entity_id: number;
  action: string;
  performed_by_user_id: number | null;
  performed_by_name: string;
  details_json: string | null;
  created_at: string;
}

export interface TimeSlot {
  start_time: string; // HH:mm
  end_time: string; // HH:mm
  start_datetime: string; // YYYY-MM-DDTHH:mm
  end_datetime: string; // YYYY-MM-DDTHH:mm
  available: boolean;
  reason?: "booked" | "blocked" | "past" | "outside_hours";
  block_reason?: string | null;
}

export interface BlockConflictSummary {
  confirmedAppointments: Appointment[];
  pendingPaymentAppointments: Appointment[];
  totalAffected: number;
}

export interface BarberSettings {
  barber_id: number;
  auto_confirm_bookings: number; // 0 = revisión manual (default), 1 = auto-confirmar
  auto_expire_unpaid_minutes: number; // 0 = desactivado, 15 = 15 min sin comprobante
  reschedule_min_hours: number; // horas mínimas antes de la cita para reagendar
  owner_whatsapp: string;
  nequi_account: string;
  bancolombia_account: string;
  daviplata_account: string;
  account_holder_name: string;
  wa_notify_owner_new_booking: number;
  wa_auto_send_confirm: number;
  wa_auto_send_cancel: number;
  wa_auto_send_reminder: number;
  reminder_hours_before: number;
  client_notice_enabled: number;
  client_notice_title: string;
  client_notice_body: string;
  vip_pass_code: string;
  updated_at: string;
}

export interface PublicClientNotice {
  enabled: boolean;
  title: string;
  body: string;
}

export interface PublicPaymentAccounts {
  nequi_account: string;
  bancolombia_account: string;
  daviplata_account: string;
  account_holder_name: string;
}

export interface WhatsAppBotStatus {
  status: "disconnected" | "connecting" | "qr" | "connected";
  qrDataUrl: string | null;
  phone: string | null;
  lastError: string | null;
  connectedAt: string | null;
  sentCount: number;
  failedCount: number;
  queueLength: number;
}

export interface BatchCancelledNotification {
  appointment: Appointment;
  whatsappMessage: string;
  whatsappUrl: string;
}

export interface WaitlistEntry {
  id: number;
  barber_id: number;
  service_id: number;
  service_name?: string;
  desired_date: string; // YYYY-MM-DD
  preferred_time_note: string | null;
  client_name: string;
  client_phone: string;
  status: "waiting" | "notified" | "booked" | "expired";
  notified_at: string | null;
  created_at: string;
}
