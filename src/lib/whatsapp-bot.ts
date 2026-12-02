import fs from "fs";
import path from "path";
import QRCode from "qrcode";
import pino from "pino";
import type { WASocket } from "@whiskeysockets/baileys";
import type { Appointment, WhatsAppBotStatus } from "./types";
import { formatDateTimeSpanish, normalizeColombianPhone } from "./datetime";
import { formatCurrencyCOP } from "./status";
import {
  findUpcomingAppointmentsForReminder,
  getBarberSettings,
  listBarbers,
  listWaitlistEntries,
  markReminderSent,
  markWaitlistEntryNotified,
} from "./scheduling";

interface QueuedMessage {
  phone: string;
  text: string;
  onSent?: () => void;
}

interface BotState {
  socket: WASocket | null;
  status: WhatsAppBotStatus["status"];
  qrDataUrl: string | null;
  phone: string | null;
  lastError: string | null;
  connectedAt: string | null;
  sentCount: number;
  failedCount: number;
  queue: QueuedMessage[];
  draining: boolean;
  reconnectTimer: ReturnType<typeof setTimeout> | null;
  reminderTimer: ReturnType<typeof setInterval> | null;
  manualDisconnect: boolean;
  publicBaseUrl: string;
}

const globalForWa = globalThis as unknown as {
  __grandMasterWaBot?: BotState;
};

function getAuthDir(): string {
  return process.env.WHATSAPP_AUTH_DIR || path.join(process.cwd(), "data", "whatsapp-auth");
}

function getState(): BotState {
  if (!globalForWa.__grandMasterWaBot) {
    globalForWa.__grandMasterWaBot = {
      socket: null,
      status: "disconnected",
      qrDataUrl: null,
      phone: null,
      lastError: null,
      connectedAt: null,
      sentCount: 0,
      failedCount: 0,
      queue: [],
      draining: false,
      reconnectTimer: null,
      reminderTimer: null,
      manualDisconnect: false,
      publicBaseUrl: process.env.PUBLIC_APP_URL || "http://localhost:3000/",
    };
  }
  return globalForWa.__grandMasterWaBot;
}

export function setWhatsAppPublicBaseUrl(url: string): void {
  if (!url) return;
  const normalized = url.endsWith("/") ? url : `${url}/`;
  getState().publicBaseUrl = normalized;
}

export function formatWhatsAppJid(phone: string): string {
  const digits = normalizeColombianPhone(phone);
  return `${digits}@s.whatsapp.net`;
}

export function getWhatsAppStatus(): WhatsAppBotStatus {
  const s = getState();
  return {
    status: s.status,
    qrDataUrl: s.qrDataUrl,
    phone: s.phone,
    lastError: s.lastError,
    connectedAt: s.connectedAt,
    sentCount: s.sentCount,
    failedCount: s.failedCount,
    queueLength: s.queue.length,
  };
}

export function hasSavedWhatsAppSession(): boolean {
  const credsPath = path.join(getAuthDir(), "creds.json");
  return fs.existsSync(credsPath);
}

export function isWhatsAppConnected(): boolean {
  const s = getState();
  return s.status === "connected" && Boolean(s.socket);
}

function ensureReminderLoop(): void {
  const s = getState();
  if (s.reminderTimer) return;
  // Check every 5 minutes for upcoming confirmed appointments needing reminders
  s.reminderTimer = setInterval(() => {
    if (isWhatsAppConnected()) {
      void runRemindersOnce(s.publicBaseUrl);
    }
  }, 5 * 60_000);
  if (typeof s.reminderTimer.unref === "function") {
    s.reminderTimer.unref();
  }
}

export async function connectWhatsApp(): Promise<WhatsAppBotStatus> {
  const s = getState();
  if (s.status === "connected" || s.status === "connecting" || s.status === "qr") {
    return getWhatsAppStatus();
  }

  s.manualDisconnect = false;
  s.status = "connecting";
  s.lastError = null;
  s.qrDataUrl = null;

  if (s.reconnectTimer) {
    clearTimeout(s.reconnectTimer);
    s.reconnectTimer = null;
  }

  try {
    const authDir = getAuthDir();
    if (!fs.existsSync(authDir)) {
      fs.mkdirSync(authDir, { recursive: true });
    }

    const baileys = await import("@whiskeysockets/baileys");
    const {
      default: makeWASocket,
      useMultiFileAuthState,
      DisconnectReason,
      fetchLatestBaileysVersion,
      Browsers,
    } = baileys;

    const { state, saveCreds } = await useMultiFileAuthState(authDir);
    let version: [number, number, number] | undefined;
    try {
      const latest = await fetchLatestBaileysVersion();
      version = latest.version;
    } catch {
      version = undefined;
    }

    const sock = makeWASocket({
      auth: state,
      version,
      logger: pino({ level: "silent" }),
      browser: Browsers.ubuntu("GrandMaster Barbería"),
      syncFullHistory: false,
      markOnlineOnConnect: false,
    });

    s.socket = sock;

    sock.ev.on("creds.update", saveCreds);

    sock.ev.on("connection.update", async (update) => {
      const { connection, lastDisconnect, qr } = update;

      if (qr) {
        try {
          s.qrDataUrl = await QRCode.toDataURL(qr, {
            width: 300,
            margin: 2,
            color: { dark: "#0a0a0b", light: "#ffffff" },
          });
          s.status = "qr";
        } catch {
          s.lastError = "No se pudo renderizar el código QR de WhatsApp";
        }
      }

      if (connection === "open") {
        s.status = "connected";
        s.qrDataUrl = null;
        s.lastError = null;
        s.connectedAt = new Date().toISOString();
        const rawId = sock.user?.id || "";
        s.phone = rawId ? rawId.split(":")[0].split("@")[0] : null;
        ensureReminderLoop();
        void drainQueue();
        void runRemindersOnce(s.publicBaseUrl);
      }

      if (connection === "close") {
        const statusCode = (
          lastDisconnect?.error as { output?: { statusCode?: number } } | undefined
        )?.output?.statusCode;
        const loggedOut = statusCode === DisconnectReason.loggedOut;

        s.socket = null;
        s.qrDataUrl = null;

        if (loggedOut) {
          s.status = "disconnected";
          s.phone = null;
          s.connectedAt = null;
          s.lastError = "Sesión cerrada desde el celular. Escanea el QR nuevamente.";
          try {
            fs.rmSync(authDir, { recursive: true, force: true });
          } catch {
            // ignore cleanup error
          }
          return;
        }

        if (s.manualDisconnect) {
          s.status = "disconnected";
          return;
        }

        s.status = "disconnected";
        s.lastError = "Conexión interrumpida. Reintentando automáticamente...";
        s.reconnectTimer = setTimeout(() => {
          s.reconnectTimer = null;
          if (!s.manualDisconnect) {
            void connectWhatsApp();
          }
        }, 4000);
      }
    });
  } catch (err) {
    s.status = "disconnected";
    s.socket = null;
    s.lastError =
      err instanceof Error ? err.message : "Error iniciando conexión con WhatsApp";
  }

  return getWhatsAppStatus();
}

export async function disconnectWhatsApp(clearSession = false): Promise<WhatsAppBotStatus> {
  const s = getState();
  s.manualDisconnect = true;

  if (s.reconnectTimer) {
    clearTimeout(s.reconnectTimer);
    s.reconnectTimer = null;
  }

  if (s.socket) {
    try {
      if (clearSession) {
        await s.socket.logout().catch(() => undefined);
      }
      s.socket.end(undefined);
    } catch {
      // ignore close errors
    }
    s.socket = null;
  }

  s.status = "disconnected";
  s.qrDataUrl = null;
  s.phone = null;
  s.connectedAt = null;
  s.lastError = null;

  if (clearSession) {
    try {
      fs.rmSync(getAuthDir(), { recursive: true, force: true });
    } catch {
      // ignore
    }
  }

  return getWhatsAppStatus();
}

async function sendDirect(phone: string, text: string): Promise<void> {
  const s = getState();
  if (!s.socket || s.status !== "connected") {
    throw new Error("WhatsApp no está conectado");
  }
  const jid = formatWhatsAppJid(phone);
  await s.socket.sendMessage(jid, { text });
}

async function drainQueue(): Promise<void> {
  const s = getState();
  if (s.draining) return;
  if (!isWhatsAppConnected()) return;

  s.draining = true;
  try {
    while (s.queue.length > 0 && isWhatsAppConnected()) {
      const item = s.queue.shift();
      if (!item) break;
      try {
        await sendDirect(item.phone, item.text);
        s.sentCount += 1;
        item.onSent?.();
      } catch (err) {
        s.failedCount += 1;
        s.lastError =
          err instanceof Error ? err.message : "Error enviando mensaje por WhatsApp";
      }
      // Natural pause (2.5s) between messages to protect the business line
      if (s.queue.length > 0) {
        await new Promise((resolve) => setTimeout(resolve, 2500));
      }
    }
  } finally {
    s.draining = false;
  }
}

/**
 * Enqueues a WhatsApp message if the bot is connected.
 * Never throws so core booking/admin flows never fail when WhatsApp is offline.
 */
export function queueWhatsAppMessage(
  phone: string,
  text: string,
  onSent?: () => void
): { queued: boolean } {
  const s = getState();
  if (!phone || phone.replace(/\D/g, "").length < 7) {
    return { queued: false };
  }
  if (!isWhatsAppConnected()) {
    return { queued: false };
  }
  s.queue.push({ phone, text, onSent });
  void drainQueue();
  return { queued: true };
}

export async function sendWhatsAppMessageNow(
  phone: string,
  text: string
): Promise<{ sent: boolean; error?: string }> {
  if (!isWhatsAppConnected()) {
    return { sent: false, error: "WhatsApp no está conectado. Escanea el QR primero." };
  }
  try {
    await sendDirect(phone, text);
    getState().sentCount += 1;
    return { sent: true };
  } catch (err) {
    getState().failedCount += 1;
    return {
      sent: false,
      error: err instanceof Error ? err.message : "No se pudo enviar el mensaje",
    };
  }
}

// ============================================================================
// PLANTILLAS DE MENSAJES AUTOMÁTICOS
// ============================================================================

export function buildOwnerNewBookingMessage(appt: Appointment, adminUrl: string): string {
  const receiptNote = appt.payment_receipt_url
    ? "Comprobante: Adjunto"
    : appt.payment_method === "Efectivo en barbería"
      ? "Pago: En barbería"
      : "Comprobante: Sin adjuntar";

  return [
    `Nueva reserva en GrandMaster Barbería`,
    ``,
    `Código: ${appt.booking_code}`,
    `Cliente: ${appt.client_name} (${appt.client_phone})`,
    `Servicio: ${appt.service_name || "Corte"} — ${formatCurrencyCOP(appt.payment_amount)}`,
    `Fecha y hora: ${formatDateTimeSpanish(appt.start_datetime)}`,
    `Método: ${appt.payment_method} · ${receiptNote}`,
    ``,
    `Revisa y confirma el pago aquí: ${adminUrl}`,
  ].join("\n");
}

export function buildClientConfirmedMessage(appt: Appointment, bookingUrl: string): string {
  return [
    `Hola, ${appt.client_name}.`,
    `Tu cita en GrandMaster Barbería quedó CONFIRMADA.`,
    ``,
    `Código: ${appt.booking_code}`,
    `Servicio: ${appt.service_name || "Corte"}`,
    `Barbero: ${appt.barber_name || "Jhonatan Mier"}`,
    `Fecha y hora: ${formatDateTimeSpanish(appt.start_datetime)}`,
    ``,
    `⏱️ *Importante:* El barbero esperará únicamente *5 minutos* después de la hora agendada; si no llegas a tiempo, pierdes el turno.`,
    ``,
    `Si necesitas reagendar o consultar tu cita, ingresa con tu código aquí: ${bookingUrl}`,
  ].join("\n");
}

export function buildClientRejectedMessage(
  appt: Appointment,
  reason: string | undefined,
  bookingUrl: string
): string {
  const motivo = reason?.trim() ? `Motivo: ${reason.trim()}.` : "";
  return [
    `Hola, ${appt.client_name}.`,
    `Tu solicitud de cita (${appt.booking_code}) en GrandMaster Barbería no pudo ser confirmada. ${motivo}`.trim(),
    `Puedes agendar nuevamente en otro horario aquí: ${bookingUrl}`,
  ].join("\n");
}

export function buildClientReminderMessage(appt: Appointment, bookingUrl: string): string {
  return [
    `Recordatorio de cita · GRANDMASTER Barbería`,
    ``,
    `Hola, ${appt.client_name}. Te recordamos tu cita próxima (en aprox. 1 hora y media):`,
    `Servicio: ${appt.service_name || "Corte"}`,
    `Fecha y hora: ${formatDateTimeSpanish(appt.start_datetime)}`,
    `Código: ${appt.booking_code}`,
    ``,
    `Por favor confirma si podrás asistir. Si necesitas reprogramar tu turno, hazlo *ahora* antes de que falte menos de 1 hora para tu cita (luego de ese tiempo ya no se permite reprogramar): ${bookingUrl}`,
    ``,
    `⏱️ *Advertencia de puntualidad:* El barbero solamente esperará *5 minutos* después de la hora agendada; si no llegas a tiempo, pierdes el turno.`,
  ].join("\n");
}

export function buildWhatsAppStatusShareText(
  freedStartDatetime: string,
  bookingUrl: string
): string {
  return `✂️ Se acaba de liberar 1 cupo en GrandMaster Barbería para ${formatDateTimeSpanish(freedStartDatetime)} · Separa tu silla aquí 👉 ${bookingUrl}`;
}

export function buildOwnerRescheduledMessage(
  appt: Appointment,
  previousStartDatetime: string,
  bookingUrl: string,
  waitlistCount: number
): string {
  const waitlistLine =
    waitlistCount > 0
      ? `Lista de espera: avisando automáticamente a ${waitlistCount} ${waitlistCount === 1 ? "cliente anotado" : "clientes anotados"}.`
      : `Lista de espera: sin anotados para ese día.`;

  return [
    `Cambio de turno · GrandMaster Barbería`,
    ``,
    `Cliente: ${appt.client_name} (${appt.client_phone})`,
    `Dejó LIBRE: ${formatDateTimeSpanish(previousStartDatetime)}`,
    `Nuevo horario: ${formatDateTimeSpanish(appt.start_datetime)}`,
    waitlistLine,
    ``,
    `Texto listo para tu Estado de WhatsApp:`,
    buildWhatsAppStatusShareText(previousStartDatetime, bookingUrl),
  ].join("\n");
}

export function buildOwnerClientCancelledMessage(
  appt: Appointment,
  bookingUrl: string,
  waitlistCount: number
): string {
  const waitlistLine =
    waitlistCount > 0
      ? `Lista de espera: avisando automáticamente a ${waitlistCount} ${waitlistCount === 1 ? "cliente anotado" : "clientes anotados"}.`
      : `Lista de espera: sin anotados para ese día.`;

  return [
    `Cita cancelada por cliente · Cupo LIBRE`,
    ``,
    `Cliente: ${appt.client_name} (${appt.client_phone})`,
    `Cupo liberado: ${formatDateTimeSpanish(appt.start_datetime)}`,
    waitlistLine,
    ``,
    `Texto listo para tu Estado de WhatsApp:`,
    buildWhatsAppStatusShareText(appt.start_datetime, bookingUrl),
  ].join("\n");
}

export function buildWaitlistSlotFreedMessage(
  clientName: string,
  freedStartDatetime: string,
  bookingUrl: string
): string {
  return [
    `¡Cupo liberado en GrandMaster Barbería!`,
    ``,
    `Hola, ${clientName}. Estabas en la lista de espera y se acaba de liberar el turno de:`,
    `${formatDateTimeSpanish(freedStartDatetime)}`,
    ``,
    `El primero en reservarlo con su comprobante se queda con la silla: ${bookingUrl}`,
  ].join("\n");
}

export function notifyWaitlistOnlyOnSlotFreed(params: {
  barberId: number;
  freedStartDatetime: string;
  bookingUrl: string;
}): number {
  const datePart = params.freedStartDatetime.slice(0, 10);
  const waiting = listWaitlistEntries({
    barberId: params.barberId,
    desiredDate: datePart,
    onlyActive: true,
  }).filter((w) => w.status === "waiting");

  let queuedCount = 0;
  for (const entry of waiting) {
    const msg = buildWaitlistSlotFreedMessage(
      entry.client_name,
      params.freedStartDatetime,
      params.bookingUrl
    );
    const res = queueWhatsAppMessage(entry.client_phone, msg, () => {
      try {
        markWaitlistEntryNotified(entry.id);
      } catch {
        // ignore
      }
    });
    if (res.queued) queuedCount += 1;
  }
  return waiting.length;
}

export function notifyOwnerAndWaitlistOnSlotFreed(params: {
  eventType: "rescheduled" | "cancelled_by_client";
  appointment: Appointment;
  freedStartDatetime: string;
  bookingUrl: string;
}): { waitlistTargets: number } {
  const settings = getBarberSettings(params.appointment.barber_id);
  const waitlistTargets = notifyWaitlistOnlyOnSlotFreed({
    barberId: params.appointment.barber_id,
    freedStartDatetime: params.freedStartDatetime,
    bookingUrl: params.bookingUrl,
  });

  if (settings.wa_notify_owner_new_booking && settings.owner_whatsapp) {
    const ownerMsg =
      params.eventType === "rescheduled"
        ? buildOwnerRescheduledMessage(
            params.appointment,
            params.freedStartDatetime,
            params.bookingUrl,
            waitlistTargets
          )
        : buildOwnerClientCancelledMessage(
            params.appointment,
            params.bookingUrl,
            waitlistTargets
          );
    queueWhatsAppMessage(settings.owner_whatsapp, ownerMsg);
  }

  return { waitlistTargets };
}

/**
 * Checks all active barbers with wa_auto_send_reminder = 1 and queues reminders
 * for confirmed appointments starting within `reminder_hours_before` hours.
 */
export async function runRemindersOnce(bookingUrl?: string): Promise<number> {
  if (!isWhatsAppConnected()) return 0;
  const url = bookingUrl || getState().publicBaseUrl;
  const barbers = listBarbers();
  let queuedCount = 0;

  for (const barber of barbers) {
    const settings = getBarberSettings(barber.id);
    if (!settings.wa_auto_send_reminder) continue;

    const upcoming = findUpcomingAppointmentsForReminder(
      barber.id,
      settings.reminder_hours_before
    );
    for (const appt of upcoming) {
      const msg = buildClientReminderMessage(appt, url);
      const res = queueWhatsAppMessage(appt.client_phone, msg, () => {
        markReminderSent(appt.id);
      });
      if (res.queued) {
        queuedCount += 1;
      }
    }
  }

  return queuedCount;
}
