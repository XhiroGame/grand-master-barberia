"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  AlertCircle,
  Bell,
  CheckCircle2,
  CreditCard,
  KeyRound,
  MessageCircle,
  Power,
  QrCode,
  RefreshCw,
  Save,
  Send,
  Smartphone,
  Unplug,
} from "lucide-react";
import type { BarberSettings, User, WhatsAppBotStatus } from "@/lib/types";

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

  // Cloud DB Sync state
  const [cloudSync, setCloudSync] = useState<{
    enabled: boolean;
    repo: string;
    branch: string;
    lastSyncAt: string | null;
    lastSyncError: string | null;
  } | null>(null);
  const [syncTokenInput, setSyncTokenInput] = useState("");
  const [savingSync, setSavingSync] = useState(false);
  const [syncMsg, setSyncMsg] = useState<string | null>(null);

  const fetchCloudSyncStatus = useCallback(async () => {
    try {
      const res = await fetch("/api/cloud-sync", { cache: "no-store" });
      if (!res.ok) return;
      const data = await res.json();
      setCloudSync(data);
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    fetchCloudSyncStatus();
  }, [fetchCloudSyncStatus]);

  async function handleSaveCloudSync(e: React.FormEvent) {
    e.preventDefault();
    setSavingSync(true);
    setSyncMsg(null);
    try {
      const payload: { token?: string; syncNow: boolean } = { syncNow: true };
      if (syncTokenInput.trim().length > 0) {
        payload.token = syncTokenInput.trim();
      }
      const res = await fetch("/api/cloud-sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (res.ok) {
        setCloudSync(data);
        setSyncTokenInput("");
        if (data.synced) {
          setSyncMsg("Respaldo cifrado guardado en GitHub correctamente ✓");
          onToast("Base de datos respaldada en la nube.");
        } else if (data.lastSyncError) {
          setSyncMsg(`Error al respaldar: ${data.lastSyncError}`);
        }
      }
    } finally {
      setSavingSync(false);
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
      badge: "border-emerald-500/45 bg-emerald-500/15 text-emerald-300",
    },
    qr: {
      label: "Esperando escaneo de QR",
      badge: "border-amber-500/45 bg-amber-500/15 text-amber-300",
    },
    connecting: {
      label: "Conectando con WhatsApp...",
      badge: "border-sky-500/45 bg-sky-500/15 text-sky-300",
    },
    disconnected: {
      label: "Desconectado (modo respaldo manual)",
      badge: "border-white/15 bg-white/5 text-[#9e9a90]",
    },
  }[bot?.status || "disconnected"];

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
      {/* Left Column: WhatsApp Automático (Baileys) */}
      <section className="rounded-xl border border-[#d4af37]/25 bg-[#131316] p-5 lg:col-span-7">
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-white/10 pb-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg border border-emerald-500/40 bg-emerald-500/15 text-emerald-300">
              <MessageCircle className="h-5 w-5" />
            </div>
            <div>
              <h2 className="font-display text-2xl font-semibold text-[#f5f2eb]">
                WhatsApp Automático (Número del negocio)
              </h2>
              <p className="text-xs text-[#9e9a90]">
                Vincula la línea dedicada de Grand Master escaneando el QR una sola vez (\$0 en mensajes).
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
        <div className="mt-4 rounded-xl border border-white/10 bg-[#0f0f12] p-4">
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
              <div className="space-y-2 text-xs text-[#9e9a90]">
                <p className="text-sm font-semibold text-[#e8c868]">
                  Escanea este QR con el celular del negocio:
                </p>
                <ol className="list-decimal space-y-1.5 pl-4">
                  <li>Abre <strong>WhatsApp</strong> en la línea dedicada de la barbería.</li>
                  <li>Ve a <strong>Menú (⋮) → Dispositivos vinculados</strong>.</li>
                  <li>Toca <strong>Vincular un dispositivo</strong> y apunta la cámara al QR.</li>
                </ol>
                <p className="pt-1 text-[11px] text-[#9e9a90]/80">
                  El estado cambiará a &ldquo;Conectado&rdquo; automáticamente al escanear.
                </p>
              </div>
            </div>
          ) : bot?.status === "connected" ? (
            <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
              <div className="space-y-1">
                <p className="flex items-center gap-1.5 text-sm font-semibold text-emerald-300">
                  <Smartphone className="h-4 w-4" />
                  Línea conectada: +{bot.phone || "WhatsApp vinculado"}
                </p>
                <p className="text-[#9e9a90]">
                  Mensajes enviados en esta sesión:{" "}
                  <strong className="text-[#f5f2eb]">{bot.sentCount}</strong> · En cola:{" "}
                  <strong className="text-[#f5f2eb]">{bot.queueLength}</strong>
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
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#d4af37]/40 bg-[#d4af37]/10 px-3 py-2 text-xs font-medium text-[#e8c868] hover:bg-[#d4af37]/20 disabled:opacity-50"
                >
                  <Bell className="h-3.5 w-3.5" />
                  Revisar recordatorios
                </button>
              </div>
            </div>
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
              <div className="space-y-1">
                <p className="font-semibold text-[#f5f2eb]">
                  {bot?.status === "connecting"
                    ? "Generando código QR de vinculación..."
                    : hasSavedSession
                      ? "Hay una sesión guardada lista para reconectar."
                      : "WhatsApp automático aún no está vinculado."}
                </p>
                <p className="text-[#9e9a90]">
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
            <div className="mt-4 flex flex-wrap items-center justify-end gap-2 border-t border-white/10 pt-3">
              {bot?.status && bot.status !== "disconnected" && (
                <button
                  type="button"
                  disabled={botLoading}
                  onClick={() => runBotAction("disconnect")}
                  className="inline-flex items-center gap-1 rounded-lg border border-white/15 px-2.5 py-1.5 text-[11px] text-[#f5f2eb]/85 hover:bg-white/5"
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
                  className="inline-flex items-center gap-1 rounded-lg border border-red-500/35 bg-red-500/10 px-2.5 py-1.5 text-[11px] text-red-300 hover:bg-red-500/20"
                >
                  <Unplug className="h-3.5 w-3.5" />
                  Desvincular línea
                </button>
              )}
            </div>
          )}

          {botError && (
            <p className="mt-3 flex items-center gap-1.5 text-xs text-red-400">
              <AlertCircle className="h-4 w-4 shrink-0" />
              {botError}
            </p>
          )}
          {bot?.lastError && !botError && (
            <p className="mt-3 flex items-center gap-1.5 text-xs text-amber-300">
              <AlertCircle className="h-4 w-4 shrink-0" />
              {bot.lastError}
            </p>
          )}
          {botFeedback && (
            <p className="mt-3 flex items-center gap-1.5 text-xs text-emerald-400">
              <CheckCircle2 className="h-4 w-4 shrink-0" />
              {botFeedback}
            </p>
          )}
        </div>

        {/* Automatic Triggers Config */}
        <div className="mt-5 space-y-3 text-xs">
          <h3 className="font-semibold text-[#e8c868]">
            Mensajes automáticos activos (al estar conectado)
          </h3>

          <div>
            <label className="block font-medium text-[#f5f2eb]">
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
              className="mt-1.5 w-full rounded-lg border border-white/15 bg-[#0a0a0b] px-3 py-2 text-xs outline-none focus:border-[#d4af37]"
            />
          </div>

          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <label className="flex cursor-pointer items-start justify-between gap-2 rounded-lg border border-white/10 bg-[#0f0f12] p-3">
              <div>
                <span className="block font-medium text-[#f5f2eb]">
                  Aviso al barbero por nueva cita
                </span>
                <span className="text-[11px] text-[#9e9a90]">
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

            <label className="flex cursor-pointer items-start justify-between gap-2 rounded-lg border border-white/10 bg-[#0f0f12] p-3">
              <div>
                <span className="block font-medium text-[#f5f2eb]">
                  Confirmación automática al cliente
                </span>
                <span className="text-[11px] text-[#9e9a90]">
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

            <label className="flex cursor-pointer items-start justify-between gap-2 rounded-lg border border-white/10 bg-[#0f0f12] p-3">
              <div>
                <span className="block font-medium text-[#f5f2eb]">
                  Cancelación / bloqueo en lote
                </span>
                <span className="text-[11px] text-[#9e9a90]">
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

            <div className="rounded-lg border border-white/10 bg-[#0f0f12] p-3">
              <label className="flex cursor-pointer items-start justify-between gap-2">
                <div>
                  <span className="block font-medium text-[#f5f2eb]">
                    Recordatorio automático
                  </span>
                  <span className="text-[11px] text-[#9e9a90]">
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
                  className="mt-2 w-full rounded border border-white/15 bg-[#0a0a0b] px-2 py-1 text-[11px] outline-none focus:border-[#d4af37]"
                >
                  <option value={1}>1 hora antes</option>
                  <option value={2}>2 horas antes (recomendado)</option>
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
        {/* Editable Payment Accounts */}
        <section className="rounded-xl border border-[#d4af37]/25 bg-[#131316] p-5">
          <div className="flex items-center gap-2 border-b border-white/10 pb-4">
            <CreditCard className="h-5 w-5 text-[#d4af37]" />
            <div>
              <h2 className="font-display text-2xl font-semibold text-[#f5f2eb]">
                Cuentas de pago visibles
              </h2>
              <p className="text-xs text-[#9e9a90]">
                Los clientes verán estos datos al momento de transferir.
              </p>
            </div>
          </div>

          <div className="mt-4 space-y-3 text-xs">
            <div>
              <label className="block font-medium text-[#f5f2eb]">Titular de las cuentas</label>
              <input
                type="text"
                value={settings.account_holder_name}
                onChange={(e) =>
                  onSettingsChange({ ...settings, account_holder_name: e.target.value })
                }
                placeholder="Ej. Jhonatan Mier"
                className="mt-1 w-full rounded-lg border border-white/15 bg-[#0a0a0b] px-3 py-2 text-xs outline-none focus:border-[#d4af37]"
              />
            </div>

            <div>
              <label className="block font-medium text-[#f5f2eb]">Nequi</label>
              <input
                type="text"
                value={settings.nequi_account}
                onChange={(e) =>
                  onSettingsChange({ ...settings, nequi_account: e.target.value })
                }
                placeholder="Ej. 300 123 4567 (deja vacío para ocultar)"
                className="mt-1 w-full rounded-lg border border-white/15 bg-[#0a0a0b] px-3 py-2 text-xs outline-none focus:border-[#d4af37]"
              />
            </div>

            <div>
              <label className="block font-medium text-[#f5f2eb]">Bancolombia</label>
              <input
                type="text"
                value={settings.bancolombia_account}
                onChange={(e) =>
                  onSettingsChange({ ...settings, bancolombia_account: e.target.value })
                }
                placeholder="Ej. Ahorros · 000-123456-78 (deja vacío para ocultar)"
                className="mt-1 w-full rounded-lg border border-white/15 bg-[#0a0a0b] px-3 py-2 text-xs outline-none focus:border-[#d4af37]"
              />
            </div>

            <div>
              <label className="block font-medium text-[#f5f2eb]">Daviplata</label>
              <input
                type="text"
                value={settings.daviplata_account}
                onChange={(e) =>
                  onSettingsChange({ ...settings, daviplata_account: e.target.value })
                }
                placeholder="Ej. 300 123 4567 (deja vacío para ocultar)"
                className="mt-1 w-full rounded-lg border border-white/15 bg-[#0a0a0b] px-3 py-2 text-xs outline-none focus:border-[#d4af37]"
              />
            </div>
          </div>

          <div className="mt-5 flex items-center justify-between gap-2">
            {settingsSavedMsg ? (
              <span className="text-xs text-emerald-400">{settingsSavedMsg}</span>
            ) : (
              <span className="text-[11px] text-[#9e9a90]">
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

        {/* Admin Credentials Security */}
        <section className="rounded-xl border border-white/10 bg-[#131316] p-5">
          <div className="flex items-center gap-2 border-b border-white/10 pb-4">
            <KeyRound className="h-5 w-5 text-[#d4af37]" />
            <div>
              <h2 className="font-display text-2xl font-semibold text-[#f5f2eb]">
                Acceso y contraseña del panel
              </h2>
              <p className="text-xs text-[#9e9a90]">
                Cambia el correo o contraseña antes de publicar en internet.
              </p>
            </div>
          </div>

          <form onSubmit={handleSaveCredentials} className="mt-4 space-y-3 text-xs">
            <div>
              <label className="block font-medium text-[#f5f2eb]">Correo de ingreso</label>
              <input
                type="email"
                required
                value={newEmail}
                onChange={(e) => setNewEmail(e.target.value)}
                className="mt-1 w-full rounded-lg border border-white/15 bg-[#0a0a0b] px-3 py-2 text-xs outline-none focus:border-[#d4af37]"
              />
            </div>
            <div>
              <label className="block font-medium text-[#f5f2eb]">
                Nueva contraseña (mín. 6 caracteres)
              </label>
              <input
                type="password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="Déjalo vacío si solo cambias el correo"
                className="mt-1 w-full rounded-lg border border-white/15 bg-[#0a0a0b] px-3 py-2 text-xs outline-none focus:border-[#d4af37]"
              />
            </div>
            <div>
              <label className="block font-medium text-[#f5f2eb]">
                Contraseña actual *
              </label>
              <input
                type="password"
                required
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                placeholder="Confirma tu contraseña actual"
                className="mt-1 w-full rounded-lg border border-white/15 bg-[#0a0a0b] px-3 py-2 text-xs outline-none focus:border-[#d4af37]"
              />
            </div>

            {credsErr && <p className="text-xs text-red-400">{credsErr}</p>}
            {credsMsg && <p className="text-xs text-emerald-400">{credsMsg}</p>}

            <div className="flex justify-end pt-1">
              <button
                type="submit"
                disabled={savingCreds || !currentPassword}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#d4af37]/45 bg-[#d4af37]/15 px-4 py-2 text-xs font-semibold text-[#e8c868] hover:bg-[#d4af37]/25 disabled:opacity-50"
              >
                <KeyRound className="h-3.5 w-3.5" />
                {savingCreds ? "Actualizando..." : "Actualizar acceso"}
              </button>
            </div>
          </form>
        </section>

        {/* Permanent Cloud Database Sync (GitHub Encrypted Snapshot) */}
        <section className="rounded-xl border border-[#d4af37]/30 bg-[#131316] p-5">
          <div className="flex items-center justify-between gap-2 border-b border-white/10 pb-3.5">
            <div>
              <h2 className="font-display text-2xl font-semibold text-[#f5f2eb]">
                Respaldo permanente en la nube
              </h2>
              <p className="text-xs text-[#9e9a90]">
                Guarda citas, horarios y comprobantes cifrados en GitHub ({cloudSync?.branch || "db-backup"}) para que nunca se borren al reiniciar Render.
              </p>
            </div>
            <span
              className={`shrink-0 rounded-full px-2.5 py-1 text-[11px] font-semibold ${
                cloudSync?.enabled
                  ? "border border-emerald-500/40 bg-emerald-500/15 text-emerald-300"
                  : "border border-amber-500/40 bg-amber-500/15 text-amber-300"
              }`}
            >
              {cloudSync?.enabled ? "Activo ✓" : "Pendiente token"}
            </span>
          </div>

          <form onSubmit={handleSaveCloudSync} className="mt-4 space-y-3 text-xs">
            <div>
              <label className="block font-medium text-[#f5f2eb]">
                Token de GitHub (`repo` / Contents read & write)
              </label>
              <input
                type="password"
                value={syncTokenInput}
                onChange={(e) => setSyncTokenInput(e.target.value)}
                placeholder={
                  cloudSync?.enabled
                    ? "Token ya guardado (pega otro solo si deseas reemplazarlo)"
                    : "Pega aquí tu token ghp_... de GitHub"
                }
                className="mt-1 w-full rounded-lg border border-white/15 bg-[#0a0a0b] px-3 py-2 text-xs outline-none focus:border-[#d4af37]"
              />
              <p className="mt-1 text-[11px] text-[#9e9a90]">
                Créalo en{" "}
                <a
                  href="https://github.com/settings/tokens/new?scopes=repo&description=GrandMaster-Render-DBSync"
                  target="_blank"
                  rel="noreferrer"
                  className="text-[#e8c868] underline"
                >
                  github.com/settings/tokens/new
                </a>{" "}
                (marca <strong>repo</strong>) y pégalo aquí una sola vez.
              </p>
            </div>

            {cloudSync?.lastSyncAt && (
              <p className="text-[11px] text-emerald-400">
                Último respaldo en la nube: {new Date(cloudSync.lastSyncAt).toLocaleString("es-CO")}
              </p>
            )}
            {cloudSync?.lastSyncError && (
              <p className="text-[11px] text-red-400">
                Aviso: {cloudSync.lastSyncError}
              </p>
            )}
            {syncMsg && <p className="text-[11px] text-[#e8c868]">{syncMsg}</p>}

            <div className="flex justify-end">
              <button
                type="submit"
                disabled={savingSync || (!cloudSync?.enabled && !syncTokenInput.trim())}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#d4af37] px-4 py-2 text-xs font-semibold text-[#0a0a0b] hover:bg-[#e8c868] disabled:opacity-50"
              >
                <Save className="h-3.5 w-3.5" />
                {savingSync
                  ? "Respaldando..."
                  : cloudSync?.enabled && !syncTokenInput.trim()
                    ? "Respaldar ahora"
                    : "Activar respaldo permanente"}
              </button>
            </div>
          </form>
        </section>
      </div>
    </div>
  );
}
