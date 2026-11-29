import crypto from "crypto";
import { getDb } from "./db";
import {
  addDaysYMD,
  addMinutesToLocalDateTime,
  buildWhatsAppCancellationMessage,
  buildWhatsAppUrl,
  enumerateDates,
  expandBlocksForRange,
  formatLocalDateTime,
  getWeekdayOfYMD,
  minutesToTime,
  rangesOverlap,
  timeToMinutes,
} from "./datetime";
import type {
  Appointment,
  AppointmentCancellation,
  AuditLog,
  BarberSettings,
  BatchCancelledNotification,
  BlockConflictSummary,
  BlockScope,
  BlockType,
  ExpandedBlockOccurrence,
  PublicClientNotice,
  PublicPaymentAccounts,
  RecurrencePattern,
  ScheduleBlock,
  Service,
  TimeSlot,
  User,
  WaitlistEntry,
  WorkingHour,
} from "./types";

export class DomainError extends Error {
  code: string;
  statusCode: number;
  details?: unknown;

  constructor(message: string, code: string, statusCode = 400, details?: unknown) {
    super(message);
    this.name = "DomainError";
    this.code = code;
    this.statusCode = statusCode;
    this.details = details;
  }
}

interface RawBlockRow {
  id: number;
  barber_id: number;
  barber_name?: string;
  block_scope: BlockScope;
  block_type: BlockType;
  start_datetime: string;
  end_datetime: string;
  recurrence_pattern: RecurrencePattern | null;
  recurrence_days: string | null;
  recurrence_until: string | null;
  reason: string | null;
  is_active: number;
  created_by_user_id: number;
  created_by_name?: string;
  updated_by_user_id: number;
  updated_by_name?: string;
  created_at: string;
  updated_at: string;
}

function hydrateBlock(row: RawBlockRow): ScheduleBlock {
  return {
    ...row,
    recurrence_days: row.recurrence_days ? (JSON.parse(row.recurrence_days) as number[]) : null,
  };
}

export function listBarbers(): User[] {
  const db = getDb();
  return db
    .prepare(
      `SELECT id, name, email, role, phone, specialty, active, created_at, updated_at
       FROM users WHERE active = 1 ORDER BY id ASC`
    )
    .all() as unknown as User[];
}

export function listServices(includeInactive = false): Service[] {
  const db = getDb();
  const sql = includeInactive
    ? `SELECT * FROM services ORDER BY id ASC`
    : `SELECT * FROM services WHERE active = 1 ORDER BY id ASC`;
  return db.prepare(sql).all() as unknown as Service[];
}

export function saveServices(
  items: Array<{
    id?: number;
    name: string;
    description?: string;
    price: number;
    duration_minutes: number;
    active: number | boolean;
  }>,
  actor: Pick<User, "id" | "name">
): Service[] {
  if (!Array.isArray(items) || items.length === 0) {
    throw new DomainError(
      "Debes mantener al menos un servicio activo.",
      "INVALID_SERVICES",
      400
    );
  }

  const normalized = items.map((item) => {
    const name = (item.name || "").trim();
    const description = (item.description || "").trim();
    const price = Math.round(Number(item.price));
    const duration = Number(item.duration_minutes) || 30;
    const active = item.active ? 1 : 0;

    if (name.length < 2) {
      throw new DomainError(
        "Cada servicio debe tener un nombre válido (mín. 2 caracteres).",
        "INVALID_SERVICE_NAME",
        400
      );
    }
    if (!Number.isFinite(price) || price < 0) {
      throw new DomainError(
        `El precio de "${name}" debe ser un valor válido.`,
        "INVALID_SERVICE_PRICE",
        400
      );
    }
    if (![15, 30, 45, 60, 90, 120].includes(duration)) {
      throw new DomainError(
        `La duración de "${name}" debe ser 15, 30, 45, 60, 90 o 120 minutos.`,
        "INVALID_SERVICE_DURATION",
        400
      );
    }
    return {
      id: item.id ? Number(item.id) : undefined,
      name,
      description,
      price,
      duration_minutes: duration,
      active,
    };
  });

  if (!normalized.some((s) => s.active === 1)) {
    throw new DomainError(
      "Debe haber al menos 1 servicio activo para que los clientes puedan agendar.",
      "NO_ACTIVE_SERVICE",
      400
    );
  }

  const db = getDb();
  const now = new Date().toISOString();
  db.exec("BEGIN IMMEDIATE;");
  try {
    const updateStmt = db.prepare(
      `UPDATE services
       SET name = ?, description = ?, price = ?, duration_minutes = ?, active = ?
       WHERE id = ?`
    );
    const insertStmt = db.prepare(
      `INSERT INTO services (name, description, duration_minutes, price, active, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`
    );

    for (const s of normalized) {
      if (s.id) {
        updateStmt.run(s.name, s.description, s.price, s.duration_minutes, s.active, s.id);
      } else {
        insertStmt.run(s.name, s.description, s.duration_minutes, s.price, s.active, now);
      }
    }

    db.prepare(
      `INSERT INTO audit_logs (entity_type, entity_id, action, performed_by_user_id, performed_by_name, details_json, created_at)
       VALUES ('working_hours', 0, 'services_updated', ?, ?, ?, ?)`
    ).run(
      actor.id,
      actor.name,
      JSON.stringify({ count: normalized.length }),
      now
    );

    db.exec("COMMIT;");
    return listServices(true);
  } catch (err) {
    db.exec("ROLLBACK;");
    throw err;
  }
}

export function getWorkingHours(barberId: number): WorkingHour[] {
  const db = getDb();
  return db
    .prepare(
      `SELECT * FROM working_hours WHERE barber_id = ? ORDER BY day_of_week ASC`
    )
    .all(barberId) as unknown as WorkingHour[];
}

export function getBarberSettings(barberId: number): BarberSettings {
  const db = getDb();
  const row = db
    .prepare(`SELECT * FROM barber_settings WHERE barber_id = ?`)
    .get(barberId) as unknown as Partial<BarberSettings> | undefined;

  if (row) {
    let vipCode = (row.vip_pass_code || "").trim();
    if (!vipCode) {
      vipCode = `GMVIP-${crypto.randomBytes(4).toString("hex").toUpperCase()}`;
      db.prepare(`UPDATE barber_settings SET vip_pass_code = ? WHERE barber_id = ?`).run(
        vipCode,
        barberId
      );
    }
    return {
      barber_id: barberId,
      auto_confirm_bookings: Number(row.auto_confirm_bookings ?? 0),
      auto_expire_unpaid_minutes: Number(row.auto_expire_unpaid_minutes ?? 15),
      reschedule_min_hours: Number(row.reschedule_min_hours ?? 2),
      owner_whatsapp: row.owner_whatsapp ?? "3001234567",
      nequi_account: row.nequi_account ?? "300 123 4567",
      bancolombia_account: row.bancolombia_account ?? "Ahorros · 000-123456-78",
      daviplata_account: row.daviplata_account ?? "300 123 4567",
      account_holder_name: row.account_holder_name ?? "Jhonatan Mier",
      wa_notify_owner_new_booking: Number(row.wa_notify_owner_new_booking ?? 1),
      wa_auto_send_confirm: Number(row.wa_auto_send_confirm ?? 1),
      wa_auto_send_cancel: Number(row.wa_auto_send_cancel ?? 1),
      wa_auto_send_reminder: Number(row.wa_auto_send_reminder ?? 1),
      reminder_hours_before: Number(row.reminder_hours_before ?? 2),
      client_notice_enabled: Number(row.client_notice_enabled ?? 0),
      client_notice_title: row.client_notice_title ?? "Avisos importantes · GrandMaster",
      client_notice_body: row.client_notice_body ?? "",
      vip_pass_code: vipCode,
      updated_at: row.updated_at ?? new Date().toISOString(),
    };
  }

  const now = new Date().toISOString();
  const initialVip = `GMVIP-${crypto.randomBytes(4).toString("hex").toUpperCase()}`;
  db.prepare(
    `INSERT OR IGNORE INTO barber_settings (
      barber_id, auto_confirm_bookings, auto_expire_unpaid_minutes, reschedule_min_hours,
      owner_whatsapp, nequi_account, bancolombia_account, daviplata_account, account_holder_name,
      wa_notify_owner_new_booking, wa_auto_send_confirm, wa_auto_send_cancel, wa_auto_send_reminder,
      reminder_hours_before, client_notice_enabled, client_notice_title, client_notice_body, vip_pass_code, updated_at
    ) VALUES (?, 0, 15, 2, '3001234567', '300 123 4567', 'Ahorros · 000-123456-78', '300 123 4567', 'Jhonatan Mier', 1, 1, 1, 1, 2, 0, 'Avisos importantes · GrandMaster', '', ?, ?)`
  ).run(barberId, initialVip, now);

  return {
    barber_id: barberId,
    auto_confirm_bookings: 0,
    auto_expire_unpaid_minutes: 15,
    reschedule_min_hours: 2,
    owner_whatsapp: "3001234567",
    nequi_account: "300 123 4567",
    bancolombia_account: "Ahorros · 000-123456-78",
    daviplata_account: "300 123 4567",
    account_holder_name: "Jhonatan Mier",
    wa_notify_owner_new_booking: 1,
    wa_auto_send_confirm: 1,
    wa_auto_send_cancel: 1,
    wa_auto_send_reminder: 1,
    reminder_hours_before: 2,
    client_notice_enabled: 0,
    client_notice_title: "Avisos importantes · GrandMaster",
    client_notice_body: "",
    vip_pass_code: initialVip,
    updated_at: now,
  };
}

export function isValidVipPassCode(barberId: number, code: string | null | undefined): boolean {
  const clean = (code || "").trim();
  if (!clean) return false;
  const s = getBarberSettings(barberId);
  return Boolean(s.vip_pass_code) && clean === s.vip_pass_code;
}

export function regenerateVipPassCode(
  barberId: number,
  actor: Pick<User, "id" | "name">
): BarberSettings {
  const db = getDb();
  getBarberSettings(barberId);
  const nextCode = `GMVIP-${crypto.randomBytes(4).toString("hex").toUpperCase()}`;
  const now = new Date().toISOString();
  db.prepare(
    `UPDATE barber_settings SET vip_pass_code = ?, updated_at = ? WHERE barber_id = ?`
  ).run(nextCode, now, barberId);
  db.prepare(
    `INSERT INTO audit_logs (entity_type, entity_id, action, performed_by_user_id, performed_by_name, details_json, created_at)
     VALUES ('working_hours', ?, 'vip_pass_regenerated', ?, ?, ?, ?)`
  ).run(barberId, actor.id, actor.name, JSON.stringify({ vip_pass_code: nextCode }), now);
  return getBarberSettings(barberId);
}

export function getPublicPaymentAccounts(barberId: number): PublicPaymentAccounts {
  const s = getBarberSettings(barberId);
  return {
    nequi_account: s.nequi_account,
    bancolombia_account: s.bancolombia_account,
    daviplata_account: s.daviplata_account,
    account_holder_name: s.account_holder_name,
  };
}

export function getPublicClientNotice(barberId: number): PublicClientNotice {
  const s = getBarberSettings(barberId);
  return {
    enabled: s.client_notice_enabled === 1 && s.client_notice_body.trim().length > 0,
    title: s.client_notice_title || "Avisos importantes · GrandMaster",
    body: s.client_notice_body.trim(),
  };
}

export function updateBarberSettings(
  barberId: number,
  patch: {
    auto_confirm_bookings?: number | boolean;
    auto_expire_unpaid_minutes?: number;
    reschedule_min_hours?: number;
    owner_whatsapp?: string;
    nequi_account?: string;
    bancolombia_account?: string;
    daviplata_account?: string;
    account_holder_name?: string;
    wa_notify_owner_new_booking?: number | boolean;
    wa_auto_send_confirm?: number | boolean;
    wa_auto_send_cancel?: number | boolean;
    wa_auto_send_reminder?: number | boolean;
    reminder_hours_before?: number;
    client_notice_enabled?: number | boolean;
    client_notice_title?: string;
    client_notice_body?: string;
  },
  actor: Pick<User, "id" | "name">
): BarberSettings {
  const current = getBarberSettings(barberId);
  const autoConfirm =
    patch.auto_confirm_bookings !== undefined
      ? patch.auto_confirm_bookings
        ? 1
        : 0
      : current.auto_confirm_bookings;
  const autoExpire =
    patch.auto_expire_unpaid_minutes !== undefined
      ? Number(patch.auto_expire_unpaid_minutes)
      : current.auto_expire_unpaid_minutes;
  const rescheduleMin =
    patch.reschedule_min_hours !== undefined
      ? Number(patch.reschedule_min_hours)
      : current.reschedule_min_hours;
  const ownerWhatsapp =
    patch.owner_whatsapp !== undefined
      ? patch.owner_whatsapp.trim()
      : current.owner_whatsapp;
  const nequiAccount =
    patch.nequi_account !== undefined
      ? patch.nequi_account.trim()
      : current.nequi_account;
  const bancolombiaAccount =
    patch.bancolombia_account !== undefined
      ? patch.bancolombia_account.trim()
      : current.bancolombia_account;
  const daviplataAccount =
    patch.daviplata_account !== undefined
      ? patch.daviplata_account.trim()
      : current.daviplata_account;
  const accountHolderName =
    patch.account_holder_name !== undefined
      ? patch.account_holder_name.trim() || "Jhonatan Mier"
      : current.account_holder_name;
  const waNotifyOwner =
    patch.wa_notify_owner_new_booking !== undefined
      ? patch.wa_notify_owner_new_booking
        ? 1
        : 0
      : current.wa_notify_owner_new_booking;
  const waAutoConfirm =
    patch.wa_auto_send_confirm !== undefined
      ? patch.wa_auto_send_confirm
        ? 1
        : 0
      : current.wa_auto_send_confirm;
  const waAutoCancel =
    patch.wa_auto_send_cancel !== undefined
      ? patch.wa_auto_send_cancel
        ? 1
        : 0
      : current.wa_auto_send_cancel;
  const waAutoReminder =
    patch.wa_auto_send_reminder !== undefined
      ? patch.wa_auto_send_reminder
        ? 1
        : 0
      : current.wa_auto_send_reminder;
  const reminderHours =
    patch.reminder_hours_before !== undefined
      ? Number(patch.reminder_hours_before)
      : current.reminder_hours_before;
  const clientNoticeEnabled =
    patch.client_notice_enabled !== undefined
      ? patch.client_notice_enabled
        ? 1
        : 0
      : current.client_notice_enabled;
  const clientNoticeTitle =
    patch.client_notice_title !== undefined
      ? patch.client_notice_title.trim() || "Avisos importantes · GrandMaster"
      : current.client_notice_title;
  const clientNoticeBody =
    patch.client_notice_body !== undefined
      ? patch.client_notice_body.trim()
      : current.client_notice_body;

  if (autoExpire < 0 || autoExpire > 1440) {
    throw new DomainError(
      "El tiempo de expiración debe estar entre 0 y 1440 minutos",
      "INVALID_SETTINGS",
      400
    );
  }
  if (rescheduleMin < 0 || rescheduleMin > 72) {
    throw new DomainError(
      "La antelación para reagendar debe estar entre 0 y 72 horas",
      "INVALID_SETTINGS",
      400
    );
  }
  if (reminderHours < 1 || reminderHours > 48) {
    throw new DomainError(
      "Las horas de recordatorio deben estar entre 1 y 48",
      "INVALID_SETTINGS",
      400
    );
  }

  const db = getDb();
  const now = new Date().toISOString();
  db.exec("BEGIN IMMEDIATE;");
  try {
    db.prepare(
      `INSERT INTO barber_settings (
        barber_id, auto_confirm_bookings, auto_expire_unpaid_minutes, reschedule_min_hours,
        owner_whatsapp, nequi_account, bancolombia_account, daviplata_account, account_holder_name,
        wa_notify_owner_new_booking, wa_auto_send_confirm, wa_auto_send_cancel, wa_auto_send_reminder,
        reminder_hours_before, client_notice_enabled, client_notice_title, client_notice_body, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(barber_id) DO UPDATE SET
        auto_confirm_bookings = excluded.auto_confirm_bookings,
        auto_expire_unpaid_minutes = excluded.auto_expire_unpaid_minutes,
        reschedule_min_hours = excluded.reschedule_min_hours,
        owner_whatsapp = excluded.owner_whatsapp,
        nequi_account = excluded.nequi_account,
        bancolombia_account = excluded.bancolombia_account,
        daviplata_account = excluded.daviplata_account,
        account_holder_name = excluded.account_holder_name,
        wa_notify_owner_new_booking = excluded.wa_notify_owner_new_booking,
        wa_auto_send_confirm = excluded.wa_auto_send_confirm,
        wa_auto_send_cancel = excluded.wa_auto_send_cancel,
        wa_auto_send_reminder = excluded.wa_auto_send_reminder,
        reminder_hours_before = excluded.reminder_hours_before,
        client_notice_enabled = excluded.client_notice_enabled,
        client_notice_title = excluded.client_notice_title,
        client_notice_body = excluded.client_notice_body,
        updated_at = excluded.updated_at`
    ).run(
      barberId,
      autoConfirm,
      autoExpire,
      rescheduleMin,
      ownerWhatsapp,
      nequiAccount,
      bancolombiaAccount,
      daviplataAccount,
      accountHolderName,
      waNotifyOwner,
      waAutoConfirm,
      waAutoCancel,
      waAutoReminder,
      reminderHours,
      clientNoticeEnabled,
      clientNoticeTitle,
      clientNoticeBody,
      now
    );

    db.prepare(
      `INSERT INTO audit_logs (entity_type, entity_id, action, performed_by_user_id, performed_by_name, details_json, created_at)
       VALUES ('working_hours', ?, 'settings_updated', ?, ?, ?, ?)`
    ).run(
      barberId,
      actor.id,
      actor.name,
      JSON.stringify({
        auto_confirm_bookings: autoConfirm,
        auto_expire_unpaid_minutes: autoExpire,
        reschedule_min_hours: rescheduleMin,
        owner_whatsapp: ownerWhatsapp,
        nequi_account: nequiAccount,
        bancolombia_account: bancolombiaAccount,
        daviplata_account: daviplataAccount,
        wa_notify_owner_new_booking: waNotifyOwner,
        wa_auto_send_confirm: waAutoConfirm,
        wa_auto_send_cancel: waAutoCancel,
        wa_auto_send_reminder: waAutoReminder,
        reminder_hours_before: reminderHours,
      }),
      now
    );

    db.exec("COMMIT;");
  } catch (err) {
    db.exec("ROLLBACK;");
    throw err;
  }

  return getBarberSettings(barberId);
}

/**
 * Finds confirmed appointments starting within the next `hoursBefore` hours
 * that haven't had a reminder sent yet.
 */
export function findUpcomingAppointmentsForReminder(
  barberId: number,
  hoursBefore: number,
  nowLocal?: string
): Appointment[] {
  const db = getDb();
  const nowStr = nowLocal ?? formatLocalDateTime(new Date());
  const nowMs = new Date(`${nowStr}:00`).getTime();
  const maxDate = new Date(nowMs + hoursBefore * 60 * 60_000);
  const pad = (n: number) => String(n).padStart(2, "0");
  const maxStr = `${maxDate.getFullYear()}-${pad(maxDate.getMonth() + 1)}-${pad(maxDate.getDate())}T${pad(maxDate.getHours())}:${pad(maxDate.getMinutes())}`;

  return db
    .prepare(
      `SELECT a.*, u.name AS barber_name, s.name AS service_name, s.duration_minutes AS service_duration
       FROM appointments a
       JOIN users u ON u.id = a.barber_id
       JOIN services s ON s.id = a.service_id
       WHERE a.barber_id = ?
         AND a.status = 'confirmed'
         AND a.reminder_sent_at IS NULL
         AND a.start_datetime > ?
         AND a.start_datetime <= ?
       ORDER BY a.start_datetime ASC`
    )
    .all(barberId, nowStr, maxStr) as unknown as Appointment[];
}

export function markReminderSent(appointmentId: number): void {
  const db = getDb();
  const now = new Date().toISOString();
  db.prepare(
    `UPDATE appointments SET reminder_sent_at = ?, updated_at = ? WHERE id = ?`
  ).run(now, now, appointmentId);
}

/**
 * Automatically expires pending_review appointments that had no payment receipt attached
 * once their expires_at deadline passes, freeing the slot without manual barber intervention.
 */
export function expireUnpaidAppointments(nowIso?: string): number {
  const db = getDb();
  const cutoff = nowIso ?? new Date().toISOString();
  const expired = db
    .prepare(
      `SELECT id, booking_code, client_name, status
       FROM appointments
       WHERE status = 'pending_review'
         AND payment_receipt_url IS NULL
         AND expires_at IS NOT NULL
         AND expires_at <= ?`
    )
    .all(cutoff) as unknown as Array<{
    id: number;
    booking_code: string;
    client_name: string;
    status: string;
  }>;

  if (expired.length === 0) return 0;

  const reason = "Expirada automáticamente por falta de comprobante de pago";
  db.exec("BEGIN IMMEDIATE;");
  try {
    const updateStmt = db.prepare(
      `UPDATE appointments
       SET status = 'rejected',
           payment_status = 'rejected',
           cancelled_at = ?,
           cancelled_by_role = 'admin',
           cancellation_reason = ?,
           updated_at = ?
       WHERE id = ? AND status = 'pending_review'`
    );
    const cancelStmt = db.prepare(
      `INSERT INTO appointment_cancellations (
        appointment_id, previous_status, new_status, reason,
        cancelled_by_user_id, cancelled_by_name, cancelled_by_role,
        cancelled_at, whatsapp_message, whatsapp_opened_at
      ) VALUES (?, ?, 'rejected', ?, NULL, 'Sistema automático', 'admin', ?, NULL, NULL)`
    );
    const auditStmt = db.prepare(
      `INSERT INTO audit_logs (entity_type, entity_id, action, performed_by_user_id, performed_by_name, details_json, created_at)
       VALUES ('appointment', ?, 'auto_expired', NULL, 'Sistema automático', ?, ?)`
    );

    for (const appt of expired) {
      updateStmt.run(cutoff, reason, cutoff, appt.id);
      cancelStmt.run(appt.id, appt.status, reason, cutoff);
      auditStmt.run(
        appt.id,
        JSON.stringify({ booking_code: appt.booking_code, reason }),
        cutoff
      );
    }

    db.exec("COMMIT;");
    return expired.length;
  } catch (err) {
    db.exec("ROLLBACK;");
    throw err;
  }
}

export function updateWorkingHours(
  barberId: number,
  hours: Array<{
    day_of_week: number;
    start_time: string;
    end_time: string;
    is_working: number;
  }>,
  actor: Pick<User, "id" | "name">
): WorkingHour[] {
  const db = getDb();
  const now = new Date().toISOString();

  for (const h of hours) {
    if (h.day_of_week < 0 || h.day_of_week > 6) {
      throw new DomainError("Día de la semana inválido", "INVALID_DAY", 400);
    }
    if (h.end_time <= h.start_time) {
      throw new DomainError(
        "La hora de finalización debe ser posterior a la hora de inicio",
        "INVALID_HOURS",
        400
      );
    }
  }

  db.exec("BEGIN IMMEDIATE;");
  try {
    const stmt = db.prepare(`
      INSERT INTO working_hours (barber_id, day_of_week, start_time, end_time, is_working, updated_at)
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(barber_id, day_of_week)
      DO UPDATE SET start_time = excluded.start_time, end_time = excluded.end_time,
                    is_working = excluded.is_working, updated_at = excluded.updated_at
    `);
    for (const h of hours) {
      stmt.run(barberId, h.day_of_week, h.start_time, h.end_time, h.is_working ? 1 : 0, now);
    }

    db.prepare(`
      INSERT INTO audit_logs (entity_type, entity_id, action, performed_by_user_id, performed_by_name, details_json, created_at)
      VALUES ('working_hours', ?, 'updated', ?, ?, ?, ?)
    `).run(barberId, actor.id, actor.name, JSON.stringify(hours), now);

    db.exec("COMMIT;");
  } catch (err) {
    db.exec("ROLLBACK;");
    throw err;
  }

  return getWorkingHours(barberId);
}

export function listScheduleBlocks(options?: {
  barberId?: number;
  includeInactive?: boolean;
}): ScheduleBlock[] {
  const db = getDb();
  const clauses: string[] = [];
  const params: (string | number)[] = [];

  if (options?.barberId) {
    clauses.push("b.barber_id = ?");
    params.push(options.barberId);
  }
  if (!options?.includeInactive) {
    clauses.push("b.is_active = 1");
  }

  const where = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
  const rows = db
    .prepare(
      `SELECT b.*,
              ub.name AS barber_name,
              uc.name AS created_by_name,
              uu.name AS updated_by_name
       FROM schedule_blocks b
       JOIN users ub ON ub.id = b.barber_id
       JOIN users uc ON uc.id = b.created_by_user_id
       JOIN users uu ON uu.id = b.updated_by_user_id
       ${where}
       ORDER BY b.start_datetime ASC`
    )
    .all(...params) as unknown as RawBlockRow[];

  return rows.map(hydrateBlock);
}

export function getScheduleBlockById(blockId: number): ScheduleBlock | null {
  const db = getDb();
  const row = db
    .prepare(
      `SELECT b.*,
              ub.name AS barber_name,
              uc.name AS created_by_name,
              uu.name AS updated_by_name
       FROM schedule_blocks b
       JOIN users ub ON ub.id = b.barber_id
       JOIN users uc ON uc.id = b.created_by_user_id
       JOIN users uu ON uu.id = b.updated_by_user_id
       WHERE b.id = ?`
    )
    .get(blockId) as unknown as RawBlockRow | undefined;

  return row ? hydrateBlock(row) : null;
}

export function listAppointments(options?: {
  barberId?: number;
  status?: string;
  startDate?: string;
  endDate?: string;
  search?: string;
}): Appointment[] {
  expireUnpaidAppointments();
  const db = getDb();
  const clauses: string[] = [];
  const params: (string | number)[] = [];

  if (options?.barberId) {
    clauses.push("a.barber_id = ?");
    params.push(options.barberId);
  }
  if (options?.status && options.status !== "all") {
    clauses.push("a.status = ?");
    params.push(options.status);
  }
  if (options?.startDate) {
    clauses.push("a.end_datetime >= ?");
    params.push(`${options.startDate}T00:00`);
  }
  if (options?.endDate) {
    clauses.push("a.start_datetime <= ?");
    params.push(`${options.endDate}T23:59`);
  }
  if (options?.search && options.search.trim().length > 0) {
    const q = `%${options.search.trim().toLowerCase()}%`;
    clauses.push(
      "(lower(a.client_name) LIKE ? OR lower(a.client_phone) LIKE ? OR lower(a.booking_code) LIKE ?)"
    );
    params.push(q, q, q);
  }

  const where = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
  return db
    .prepare(
      `SELECT a.*,
              u.name AS barber_name,
              s.name AS service_name,
              s.duration_minutes AS service_duration,
              uc.name AS cancelled_by_name
       FROM appointments a
       JOIN users u ON u.id = a.barber_id
       JOIN services s ON s.id = a.service_id
       LEFT JOIN users uc ON uc.id = a.cancelled_by_user_id
       ${where}
       ORDER BY a.start_datetime ASC`
    )
    .all(...params) as unknown as Appointment[];
}

export function getAppointmentById(appointmentId: number): Appointment | null {
  const db = getDb();
  const row = db
    .prepare(
      `SELECT a.*,
              u.name AS barber_name,
              s.name AS service_name,
              s.duration_minutes AS service_duration,
              uc.name AS cancelled_by_name
       FROM appointments a
       JOIN users u ON u.id = a.barber_id
       JOIN services s ON s.id = a.service_id
       LEFT JOIN users uc ON uc.id = a.cancelled_by_user_id
       WHERE a.id = ?`
    )
    .get(appointmentId) as unknown as Appointment | undefined;
  return row ?? null;
}

export function getAppointmentByCode(bookingCode: string): Appointment | null {
  const db = getDb();
  const row = db
    .prepare(
      `SELECT a.*,
              u.name AS barber_name,
              s.name AS service_name,
              s.duration_minutes AS service_duration,
              uc.name AS cancelled_by_name
       FROM appointments a
       JOIN users u ON u.id = a.barber_id
       JOIN services s ON s.id = a.service_id
       LEFT JOIN users uc ON uc.id = a.cancelled_by_user_id
       WHERE upper(a.booking_code) = upper(?)`
    )
    .get(bookingCode.trim()) as unknown as Appointment | undefined;
  return row ?? null;
}

export function getAvailableSlots(params: {
  barberId: number;
  date: string; // YYYY-MM-DD
  serviceId: number;
  nowLocal?: string; // YYYY-MM-DDTHH:mm override for testing
}): {
  date: string;
  isWorkingDay: boolean;
  isFullDayBlocked: boolean;
  fullDayBlockReason: string | null;
  workingHours: { start_time: string; end_time: string } | null;
  blocks: ExpandedBlockOccurrence[];
  slots: TimeSlot[];
} {
  expireUnpaidAppointments();
  const db = getDb();
  const service = db
    .prepare(`SELECT * FROM services WHERE id = ? AND active = 1`)
    .get(params.serviceId) as unknown as Service | undefined;

  if (!service) {
    throw new DomainError("Servicio no encontrado", "SERVICE_NOT_FOUND", 404);
  }

  const wd = getWeekdayOfYMD(params.date);
  const wh = db
    .prepare(
      `SELECT * FROM working_hours WHERE barber_id = ? AND day_of_week = ?`
    )
    .get(params.barberId, wd) as unknown as WorkingHour | undefined;

  const activeBlocks = listScheduleBlocks({ barberId: params.barberId });
  const rawDayBlocks = expandBlocksForRange(activeBlocks, params.date, params.date);
  const seenBlockKeys = new Set<string>();
  const dayBlocks = rawDayBlocks.filter((b) => {
    const key = `${b.start_datetime}|${b.end_datetime}|${b.reason ?? ""}`;
    if (seenBlockKeys.has(key)) return false;
    seenBlockKeys.add(key);
    return true;
  });

  if (!wh || !wh.is_working) {
    return {
      date: params.date,
      isWorkingDay: false,
      isFullDayBlocked: false,
      fullDayBlockReason: null,
      workingHours: null,
      blocks: dayBlocks,
      slots: [],
    };
  }

  const whStartDT = `${params.date}T${wh.start_time}`;
  const whEndDT = `${params.date}T${wh.end_time}`;

  const fullDayBlock = dayBlocks.find(
    (b) =>
      b.block_scope === "full_day" ||
      (b.start_datetime <= whStartDT && b.end_datetime >= whEndDT)
  );

  const activeAppointments = db
    .prepare(
      `SELECT start_datetime, end_datetime, status
       FROM appointments
       WHERE barber_id = ?
         AND status IN ('confirmed', 'pending_review')
         AND start_datetime < ?
         AND end_datetime > ?`
    )
    .all(params.barberId, `${params.date}T23:59`, `${params.date}T00:00`) as unknown as Array<{
    start_datetime: string;
    end_datetime: string;
    status: string;
  }>;

  const nowLocal = params.nowLocal ?? formatLocalDateTime(new Date());
  const startMin = timeToMinutes(wh.start_time);
  const endMin = timeToMinutes(wh.end_time);
  const duration = service.duration_minutes;
  const step = 30;
  const slots: TimeSlot[] = [];

  for (let m = startMin; m + duration <= endMin; m += step) {
    const startTime = minutesToTime(m);
    const endTime = minutesToTime(m + duration);
    const slotStart = `${params.date}T${startTime}`;
    const slotEnd = `${params.date}T${endTime}`;

    const matchingBlock = dayBlocks.find((b) =>
      rangesOverlap(slotStart, slotEnd, b.start_datetime, b.end_datetime)
    );
    if (matchingBlock) {
      slots.push({
        start_time: startTime,
        end_time: endTime,
        start_datetime: slotStart,
        end_datetime: slotEnd,
        available: false,
        reason: "blocked",
        block_reason: matchingBlock.reason,
      });
      continue;
    }

    const matchingAppt = activeAppointments.find((a) =>
      rangesOverlap(slotStart, slotEnd, a.start_datetime, a.end_datetime)
    );
    if (matchingAppt) {
      slots.push({
        start_time: startTime,
        end_time: endTime,
        start_datetime: slotStart,
        end_datetime: slotEnd,
        available: false,
        reason: "booked",
      });
      continue;
    }

    if (slotStart < nowLocal) {
      slots.push({
        start_time: startTime,
        end_time: endTime,
        start_datetime: slotStart,
        end_datetime: slotEnd,
        available: false,
        reason: "past",
      });
      continue;
    }

    slots.push({
      start_time: startTime,
      end_time: endTime,
      start_datetime: slotStart,
      end_datetime: slotEnd,
      available: true,
    });
  }

  return {
    date: params.date,
    isWorkingDay: true,
    isFullDayBlocked: Boolean(fullDayBlock),
    fullDayBlockReason: fullDayBlock?.reason ?? null,
    workingHours: { start_time: wh.start_time, end_time: wh.end_time },
    blocks: dayBlocks,
    slots,
  };
}

export interface DayAvailabilitySummary {
  date: string;
  isWorkingDay: boolean;
  isFullDayBlocked: boolean;
  fullDayBlockReason: string | null;
  partialBlocksCount: number;
  bookedCount: number;
  availableCount: number;
}

export function getAvailabilityRangeSummary(params: {
  barberId: number;
  serviceId: number;
  startDate: string;
  endDate: string;
  nowLocal?: string;
}): DayAvailabilitySummary[] {
  const dates = enumerateDates(params.startDate, params.endDate);
  return dates.map((date) => {
    const info = getAvailableSlots({
      barberId: params.barberId,
      serviceId: params.serviceId,
      date,
      nowLocal: params.nowLocal,
    });
    const availableCount = info.slots.filter((s) => s.available).length;
    const bookedCount = info.slots.filter((s) => s.reason === "booked").length;
    const partialBlocksCount = info.isFullDayBlocked ? 0 : info.blocks.length;
    return {
      date,
      isWorkingDay: info.isWorkingDay,
      isFullDayBlocked: info.isFullDayBlocked,
      fullDayBlockReason: info.fullDayBlockReason,
      partialBlocksCount,
      bookedCount,
      availableCount,
    };
  });
}

function generateBookingCode(): string {
  const num = crypto.randomInt(1000, 9999);
  const letters = "ABCDEFGHJKLMNPQRSTUVWXYZ";
  const c1 = letters[crypto.randomInt(0, letters.length)];
  const c2 = letters[crypto.randomInt(0, letters.length)];
  return `GM-${c1}${c2}${num}`;
}

export interface CreateAppointmentInput {
  barberId: number;
  serviceId: number;
  clientName: string;
  clientPhone: string;
  clientEmail?: string | null;
  startDatetime: string; // YYYY-MM-DDTHH:mm
  paymentMethod?: string;
  paymentReference?: string | null;
  paymentReceiptUrl?: string | null;
  paymentReceiptName?: string | null;
  notes?: string | null;
  confirmImmediately?: boolean;
  nowLocal?: string; // optional override for tests
}

export function createAppointment(input: CreateAppointmentInput): Appointment {
  expireUnpaidAppointments();
  const db = getDb();
  const clientName = input.clientName.trim();
  const clientPhone = input.clientPhone.replace(/[^\d]/g, "");

  if (clientName.length < 2) {
    throw new DomainError("Ingresa un nombre válido", "INVALID_NAME", 400);
  }
  if (!/^3\d{9}$/.test(clientPhone)) {
    throw new DomainError(
      "Ingresa un número celular colombiano válido de 10 dígitos (debe empezar por 3, ej. 3114567890)",
      "INVALID_PHONE",
      400
    );
  }
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(input.startDatetime)) {
    throw new DomainError("Formato de fecha y hora inválido", "INVALID_DATETIME", 400);
  }

  const now = new Date().toISOString();
  const nowLocal = input.nowLocal ?? formatLocalDateTime(new Date());

  if (input.startDatetime < nowLocal) {
    throw new DomainError(
      "No puedes agendar en una fecha u horario pasado",
      "PAST_SLOT",
      400
    );
  }

  db.exec("BEGIN IMMEDIATE;");
  try {
    const barber = db
      .prepare(`SELECT id, name FROM users WHERE id = ? AND active = 1`)
      .get(input.barberId) as { id: number; name: string } | undefined;
    if (!barber) {
      throw new DomainError("Barbero no disponible", "BARBER_NOT_FOUND", 404);
    }

    const service = db
      .prepare(`SELECT * FROM services WHERE id = ? AND active = 1`)
      .get(input.serviceId) as unknown as Service | undefined;
    if (!service) {
      throw new DomainError("Servicio no encontrado", "SERVICE_NOT_FOUND", 404);
    }

    const startDatetime = input.startDatetime;
    const endDatetime = addMinutesToLocalDateTime(startDatetime, service.duration_minutes);
    const datePart = startDatetime.slice(0, 10);
    const endDatePart = endDatetime.slice(0, 10);
    if (datePart !== endDatePart) {
      throw new DomainError(
        "La cita debe comenzar y finalizar el mismo día",
        "CROSS_DAY_APPOINTMENT",
        400
      );
    }

    // 1. Validate working hours
    const wd = getWeekdayOfYMD(datePart);
    const wh = db
      .prepare(`SELECT * FROM working_hours WHERE barber_id = ? AND day_of_week = ?`)
      .get(input.barberId, wd) as unknown as WorkingHour | undefined;

    if (!wh || !wh.is_working) {
      throw new DomainError(
        "El barbero no atiende ese día de la semana",
        "NON_WORKING_DAY",
        400
      );
    }
    const startTime = startDatetime.slice(11, 16);
    const endTime = endDatetime.slice(11, 16);
    if (startTime < wh.start_time || endTime > wh.end_time) {
      throw new DomainError(
        `El horario está fuera de la jornada laboral (${wh.start_time} - ${wh.end_time})`,
        "OUTSIDE_WORKING_HOURS",
        400
      );
    }

    // 2. Validate against ALL active blocks (one-time AND recurring)
    const activeBlocks = listScheduleBlocks({ barberId: input.barberId });
    const expandedBlocks = expandBlocksForRange(activeBlocks, datePart, datePart);
    const conflictingBlock = expandedBlocks.find((b) =>
      rangesOverlap(startDatetime, endDatetime, b.start_datetime, b.end_datetime)
    );
    if (conflictingBlock) {
      throw new DomainError(
        conflictingBlock.reason
          ? `Este horario se encuentra bloqueado (${conflictingBlock.reason}). Selecciona otro horario disponible.`
          : "Este horario se encuentra bloqueado por el barbero. Selecciona otro horario disponible.",
        "BLOCKED_SLOT",
        409,
        { block: conflictingBlock }
      );
    }

    // 3. Validate no duplicate appointment for the same client phone & overlapping time
    const normalizedDigits = clientPhone.replace(/[^\d]/g, "");
    const existingSameClient = db
      .prepare(
        `SELECT id, booking_code, client_phone, start_datetime, end_datetime
         FROM appointments
         WHERE status IN ('confirmed', 'pending_review')
           AND start_datetime < ?
           AND end_datetime > ?`
      )
      .all(endDatetime, startDatetime) as unknown as Array<{
      id: number;
      booking_code: string;
      client_phone: string;
      start_datetime: string;
      end_datetime: string;
    }>;

    const duplicateClient = existingSameClient.find(
      (a) => a.client_phone.replace(/[^\d]/g, "") === normalizedDigits
    );
    if (duplicateClient) {
      throw new DomainError(
        "Ya existe una cita registrada a tu número en ese horario",
        "DUPLICATE_APPOINTMENT",
        409
      );
    }

    // 4. Validate no overlap with any active appointment for the same barber
    const overlapping = db
      .prepare(
        `SELECT id, booking_code, status FROM appointments
         WHERE barber_id = ?
           AND status IN ('confirmed', 'pending_review')
           AND start_datetime < ?
           AND end_datetime > ?`
      )
      .get(input.barberId, endDatetime, startDatetime) as
      | { id: number; booking_code: string; status: string }
      | undefined;

    if (overlapping) {
      throw new DomainError(
        "Este horario ya fue reservado por otro cliente. Elige otro horario disponible.",
        "OVERLAPPING_APPOINTMENT",
        409
      );
    }

    // 5. Determine initial status and automatic expiration policy from barber settings
    const settings = getBarberSettings(input.barberId);
    const paymentMethod = input.paymentMethod?.trim() || "Nequi";
    const receiptUrl = input.paymentReceiptUrl?.trim() || null;
    const isAutoConfirm = Boolean(input.confirmImmediately) || settings.auto_confirm_bookings === 1;
    const initialStatus = isAutoConfirm ? "confirmed" : "pending_review";
    const initialPaymentStatus = isAutoConfirm ? "verified" : "pending";

    // Auto-expire only if pending_review, digital payment (not cash at shop), and no receipt uploaded
    const isCashAtShop = paymentMethod.toLowerCase().includes("efectivo");
    const expiresAt =
      !isAutoConfirm &&
      !receiptUrl &&
      !isCashAtShop &&
      settings.auto_expire_unpaid_minutes > 0
        ? new Date(Date.now() + settings.auto_expire_unpaid_minutes * 60_000).toISOString()
        : null;

    // Insert appointment (DB triggers also enforce non-overlap & one-time blocks)
    const bookingCode = generateBookingCode();
    const res = db
      .prepare(
        `INSERT INTO appointments (
          booking_code, barber_id, service_id, client_name, client_phone, client_email,
          start_datetime, end_datetime, status, payment_status, payment_method,
          payment_reference, payment_receipt_url, payment_receipt_name, payment_amount,
          notes, expires_at, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        bookingCode,
        input.barberId,
        input.serviceId,
        clientName,
        clientPhone,
        input.clientEmail?.trim() || null,
        startDatetime,
        endDatetime,
        initialStatus,
        initialPaymentStatus,
        paymentMethod,
        input.paymentReference?.trim() || null,
        receiptUrl,
        input.paymentReceiptName?.trim() || null,
        service.price,
        input.notes?.trim() || null,
        expiresAt,
        now,
        now
      );

    const appointmentId = Number(res.lastInsertRowid);

    db.prepare(
      `INSERT INTO audit_logs (entity_type, entity_id, action, performed_by_user_id, performed_by_name, details_json, created_at)
       VALUES ('appointment', ?, 'created', NULL, ?, ?, ?)`
    ).run(
      appointmentId,
      clientName,
      JSON.stringify({
        booking_code: bookingCode,
        start_datetime: startDatetime,
        end_datetime: endDatetime,
        service_id: service.id,
        payment_method: input.paymentMethod || "Transferencia",
      }),
      now
    );

    db.exec("COMMIT;");
    try {
      db.prepare(
        `UPDATE waitlist_entries
         SET status = 'booked'
         WHERE barber_id = ? AND desired_date = ? AND client_phone = ? AND status IN ('waiting', 'notified')`
      ).run(input.barberId, datePart, clientPhone);
    } catch {
      // ignore non-blocking waitlist status update
    }
    return getAppointmentById(appointmentId)!;
  } catch (err) {
    db.exec("ROLLBACK;");
    if (err instanceof DomainError) throw err;
    const msg = err instanceof Error ? err.message : "Error al crear la cita";
    if (msg.includes("Conflicto de horario")) {
      throw new DomainError(msg, "OVERLAPPING_APPOINTMENT", 409);
    }
    if (msg.includes("Horario bloqueado")) {
      throw new DomainError(msg, "BLOCKED_SLOT", 409);
    }
    throw err;
  }
}

export interface ScheduleBlockInput {
  barberId: number;
  blockScope: BlockScope;
  blockType: BlockType;
  startDatetime: string; // YYYY-MM-DDTHH:mm
  endDatetime: string; // YYYY-MM-DDTHH:mm
  recurrencePattern?: RecurrencePattern | null;
  recurrenceDays?: number[] | null;
  recurrenceUntil?: string | null; // YYYY-MM-DD
  reason?: string | null;
  forceWithWarning?: boolean;
  cancelAffectedAppointments?: boolean;
  cancellationReason?: string | null;
  bookingUrl?: string;
}

function normalizeBlockInput(input: ScheduleBlockInput): {
  barberId: number;
  blockScope: BlockScope;
  blockType: BlockType;
  startDatetime: string;
  endDatetime: string;
  recurrencePattern: RecurrencePattern | null;
  recurrenceDays: number[] | null;
  recurrenceUntil: string | null;
  reason: string | null;
} {
  let startDatetime = input.startDatetime;
  let endDatetime = input.endDatetime;

  if (input.blockScope === "full_day") {
    const sDate = startDatetime.slice(0, 10);
    const eDate = endDatetime.slice(0, 10) || sDate;
    startDatetime = `${sDate}T00:00`;
    endDatetime = `${eDate}T23:59`;
  }

  if (
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(startDatetime) ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(endDatetime)
  ) {
    throw new DomainError(
      "Formato de fecha y hora de bloqueo inválido",
      "INVALID_BLOCK_DATETIME",
      400
    );
  }

  if (endDatetime <= startDatetime) {
    throw new DomainError(
      "La fecha y hora de finalización debe ser posterior a la de inicio",
      "INVALID_BLOCK_RANGE",
      400
    );
  }

  let recurrencePattern: RecurrencePattern | null = null;
  let recurrenceDays: number[] | null = null;
  let recurrenceUntil: string | null = null;

  if (input.blockType === "recurring") {
    recurrencePattern = input.recurrencePattern ?? "weekly";
    if (recurrencePattern === "weekly") {
      const days =
        input.recurrenceDays && input.recurrenceDays.length > 0
          ? Array.from(new Set(input.recurrenceDays.filter((d) => d >= 0 && d <= 6))).sort()
          : [getWeekdayOfYMD(startDatetime.slice(0, 10))];
      if (days.length === 0) {
        throw new DomainError(
          "Selecciona al menos un día para el bloqueo recurrente semanal",
          "INVALID_RECURRENCE_DAYS",
          400
        );
      }
      recurrenceDays = days;
    }
    if (input.recurrenceUntil && input.recurrenceUntil.trim().length > 0) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(input.recurrenceUntil)) {
        throw new DomainError("Fecha límite de recurrencia inválida", "INVALID_RECURRENCE_UNTIL", 400);
      }
      if (input.recurrenceUntil < startDatetime.slice(0, 10)) {
        throw new DomainError(
          "La fecha límite de recurrencia debe ser igual o posterior a la fecha de inicio",
          "INVALID_RECURRENCE_UNTIL",
          400
        );
      }
      recurrenceUntil = input.recurrenceUntil;
    }
    // For recurring time_range blocks, start_time must be < end_time on the same day
    if (input.blockScope === "time_range") {
      const sTime = startDatetime.slice(11, 16);
      const eTime = endDatetime.slice(11, 16);
      if (eTime <= sTime) {
        throw new DomainError(
          "Para bloqueos recurrentes por horas, la hora de fin debe ser mayor a la hora de inicio",
          "INVALID_BLOCK_RANGE",
          400
        );
      }
    }
  }

  return {
    barberId: input.barberId,
    blockScope: input.blockScope,
    blockType: input.blockType,
    startDatetime,
    endDatetime,
    recurrencePattern,
    recurrenceDays,
    recurrenceUntil,
    reason: input.reason?.trim() || null,
  };
}

export function checkBlockConflicts(input: ScheduleBlockInput): BlockConflictSummary {
  const norm = normalizeBlockInput(input);
  const rangeStartDate = norm.startDatetime.slice(0, 10);
  const rangeEndDate =
    norm.blockType === "one_time"
      ? norm.endDatetime.slice(0, 10)
      : norm.recurrenceUntil ?? addDaysYMD(rangeStartDate, 180);

  const syntheticBlock: ScheduleBlock = {
    id: -1,
    barber_id: norm.barberId,
    block_scope: norm.blockScope,
    block_type: norm.blockType,
    start_datetime: norm.startDatetime,
    end_datetime: norm.endDatetime,
    recurrence_pattern: norm.recurrencePattern,
    recurrence_days: norm.recurrenceDays,
    recurrence_until: norm.recurrenceUntil,
    reason: norm.reason,
    is_active: 1,
    created_by_user_id: 0,
    updated_by_user_id: 0,
    created_at: "",
    updated_at: "",
  };

  const occurrences = expandBlocksForRange([syntheticBlock], rangeStartDate, rangeEndDate);
  if (occurrences.length === 0) {
    return {
      confirmedAppointments: [],
      pendingPaymentAppointments: [],
      totalAffected: 0,
    };
  }

  const candidateAppointments = listAppointments({
    barberId: norm.barberId,
    startDate: rangeStartDate,
    endDate: rangeEndDate,
  }).filter((a) => a.status === "confirmed" || a.status === "pending_review");

  const confirmedAppointments: Appointment[] = [];
  const pendingPaymentAppointments: Appointment[] = [];

  for (const appt of candidateAppointments) {
    const overlaps = occurrences.some((occ) =>
      rangesOverlap(appt.start_datetime, appt.end_datetime, occ.start_datetime, occ.end_datetime)
    );
    if (!overlaps) continue;
    if (appt.status === "confirmed") {
      confirmedAppointments.push(appt);
    } else if (appt.status === "pending_review") {
      pendingPaymentAppointments.push(appt);
    }
  }

  return {
    confirmedAppointments,
    pendingPaymentAppointments,
    totalAffected: confirmedAppointments.length + pendingPaymentAppointments.length,
  };
}

export function createScheduleBlock(
  input: ScheduleBlockInput,
  actor: Pick<User, "id" | "name"> & { role?: "admin" | "barber" }
): {
  saved: boolean;
  requiresConfirmation: boolean;
  conflicts: BlockConflictSummary;
  block: ScheduleBlock | null;
  batchNotifications: BatchCancelledNotification[];
} {
  const norm = normalizeBlockInput(input);
  const conflicts = checkBlockConflicts(input);
  const shouldCommitWithConflicts = Boolean(
    input.forceWithWarning || input.cancelAffectedAppointments
  );

  if (conflicts.totalAffected > 0 && !shouldCommitWithConflicts) {
    return {
      saved: false,
      requiresConfirmation: true,
      conflicts,
      block: null,
      batchNotifications: [],
    };
  }

  const db = getDb();
  const now = new Date().toISOString();
  const batchNotifications: BatchCancelledNotification[] = [];

  db.exec("BEGIN IMMEDIATE;");
  try {
    const res = db
      .prepare(
        `INSERT INTO schedule_blocks (
          barber_id, block_scope, block_type, start_datetime, end_datetime,
          recurrence_pattern, recurrence_days, recurrence_until, reason,
          is_active, created_by_user_id, updated_by_user_id, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?)`
      )
      .run(
        norm.barberId,
        norm.blockScope,
        norm.blockType,
        norm.startDatetime,
        norm.endDatetime,
        norm.recurrencePattern,
        norm.recurrenceDays ? JSON.stringify(norm.recurrenceDays) : null,
        norm.recurrenceUntil,
        norm.reason,
        actor.id,
        actor.id,
        now,
        now
      );

    const blockId = Number(res.lastInsertRowid);

    // Optional batch cancellation of affected appointments inside the same atomic transaction
    if (input.cancelAffectedAppointments && conflicts.totalAffected > 0) {
      const affected = [
        ...conflicts.confirmedAppointments,
        ...conflicts.pendingPaymentAppointments,
      ];
      const cancelReason =
        input.cancellationReason?.trim() ||
        norm.reason ||
        "Bloqueo de emergencia en la agenda del barbero";
      const bookingUrl = input.bookingUrl?.trim() || "http://localhost:3000/";
      const actorRole = actor.role ?? "admin";

      const updateApptStmt = db.prepare(
        `UPDATE appointments
         SET status = 'cancelled_by_barber',
             cancelled_at = ?,
             cancelled_by_user_id = ?,
             cancelled_by_role = ?,
             cancellation_reason = ?,
             updated_at = ?
         WHERE id = ?`
      );
      const insertCancelStmt = db.prepare(
        `INSERT INTO appointment_cancellations (
          appointment_id, previous_status, new_status, reason,
          cancelled_by_user_id, cancelled_by_name, cancelled_by_role,
          cancelled_at, whatsapp_message, whatsapp_opened_at
        ) VALUES (?, ?, 'cancelled_by_barber', ?, ?, ?, ?, ?, ?, NULL)`
      );
      const insertAuditApptStmt = db.prepare(
        `INSERT INTO audit_logs (entity_type, entity_id, action, performed_by_user_id, performed_by_name, details_json, created_at)
         VALUES ('appointment', ?, 'cancelled_by_barber', ?, ?, ?, ?)`
      );

      for (const appt of affected) {
        const whatsappMessage = buildWhatsAppCancellationMessage(
          appt.client_name,
          bookingUrl
        );
        const whatsappUrl = buildWhatsAppUrl(appt.client_phone, whatsappMessage);

        updateApptStmt.run(now, actor.id, actorRole, cancelReason, now, appt.id);
        insertCancelStmt.run(
          appt.id,
          appt.status,
          cancelReason,
          actor.id,
          actor.name,
          actorRole,
          now,
          whatsappMessage
        );
        insertAuditApptStmt.run(
          appt.id,
          actor.id,
          actor.name,
          JSON.stringify({
            booking_code: appt.booking_code,
            previous_status: appt.status,
            reason: cancelReason,
            triggered_by_block_id: blockId,
          }),
          now
        );

        batchNotifications.push({
          appointment: getAppointmentById(appt.id)!,
          whatsappMessage,
          whatsappUrl,
        });
      }
    }

    db.prepare(
      `INSERT INTO audit_logs (entity_type, entity_id, action, performed_by_user_id, performed_by_name, details_json, created_at)
       VALUES ('schedule_block', ?, 'created', ?, ?, ?, ?)`
    ).run(
      blockId,
      actor.id,
      actor.name,
      JSON.stringify({
        ...norm,
        forced_with_conflicts: conflicts.totalAffected > 0,
        affected_appointments: conflicts.totalAffected,
        batch_cancelled_count: batchNotifications.length,
      }),
      now
    );

    db.exec("COMMIT;");
    return {
      saved: true,
      requiresConfirmation: false,
      conflicts,
      block: getScheduleBlockById(blockId),
      batchNotifications,
    };
  } catch (err) {
    db.exec("ROLLBACK;");
    throw err;
  }
}

export function updateScheduleBlock(
  blockId: number,
  input: ScheduleBlockInput,
  actor: Pick<User, "id" | "name">
): {
  saved: boolean;
  requiresConfirmation: boolean;
  conflicts: BlockConflictSummary;
  block: ScheduleBlock | null;
} {
  const existing = getScheduleBlockById(blockId);
  if (!existing || !existing.is_active) {
    throw new DomainError("Bloqueo no encontrado", "BLOCK_NOT_FOUND", 404);
  }

  const norm = normalizeBlockInput(input);
  const conflicts = checkBlockConflicts(input);

  if (conflicts.totalAffected > 0 && !input.forceWithWarning) {
    return {
      saved: false,
      requiresConfirmation: true,
      conflicts,
      block: null,
    };
  }

  const db = getDb();
  const now = new Date().toISOString();

  db.exec("BEGIN IMMEDIATE;");
  try {
    db.prepare(
      `UPDATE schedule_blocks
       SET barber_id = ?, block_scope = ?, block_type = ?,
           start_datetime = ?, end_datetime = ?,
           recurrence_pattern = ?, recurrence_days = ?, recurrence_until = ?,
           reason = ?, updated_by_user_id = ?, updated_at = ?
       WHERE id = ?`
    ).run(
      norm.barberId,
      norm.blockScope,
      norm.blockType,
      norm.startDatetime,
      norm.endDatetime,
      norm.recurrencePattern,
      norm.recurrenceDays ? JSON.stringify(norm.recurrenceDays) : null,
      norm.recurrenceUntil,
      norm.reason,
      actor.id,
      now,
      blockId
    );

    db.prepare(
      `INSERT INTO audit_logs (entity_type, entity_id, action, performed_by_user_id, performed_by_name, details_json, created_at)
       VALUES ('schedule_block', ?, 'updated', ?, ?, ?, ?)`
    ).run(
      blockId,
      actor.id,
      actor.name,
      JSON.stringify({
        previous: {
          start_datetime: existing.start_datetime,
          end_datetime: existing.end_datetime,
          reason: existing.reason,
        },
        next: norm,
        forced_with_conflicts: conflicts.totalAffected > 0,
      }),
      now
    );

    db.exec("COMMIT;");
    return {
      saved: true,
      requiresConfirmation: false,
      conflicts,
      block: getScheduleBlockById(blockId),
    };
  } catch (err) {
    db.exec("ROLLBACK;");
    throw err;
  }
}

export function deleteScheduleBlock(
  blockId: number,
  actor: Pick<User, "id" | "name">
): { deleted: boolean; block: ScheduleBlock } {
  const existing = getScheduleBlockById(blockId);
  if (!existing || !existing.is_active) {
    throw new DomainError("Bloqueo no encontrado", "BLOCK_NOT_FOUND", 404);
  }

  const db = getDb();
  const now = new Date().toISOString();

  db.exec("BEGIN IMMEDIATE;");
  try {
    db.prepare(
      `UPDATE schedule_blocks SET is_active = 0, updated_by_user_id = ?, updated_at = ? WHERE id = ?`
    ).run(actor.id, now, blockId);

    db.prepare(
      `INSERT INTO audit_logs (entity_type, entity_id, action, performed_by_user_id, performed_by_name, details_json, created_at)
       VALUES ('schedule_block', ?, 'deleted', ?, ?, ?, ?)`
    ).run(
      blockId,
      actor.id,
      actor.name,
      JSON.stringify({
        start_datetime: existing.start_datetime,
        end_datetime: existing.end_datetime,
        reason: existing.reason,
      }),
      now
    );

    db.exec("COMMIT;");
    return { deleted: true, block: getScheduleBlockById(blockId)! };
  } catch (err) {
    db.exec("ROLLBACK;");
    throw err;
  }
}

export function submitClientVipPayment(params: {
  bookingCode: string;
  clientPhone: string;
  paymentMethod: string;
  paymentReceiptUrl?: string | null;
  paymentReceiptName?: string | null;
}): Appointment {
  const db = getDb();
  const existing = getAppointmentByCode(params.bookingCode);
  if (!existing) {
    throw new DomainError("No encontramos una reserva con ese código", "APPOINTMENT_NOT_FOUND", 404);
  }

  const inputDigits = params.clientPhone.replace(/[^\d]/g, "");
  const storedDigits = existing.client_phone.replace(/[^\d]/g, "");
  if (!inputDigits || inputDigits !== storedDigits) {
    throw new DomainError(
      "El número de WhatsApp no coincide con el registrado en esta reserva",
      "PHONE_MISMATCH",
      403
    );
  }

  if (existing.status !== "confirmed" && existing.status !== "pending_review") {
    throw new DomainError(
      "Solo puedes elegir forma de pago en citas activas o confirmadas",
      "INVALID_STATUS",
      409
    );
  }

  const method = (params.paymentMethod || "").trim();
  const isCash = method === "Efectivo en barbería";
  const receiptUrl = params.paymentReceiptUrl?.trim() || null;
  const receiptName = params.paymentReceiptName?.trim() || null;

  if (!isCash && !receiptUrl) {
    throw new DomainError(
      `Debes subir el comprobante de transferencia de ${method}`,
      "RECEIPT_REQUIRED",
      400
    );
  }
  if (receiptUrl && !/^\/api\/receipts\/receipt-[a-zA-Z0-9._-]+$/.test(receiptUrl)) {
    throw new DomainError("La ruta del comprobante de pago no es válida", "INVALID_RECEIPT", 400);
  }

  const now = new Date().toISOString();
  const nextNotes = isCash
    ? "Cliente VIP eligió pagar en efectivo al finalizar"
    : `Cliente VIP pagó por transferencia (${method}) al finalizar`;

  db.exec("BEGIN IMMEDIATE;");
  try {
    db.prepare(
      `UPDATE appointments
       SET payment_method = ?,
           payment_receipt_url = ?,
           payment_receipt_name = ?,
           notes = ?,
           expires_at = NULL,
           updated_at = ?
       WHERE id = ?`
    ).run(method, isCash ? null : receiptUrl, isCash ? null : receiptName, nextNotes, now, existing.id);

    db.prepare(
      `INSERT INTO audit_logs (entity_type, entity_id, action, performed_by_user_id, performed_by_name, details_json, created_at)
       VALUES ('appointment', ?, 'client_payment_updated', NULL, ?, ?, ?)`
    ).run(
      existing.id,
      existing.client_name,
      JSON.stringify({ booking_code: existing.booking_code, payment_method: method, has_receipt: Boolean(receiptUrl) }),
      now
    );

    db.exec("COMMIT;");
    return getAppointmentById(existing.id)!;
  } catch (err) {
    db.exec("ROLLBACK;");
    throw err;
  }
}

export function cancelAppointmentByBarber(params: {
  appointmentId: number;
  reason: string;
  actor: Pick<User, "id" | "name" | "role">;
  bookingUrl: string;
}): {
  appointment: Appointment;
  cancellation: AppointmentCancellation;
  whatsappMessage: string;
  whatsappUrl: string;
  slotFreed: boolean;
} {
  const db = getDb();
  const reason = params.reason.trim();
  if (reason.length < 3) {
    throw new DomainError(
      "Por favor ingresa el motivo de la cancelación (mínimo 3 caracteres)",
      "REASON_REQUIRED",
      400
    );
  }

  const now = new Date().toISOString();

  db.exec("BEGIN IMMEDIATE;");
  try {
    const existing = getAppointmentById(params.appointmentId);
    if (!existing) {
      throw new DomainError("Cita no encontrada", "APPOINTMENT_NOT_FOUND", 404);
    }

    if (existing.status !== "confirmed" && existing.status !== "pending_review") {
      throw new DomainError(
        "Solo se pueden cancelar citas solicitadas (pendientes) o confirmadas",
        "INVALID_STATUS_TRANSITION",
        409
      );
    }

    const whatsappMessage = buildWhatsAppCancellationMessage(
      existing.client_name,
      params.bookingUrl
    );
    const whatsappUrl = buildWhatsAppUrl(existing.client_phone, whatsappMessage);

    db.prepare(
      `UPDATE appointments
       SET status = 'cancelled_by_barber',
           cancelled_at = ?,
           cancelled_by_user_id = ?,
           cancelled_by_role = ?,
           cancellation_reason = ?,
           updated_at = ?
       WHERE id = ?`
    ).run(now, params.actor.id, params.actor.role, reason, now, params.appointmentId);

    const cancelRes = db
      .prepare(
        `INSERT INTO appointment_cancellations (
          appointment_id, previous_status, new_status, reason,
          cancelled_by_user_id, cancelled_by_name, cancelled_by_role,
          cancelled_at, whatsapp_message, whatsapp_opened_at
        ) VALUES (?, ?, 'cancelled_by_barber', ?, ?, ?, ?, ?, ?, NULL)`
      )
      .run(
        params.appointmentId,
        existing.status,
        reason,
        params.actor.id,
        params.actor.name,
        params.actor.role,
        now,
        whatsappMessage
      );

    db.prepare(
      `INSERT INTO audit_logs (entity_type, entity_id, action, performed_by_user_id, performed_by_name, details_json, created_at)
       VALUES ('appointment', ?, 'cancelled_by_barber', ?, ?, ?, ?)`
    ).run(
      params.appointmentId,
      params.actor.id,
      params.actor.name,
      JSON.stringify({
        booking_code: existing.booking_code,
        previous_status: existing.status,
        reason,
      }),
      now
    );

    db.exec("COMMIT;");

    // Check if the slot is now free (i.e. not covered by another active block)
    const datePart = existing.start_datetime.slice(0, 10);
    const blocks = listScheduleBlocks({ barberId: existing.barber_id });
    const expanded = expandBlocksForRange(blocks, datePart, datePart);
    const stillBlocked = expanded.some((b) =>
      rangesOverlap(existing.start_datetime, existing.end_datetime, b.start_datetime, b.end_datetime)
    );

    const cancellation = db
      .prepare(`SELECT * FROM appointment_cancellations WHERE id = ?`)
      .get(Number(cancelRes.lastInsertRowid)) as unknown as AppointmentCancellation;

    return {
      appointment: getAppointmentById(params.appointmentId)!,
      cancellation,
      whatsappMessage,
      whatsappUrl,
      slotFreed: !stillBlocked,
    };
  } catch (err) {
    db.exec("ROLLBACK;");
    throw err;
  }
}

export function cancelAppointmentByClient(params: {
  bookingCode: string;
  clientPhone: string;
  reason?: string;
}): { appointment: Appointment; slotFreed: boolean } {
  const db = getDb();
  const now = new Date().toISOString();

  db.exec("BEGIN IMMEDIATE;");
  try {
    const existing = getAppointmentByCode(params.bookingCode);
    if (!existing) {
      throw new DomainError("No encontramos una cita con ese código de reserva", "APPOINTMENT_NOT_FOUND", 404);
    }
    const cleanInput = params.clientPhone.replace(/[^\d]/g, "");
    const cleanSaved = existing.client_phone.replace(/[^\d]/g, "");
    if (!/^3\d{9}$/.test(cleanInput) || !cleanSaved.endsWith(cleanInput)) {
      throw new DomainError(
        "El teléfono no coincide con el registrado en la reserva (debe ser de 10 dígitos)",
        "PHONE_MISMATCH",
        403
      );
    }
    if (existing.status !== "confirmed" && existing.status !== "pending_review") {
      throw new DomainError(
        "Esta cita ya no se encuentra activa para cancelar",
        "INVALID_STATUS_TRANSITION",
        409
      );
    }

    const reason = params.reason?.trim() || "Cancelada por el cliente desde el portal";

    db.prepare(
      `UPDATE appointments
       SET status = 'cancelled_by_client',
           cancelled_at = ?,
           cancelled_by_user_id = NULL,
           cancelled_by_role = 'client',
           cancellation_reason = ?,
           updated_at = ?
       WHERE id = ?`
    ).run(now, reason, now, existing.id);

    db.prepare(
      `INSERT INTO appointment_cancellations (
        appointment_id, previous_status, new_status, reason,
        cancelled_by_user_id, cancelled_by_name, cancelled_by_role,
        cancelled_at, whatsapp_message, whatsapp_opened_at
      ) VALUES (?, ?, 'cancelled_by_client', ?, NULL, ?, 'client', ?, NULL, NULL)`
    ).run(existing.id, existing.status, reason, existing.client_name, now);

    db.prepare(
      `INSERT INTO audit_logs (entity_type, entity_id, action, performed_by_user_id, performed_by_name, details_json, created_at)
       VALUES ('appointment', ?, 'cancelled_by_client', NULL, ?, ?, ?)`
    ).run(
      existing.id,
      existing.client_name,
      JSON.stringify({ booking_code: existing.booking_code, reason }),
      now
    );

    db.exec("COMMIT;");

    const datePart = existing.start_datetime.slice(0, 10);
    const blocks = listScheduleBlocks({ barberId: existing.barber_id });
    const expanded = expandBlocksForRange(blocks, datePart, datePart);
    const stillBlocked = expanded.some((b) =>
      rangesOverlap(existing.start_datetime, existing.end_datetime, b.start_datetime, b.end_datetime)
    );

    return {
      appointment: getAppointmentById(existing.id)!,
      slotFreed: !stillBlocked,
    };
  } catch (err) {
    db.exec("ROLLBACK;");
    throw err;
  }
}

export function rescheduleAppointmentByClient(params: {
  bookingCode: string;
  clientPhone: string;
  newStartDatetime: string; // YYYY-MM-DDTHH:mm
  nowLocal?: string;
}): Appointment {
  expireUnpaidAppointments();
  const db = getDb();

  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(params.newStartDatetime)) {
    throw new DomainError("Formato de fecha y hora inválido", "INVALID_DATETIME", 400);
  }

  const now = new Date().toISOString();
  const nowLocal = params.nowLocal ?? formatLocalDateTime(new Date());

  if (params.newStartDatetime < nowLocal) {
    throw new DomainError(
      "No puedes reagendar a una fecha u horario pasado",
      "PAST_SLOT",
      400
    );
  }

  db.exec("BEGIN IMMEDIATE;");
  try {
    const existing = getAppointmentByCode(params.bookingCode);
    if (!existing) {
      throw new DomainError(
        "No encontramos una cita con ese código de reserva",
        "APPOINTMENT_NOT_FOUND",
        404
      );
    }

    const cleanInput = params.clientPhone.replace(/[^\d]/g, "");
    const cleanSaved = existing.client_phone.replace(/[^\d]/g, "");
    if (!/^3\d{9}$/.test(cleanInput) || !cleanSaved.endsWith(cleanInput)) {
      throw new DomainError(
        "El WhatsApp no coincide con el registrado en la reserva (debe ser de 10 dígitos)",
        "PHONE_MISMATCH",
        403
      );
    }

    if (existing.status !== "confirmed" && existing.status !== "pending_review") {
      throw new DomainError(
        "Solo puedes reagendar citas activas (pendientes o confirmadas)",
        "INVALID_STATUS_TRANSITION",
        409
      );
    }

    if ((existing.reschedule_count ?? 0) >= 1) {
      throw new DomainError(
        "Solo se permite reprogramar tu cita máximo 1 vez.",
        "MAX_RESCHEDULES_REACHED",
        409
      );
    }

    // Check minimum notice hours before the current appointment time
    const settings = getBarberSettings(existing.barber_id);
    if (settings.reschedule_min_hours > 0) {
      const minCutoff = addMinutesToLocalDateTime(
        nowLocal,
        settings.reschedule_min_hours * 60
      );
      if (existing.start_datetime < minCutoff) {
        throw new DomainError(
          `El reagendamiento automático requiere al menos ${settings.reschedule_min_hours} ${
            settings.reschedule_min_hours === 1 ? "hora" : "horas"
          } de anticipación antes de la cita.`,
          "RESCHEDULE_TOO_LATE",
          409
        );
      }
    }

    const duration = existing.service_duration ?? 30;
    const newStart = params.newStartDatetime;
    const newEnd = addMinutesToLocalDateTime(newStart, duration);
    const datePart = newStart.slice(0, 10);
    if (datePart !== newEnd.slice(0, 10)) {
      throw new DomainError(
        "La cita debe comenzar y finalizar el mismo día",
        "CROSS_DAY_APPOINTMENT",
        400
      );
    }

    // Validate working hours
    const wd = getWeekdayOfYMD(datePart);
    const wh = db
      .prepare(`SELECT * FROM working_hours WHERE barber_id = ? AND day_of_week = ?`)
      .get(existing.barber_id, wd) as unknown as WorkingHour | undefined;
    if (!wh || !wh.is_working) {
      throw new DomainError("El barbero no atiende ese día", "NON_WORKING_DAY", 400);
    }
    if (newStart.slice(11, 16) < wh.start_time || newEnd.slice(11, 16) > wh.end_time) {
      throw new DomainError(
        `El horario está fuera de la jornada laboral (${wh.start_time} - ${wh.end_time})`,
        "OUTSIDE_WORKING_HOURS",
        400
      );
    }

    // Validate against all active blocks (one-time & recurring)
    const activeBlocks = listScheduleBlocks({ barberId: existing.barber_id });
    const expandedBlocks = expandBlocksForRange(activeBlocks, datePart, datePart);
    const conflictingBlock = expandedBlocks.find((b) =>
      rangesOverlap(newStart, newEnd, b.start_datetime, b.end_datetime)
    );
    if (conflictingBlock) {
      throw new DomainError(
        conflictingBlock.reason
          ? `Ese horario se encuentra bloqueado (${conflictingBlock.reason}).`
          : "Ese horario se encuentra bloqueado por el barbero.",
        "BLOCKED_SLOT",
        409
      );
    }

    // Validate no overlap with any OTHER active appointment
    const overlapping = db
      .prepare(
        `SELECT id FROM appointments
         WHERE id != ?
           AND barber_id = ?
           AND status IN ('confirmed', 'pending_review')
           AND start_datetime < ?
           AND end_datetime > ?`
      )
      .get(existing.id, existing.barber_id, newEnd, newStart);
    if (overlapping) {
      throw new DomainError(
        "Ese horario ya fue reservado por otro cliente. Selecciona otro horario.",
        "OVERLAPPING_APPOINTMENT",
        409
      );
    }

    db.prepare(
      `UPDATE appointments
       SET start_datetime = ?,
           end_datetime = ?,
           reschedule_count = reschedule_count + 1,
           updated_at = ?
       WHERE id = ?`
    ).run(newStart, newEnd, now, existing.id);

    db.prepare(
      `INSERT INTO audit_logs (entity_type, entity_id, action, performed_by_user_id, performed_by_name, details_json, created_at)
       VALUES ('appointment', ?, 'rescheduled_by_client', NULL, ?, ?, ?)`
    ).run(
      existing.id,
      existing.client_name,
      JSON.stringify({
        booking_code: existing.booking_code,
        previous_start: existing.start_datetime,
        new_start: newStart,
      }),
      now
    );

    db.exec("COMMIT;");
    return getAppointmentById(existing.id)!;
  } catch (err) {
    db.exec("ROLLBACK;");
    if (err instanceof DomainError) throw err;
    const msg = err instanceof Error ? err.message : "Error al reagendar la cita";
    if (msg.includes("Conflicto de horario")) {
      throw new DomainError(msg, "OVERLAPPING_APPOINTMENT", 409);
    }
    if (msg.includes("Horario bloqueado")) {
      throw new DomainError(msg, "BLOCKED_SLOT", 409);
    }
    throw err;
  }
}

// ============================================================================
// LISTA DE ESPERA AUTOMÁTICA POR DÍA
// ============================================================================

export function addWaitlistEntry(input: {
  barberId: number;
  serviceId: number;
  desiredDate: string; // YYYY-MM-DD
  clientName: string;
  clientPhone: string;
  preferredTimeNote?: string | null;
}): WaitlistEntry {
  const db = getDb();
  const clientName = input.clientName.trim();
  const clientPhone = input.clientPhone.replace(/[^\d]/g, "");

  if (clientName.length < 2) {
    throw new DomainError("Ingresa tu nombre completo", "INVALID_NAME", 400);
  }
  if (!/^3\d{9}$/.test(clientPhone)) {
    throw new DomainError(
      "Ingresa un celular colombiano válido de 10 dígitos (empezando por 3)",
      "INVALID_PHONE",
      400
    );
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.desiredDate)) {
    throw new DomainError("Fecha inválida para lista de espera", "INVALID_DATE", 400);
  }

  const existing = db
    .prepare(
      `SELECT w.*, s.name AS service_name
       FROM waitlist_entries w
       JOIN services s ON s.id = w.service_id
       WHERE w.barber_id = ?
         AND w.desired_date = ?
         AND w.client_phone = ?
         AND w.status IN ('waiting', 'notified')
       LIMIT 1`
    )
    .get(input.barberId, input.desiredDate, clientPhone) as unknown as WaitlistEntry | undefined;

  if (existing) {
    return existing;
  }

  const now = new Date().toISOString();
  const res = db
    .prepare(
      `INSERT INTO waitlist_entries (
        barber_id, service_id, desired_date, preferred_time_note,
        client_name, client_phone, status, notified_at, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, 'waiting', NULL, ?)`
    )
    .run(
      input.barberId,
      input.serviceId,
      input.desiredDate,
      input.preferredTimeNote?.trim() || null,
      clientName,
      clientPhone,
      now
    );

  return db
    .prepare(
      `SELECT w.*, s.name AS service_name
       FROM waitlist_entries w
       JOIN services s ON s.id = w.service_id
       WHERE w.id = ?`
    )
    .get(Number(res.lastInsertRowid)) as unknown as WaitlistEntry;
}

export function listWaitlistEntries(options?: {
  barberId?: number;
  desiredDate?: string;
  onlyActive?: boolean;
}): WaitlistEntry[] {
  const db = getDb();
  const clauses: string[] = [];
  const params: (string | number)[] = [];

  if (options?.barberId) {
    clauses.push("w.barber_id = ?");
    params.push(options.barberId);
  }
  if (options?.desiredDate) {
    clauses.push("w.desired_date = ?");
    params.push(options.desiredDate);
  }
  if (options?.onlyActive) {
    clauses.push("w.status IN ('waiting', 'notified')");
  }

  const where = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
  return db
    .prepare(
      `SELECT w.*, s.name AS service_name
       FROM waitlist_entries w
       JOIN services s ON s.id = w.service_id
       ${where}
       ORDER BY w.desired_date ASC, w.created_at ASC`
    )
    .all(...params) as unknown as WaitlistEntry[];
}

export function markWaitlistEntryNotified(id: number): void {
  const db = getDb();
  db.prepare(
    `UPDATE waitlist_entries SET status = 'notified', notified_at = ? WHERE id = ?`
  ).run(new Date().toISOString(), id);
}

export function deleteWaitlistEntry(id: number): void {
  const db = getDb();
  db.prepare(`UPDATE waitlist_entries SET status = 'expired' WHERE id = ?`).run(id);
}

export function reviewAppointmentPayment(params: {
  appointmentId: number;
  decision: "confirm" | "reject";
  reason?: string;
  actor: Pick<User, "id" | "name" | "role">;
}): Appointment {
  const db = getDb();
  const now = new Date().toISOString();

  db.exec("BEGIN IMMEDIATE;");
  try {
    const existing = getAppointmentById(params.appointmentId);
    if (!existing) {
      throw new DomainError("Cita no encontrada", "APPOINTMENT_NOT_FOUND", 404);
    }
    if (existing.status !== "pending_review") {
      throw new DomainError(
        "Solo las citas pendientes de revisión pueden aprobarse o rechazarse",
        "INVALID_STATUS_TRANSITION",
        409
      );
    }

    if (params.decision === "confirm") {
      db.prepare(
        `UPDATE appointments
         SET status = 'confirmed', payment_status = 'verified', updated_at = ?
         WHERE id = ?`
      ).run(now, params.appointmentId);

      db.prepare(
        `INSERT INTO audit_logs (entity_type, entity_id, action, performed_by_user_id, performed_by_name, details_json, created_at)
         VALUES ('appointment', ?, 'confirmed', ?, ?, ?, ?)`
      ).run(
        params.appointmentId,
        params.actor.id,
        params.actor.name,
        JSON.stringify({ booking_code: existing.booking_code, payment_status: "verified" }),
        now
      );
    } else {
      const reason = params.reason?.trim() || "Comprobante de pago rechazado";
      db.prepare(
        `UPDATE appointments
         SET status = 'rejected',
             payment_status = 'rejected',
             cancelled_at = ?,
             cancelled_by_user_id = ?,
             cancelled_by_role = ?,
             cancellation_reason = ?,
             updated_at = ?
         WHERE id = ?`
      ).run(now, params.actor.id, params.actor.role, reason, now, params.appointmentId);

      db.prepare(
        `INSERT INTO appointment_cancellations (
          appointment_id, previous_status, new_status, reason,
          cancelled_by_user_id, cancelled_by_name, cancelled_by_role,
          cancelled_at, whatsapp_message, whatsapp_opened_at
        ) VALUES (?, ?, 'rejected', ?, ?, ?, ?, ?, NULL, NULL)`
      ).run(
        params.appointmentId,
        existing.status,
        reason,
        params.actor.id,
        params.actor.name,
        params.actor.role,
        now
      );

      db.prepare(
        `INSERT INTO audit_logs (entity_type, entity_id, action, performed_by_user_id, performed_by_name, details_json, created_at)
         VALUES ('appointment', ?, 'rejected', ?, ?, ?, ?)`
      ).run(
        params.appointmentId,
        params.actor.id,
        params.actor.name,
        JSON.stringify({ booking_code: existing.booking_code, reason }),
        now
      );
    }

    db.exec("COMMIT;");
    return getAppointmentById(params.appointmentId)!;
  } catch (err) {
    db.exec("ROLLBACK;");
    throw err;
  }
}

export function markWhatsAppNotified(
  appointmentId: number,
  actor: Pick<User, "id" | "name">
): Appointment {
  const db = getDb();
  const now = new Date().toISOString();
  const existing = getAppointmentById(appointmentId);
  if (!existing) {
    throw new DomainError("Cita no encontrada", "APPOINTMENT_NOT_FOUND", 404);
  }

  db.exec("BEGIN IMMEDIATE;");
  try {
    db.prepare(`UPDATE appointments SET whatsapp_notified_at = ?, updated_at = ? WHERE id = ?`).run(
      now,
      now,
      appointmentId
    );
    db.prepare(
      `UPDATE appointment_cancellations
       SET whatsapp_opened_at = ?
       WHERE id = (
         SELECT id FROM appointment_cancellations
         WHERE appointment_id = ?
         ORDER BY id DESC LIMIT 1
       )`
    ).run(now, appointmentId);

    db.prepare(
      `INSERT INTO audit_logs (entity_type, entity_id, action, performed_by_user_id, performed_by_name, details_json, created_at)
       VALUES ('appointment', ?, 'whatsapp_notified', ?, ?, ?, ?)`
    ).run(
      appointmentId,
      actor.id,
      actor.name,
      JSON.stringify({ booking_code: existing.booking_code, client_phone: existing.client_phone }),
      now
    );

    db.exec("COMMIT;");
    return getAppointmentById(appointmentId)!;
  } catch (err) {
    db.exec("ROLLBACK;");
    throw err;
  }
}

export function listCancellationHistory(appointmentId?: number): AppointmentCancellation[] {
  const db = getDb();
  const where = appointmentId ? "WHERE c.appointment_id = ?" : "";
  const params = appointmentId ? [appointmentId] : [];
  return db
    .prepare(
      `SELECT c.*,
              a.booking_code,
              a.client_name,
              a.client_phone,
              a.start_datetime,
              s.name AS service_name
       FROM appointment_cancellations c
       JOIN appointments a ON a.id = c.appointment_id
       JOIN services s ON s.id = a.service_id
       ${where}
       ORDER BY c.cancelled_at DESC, c.id DESC`
    )
    .all(...params) as unknown as AppointmentCancellation[];
}

export function listAuditLogs(limit = 60): AuditLog[] {
  const db = getDb();
  return db
    .prepare(`SELECT * FROM audit_logs ORDER BY created_at DESC, id DESC LIMIT ?`)
    .all(limit) as unknown as AuditLog[];
}

export function getCalendarSnapshot(params: {
  startDate: string;
  endDate: string;
  barberId?: number;
}) {
  const appointments = listAppointments({
    barberId: params.barberId,
    startDate: params.startDate,
    endDate: params.endDate,
  });
  const activeBlocks = listScheduleBlocks({ barberId: params.barberId });
  const blockOccurrences = expandBlocksForRange(activeBlocks, params.startDate, params.endDate);
  const barbers = listBarbers();
  const targetBarberId = params.barberId ?? barbers[0]?.id ?? 1;
  const workingHours = getWorkingHours(targetBarberId);

  return {
    startDate: params.startDate,
    endDate: params.endDate,
    appointments,
    blocks: activeBlocks,
    blockOccurrences,
    workingHours,
    barbers,
  };
}
