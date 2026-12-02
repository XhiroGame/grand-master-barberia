import { beforeEach, describe, expect, it } from "vitest";
import { getDb, resetDbForTests } from "@/lib/db";
import {
  authenticateUser,
  createSession,
  deleteSession,
  getUserBySessionId,
  updateAdminCredentials,
} from "@/lib/auth";
import { decryptBuffer, encryptBuffer } from "@/lib/db-sync";
import {
  addWaitlistEntry,
  cancelAppointmentByBarber,
  cancelAppointmentByClient,
  createAppointment,
  createScheduleBlock,
  deleteScheduleBlock,
  deleteWaitlistEntry,
  DomainError,
  expireUnpaidAppointments,
  findUpcomingAppointmentsForReminder,
  getAppointmentByCode,
  getAvailabilityRangeSummary,
  getAvailableSlots,
  getBarberSettings,
  getCalendarSnapshot,
  getPublicClientNotice,
  getPublicPaymentAccounts,
  getWorkingHours,
  isValidVipPassCode,
  listAuditLogs,
  listBarbers,
  listCancellationHistory,
  listServices,
  listWaitlistEntries,
  markReminderSent,
  markWhatsAppNotified,
  regenerateVipPassCode,
  rescheduleAppointmentByClient,
  reviewAppointmentPayment,
  saveServices,
  submitClientVipPayment,
  updateBarberSettings,
  updateScheduleBlock,
  updateWorkingHours,
} from "@/lib/scheduling";
import {
  buildWhatsAppCancellationMessage,
  computeRestOfDayBlockPlan,
  formatDateYMD,
  formatLocalDateTime,
  formatWorkingHoursSummary,
} from "@/lib/datetime";
import {
  buildClientConfirmedMessage,
  buildClientReminderMessage,
  buildOwnerClientCancelledMessage,
  buildOwnerNewBookingMessage,
  buildOwnerRescheduledMessage,
  buildWaitlistSlotFreedMessage,
  buildWhatsAppStatusShareText,
  formatWhatsAppJid,
} from "@/lib/whatsapp-bot";

// Use a deterministic future week (Monday 2027-01-04 .. Sunday 2027-01-10)
const MON = "2027-01-04";
const TUE = "2027-01-05";
const WED = "2027-01-06";
const THU = "2027-01-07";
const FRI = "2027-01-08";
const SUN = "2027-01-10";
const NEXT_WED = "2027-01-13";
const NOW_LOCAL = "2027-01-04T07:00";

describe("Módulo de Disponibilidad, Bloqueos y Cancelación de Citas", () => {
  let adminUser: { id: number; name: string; role: "admin" | "barber" };
  let service30Id: number;
  let service60Id: number;

  beforeEach(() => {
    resetDbForTests(":memory:");
    const barbers = listBarbers();
    adminUser = { id: barbers[0].id, name: barbers[0].name, role: barbers[0].role };
    const services = listServices();
    service30Id = services[0].id;
    service60Id = services[1].id;
  });

  it("bloquea horas determinadas (ej. miércoles 14:00-16:00) e impide agendar a clientes y en BD", () => {
    const res = createScheduleBlock(
      {
        barberId: adminUser.id,
        blockScope: "time_range",
        blockType: "one_time",
        startDatetime: `${WED}T14:00`,
        endDatetime: `${WED}T16:00`,
        reason: "Ausencia personal miércoles tarde",
      },
      adminUser
    );
    expect(res.saved).toBe(true);
    expect(res.block?.reason).toBe("Ausencia personal miércoles tarde");

    // 30-min service slots: 12:00-14:00 is blocked by daily lunch, 14:00-16:00 blocked by one-time block; 11:30 and 16:00 available
    const avail30 = getAvailableSlots({
      barberId: adminUser.id,
      date: WED,
      serviceId: service30Id,
      nowLocal: NOW_LOCAL,
    });
    expect(avail30.slots.find((s) => s.start_time === "11:30")?.available).toBe(true);
    expect(avail30.slots.find((s) => s.start_time === "12:00")?.available).toBe(false);
    expect(avail30.slots.find((s) => s.start_time === "13:30")?.available).toBe(false);
    expect(avail30.slots.find((s) => s.start_time === "14:00")?.available).toBe(false);
    expect(avail30.slots.find((s) => s.start_time === "14:00")?.reason).toBe("blocked");
    expect(avail30.slots.find((s) => s.start_time === "15:30")?.available).toBe(false);
    expect(avail30.slots.find((s) => s.start_time === "16:00")?.available).toBe(true);

    // Partial-overlap test: block starting at 14:15 blocks the 14:00-14:30 slot too
    const db2 = getDb();
    const s60 = Number(
      db2
        .prepare(
          `INSERT INTO services (name, description, duration_minutes, price, active, created_at)
           VALUES ('Servicio 60m Test', '', 60, 45000, 1, ?)`
        )
        .run(new Date().toISOString()).lastInsertRowid
    );
    const avail60 = getAvailableSlots({
      barberId: adminUser.id,
      date: WED,
      serviceId: s60,
      nowLocal: NOW_LOCAL,
    });
    expect(avail60.slots.find((s) => s.start_time === "13:30")?.available).toBe(false);
    expect(avail60.slots.find((s) => s.start_time === "13:30")?.reason).toBe("blocked");

    // Backend must reject booking inside blocked slot
    expect(() =>
      createAppointment({
        barberId: adminUser.id,
        serviceId: service30Id,
        clientName: "Cliente Prueba",
        clientPhone: "3101112233",
        startDatetime: `${WED}T14:30`,
        nowLocal: NOW_LOCAL,
      })
    ).toThrowError(DomainError);

    // Database trigger must ALSO reject direct SQL insert into blocked range
    const db = getDb();
    expect(() =>
      db
        .prepare(
          `INSERT INTO appointments (
            booking_code, barber_id, service_id, client_name, client_phone,
            start_datetime, end_datetime, status, payment_status, payment_method,
            payment_amount, created_at, updated_at
          ) VALUES ('SQL-BLK1', ?, ?, 'SQL Directo', '3109998877', ?, ?, 'confirmed', 'verified', 'Nequi', 35000, ?, ?)`
        )
        .run(
          adminUser.id,
          service30Id,
          `${WED}T14:30`,
          `${WED}T15:00`,
          new Date().toISOString(),
          new Date().toISOString()
        )
    ).toThrow(/Horario bloqueado/);
  });

  it("bloquea un día completo y permite editar y eliminar el bloqueo liberando horarios", () => {
    const created = createScheduleBlock(
      {
        barberId: adminUser.id,
        blockScope: "full_day",
        blockType: "one_time",
        startDatetime: `${THU}T00:00`,
        endDatetime: `${THU}T23:59`,
        reason: "Día de mantenimiento",
      },
      adminUser
    );
    expect(created.saved).toBe(true);
    const blockId = created.block!.id;

    const availFull = getAvailableSlots({
      barberId: adminUser.id,
      date: THU,
      serviceId: service30Id,
      nowLocal: NOW_LOCAL,
    });
    expect(availFull.isFullDayBlocked).toBe(true);
    expect(availFull.slots.every((s) => !s.available)).toBe(true);

    // Edit block to only block 10:00-11:00
    const updated = updateScheduleBlock(
      blockId,
      {
        barberId: adminUser.id,
        blockScope: "time_range",
        blockType: "one_time",
        startDatetime: `${THU}T10:00`,
        endDatetime: `${THU}T11:00`,
        reason: "Reunión breve",
      },
      adminUser
    );
    expect(updated.saved).toBe(true);

    const availPartial = getAvailableSlots({
      barberId: adminUser.id,
      date: THU,
      serviceId: service30Id,
      nowLocal: NOW_LOCAL,
    });
    expect(availPartial.isFullDayBlocked).toBe(false);
    expect(availPartial.slots.find((s) => s.start_time === "09:00")?.available).toBe(true);
    expect(availPartial.slots.find((s) => s.start_time === "10:00")?.available).toBe(false);

    // Delete block -> 10:00 becomes available again
    deleteScheduleBlock(blockId, adminUser);
    const availAfterDelete = getAvailableSlots({
      barberId: adminUser.id,
      date: THU,
      serviceId: service30Id,
      nowLocal: NOW_LOCAL,
    });
    expect(availAfterDelete.slots.find((s) => s.start_time === "10:00")?.available).toBe(true);
  });

  it("crea bloqueos recurrentes semanales y bloquea todas las semanas correspondientes", () => {
    const created = createScheduleBlock(
      {
        barberId: adminUser.id,
        blockScope: "time_range",
        blockType: "recurring",
        startDatetime: `${WED}T14:00`,
        endDatetime: `${WED}T16:00`,
        recurrencePattern: "weekly",
        recurrenceDays: [3], // Miércoles
        recurrenceUntil: "2027-01-20",
        reason: "Capacitación semanal",
      },
      adminUser
    );
    expect(created.saved).toBe(true);

    // This Wednesday & Next Wednesday must be blocked
    const w1 = getAvailableSlots({
      barberId: adminUser.id,
      date: WED,
      serviceId: service30Id,
      nowLocal: NOW_LOCAL,
    });
    const w2 = getAvailableSlots({
      barberId: adminUser.id,
      date: NEXT_WED,
      serviceId: service30Id,
      nowLocal: NOW_LOCAL,
    });
    expect(w1.slots.find((s) => s.start_time === "14:00")?.available).toBe(false);
    expect(w2.slots.find((s) => s.start_time === "14:00")?.available).toBe(false);

    // Booking on next Wednesday 15:00 must fail
    expect(() =>
      createAppointment({
        barberId: adminUser.id,
        serviceId: service30Id,
        clientName: "Cliente Recurrente",
        clientPhone: "3102223344",
        startDatetime: `${NEXT_WED}T15:00`,
        nowLocal: NOW_LOCAL,
      })
    ).toThrow(/bloqueado/i);

    // After recurrenceUntil (2027-01-27 Wednesday) must be free
    const w4 = getAvailableSlots({
      barberId: adminUser.id,
      date: "2027-01-27",
      serviceId: service30Id,
      nowLocal: NOW_LOCAL,
    });
    expect(w4.slots.find((s) => s.start_time === "14:00")?.available).toBe(true);
  });

  it("advierte antes de bloquear si existen citas confirmadas o pendientes de pago", () => {
    // Create 1 confirmed appointment and 1 pending payment appointment on Friday
    const appt1 = createAppointment({
      barberId: adminUser.id,
      serviceId: service60Id,
      clientName: "Carlos Cliente",
      clientPhone: "3150001111",
      startDatetime: `${FRI}T09:00`,
      nowLocal: NOW_LOCAL,
    });
    reviewAppointmentPayment({
      appointmentId: appt1.id,
      decision: "confirm",
      actor: adminUser,
    });

    const appt2 = createAppointment({
      barberId: adminUser.id,
      serviceId: service30Id,
      clientName: "Luis Pendiente",
      clientPhone: "3150002222",
      startDatetime: `${FRI}T10:30`,
      nowLocal: NOW_LOCAL,
    });

    // Attempt block covering 08:30 - 12:00 WITHOUT forceWithWarning
    const warningResult = createScheduleBlock(
      {
        barberId: adminUser.id,
        blockScope: "time_range",
        blockType: "one_time",
        startDatetime: `${FRI}T08:30`,
        endDatetime: `${FRI}T12:00`,
        reason: "Emergencia",
        forceWithWarning: false,
      },
      adminUser
    );
    expect(warningResult.saved).toBe(false);
    expect(warningResult.requiresConfirmation).toBe(true);
    expect(warningResult.conflicts.confirmedAppointments.map((a) => a.id)).toContain(appt1.id);
    expect(warningResult.conflicts.pendingPaymentAppointments.map((a) => a.id)).toContain(appt2.id);

    // Confirming with forceWithWarning: true saves the block
    const forcedResult = createScheduleBlock(
      {
        barberId: adminUser.id,
        blockScope: "time_range",
        blockType: "one_time",
        startDatetime: `${FRI}T08:30`,
        endDatetime: `${FRI}T12:00`,
        reason: "Emergencia",
        forceWithWarning: true,
      },
      adminUser
    );
    expect(forcedResult.saved).toBe(true);
  });

  it("impide citas duplicadas, superpuestas y en días no laborales (backend y BD)", () => {
    // Sunday is closed
    expect(() =>
      createAppointment({
        barberId: adminUser.id,
        serviceId: service30Id,
        clientName: "Domingo Test",
        clientPhone: "3112223333",
        startDatetime: `${SUN}T10:00`,
        nowLocal: NOW_LOCAL,
      })
    ).toThrow(/no atiende/i);

    // Book 30-min appointment 09:00 - 09:30 on Tuesday
    const first = createAppointment({
      barberId: adminUser.id,
      serviceId: service60Id,
      clientName: "Primer Cliente",
      clientPhone: "3113334444",
      startDatetime: `${TUE}T09:00`,
      nowLocal: NOW_LOCAL,
    });
    expect(first.status).toBe("pending_review");

    // Duplicate same client same time
    expect(() =>
      createAppointment({
        barberId: adminUser.id,
        serviceId: service30Id,
        clientName: "Primer Cliente",
        clientPhone: "3113334444",
        startDatetime: `${TUE}T09:00`,
        nowLocal: NOW_LOCAL,
      })
    ).toThrow(/Ya existe una cita registrada/i);

    // Overlapping different client at 09:15
    expect(() =>
      createAppointment({
        barberId: adminUser.id,
        serviceId: service30Id,
        clientName: "Segundo Cliente",
        clientPhone: "3115556666",
        startDatetime: `${TUE}T09:15`,
        nowLocal: NOW_LOCAL,
      })
    ).toThrow(/ya fue reservado/i);

    // Direct SQL overlapping insert must be blocked by SQLite trigger
    const db = getDb();
    expect(() =>
      db
        .prepare(
          `INSERT INTO appointments (
            booking_code, barber_id, service_id, client_name, client_phone,
            start_datetime, end_datetime, status, payment_status, payment_method,
            payment_amount, created_at, updated_at
          ) VALUES ('SQL-OVL1', ?, ?, 'SQL Overlap', '3107778888', ?, ?, 'confirmed', 'verified', 'Nequi', 35000, ?, ?)`
        )
        .run(
          adminUser.id,
          service30Id,
          `${TUE}T09:15`,
          `${TUE}T09:45`,
          new Date().toISOString(),
          new Date().toISOString()
        )
    ).toThrow(/Conflicto de horario/);
  });

  it("cancela cita por el barbero, genera mensaje exacto de WhatsApp, libera horario si no hay bloqueo y conserva historial sin permitir DELETE", () => {
    const appt = createAppointment({
      barberId: adminUser.id,
      serviceId: service30Id,
      clientName: "Mateo Vargas",
      clientPhone: "3145556677",
      startDatetime: `${MON}T11:00`,
      nowLocal: NOW_LOCAL,
    });
    reviewAppointmentPayment({
      appointmentId: appt.id,
      decision: "confirm",
      actor: adminUser,
    });

    const bookingUrl = "https://eldorado.barber/agendar";
    const cancelRes = cancelAppointmentByBarber({
      appointmentId: appt.id,
      reason: "Inconveniente médico urgente",
      actor: adminUser,
      bookingUrl,
    });

    expect(cancelRes.appointment.status).toBe("cancelled_by_barber");
    expect(cancelRes.appointment.cancelled_by_user_id).toBe(adminUser.id);
    expect(cancelRes.appointment.cancelled_at).toBeTruthy();
    expect(cancelRes.appointment.cancellation_reason).toBe("Inconveniente médico urgente");
    expect(cancelRes.slotFreed).toBe(true);

    // Exact WhatsApp message verification
    const expectedMessage = buildWhatsAppCancellationMessage("Mateo Vargas", bookingUrl);
    expect(cancelRes.whatsappMessage).toBe(expectedMessage);
    expect(cancelRes.whatsappMessage).toContain("Hola, Mateo Vargas.");
    expect(cancelRes.whatsappMessage).toContain(bookingUrl);
    expect(cancelRes.whatsappUrl).toContain("https://wa.me/573145556677?text=");

    // Log WhatsApp opened
    const afterWa = markWhatsAppNotified(appt.id, adminUser);
    expect(afterWa.whatsapp_notified_at).toBeTruthy();

    // History preserved in appointment_cancellations & audit_logs
    const history = listCancellationHistory(appt.id);
    expect(history).toHaveLength(1);
    expect(history[0].cancelled_by_name).toBe(adminUser.name);
    expect(history[0].new_status).toBe("cancelled_by_barber");
    expect(listAuditLogs(20).length).toBeGreaterThan(0);

    // Slot is now free so another client can book Monday 11:00
    const newAppt = createAppointment({
      barberId: adminUser.id,
      serviceId: service30Id,
      clientName: "Nuevo Cliente",
      clientPhone: "3189990000",
      startDatetime: `${MON}T11:00`,
      nowLocal: NOW_LOCAL,
    });
    expect(newAppt.start_datetime).toBe(`${MON}T11:00`);

    // Deleting historical appointments MUST fail at database trigger level
    const db = getDb();
    expect(() => db.prepare("DELETE FROM appointments WHERE id = ?").run(appt.id)).toThrow(
      /No está permitido eliminar registros históricos de citas/
    );
  });

  it("al cancelar una cita cubierta por un bloqueo activo NO libera el horario", () => {
    const appt = createAppointment({
      barberId: adminUser.id,
      serviceId: service30Id,
      clientName: "Cliente Bloqueado",
      clientPhone: "3120009999",
      startDatetime: `${MON}T15:00`,
      nowLocal: NOW_LOCAL,
    });

    // Place block over 14:30-16:00 with warning confirmed
    createScheduleBlock(
      {
        barberId: adminUser.id,
        blockScope: "time_range",
        blockType: "one_time",
        startDatetime: `${MON}T14:30`,
        endDatetime: `${MON}T16:00`,
        reason: "Corte de energía",
        forceWithWarning: true,
      },
      adminUser
    );

    // Cancel appointment -> slotFreed must be false because block is still active
    const cancelRes = cancelAppointmentByBarber({
      appointmentId: appt.id,
      reason: "Corte de energía en el sector",
      actor: adminUser,
      bookingUrl: "http://localhost:3000/",
    });
    expect(cancelRes.slotFreed).toBe(false);

    // Slot must remain unavailable
    const avail = getAvailableSlots({
      barberId: adminUser.id,
      date: MON,
      serviceId: service30Id,
      nowLocal: NOW_LOCAL,
    });
    expect(avail.slots.find((s) => s.start_time === "15:00")?.available).toBe(false);
    expect(avail.slots.find((s) => s.start_time === "15:00")?.reason).toBe("blocked");
  });

  it("permite cancelación por el cliente y devuelve todos los estados en el calendario", () => {
    const appt = createAppointment({
      barberId: adminUser.id,
      serviceId: service30Id,
      clientName: "Cliente Autocancel",
      clientPhone: "3194445566",
      startDatetime: `${MON}T16:00`,
      nowLocal: NOW_LOCAL,
    });

    const cancelRes = cancelAppointmentByClient({
      bookingCode: appt.booking_code,
      clientPhone: "3194445566",
      reason: "No puedo asistir",
    });
    expect(cancelRes.appointment.status).toBe("cancelled_by_client");
    expect(cancelRes.slotFreed).toBe(true);

    const cal = getCalendarSnapshot({
      startDate: MON,
      endDate: SUN,
      barberId: adminUser.id,
    });
    expect(cal.appointments.some((a) => a.status === "cancelled_by_client")).toBe(true);
  });

  it("configura GrandMaster con Jhonatan Mier, corte mínimo $25.000 COP y comprobante de pago adjunto", () => {
    const barbers = listBarbers();
    expect(barbers).toHaveLength(1);
    expect(barbers[0].name).toBe("Jhonatan Mier");

    const services = listServices();
    expect(services).toHaveLength(2);
    expect(services[0].name).toBe("Corte");
    expect(services[0].price).toBe(25000);
    expect(services[0].duration_minutes).toBe(30);
    expect(services[1].name).toBe("Corte + Barba");
    expect(services[1].price).toBe(35000);
    expect(services[1].duration_minutes).toBe(30);

    const appt = createAppointment({
      barberId: barbers[0].id,
      serviceId: service30Id,
      clientName: "Andrés Cliente",
      clientPhone: "3101239876",
      startDatetime: `${MON}T09:00`,
      paymentMethod: "Nequi",
      paymentReceiptUrl: "/api/receipts/receipt-demo.png",
      paymentReceiptName: "comprobante-nequi.png",
      nowLocal: NOW_LOCAL,
    });
    expect(appt.booking_code.startsWith("GM-")).toBe(true);
    expect(appt.payment_amount).toBe(25000);
    expect(appt.payment_receipt_url).toBe("/api/receipts/receipt-demo.png");
    expect(appt.payment_receipt_name).toBe("comprobante-nequi.png");

    // Range summary reflects both booked slots and blocks across the week
    createScheduleBlock(
      {
        barberId: barbers[0].id,
        blockScope: "full_day",
        blockType: "one_time",
        startDatetime: `${TUE}T00:00`,
        endDatetime: `${TUE}T23:59`,
        reason: "Cierre temporal",
      },
      adminUser
    );
    const summary = getAvailabilityRangeSummary({
      barberId: barbers[0].id,
      serviceId: service30Id,
      startDate: MON,
      endDate: WED,
      nowLocal: NOW_LOCAL,
    });
    expect(summary.find((d) => d.date === MON)?.bookedCount).toBe(1);
    expect(summary.find((d) => d.date === TUE)?.isFullDayBlocked).toBe(true);
    expect(summary.find((d) => d.date === TUE)?.availableCount).toBe(0);
  });

  it("Nivel 1: expira automáticamente reservas sin comprobante, pero conserva las que tienen comprobante o pago en barbería", () => {
    const defaults = getBarberSettings(adminUser.id);
    expect(defaults.auto_confirm_bookings).toBe(0);
    expect(defaults.auto_expire_unpaid_minutes).toBe(15);
    expect(defaults.reschedule_min_hours).toBe(1);
    expect(defaults.reminder_hours_before).toBe(1.5);

    // 1. Transferencia sin comprobante -> debe tener expires_at
    const unpaid = createAppointment({
      barberId: adminUser.id,
      serviceId: service30Id,
      clientName: "Sin Comprobante",
      clientPhone: "3101001001",
      startDatetime: `${MON}T09:00`,
      paymentMethod: "Nequi",
      nowLocal: NOW_LOCAL,
    });
    expect(unpaid.status).toBe("pending_review");
    expect(unpaid.expires_at).toBeTruthy();

    // 2. Transferencia CON comprobante -> NO debe expirar
    const withReceipt = createAppointment({
      barberId: adminUser.id,
      serviceId: service30Id,
      clientName: "Con Comprobante",
      clientPhone: "3101001002",
      startDatetime: `${MON}T09:30`,
      paymentMethod: "Nequi",
      paymentReceiptUrl: "/api/receipts/test-ok.png",
      paymentReceiptName: "pago.png",
      nowLocal: NOW_LOCAL,
    });
    expect(withReceipt.expires_at).toBeNull();

    // 3. Efectivo en barbería -> NO debe expirar
    const cash = createAppointment({
      barberId: adminUser.id,
      serviceId: service30Id,
      clientName: "Pago Efectivo",
      clientPhone: "3101001003",
      startDatetime: `${MON}T10:00`,
      paymentMethod: "Efectivo en barbería",
      nowLocal: NOW_LOCAL,
    });
    expect(cash.expires_at).toBeNull();

    // Simular que ya pasaron > 15 minutos
    const futureIso = new Date(Date.now() + 20 * 60_000).toISOString();
    const expiredCount = expireUnpaidAppointments(futureIso);
    expect(expiredCount).toBe(1);

    // La sin comprobante pasa a rejected y libera el horario 09:00
    const reloadedUnpaid = getAppointmentByCode(unpaid.booking_code);
    expect(reloadedUnpaid?.status).toBe("rejected");
    expect(reloadedUnpaid?.payment_status).toBe("rejected");
    expect(reloadedUnpaid?.cancellation_reason).toMatch(/expirada automáticamente/i);

    const reloadedReceipt = getAppointmentByCode(withReceipt.booking_code);
    expect(reloadedReceipt?.status).toBe("pending_review");

    const reloadedCash = getAppointmentByCode(cash.booking_code);
    expect(reloadedCash?.status).toBe("pending_review");

    const avail = getAvailableSlots({
      barberId: adminUser.id,
      date: MON,
      serviceId: service30Id,
      nowLocal: NOW_LOCAL,
    });
    expect(avail.slots.find((s) => s.start_time === "09:00")?.available).toBe(true);
    expect(avail.slots.find((s) => s.start_time === "09:30")?.available).toBe(false);
    expect(avail.slots.find((s) => s.start_time === "10:00")?.available).toBe(false);
  });

  it("Nivel 1: permite al cliente reagendar su cita conservando su pago y respetando bloqueos y antelación mínima", () => {
    const appt = createAppointment({
      barberId: adminUser.id,
      serviceId: service30Id,
      clientName: "Juan Reagendar",
      clientPhone: "3129998877",
      startDatetime: `${MON}T11:00`,
      paymentMethod: "Nequi",
      paymentReceiptUrl: "/api/receipts/juan.png",
      paymentReceiptName: "juan.png",
      nowLocal: NOW_LOCAL,
    });
    reviewAppointmentPayment({
      appointmentId: appt.id,
      decision: "confirm",
      actor: adminUser,
    });

    // Bloquear martes 14:00-15:00
    createScheduleBlock(
      {
        barberId: adminUser.id,
        blockScope: "time_range",
        blockType: "one_time",
        startDatetime: `${TUE}T14:00`,
        endDatetime: `${TUE}T15:00`,
        reason: "Bloqueo de prueba",
      },
      adminUser
    );

    // No puede reagendar con WhatsApp incorrecto
    expect(() =>
      rescheduleAppointmentByClient({
        bookingCode: appt.booking_code,
        clientPhone: "3000000000",
        newStartDatetime: `${TUE}T10:00`,
        nowLocal: NOW_LOCAL,
      })
    ).toThrow(/WhatsApp no coincide/i);

    // No puede reagendar a un horario bloqueado
    expect(() =>
      rescheduleAppointmentByClient({
        bookingCode: appt.booking_code,
        clientPhone: "3129998877",
        newStartDatetime: `${TUE}T14:00`,
        nowLocal: NOW_LOCAL,
      })
    ).toThrow(/bloqueado/i);

    // No puede reagendar si falta menos de 1 hora para la cita original (10:15 vs 11:00)
    expect(() =>
      rescheduleAppointmentByClient({
        bookingCode: appt.booking_code,
        clientPhone: "3129998877",
        newStartDatetime: `${TUE}T10:00`,
        nowLocal: `${MON}T10:15`,
      })
    ).toThrow(/1 hora/i);

    // Reagendamiento válido a martes 10:00 -> conserva estado confirmed, pago verified y comprobante
    const moved = rescheduleAppointmentByClient({
      bookingCode: appt.booking_code,
      clientPhone: "3129998877",
      newStartDatetime: `${TUE}T10:00`,
      nowLocal: NOW_LOCAL,
    });
    expect(moved.start_datetime).toBe(`${TUE}T10:00`);
    expect(moved.end_datetime).toBe(`${TUE}T10:30`);
    expect(moved.status).toBe("confirmed");
    expect(moved.payment_status).toBe("verified");
    expect(moved.payment_receipt_url).toBe("/api/receipts/juan.png");
    expect(moved.reschedule_count).toBe(1);

    // El horario anterior (lunes 11:00) debe quedar libre
    const monAvail = getAvailableSlots({
      barberId: adminUser.id,
      date: MON,
      serviceId: service30Id,
      nowLocal: NOW_LOCAL,
    });
    expect(monAvail.slots.find((s) => s.start_time === "11:00")?.available).toBe(true);
  });

  it("Nivel 1: bloqueo de emergencia con cancelación en lote cancela citas afectadas y genera enlaces de WhatsApp", () => {
    const a1 = createAppointment({
      barberId: adminUser.id,
      serviceId: service30Id,
      clientName: "Cliente Lote 1",
      clientPhone: "3151112233",
      startDatetime: `${FRI}T14:00`,
      paymentMethod: "Efectivo en barbería",
      nowLocal: NOW_LOCAL,
    });
    reviewAppointmentPayment({
      appointmentId: a1.id,
      decision: "confirm",
      actor: adminUser,
    });

    const a2 = createAppointment({
      barberId: adminUser.id,
      serviceId: service30Id,
      clientName: "Cliente Lote 2",
      clientPhone: "3154445566",
      startDatetime: `${FRI}T15:00`,
      paymentMethod: "Nequi",
      paymentReceiptUrl: "/api/receipts/lote2.png",
      nowLocal: NOW_LOCAL,
    });

    const res = createScheduleBlock(
      {
        barberId: adminUser.id,
        blockScope: "time_range",
        blockType: "one_time",
        startDatetime: `${FRI}T13:30`,
        endDatetime: `${FRI}T18:00`,
        reason: "Cierre de emergencia",
        forceWithWarning: true,
        cancelAffectedAppointments: true,
        cancellationReason: "Emergencia familiar del barbero",
        bookingUrl: "https://grandmaster.barber/",
      },
      adminUser
    );

    expect(res.saved).toBe(true);
    expect(res.batchNotifications).toHaveLength(2);
    expect(res.batchNotifications.map((n) => n.appointment.id).sort()).toEqual(
      [a1.id, a2.id].sort()
    );
    expect(res.batchNotifications[0].whatsappUrl).toContain("https://wa.me/57");
    expect(res.batchNotifications[0].whatsappMessage).toContain("https://grandmaster.barber/");

    expect(getAppointmentByCode(a1.booking_code)?.status).toBe("cancelled_by_barber");
    expect(getAppointmentByCode(a2.booking_code)?.status).toBe("cancelled_by_barber");
    expect(listCancellationHistory().length).toBeGreaterThanOrEqual(2);
  });

  it("Nivel 1: actualizar configuración permite activar auto-confirmación opcional cuando el dueño lo decida", () => {
    const updated = updateBarberSettings(
      adminUser.id,
      {
        auto_confirm_bookings: 1,
        auto_expire_unpaid_minutes: 30,
        reschedule_min_hours: 1,
      },
      adminUser
    );
    expect(updated.auto_confirm_bookings).toBe(1);
    expect(updated.auto_expire_unpaid_minutes).toBe(30);
    expect(updated.reschedule_min_hours).toBe(1);

    const appt = createAppointment({
      barberId: adminUser.id,
      serviceId: service30Id,
      clientName: "Cliente AutoConfirm",
      clientPhone: "3167778899",
      startDatetime: `${MON}T15:00`,
      paymentMethod: "Nequi",
      nowLocal: NOW_LOCAL,
    });
    expect(appt.status).toBe("confirmed");
    expect(appt.expires_at).toBeNull();
  });

  it("cuentas de pago editables, recordatorios sin duplicados, formato WhatsApp y cambio de contraseña", () => {
    // 1. Cuentas editables desde /admin -> visibles en getPublicPaymentAccounts
    updateBarberSettings(
      adminUser.id,
      {
        owner_whatsapp: "3159990011",
        nequi_account: "315 999 0011",
        bancolombia_account: "Ahorros · 111-222333-44",
        daviplata_account: "",
        account_holder_name: "Jhonatan Mier Real",
      },
      adminUser
    );
    const pub = getPublicPaymentAccounts(adminUser.id);
    expect(pub.nequi_account).toBe("315 999 0011");
    expect(pub.bancolombia_account).toBe("Ahorros · 111-222333-44");
    expect(pub.daviplata_account).toBe("");
    expect(pub.account_holder_name).toBe("Jhonatan Mier Real");

    // 2. Recordatorios: encuentra cita confirmada dentro de 2h y no la repite al marcar enviada
    const appt = createAppointment({
      barberId: adminUser.id,
      serviceId: service30Id,
      clientName: "Cliente Recordatorio",
      clientPhone: "3105554433",
      startDatetime: `${MON}T10:00`,
      paymentMethod: "Efectivo en barbería",
      nowLocal: NOW_LOCAL,
    });
    reviewAppointmentPayment({
      appointmentId: appt.id,
      decision: "confirm",
      actor: adminUser,
    });

    const due = findUpcomingAppointmentsForReminder(adminUser.id, 2, `${MON}T08:30`);
    expect(due.map((a) => a.id)).toContain(appt.id);
    markReminderSent(appt.id);
    const dueAfter = findUpcomingAppointmentsForReminder(adminUser.id, 2, `${MON}T08:30`);
    expect(dueAfter.map((a) => a.id)).not.toContain(appt.id);

    // 3. Formato JID y plantillas de mensajes automáticos
    expect(formatWhatsAppJid("310 555-4433")).toBe("573105554433@s.whatsapp.net");
    expect(buildOwnerNewBookingMessage(appt, "https://grandmaster.duckdns.org/admin")).toContain(
      appt.booking_code
    );
    expect(buildClientConfirmedMessage(appt, "https://grandmaster.duckdns.org/")).toContain(
      "CONFIRMADA"
    );
    expect(buildClientReminderMessage(appt, "https://grandmaster.duckdns.org/")).toContain(
      "Recordatorio"
    );

    // 4. Cambio de credenciales administrativas
    expect(() =>
      updateAdminCredentials({
        userId: adminUser.id,
        currentPassword: "wrong",
        newPassword: "nuevaClave123",
      })
    ).toThrow(/incorrecta/i);

    const updatedUser = updateAdminCredentials({
      userId: adminUser.id,
      currentPassword: "GrandMaster2026*",
      newEmail: "jhonatan.mier@grandmaster.com",
      newPassword: "NuevaClave2026!",
    });
    expect(updatedUser.email).toBe("jhonatan.mier@grandmaster.com");
    expect(authenticateUser("jhonatan.mier@grandmaster.com", "GrandMaster2026*")).toBeNull();
    expect(authenticateUser("jhonatan.mier@grandmaster.com", "NuevaClave2026!")?.id).toBe(adminUser.id);
  });

  it("Bloquear resto de la jornada revisa clientes por delante (ej. 6:02 p. m.) y bloquea a partir de esa hora", () => {
    // Caso 1: Son las 6:02 p. m. y hay 2 clientes agendados por delante (6:00–6:30 y 6:30–7:00), cierre 8:00 p. m.
    const planWithClients = computeRestOfDayBlockPlan({
      nowLocal: `${MON}T18:02`,
      configuredCloseTime: "20:00",
      activeTodayAppointments: [
        { start_datetime: `${MON}T15:00`, end_datetime: `${MON}T15:30` }, // ya pasó
        { start_datetime: `${MON}T18:00`, end_datetime: `${MON}T18:30` }, // en curso
        { start_datetime: `${MON}T18:30`, end_datetime: `${MON}T19:00` }, // siguiente
      ],
    });
    expect(planWithClients.upcomingCount).toBe(2);
    expect(planWithClients.lastAppointmentEndTime).toBe("19:00");
    expect(planWithClients.recommendedStartTime).toBe("19:00");
    expect(planWithClients.immediateStartTime).toBe("18:02");
    expect(planWithClients.closeTime).toBe("20:00");

    // Caso 2: Son las 6:02 p. m., NO hay clientes por delante y cierre habitual era 6:00 p. m.
    // Debe bloquear desde 18:02 hasta 23:59 (nunca día completo desde 00:00)
    const planAfterClose = computeRestOfDayBlockPlan({
      nowLocal: `${MON}T18:02`,
      configuredCloseTime: "18:00",
      activeTodayAppointments: [
        { start_datetime: `${MON}T10:00`, end_datetime: `${MON}T10:30` },
      ],
    });
    expect(planAfterClose.upcomingCount).toBe(0);
    expect(planAfterClose.alreadyPastConfiguredClose).toBe(true);
    expect(planAfterClose.recommendedStartTime).toBe("18:02");
    expect(planAfterClose.closeTime).toBe("23:59");
  });

  it("actualiza el horario laboral base (ej. Sábado hasta 8:30 p. m.) y refleja nuevos cupos y resumen dinámico", () => {
    const initial = getWorkingHours(adminUser.id);
    expect(formatWorkingHoursSummary(initial)).toBe("Lun – Sáb · 8:00 a. m. a 6:00 p. m.");

    // Extender sábado (day_of_week = 6) hasta las 20:30
    const nextHours = initial.map((w) =>
      w.day_of_week === 6 ? { ...w, start_time: "08:00", end_time: "20:30", is_working: 1 } : w
    );
    const saved = updateWorkingHours(adminUser.id, nextHours, adminUser);
    expect(saved.find((w) => w.day_of_week === 6)?.end_time).toBe("20:30");
    expect(formatWorkingHoursSummary(saved)).toContain("horario variable según día");

    // Sábado 2027-01-09 ahora debe tener cupos disponibles hasta las 20:00 (corte 30 min)
    const satSlots = getAvailableSlots({
      barberId: adminUser.id,
      date: "2027-01-09",
      serviceId: service30Id,
      nowLocal: NOW_LOCAL,
    });
    expect(satSlots.slots.find((s) => s.start_time === "19:30")?.available).toBe(true);
    expect(satSlots.slots.find((s) => s.start_time === "20:00")?.available).toBe(true);
  });

  it("permite máximo 1 reprogramación por cita (con 2h de antelación), citas en efectivo por admin confirmadas al instante y lista de espera diaria", () => {
    // 1. Cita en efectivo registrada por el barbero queda confirmada y verificada de inmediato
    const cashByAdmin = createAppointment({
      barberId: adminUser.id,
      serviceId: service30Id,
      clientName: "Cliente Efectivo Presencial",
      clientPhone: "3108887766",
      startDatetime: `${MON}T08:30`,
      paymentMethod: "Efectivo en barbería",
      confirmImmediately: true,
      nowLocal: NOW_LOCAL,
    });
    expect(cashByAdmin.status).toBe("confirmed");
    expect(cashByAdmin.payment_status).toBe("verified");
    expect(cashByAdmin.expires_at).toBeNull();

    // 2. Máximo 1 reprogramación por cita (y no se puede si queda menos de 1h)
    const movedOnce = rescheduleAppointmentByClient({
      bookingCode: cashByAdmin.booking_code,
      clientPhone: "3108887766",
      newStartDatetime: `${TUE}T09:00`,
      nowLocal: `${MON}T06:00`, // > 1h antes de las 08:30
    });
    expect(movedOnce.reschedule_count).toBe(1);
    expect(movedOnce.start_datetime).toBe(`${TUE}T09:00`);

    expect(() =>
      rescheduleAppointmentByClient({
        bookingCode: cashByAdmin.booking_code,
        clientPhone: "3108887766",
        newStartDatetime: `${WED}T09:00`,
        nowLocal: `${MON}T06:00`,
      })
    ).toThrow(/máximo 1 vez/i);

    // 3. Plantillas de aviso al barbero + texto listo para Estado de WhatsApp
    const statusShare = buildWhatsAppStatusShareText(`${MON}T20:00`, "https://grand-master-barberia.onrender.com/");
    expect(statusShare).toContain("Se acaba de liberar 1 cupo");
    const ownerReschedMsg = buildOwnerRescheduledMessage(
      movedOnce,
      `${MON}T20:00`,
      "https://grand-master-barberia.onrender.com/",
      2
    );
    expect(ownerReschedMsg).toContain("Cambio de turno");
    expect(ownerReschedMsg).toContain("Texto listo para tu Estado de WhatsApp");
    const ownerCancelMsg = buildOwnerClientCancelledMessage(
      movedOnce,
      "https://grand-master-barberia.onrender.com/",
      0
    );
    expect(ownerCancelMsg).toContain("Cita cancelada por cliente");

    // 4. Lista de espera diaria: anotarse, evitar duplicados, mensaje y auto-marcar booked al reservar
    const wl1 = addWaitlistEntry({
      barberId: adminUser.id,
      serviceId: service30Id,
      clientName: "Sebastián Espera",
      clientPhone: "3142223344",
      desiredDate: THU,
      preferredTimeNote: "Después de las 5 p. m.",
    });
    expect(wl1.status).toBe("waiting");
    expect(
      buildWaitlistSlotFreedMessage(
        wl1.client_name,
        `${THU}T18:00`,
        "https://grand-master-barberia.onrender.com/"
      )
    ).toContain("Sebastián Espera");

    const activeList = listWaitlistEntries({
      barberId: adminUser.id,
      desiredDate: THU,
      onlyActive: true,
    });
    expect(activeList).toHaveLength(1);
    expect(activeList[0].preferred_time_note).toBe("Después de las 5 p. m.");

    // Cuando ese mismo cliente agenda el jueves, sale automáticamente de la lista de espera activa
    createAppointment({
      barberId: adminUser.id,
      serviceId: service30Id,
      clientName: "Sebastián Espera",
      clientPhone: "3142223344",
      startDatetime: `${THU}T17:30`,
      paymentMethod: "Nequi",
      paymentReceiptUrl: "/api/receipts/seb.jpg",
      nowLocal: NOW_LOCAL,
    });
    expect(
      listWaitlistEntries({ barberId: adminUser.id, desiredDate: THU, onlyActive: true })
    ).toHaveLength(0);

    // También permite eliminar manualmente una entrada de lista de espera
    const wl2 = addWaitlistEntry({
      barberId: adminUser.id,
      serviceId: service30Id,
      clientName: "Otro Cliente",
      clientPhone: "3156667788",
      desiredDate: FRI,
    });
    expect(
      listWaitlistEntries({ barberId: adminUser.id, desiredDate: FRI, onlyActive: true })
    ).toHaveLength(1);
    deleteWaitlistEntry(wl2.id);
    expect(
      listWaitlistEntries({ barberId: adminUser.id, desiredDate: FRI, onlyActive: true })
    ).toHaveLength(0);

    // 5. Zona horaria Colombia (America/Bogota, UTC-5) aunque el servidor corra en UTC
    const utcEvening = new Date("2027-01-04T23:11:00.000Z"); // 18:11 en Colombia
    expect(formatDateYMD(utcEvening)).toBe("2027-01-04");
    expect(formatLocalDateTime(utcEvening)).toBe("2027-01-04T18:11");

    // 6. Seguridad (F-01 & F-03): sesión HMAC vinculada a password_hash se invalida si cambia la clave, y cifrado AES-256-GCM
    const sess = createSession(adminUser.id);
    deleteSession(sess.id); // Simula reinicio de contenedor donde la tabla sessions se vacía
    expect(getUserBySessionId(sess.id)?.id).toBe(adminUser.id);

    updateAdminCredentials({
      userId: adminUser.id,
      currentPassword: "GrandMaster2026*",
      newPassword: "ClaveRotada2027!",
    });
    // El token firmado con el password_hash anterior queda invalidado inmediatamente
    expect(getUserBySessionId(sess.id)).toBeNull();

    const samplePayload = Buffer.from("sqlite-secret-backup-data", "utf8");
    const enc = encryptBuffer(samplePayload, "token-secreto-1");
    expect(decryptBuffer(enc, "token-secreto-1").toString("utf8")).toBe(
      "sqlite-secret-backup-data"
    );
    expect(() => decryptBuffer(enc, "token-distinto")).toThrow();

    // 7. Avisos configurables al entrar al portal de clientes
    expect(getPublicClientNotice(adminUser.id).enabled).toBe(false);
    updateBarberSettings(
      adminUser.id,
      {
        client_notice_enabled: 1,
        client_notice_title: "Reglas de atención",
        client_notice_body: "No se corta cabello a niños viernes y sábados.",
      },
      adminUser
    );
    const notice = getPublicClientNotice(adminUser.id);
    expect(notice.enabled).toBe(true);
    expect(notice.title).toBe("Reglas de atención");
    expect(notice.body).toContain("viernes y sábados");

    // 8. Edición de servicios y precios + código VIP único
    const currentServices = listServices(true);
    const updatedServices = saveServices(
      [
        {
          id: currentServices[0].id,
          name: "Corte Clásico",
          description: "Actualizado",
          price: 28000,
          duration_minutes: 30,
          active: 1,
        },
        {
          id: currentServices[1].id,
          name: currentServices[1].name,
          description: currentServices[1].description,
          price: 38000,
          duration_minutes: 30,
          active: 1,
        },
        {
          name: "Barba Express",
          description: "Solo barba",
          price: 15000,
          duration_minutes: 30,
          active: 1,
        },
      ],
      adminUser
    );
    expect(updatedServices).toHaveLength(3);
    expect(updatedServices[0].price).toBe(28000);
    expect(updatedServices[2].name).toBe("Barba Express");

    const sBefore = getBarberSettings(adminUser.id);
    expect(isValidVipPassCode(adminUser.id, sBefore.vip_pass_code)).toBe(true);
    expect(isValidVipPassCode(adminUser.id, "CODIGO-FALSO")).toBe(false);
    const sAfter = regenerateVipPassCode(adminUser.id, adminUser);
    expect(sAfter.vip_pass_code).not.toBe(sBefore.vip_pass_code);
    expect(isValidVipPassCode(adminUser.id, sBefore.vip_pass_code)).toBe(false);
    expect(isValidVipPassCode(adminUser.id, sAfter.vip_pass_code)).toBe(true);

    // 9. Cliente VIP elige después del corte pagar por transferencia con comprobante
    const vipAppt = createAppointment({
      barberId: adminUser.id,
      serviceId: service30Id,
      clientName: "Cliente VIP Post-Corte",
      clientPhone: "3198887766",
      startDatetime: `${FRI}T16:00`,
      paymentMethod: "Efectivo en barbería",
      notes: "Pase VIP / Pago en barbería",
      nowLocal: NOW_LOCAL,
    });
    const paidLater = submitClientVipPayment({
      bookingCode: vipAppt.booking_code,
      clientPhone: "3198887766",
      paymentMethod: "Nequi",
      paymentReceiptUrl: "/api/receipts/receipt-vip123.png",
      paymentReceiptName: "vip.png",
    });
    expect(paidLater.payment_method).toBe("Nequi");
    expect(paidLater.payment_receipt_url).toBe("/api/receipts/receipt-vip123.png");
  });
});
