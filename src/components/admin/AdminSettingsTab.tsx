"use client";

import React, { useCallback, useEffect, useState } from "react";
import QRCode from "qrcode";
import {
  AlertCircle,
  Bell,
  Check,
  CheckCircle2,
  Copy,
  CreditCard,
  KeyRound,
  MessageCircle,
  Plus,
  Power,
  QrCode,
  RefreshCw,
  Save,
  Scissors,
  Send,
  Smartphone,
  Sparkles,
  Unplug,
} from "lucide-react";
import type { BarberSettings, Service, User, WhatsAppBotStatus } from "@/lib/types";
import { notifyScheduleChanged } from "@/lib/sync";

interface AdminSettingsTabProps {
  barberId: number;
  user: User;
  settings: BarberSettings;
  onSettingsChange: (next: BarberSettings) => void;
  onSavedSettings: () => Promise<void>;
  savingSettings: boolean;
  settingsSavedMsg: string | null;
  onUserUpdated: (user: User) => void;
  onToast: (msg: string) => void;
}

export default function AdminSettingsTab({
  barberId,
  user,
  settings,
  onSettingsChange,
  onSavedSettings,
  savingSettings,
  settingsSavedMsg,
  onUserUpdated,
  onToast,
}: AdminSettingsTabProps) {
  const [bot, setBot] = useState<WhatsAppBotStatus | null>(null);
  const [hasSavedSession, setHasSavedSession] = useState(false);
  const [botLoading, setBotLoading] = useState(false);
  const [botFeedback, setBotFeedback] = useState<string | null>(null);
  const [botError, setBotError] = useState<string | null>(null);

  // Credentials form
  const [currentPassword, setCurrentPassword] = useState("");
  const [newEmail, setNewEmail] = useState(user.email);
  const [newPassword, setNewPassword] = useState("");
  const [savingCreds, setSavingCreds] = useState(false);
  const [credsMsg, setCredsMsg] = useState<string | null>(null);
  const [credsErr, setCredsErr] = useState<string | null>(null);

  // Editable Services & Prices
  const [servicesList, setServicesList] = useState<Service[]>([]);
  const [savingServices, setSavingServices] = useState(false);
  const [servicesMsg, setServicesMsg] = useState<string | null>(null);
  const [servicesErr, setServicesErr] = useState<string | null>(null);

  // VIP Pass QR
  const [vipQrDataUrl, setVipQrDataUrl] = useState("");
  const [vipUrl, setVipUrl] = useState("");
  const [copiedVip, setCopiedVip] = useState(false);
  const [regeneratingVip, setRegeneratingVip] = useState(false);

  useEffect(() => {
    fetch("/api/services?all=true", { cache: "no-store" })
      .then((r) => r.json())
      .then((d: { services?: Service[] }) => {
        if (d.services) setServicesList(d.services);
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (typeof window === "undefined" || !settings.vip_pass_code) return;
    const url = `${window.location.origin}/?vip=${encodeURIComponent(settings.vip_pass_code)}`;
    setVipUrl(url);
    QRCode.toDataURL(url, {
      width: 220,
      margin: 2,
      color: { dark: "#18181b", light: "#ffffff" },
    })
      .then(setVipQrDataUrl)
      .catch(() => {});
  }, [settings.vip_pass_code]);

  async function handleSaveServices() {
    setSavingServices(true);
    setServicesMsg(null);
    setServicesErr(null);
    try {
      const res = await fetch("/api/services", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ services: servicesList }),
      });
      const data = (await res.json()) as { services?: Service[]; error?: string };
      if (!res.ok || !data.services) {
        setServicesErr(data.error || "No se pudieron guardar los servicios.");
      } else {
        setServicesList(data.services);
        setServicesMsg("Servicios y precios actualizados.");
        onToast("Servicios actualizados en el portal de clientes.");
        notifyScheduleChanged();
      }
    } catch {
      setServicesErr("Error de conexión al guardar servicios.");
    } finally {
      setSavingServices(false);
    }
  }

  async function handleCopyVipUrl() {
    if (!vipUrl) return;
    await navigator.clipboard.writeText(vipUrl);
    setCopiedVip(true);
    setTimeout(() => setCopiedVip(false), 2000);
  }

  async function handleRegenerateVip() {
    setRegeneratingVip(true);
    try {
      const res = await fetch("/api/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ barberId, regenerate_vip: true }),
      });
      const data = (await res.json()) as { settings?: BarberSettings };
      if (res.ok && data.settings) {
        onSettingsChange(data.settings);
        onToast("Código QR VIP regenerado. El anterior quedó desactivado.");
      }
    } finally {
      setRegeneratingVip(false);
    }
  }

  const fetchBotStatus = useCallback(async () => {
    try {
      const res = await fetch("/api/whatsapp", { cache: "no-store" });
      if (!res.ok) return;
      const data = (await res.json()) as {
        bot: WhatsAppBotStatus;
        hasSavedSession: boolean;
      };
      setBot(data.bot);
      setHasSavedSession(Boolean(data.hasSavedSession));
    } catch {
      // ignore non-blocking poll error
    }
  }, []);

  useEffect(() => {
    fetchBotStatus();
  }, [fetchBotStatus]);

  // Poll silently while viewing the WhatsApp tab so status & QR update automatically
  useEffect(() => {
    const intervalMs =
      bot?.status === "connecting" || bot?.status === "qr" ? 2000 : 4000;
    const timer = setInterval(() => {
      fetchBotStatus();
    }, intervalMs);
    return () => clearInterval(timer);
  }, [bot?.status, fetchBotStatus]);

  async function runBotAction(
    action: "connect" | "disconnect" | "reset" | "test" | "run_reminders"
  ) {
    setBotLoading(true);
    setBotFeedback(null);
    setBotError(null);
    try {
      const res = await fetch("/api/whatsapp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action,
          barberId,
          phone: settings.owner_whatsapp,
        }),
      });
      const data = (await res.json()) as {
        bot?: WhatsAppBotStatus;
        hasSavedSession?: boolean;
        sent?: boolean;
        queued?: number;
        phone?: string;
        error?: string;
      };
      if (!res.ok) {
        setBotError(data.error || "No se pudo completar la acción de WhatsApp.");
      } else {
        if (data.bot) setBot(data.bot);
        if (data.hasSavedSession !== undefined) {
          setHasSavedSession(data.hasSavedSession);
        }
        if (action === "connect") {
          setBotFeedback("Iniciando conexión... espera unos segundos al código QR.");
          setTimeout(fetchBotStatus, 1500);
        } else if (action === "disconnect") {
          setBotFeedback("Conexión pausada (la sesión queda guardada).");
        } else if (action === "reset") {
          setBotFeedback("Dispositivo desvinculado. Puedes vincular otra línea.");
        } else if (action === "test") {
          setBotFeedback(`Mensaje de prueba enviado a ${data.phone}.`);
          onToast("Mensaje de prueba enviado por WhatsApp.");
        } else if (action === "run_reminders") {
          setBotFeedback(
            data.queued && data.queued > 0
              ? `Se pusieron en cola ${data.queued} recordatorios próximos.`
              : "No hay citas confirmadas pendientes de recordatorio en esta franja."
          );
        }
      }
    } catch {
      setBotError("Error de conexión con el servidor de WhatsApp.");
    } finally {
      setBotLoading(false);
    }
  }

  async function handleSaveCredentials(e: React.FormEvent) {
    e.preventDefault();
    setSavingCreds(true);
    setCredsErr(null);
    setCredsMsg(null);
    try {
      const res = await fetch("/api/auth/credentials", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          currentPassword,
          newEmail,
          newPassword: newPassword.trim() || undefined,
        }),
      });
      const data = (await res.json()) as { user?: User; error?: string };
      if (!res.ok || !data.user) {
        setCredsErr(data.error || "No se pudieron actualizar las credenciales.");
      } else {
        onUserUpdated(data.user);
        setCurrentPassword("");
        setNewPassword("");
        setCredsMsg("Credenciales actualizadas correctamente.");
        onToast("Acceso administrativo actualizado.");
      }
    } catch {
      setCredsErr("Error de conexión al guardar credenciales.");
    } finally {
      setSavingCreds(false);
    }
  }

  const statusMeta = {
    connected: {
      label: "Conectado y enviando automático",
      badge: "border-emerald-500/45 bg-emerald-500/15 text-emerald-700",
    },
    qr: {
      label: "Esperando escaneo de QR",
      badge: "border-amber-500/45 bg-amber-500/15 text-amber-700",
    },
    connecting: {
      label: "Conectando con WhatsApp...",
      badge: "border-sky-500/45 bg-sky-500/15 text-sky-300",
    },
    disconnected: {
      label: "Desconectado (modo respaldo manual)",
      badge: "border-stone-300 bg-stone-200/60 text-[#64625a]",
    },
  }[bot?.status || "disconnected"];

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
      {/* Left Column: WhatsApp Automático (Baileys) */}
      <section className="rounded-xl border border-[#d4af37]/25 bg-white shadow-xs p-5 lg:col-span-7">
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-stone-200 pb-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg border border-emerald-500/40 bg-emerald-500/15 text-emerald-700">
              <MessageCircle className="h-5 w-5" />
            </div>
            <div>
              <h2 className="font-display text-2xl font-semibold text-[#18181b]">
                WhatsApp Automático (Número del negocio)
              </h2>
              <p className="text-xs text-[#64625a]">
                Vincula la línea dedicada de GrandMaster escaneando el QR una sola vez (\$0 en mensajes).
              </p>
            </div>
          </div>
          <span
            className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium ${statusMeta.badge}`}
          >
            <span
              className={`h-2 w-2 rounded-full ${
                bot?.status === "connected"
                  ? "bg-emerald-400"
                  : bot?.status === "qr" || bot?.status === "connecting"
                    ? "animate-pulse bg-amber-400"
                    : "bg-[#9e9a90]"
              }`}
            />
            {statusMeta.label}
          </span>
        </div>

        {/* Status / QR Box */}
        <div className="mt-4 rounded-xl border border-stone-200 bg-[#f1f0ec] p-4">
          {bot?.status === "qr" && bot.qrDataUrl ? (
            <div className="flex flex-col items-center gap-4 sm:flex-row">
              <div className="shrink-0 rounded-xl bg-white p-2.5 shadow-lg">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={bot.qrDataUrl}
                  alt="Código QR para vincular WhatsApp del negocio"
                  className="h-52 w-52"
                />
              </div>
              <div className="space-y-2 text-xs text-[#64625a]">
                <p className="text-sm font-semibold text-[#9a7414]">
                  Escanea este QR con el celular del negocio:
                </p>
                <ol className="list-decimal space-y-1.5 pl-4">
                  <li>Abre <strong>WhatsApp</strong> en la línea dedicada de la barbería.</li>
                  <li>Ve a <strong>Menú (⋮) → Dispositivos vinculados</strong>.</li>
                  <li>Toca <strong>Vincular un dispositivo</strong> y apunta la cámara al QR.</li>
                </ol>
                <p className="pt-1 text-[11px] text-[#64625a]/80">
                  El estado cambiará a &ldquo;Conectado&rdquo; automáticamente al escanear.
                </p>
              </div>
            </div>
          ) : bot?.status === "connected" ? (
            <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
              <div className="space-y-1">
                <p className="flex items-center gap-1.5 text-sm font-semibold text-emerald-700">
                  <Smartphone className="h-4 w-4" />
                  Línea conectada: +{bot.phone || "WhatsApp vinculado"}
                </p>
                <p className="text-[#64625a]">
                  Mensajes enviados en esta sesión:{" "}
                  <strong className="text-[#18181b]">{bot.sentCount}</strong> · En cola:{" "}
                  <strong className="text-[#18181b]">{bot.queueLength}</strong>
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={botLoading}
                  onClick={() => runBotAction("test")}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-2 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
                >
                  <Send className="h-3.5 w-3.5" />
                  Enviar prueba
                </button>
                <button
                  type="button"
                  disabled={botLoading}
                  onClick={() => runBotAction("run_reminders")}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#d4af37]/40 bg-[#d4af37]/10 px-3 py-2 text-xs font-medium text-[#9a7414] hover:bg-[#d4af37]/20 disabled:opacity-50"
                >
                  <Bell className="h-3.5 w-3.5" />
                  Revisar recordatorios
                </button>
              </div>
            </div>
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
              <div className="space-y-1">
                <p className="font-semibold text-[#18181b]">
                  {bot?.status === "connecting"
                    ? "Generando código QR de vinculación..."
                    : hasSavedSession
                      ? "Hay una sesión guardada lista para reconectar."
                      : "WhatsApp automático aún no está vinculado."}
                </p>
                <p className="text-[#64625a]">
                  Mientras esté desconectado, la app sigue funcionando al 100% con los botones manuales de WhatsApp en 1 toque.
                </p>
              </div>
              <button
                type="button"
                disabled={botLoading || bot?.status === "connecting"}
                onClick={() => runBotAction("connect")}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#d4af37] px-4 py-2 text-xs font-semibold text-[#0a0a0b] hover:bg-[#e8c868] disabled:opacity-50"
              >
                <QrCode className="h-4 w-4" />
                {hasSavedSession ? "Reconectar WhatsApp" : "Conectar y generar QR"}
              </button>
            </div>
          )}

          {/* Control Strip */}
          {((bot?.status && bot.status !== "disconnected") ||
            hasSavedSession ||
            bot?.status === "connected") && (
            <div className="mt-4 flex flex-wrap items-center justify-end gap-2 border-t border-stone-200 pt-3">
              {bot?.status && bot.status !== "disconnected" && (
                <button
                  type="button"
                  disabled={botLoading}
                  onClick={() => runBotAction("disconnect")}
                  className="inline-flex items-center gap-1 rounded-lg border border-stone-300 px-2.5 py-1.5 text-[11px] text-[#18181b]/85 hover:bg-stone-200/60"
                >
                  <Power className="h-3.5 w-3.5" />
                  Pausar
                </button>
              )}
              {(hasSavedSession || bot?.status === "connected") && (
                <button
                  type="button"
                  disabled={botLoading}
                  onClick={() => runBotAction("reset")}
                  className="inline-flex items-center gap-1 rounded-lg border border-red-500/35 bg-red-500/10 px-2.5 py-1.5 text-[11px] text-red-700 hover:bg-red-500/20"
                >
                  <Unplug className="h-3.5 w-3.5" />
                  Desvincular línea
                </button>
              )}
            </div>
          )}

          {botError && (
            <p className="mt-3 flex items-center gap-1.5 text-xs text-red-600">
              <AlertCircle className="h-4 w-4 shrink-0" />
              {botError}
            </p>
          )}
          {bot?.lastError && !botError && (
            <p className="mt-3 flex items-center gap-1.5 text-xs text-amber-700">
              <AlertCircle className="h-4 w-4 shrink-0" />
              {bot.lastError}
            </p>
          )}
          {botFeedback && (
            <p className="mt-3 flex items-center gap-1.5 text-xs text-emerald-700">
              <CheckCircle2 className="h-4 w-4 shrink-0" />
              {botFeedback}
            </p>
          )}
        </div>

        {/* Automatic Triggers Config */}
        <div className="mt-5 space-y-3 text-xs">
          <h3 className="font-semibold text-[#9a7414]">
            Mensajes automáticos activos (al estar conectado)
          </h3>

          <div>
            <label className="block font-medium text-[#18181b]">
              WhatsApp personal del barbero (celular Colombia · 10 dígitos)
            </label>
            <input
              type="tel"
              inputMode="numeric"
              maxLength={10}
              minLength={10}
              value={settings.owner_whatsapp}
              onChange={(e) =>
                onSettingsChange({
                  ...settings,
                  owner_whatsapp: e.target.value.replace(/\D/g, "").slice(0, 10),
                })
              }
              placeholder="Ej. 3001234567"
              className="mt-1.5 w-full rounded-lg border border-stone-300 bg-[#f6f5f2] px-3 py-2 text-xs outline-none focus:border-[#d4af37]"
            />
          </div>

          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <label className="flex cursor-pointer items-start justify-between gap-2 rounded-lg border border-stone-200 bg-[#f1f0ec] p-3">
              <div>
                <span className="block font-medium text-[#18181b]">
                  Aviso al barbero por nueva cita
                </span>
                <span className="text-[11px] text-[#64625a]">
                  Te avisa apenas un cliente reserva.
                </span>
              </div>
              <input
                type="checkbox"
                checked={settings.wa_notify_owner_new_booking === 1}
                onChange={(e) =>
                  onSettingsChange({
                    ...settings,
                    wa_notify_owner_new_booking: e.target.checked ? 1 : 0,
                  })
                }
                className="mt-0.5 h-4 w-4 accent-[#d4af37]"
              />
            </label>

            <label className="flex cursor-pointer items-start justify-between gap-2 rounded-lg border border-stone-200 bg-[#f1f0ec] p-3">
              <div>
                <span className="block font-medium text-[#18181b]">
                  Confirmación automática al cliente
                </span>
                <span className="text-[11px] text-[#64625a]">
                  Se envía al instante cuando apruebas el pago.
                </span>
              </div>
              <input
                type="checkbox"
                checked={settings.wa_auto_send_confirm === 1}
                onChange={(e) =>
                  onSettingsChange({
                    ...settings,
                    wa_auto_send_confirm: e.target.checked ? 1 : 0,
                  })
                }
                className="mt-0.5 h-4 w-4 accent-[#d4af37]"
              />
            </label>

            <label className="flex cursor-pointer items-start justify-between gap-2 rounded-lg border border-stone-200 bg-[#f1f0ec] p-3">
              <div>
                <span className="block font-medium text-[#18181b]">
                  Cancelación / bloqueo en lote
                </span>
                <span className="text-[11px] text-[#64625a]">
                  Avisa al cliente con enlace para reagendar.
                </span>
              </div>
              <input
                type="checkbox"
                checked={settings.wa_auto_send_cancel === 1}
                onChange={(e) =>
                  onSettingsChange({
                    ...settings,
                    wa_auto_send_cancel: e.target.checked ? 1 : 0,
                  })
                }
                className="mt-0.5 h-4 w-4 accent-[#d4af37]"
              />
            </label>

            <div className="rounded-lg border border-stone-200 bg-[#f1f0ec] p-3">
              <label className="flex cursor-pointer items-start justify-between gap-2">
                <div>
                  <span className="block font-medium text-[#18181b]">
                    Recordatorio automático
                  </span>
                  <span className="text-[11px] text-[#64625a]">
                    Reduce clientes que olvidan su cita.
                  </span>
                </div>
                <input
                  type="checkbox"
                  checked={settings.wa_auto_send_reminder === 1}
                  onChange={(e) =>
                    onSettingsChange({
                      ...settings,
                      wa_auto_send_reminder: e.target.checked ? 1 : 0,
                    })
                  }
                  className="mt-0.5 h-4 w-4 accent-[#d4af37]"
                />
              </label>
              {settings.wa_auto_send_reminder === 1 && (
                <select
                  value={settings.reminder_hours_before}
                  onChange={(e) =>
                    onSettingsChange({
                      ...settings,
                      reminder_hours_before: Number(e.target.value),
                    })
                  }
                  className="mt-2 w-full rounded border border-stone-300 bg-[#f6f5f2] px-2 py-1 text-[11px] outline-none focus:border-[#d4af37]"
                >
                  <option value={1}>1 hora antes</option>
                  <option value={1.5}>1 hora y 30 minutos antes (recomendado)</option>
                  <option value={2}>2 horas antes</option>
                  <option value={4}>4 horas antes</option>
                  <option value={12}>12 horas antes</option>
                  <option value={24}>24 horas antes</option>
                </select>
              )}
            </div>
          </div>
        </div>
      </section>

      {/* Right Column: Editable Payment Accounts + Admin Security */}
      <div className="space-y-6 lg:col-span-5">
        {/* Client Entry Notice Modal Editor */}
        <section className="rounded-xl border border-[#d4af37]/30 bg-white shadow-xs p-5">
          <div className="flex items-start justify-between gap-2 border-b border-stone-200 pb-4">
            <div className="flex items-center gap-2">
              <Bell className="h-5 w-5 text-[#d4af37]" />
              <div>
                <h2 className="font-display text-2xl font-semibold text-[#18181b]">
                  Avisos al entrar (modal clientes)
                </h2>
                <p className="text-xs text-[#64625a]">
                  Aparece en pantalla apenas el cliente abre el link o escanea el QR.
                </p>
              </div>
            </div>
            <label className="inline-flex cursor-pointer items-center gap-2 rounded-full border border-stone-300 bg-[#f6f5f2] px-3 py-1 text-[11px] font-semibold">
              <input
                type="checkbox"
                checked={settings.client_notice_enabled === 1}
                onChange={(e) =>
                  onSettingsChange({
                    ...settings,
                    client_notice_enabled: e.target.checked ? 1 : 0,
                  })
                }
                className="h-3.5 w-3.5 accent-[#d4af37]"
              />
              <span className={settings.client_notice_enabled === 1 ? "text-emerald-700" : "text-[#64625a]"}>
                {settings.client_notice_enabled === 1 ? "Activo" : "Oculto"}
              </span>
            </label>
          </div>

          <div className="mt-4 space-y-3 text-xs">
            <div>
              <label className="block font-medium text-[#18181b]">Título de la ventana</label>
              <input
                type="text"
                value={settings.client_notice_title}
                onChange={(e) =>
                  onSettingsChange({ ...settings, client_notice_title: e.target.value })
                }
                placeholder="Ej. Avisos importantes · GrandMaster"
                className="mt-1 w-full rounded-lg border border-stone-300 bg-[#f6f5f2] px-3 py-2 text-xs outline-none focus:border-[#d4af37]"
              />
            </div>

            <div>
              <div className="flex flex-wrap items-center justify-between gap-1">
                <label className="block font-medium text-[#18181b]">
                  Mensajes o reglas para el cliente (un aviso por línea)
                </label>
              </div>
              <textarea
                rows={4}
                value={settings.client_notice_body}
                onChange={(e) =>
                  onSettingsChange({ ...settings, client_notice_body: e.target.value })
                }
                placeholder={
                  "Ej.\n• No se corta el cabello a niños los fines de semana (viernes y sábados).\n• En diciembre: cortes de niños hasta el 21 de diciembre y se retoman el 28 de diciembre. 24 y 31 de diciembre no."
                }
                className="mt-1 w-full rounded-lg border border-stone-300 bg-[#f6f5f2] px-3 py-2 text-xs leading-relaxed outline-none focus:border-[#d4af37]"
              />
            </div>

            {/* Quick 1-tap example snippets */}
            <div className="space-y-1.5">
              <span className="block text-[11px] font-medium text-[#64625a]">
                Plantillas rápidas (1 toque para agregar o editar):
              </span>
              <div className="flex flex-wrap gap-1.5">
                {[
                  {
                    label: "+ Niños (Vie–Sáb)",
                    line: "No se corta el cabello a niños los fines de semana (viernes y sábados).",
                  },
                  {
                    label: "+ Horario Diciembre",
                    line: "Hasta el 21 de diciembre se corta el cabello a niños y se retoma el 28 de diciembre. Los días 24 y 31 de diciembre no se atiende niños.",
                  },
                ].map((tpl) => (
                  <button
                    key={tpl.label}
                    type="button"
                    onClick={() => {
                      const prev = settings.client_notice_body.trim();
                      const nextBody = prev ? `${prev}\n${tpl.line}` : tpl.line;
                      onSettingsChange({
                        ...settings,
                        client_notice_enabled: 1,
                        client_notice_body: nextBody,
                      });
                    }}
                    className="rounded-full border border-[#d4af37]/40 bg-[#d4af37]/10 px-2.5 py-1 text-[11px] font-medium text-[#9a7414] hover:bg-[#d4af37]/20"
                  >
                    {tpl.label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="mt-4 flex items-center justify-between gap-2 border-t border-stone-200 pt-3">
            {settingsSavedMsg ? (
              <span className="text-xs text-emerald-700">{settingsSavedMsg}</span>
            ) : (
              <span className="text-[11px] text-[#64625a]">
                Activa o modifica los avisos y guarda
              </span>
            )}
            <button
              type="button"
              disabled={savingSettings}
              onClick={onSavedSettings}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#d4af37] px-4 py-2 text-xs font-semibold text-[#0a0a0b] hover:bg-[#e8c868] disabled:opacity-50"
            >
              <Save className="h-3.5 w-3.5" />
              {savingSettings ? "Guardando..." : "Guardar avisos"}
            </button>
          </div>
        </section>

        {/* Editable Payment Accounts */}
        <section className="rounded-xl border border-[#d4af37]/25 bg-white shadow-xs p-5">
          <div className="flex items-center gap-2 border-b border-stone-200 pb-4">
            <CreditCard className="h-5 w-5 text-[#d4af37]" />
            <div>
              <h2 className="font-display text-2xl font-semibold text-[#18181b]">
                Cuentas de pago visibles
              </h2>
              <p className="text-xs text-[#64625a]">
                Los clientes verán estos datos al momento de transferir.
              </p>
            </div>
          </div>

          <div className="mt-4 space-y-3 text-xs">
            <div>
              <label className="block font-medium text-[#18181b]">Titular de las cuentas</label>
              <input
                type="text"
                value={settings.account_holder_name}
                onChange={(e) =>
                  onSettingsChange({ ...settings, account_holder_name: e.target.value })
                }
                placeholder="Ej. Jhonatan Mier"
                className="mt-1 w-full rounded-lg border border-stone-300 bg-[#f6f5f2] px-3 py-2 text-xs outline-none focus:border-[#d4af37]"
              />
            </div>

            <div>
              <label className="block font-medium text-[#18181b]">Nequi</label>
              <input
                type="text"
                value={settings.nequi_account}
                onChange={(e) =>
                  onSettingsChange({ ...settings, nequi_account: e.target.value })
                }
                placeholder="Ej. 300 123 4567 (deja vacío para ocultar)"
                className="mt-1 w-full rounded-lg border border-stone-300 bg-[#f6f5f2] px-3 py-2 text-xs outline-none focus:border-[#d4af37]"
              />
            </div>

            <div>
              <label className="block font-medium text-[#18181b]">Bancolombia</label>
              <input
                type="text"
                value={settings.bancolombia_account}
                onChange={(e) =>
                  onSettingsChange({ ...settings, bancolombia_account: e.target.value })
                }
                placeholder="Ej. Ahorros · 000-123456-78 (deja vacío para ocultar)"
                className="mt-1 w-full rounded-lg border border-stone-300 bg-[#f6f5f2] px-3 py-2 text-xs outline-none focus:border-[#d4af37]"
              />
            </div>

            <div>
              <label className="block font-medium text-[#18181b]">
                Daviplata <span className="font-normal text-[#64625a]">(opcional — déjalo vacío si solo usas Nequi y Bancolombia)</span>
              </label>
              <input
                type="text"
                value={settings.daviplata_account}
                onChange={(e) =>
                  onSettingsChange({ ...settings, daviplata_account: e.target.value })
                }
                placeholder="Déjalo vacío para no mostrarlo al cliente"
                className="mt-1 w-full rounded-lg border border-stone-300 bg-[#f6f5f2] px-3 py-2 text-xs outline-none focus:border-[#d4af37]"
              />
            </div>
          </div>

          <div className="mt-5 flex items-center justify-between gap-2">
            {settingsSavedMsg ? (
              <span className="text-xs text-emerald-700">{settingsSavedMsg}</span>
            ) : (
              <span className="text-[11px] text-[#64625a]">
                Guarda WhatsApp + cuentas juntas
              </span>
            )}
            <button
              type="button"
              disabled={savingSettings}
              onClick={onSavedSettings}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#d4af37] px-4 py-2 text-xs font-semibold text-[#0a0a0b] hover:bg-[#e8c868] disabled:opacity-50"
            >
              <Save className="h-3.5 w-3.5" />
              {savingSettings ? "Guardando..." : "Guardar cambios"}
            </button>
          </div>
        </section>

        {/* Editable Services & Prices */}
        <section className="rounded-xl border border-[#d4af37]/30 bg-white shadow-xs p-5">
          <div className="flex items-center justify-between gap-2 border-b border-stone-200 pb-4">
            <div className="flex items-center gap-2">
              <Scissors className="h-5 w-5 text-[#d4af37]" />
              <div>
                <h2 className="font-display text-2xl font-semibold text-[#18181b]">
                  Servicios y precios
                </h2>
                <p className="text-xs text-[#64625a]">
                  Edita los servicios, precios y duración que ven tus clientes al inicio.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() =>
                setServicesList((prev) => [
                  ...prev,
                  {
                    id: 0,
                    name: "",
                    description: "",
                    duration_minutes: 30,
                    price: 25000,
                    active: 1,
                    created_at: new Date().toISOString(),
                  },
                ])
              }
              className="inline-flex items-center gap-1 rounded-lg border border-[#d4af37]/45 bg-[#d4af37]/12 px-2.5 py-1.5 text-[11px] font-semibold text-[#9a7414] hover:bg-[#d4af37]/20"
            >
              <Plus className="h-3.5 w-3.5" />
              Agregar
            </button>
          </div>

          <div className="mt-4 space-y-3 text-xs">
            {servicesList.map((srv, idx) => (
              <div
                key={srv.id || `new-${idx}`}
                className={`space-y-2 rounded-xl border p-3 ${
                  srv.active
                    ? "border-stone-200 bg-[#f6f5f2]"
                    : "border-stone-200/70 bg-[#efeee8] opacity-70"
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <input
                    type="text"
                    value={srv.name}
                    onChange={(e) =>
                      setServicesList((prev) =>
                        prev.map((item, i) =>
                          i === idx ? { ...item, name: e.target.value } : item
                        )
                      )
                    }
                    placeholder="Nombre (ej. Corte, Corte + Barba)"
                    className="min-w-[140px] flex-1 rounded-lg border border-stone-300 bg-white px-2.5 py-1.5 text-xs font-semibold outline-none focus:border-[#d4af37]"
                  />
                  <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-stone-300 bg-white px-2.5 py-1 text-[11px] font-medium">
                    <input
                      type="checkbox"
                      checked={srv.active === 1}
                      onChange={(e) =>
                        setServicesList((prev) =>
                          prev.map((item, i) =>
                            i === idx ? { ...item, active: e.target.checked ? 1 : 0 } : item
                          )
                        )
                      }
                      className="h-3.5 w-3.5 accent-[#d4af37]"
                    />
                    {srv.active === 1 ? "Visible" : "Oculto"}
                  </label>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-[11px] text-[#64625a]">Precio (COP)</label>
                    <input
                      type="number"
                      min={0}
                      step={1000}
                      value={srv.price}
                      onChange={(e) =>
                        setServicesList((prev) =>
                          prev.map((item, i) =>
                            i === idx ? { ...item, price: Number(e.target.value) } : item
                          )
                        )
                      }
                      className="mt-0.5 w-full rounded-lg border border-stone-300 bg-white px-2.5 py-1.5 text-xs tabular-nums outline-none focus:border-[#d4af37]"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-[#64625a]">Duración</label>
                    <select
                      value={srv.duration_minutes}
                      onChange={(e) =>
                        setServicesList((prev) =>
                          prev.map((item, i) =>
                            i === idx
                              ? { ...item, duration_minutes: Number(e.target.value) }
                              : item
                          )
                        )
                      }
                      className="mt-0.5 w-full rounded-lg border border-stone-300 bg-white px-2.5 py-1.5 text-xs outline-none focus:border-[#d4af37]"
                    >
                      <option value={15}>15 min</option>
                      <option value={30}>30 min</option>
                      <option value={45}>45 min</option>
                      <option value={60}>60 min</option>
                      <option value={90}>90 min</option>
                    </select>
                  </div>
                </div>

                <input
                  type="text"
                  value={srv.description || ""}
                  onChange={(e) =>
                    setServicesList((prev) =>
                      prev.map((item, i) =>
                        i === idx ? { ...item, description: e.target.value } : item
                      )
                    )
                  }
                  placeholder="Descripción breve para el cliente"
                  className="w-full rounded-lg border border-stone-300 bg-white px-2.5 py-1.5 text-[11px] outline-none focus:border-[#d4af37]"
                />
              </div>
            ))}
          </div>

          {servicesErr && <p className="mt-2 text-xs text-red-600">{servicesErr}</p>}
          {servicesMsg && <p className="mt-2 text-xs text-emerald-700">{servicesMsg}</p>}

          <div className="mt-4 flex justify-end">
            <button
              type="button"
              disabled={savingServices}
              onClick={handleSaveServices}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#d4af37] px-4 py-2 text-xs font-semibold text-[#0a0a0b] hover:bg-[#e8c868] disabled:opacity-50"
            >
              <Save className="h-3.5 w-3.5" />
              {savingServices ? "Guardando..." : "Guardar servicios"}
            </button>
          </div>
        </section>

        {/* Unique VIP / Cash-at-Barbershop QR Code */}
        <section className="rounded-xl border border-[#d4af37]/40 bg-white shadow-xs p-5">
          <div className="flex items-start justify-between gap-2 border-b border-stone-200 pb-4">
            <div className="flex items-center gap-2">
              <Sparkles className="h-5 w-5 text-[#d4af37]" />
              <div>
                <h2 className="font-display text-2xl font-semibold text-[#18181b]">
                  QR Único · Pago en barbería (VIP)
                </h2>
                <p className="text-xs text-[#64625a]">
                  Muéstraselo solo a clientes especiales o a quienes pagan en efectivo en persona para que agenden y paguen al finalizar el corte.
                </p>
              </div>
            </div>
          </div>

          <div className="mt-4 flex flex-col items-center gap-3 rounded-xl border border-[#d4af37]/30 bg-[#f6f5f2] p-4 text-center">
            {vipQrDataUrl ? (
              <div className="rounded-xl border border-[#d4af37]/50 bg-white p-2.5 shadow-xs">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={vipQrDataUrl}
                  alt="QR VIP Pago en barbería"
                  className="h-44 w-44"
                />
              </div>
            ) : (
              <div className="h-44 w-44 animate-pulse rounded-xl bg-stone-200" />
            )}

            <p className="text-[11px] font-medium text-[#9a7414]">
              Código activo: <span className="font-mono font-bold">{settings.vip_pass_code}</span>
            </p>

            <div className="flex flex-wrap justify-center gap-2">
              <button
                type="button"
                onClick={handleCopyVipUrl}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#d4af37] px-3.5 py-2 text-xs font-semibold text-[#0a0a0b] hover:bg-[#e8c868]"
              >
                {copiedVip ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                {copiedVip ? "Enlace VIP copiado" : "Copiar enlace VIP"}
              </button>
              <button
                type="button"
                disabled={regeneratingVip}
                onClick={handleRegenerateVip}
                className="inline-flex items-center gap-1.5 rounded-lg border border-stone-300 bg-white px-3 py-2 text-xs font-medium text-[#64625a] hover:border-[#d4af37]/50 hover:text-[#18181b] disabled:opacity-50"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${regeneratingVip ? "animate-spin" : ""}`} />
                Regenerar QR
              </button>
            </div>
          </div>
        </section>

        {/* Admin Credentials Security */}
        <section className="rounded-xl border border-stone-200 bg-white shadow-xs p-5">
          <div className="flex items-center gap-2 border-b border-stone-200 pb-4">
            <KeyRound className="h-5 w-5 text-[#d4af37]" />
            <div>
              <h2 className="font-display text-2xl font-semibold text-[#18181b]">
                Acceso y contraseña del panel
              </h2>
              <p className="text-xs text-[#64625a]">
                Cambia el correo o contraseña antes de publicar en internet.
              </p>
            </div>
          </div>

          <form onSubmit={handleSaveCredentials} className="mt-4 space-y-3 text-xs">
            <div>
              <label className="block font-medium text-[#18181b]">Correo de ingreso</label>
              <input
                type="email"
                required
                value={newEmail}
                onChange={(e) => setNewEmail(e.target.value)}
                className="mt-1 w-full rounded-lg border border-stone-300 bg-[#f6f5f2] px-3 py-2 text-xs outline-none focus:border-[#d4af37]"
              />
            </div>
            <div>
              <label className="block font-medium text-[#18181b]">
                Nueva contraseña (mín. 6 caracteres)
              </label>
              <input
                type="password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="Déjalo vacío si solo cambias el correo"
                className="mt-1 w-full rounded-lg border border-stone-300 bg-[#f6f5f2] px-3 py-2 text-xs outline-none focus:border-[#d4af37]"
              />
            </div>
            <div>
              <label className="block font-medium text-[#18181b]">
                Contraseña actual *
              </label>
              <input
                type="password"
                required
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                placeholder="Confirma tu contraseña actual"
                className="mt-1 w-full rounded-lg border border-stone-300 bg-[#f6f5f2] px-3 py-2 text-xs outline-none focus:border-[#d4af37]"
              />
            </div>

            {credsErr && <p className="text-xs text-red-600">{credsErr}</p>}
            {credsMsg && <p className="text-xs text-emerald-700">{credsMsg}</p>}

            <div className="flex justify-end pt-1">
              <button
                type="submit"
                disabled={savingCreds || !currentPassword}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#d4af37]/45 bg-[#d4af37]/15 px-4 py-2 text-xs font-semibold text-[#9a7414] hover:bg-[#d4af37]/25 disabled:opacity-50"
              >
                <KeyRound className="h-3.5 w-3.5" />
                {savingCreds ? "Actualizando..." : "Actualizar acceso"}
              </button>
            </div>
          </form>
        </section>
      </div>
    </div>
  );
}
