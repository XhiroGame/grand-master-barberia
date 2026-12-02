import fs from "fs";
import crypto from "crypto";
import path from "path";
import { DatabaseSync } from "node:sqlite";
import bcrypt from "bcryptjs";
import { addDaysYMD, formatDateYMD, getWeekStartMonday } from "./datetime";
import {
  restoreDbFromCloudSyncIfMissing,
  scheduleCloudDbSync,
} from "./db-sync";

const globalForDb = globalThis as unknown as {
  __barberiaDb?: DatabaseSync;
  __barberiaDbPath?: string;
  __barberiaKeepAliveTimer?: ReturnType<typeof setInterval>;
};

export function ensureSelfKeepAlive(): void {
  if (globalForDb.__barberiaKeepAliveTimer) return;
  if (process.env.NODE_ENV !== "production") return;
  if (process.env.BARBERIA_DB_PATH === ":memory:") return;

  const baseUrl = (
    process.env.RENDER_EXTERNAL_URL || "https://grand-master-barberia.onrender.com"
  ).replace(/\/+$/, "");

  const timer = setInterval(() => {
    fetch(`${baseUrl}/api/health`, {
      method: "GET",
      cache: "no-store",
      headers: { "User-Agent": "GrandMaster-KeepAlive/1.0" },
    }).catch(() => undefined);
  }, 9 * 60 * 1000); // Every 9 minutes (< Render's 15-min inactivity threshold)

  if (typeof timer.unref === "function") {
    timer.unref();
  }
  globalForDb.__barberiaKeepAliveTimer = timer;
}

export function getDbPath(): string {
  if (process.env.BARBERIA_DB_PATH) {
    return process.env.BARBERIA_DB_PATH;
  }
  return path.join(process.cwd(), "data", "barberia.db");
}

function readSchemaSql(): string {
  const schemaPath = path.join(process.cwd(), "db", "schema.sql");
  return fs.readFileSync(schemaPath, "utf8");
}

function ensureMigrations(db: DatabaseSync): void {
  const cols = db
    .prepare(`PRAGMA table_info(appointments)`)
    .all() as Array<{ name: string }>;
  const names = new Set(cols.map((c) => c.name));
  if (!names.has("payment_receipt_url")) {
    db.exec(`ALTER TABLE appointments ADD COLUMN payment_receipt_url TEXT;`);
  }
  if (!names.has("payment_receipt_name")) {
    db.exec(`ALTER TABLE appointments ADD COLUMN payment_receipt_name TEXT;`);
  }
  if (!names.has("expires_at")) {
    db.exec(`ALTER TABLE appointments ADD COLUMN expires_at TEXT;`);
  }
  if (!names.has("reschedule_count")) {
    db.exec(`ALTER TABLE appointments ADD COLUMN reschedule_count INTEGER NOT NULL DEFAULT 0;`);
  }
  if (!names.has("reminder_sent_at")) {
    db.exec(`ALTER TABLE appointments ADD COLUMN reminder_sent_at TEXT;`);
  }

  db.exec(`
    CREATE TABLE IF NOT EXISTS waitlist_entries (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      barber_id INTEGER NOT NULL,
      service_id INTEGER NOT NULL,
      desired_date TEXT NOT NULL CHECK (length(desired_date) = 10),
      preferred_time_note TEXT,
      client_name TEXT NOT NULL CHECK (length(trim(client_name)) > 0),
      client_phone TEXT NOT NULL CHECK (length(trim(client_phone)) = 10),
      status TEXT NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting', 'notified', 'booked', 'expired')),
      notified_at TEXT,
      created_at TEXT NOT NULL,
      FOREIGN KEY (barber_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (service_id) REFERENCES services(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_waitlist_date_status
      ON waitlist_entries(barber_id, desired_date, status);

    CREATE TABLE IF NOT EXISTS cloud_sync_meta (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
  `);

  // Ensure extended settings columns exist on barber_settings
  const settingCols = db
    .prepare(`PRAGMA table_info(barber_settings)`)
    .all() as Array<{ name: string }>;
  const settingNames = new Set(settingCols.map((c) => c.name));
  const settingAlterStatements: Array<[string, string]> = [
    ["owner_whatsapp", `ALTER TABLE barber_settings ADD COLUMN owner_whatsapp TEXT NOT NULL DEFAULT '3001234567';`],
    ["nequi_account", `ALTER TABLE barber_settings ADD COLUMN nequi_account TEXT NOT NULL DEFAULT '300 123 4567';`],
    ["bancolombia_account", `ALTER TABLE barber_settings ADD COLUMN bancolombia_account TEXT NOT NULL DEFAULT 'Ahorros · 000-123456-78';`],
    ["daviplata_account", `ALTER TABLE barber_settings ADD COLUMN daviplata_account TEXT NOT NULL DEFAULT '';`],
    ["account_holder_name", `ALTER TABLE barber_settings ADD COLUMN account_holder_name TEXT NOT NULL DEFAULT 'Jhonatan Mier';`],
    ["wa_notify_owner_new_booking", `ALTER TABLE barber_settings ADD COLUMN wa_notify_owner_new_booking INTEGER NOT NULL DEFAULT 1;`],
    ["wa_auto_send_confirm", `ALTER TABLE barber_settings ADD COLUMN wa_auto_send_confirm INTEGER NOT NULL DEFAULT 1;`],
    ["wa_auto_send_cancel", `ALTER TABLE barber_settings ADD COLUMN wa_auto_send_cancel INTEGER NOT NULL DEFAULT 1;`],
    ["wa_auto_send_reminder", `ALTER TABLE barber_settings ADD COLUMN wa_auto_send_reminder INTEGER NOT NULL DEFAULT 1;`],
    ["reminder_hours_before", `ALTER TABLE barber_settings ADD COLUMN reminder_hours_before REAL NOT NULL DEFAULT 1.5;`],
    ["client_notice_enabled", `ALTER TABLE barber_settings ADD COLUMN client_notice_enabled INTEGER NOT NULL DEFAULT 0;`],
    ["client_notice_title", `ALTER TABLE barber_settings ADD COLUMN client_notice_title TEXT NOT NULL DEFAULT 'Avisos importantes · GrandMaster';`],
    ["client_notice_body", `ALTER TABLE barber_settings ADD COLUMN client_notice_body TEXT NOT NULL DEFAULT '';`],
    ["vip_pass_code", `ALTER TABLE barber_settings ADD COLUMN vip_pass_code TEXT NOT NULL DEFAULT '';`],
  ];
  for (const [colName, sql] of settingAlterStatements) {
    if (!settingNames.has(colName)) {
      db.exec(sql);
    }
  }

  // Ensure default automation settings exist for all active barbers
  const activeUsers = db
    .prepare(`SELECT id FROM users WHERE active = 1`)
    .all() as Array<{ id: number }>;
  const settingsNow = new Date().toISOString();
  const insertSettings = db.prepare(`
    INSERT OR IGNORE INTO barber_settings (
      barber_id, auto_confirm_bookings, auto_expire_unpaid_minutes, reschedule_min_hours, reminder_hours_before, updated_at
    ) VALUES (?, 0, 15, 1, 1.5, ?)
  `);
  for (const u of activeUsers) {
    insertSettings.run(u.id, settingsNow);
  }
  // Update legacy default (2h reschedule / 2h reminder) to 1h reschedule / 1.5h reminder when untouched
  db.prepare(
    `UPDATE barber_settings
     SET reschedule_min_hours = 1,
         reminder_hours_before = 1.5
     WHERE reschedule_min_hours = 2 AND reminder_hours_before = 2`
  ).run();

  // Ensure every barber_settings row has a unique non-empty vip_pass_code
  const emptyVipRows = db
    .prepare(`SELECT barber_id FROM barber_settings WHERE vip_pass_code IS NULL OR trim(vip_pass_code) = ''`)
    .all() as Array<{ barber_id: number }>;
  for (const row of emptyVipRows) {
    const code = `GMVIP-${crypto.randomBytes(4).toString("hex").toUpperCase()}`;
    db.prepare(`UPDATE barber_settings SET vip_pass_code = ? WHERE barber_id = ?`).run(
      code,
      row.barber_id
    );
  }

  // Migrate any legacy seed database cleanly to Grand Master / Jhonatan Mier / 2 services
  const now = new Date().toISOString();
  const legacyOwner = db
    .prepare(
      `SELECT id, password_hash FROM users WHERE email IN ('admin@barberia.com', 'admin@grandmaster.com') OR name = 'Carlos Mendoza'`
    )
    .get() as { id: number; password_hash: string } | undefined;
  if (legacyOwner) {
    const isOldDefaultPass = bcrypt.compareSync("admin123", legacyOwner.password_hash);
    const nextHash = isOldDefaultPass
      ? bcrypt.hashSync("GrandMaster2026*", 10)
      : legacyOwner.password_hash;
    db.prepare(
      `UPDATE users
       SET name = 'Jhonatan Mier',
           email = 'jhonatan@grandmaster.com',
           password_hash = ?,
           specialty = 'Propietario · Master Barber',
           updated_at = ?
       WHERE id = ?`
    ).run(nextHash, now, legacyOwner.id);
    db.prepare(`UPDATE users SET active = 0, updated_at = ? WHERE email = 'mateo@barberia.com'`).run(
      now
    );
  }

  // Ensure legacy 4-service catalog migrates to the 2 active Grand Master services
  const legacyService = db
    .prepare(
      `SELECT id FROM services WHERE name IN ('Corte Clásico de Autor', 'Corte Clásico', 'Degradado Premium (Skin Fade)', 'Degradado / Skin Fade') AND active = 1`
    )
    .get() as { id: number } | undefined;

  if (legacyService) {
    db.exec("BEGIN IMMEDIATE;");
    try {
      const sCorte = db
        .prepare(`SELECT id FROM services WHERE id = 1`)
        .get() as { id: number } | undefined;
      if (sCorte) {
        db.prepare(
          `UPDATE services
           SET name = 'Corte',
               description = 'Corte personalizado a máquina y tijera con perfilado a navaja y acabado limpio.',
               duration_minutes = 30,
               price = 25000,
               active = 1
           WHERE id = 1`
        ).run();
      }
      const sBarba = db
        .prepare(`SELECT id FROM services WHERE id = 2`)
        .get() as { id: number } | undefined;
      if (sBarba) {
        db.prepare(
          `UPDATE services
           SET name = 'Corte + Barba',
               description = 'Corte completo acompañado de perfilado y arreglo de barba con navaja.',
               duration_minutes = 30,
               price = 35000,
               active = 1
           WHERE id = 2`
        ).run();
      }
      db.prepare(`UPDATE services SET active = 0 WHERE id NOT IN (1, 2)`).run();
      db.exec("COMMIT;");
    } catch (err) {
      db.exec("ROLLBACK;");
      throw err;
    }
  }

  // Ensure daily lunch break block (12:00 p. m. - 2:00 p. m.) is always active
  const primaryOwner = db
    .prepare(`SELECT id FROM users WHERE active = 1 ORDER BY id ASC LIMIT 1`)
    .get() as { id: number } | undefined;
  if (primaryOwner) {
    // Upgrade legacy Saturday 12:00-13:00 lunch block if present
    db.prepare(
      `UPDATE schedule_blocks
       SET block_scope = 'time_range',
           block_type = 'recurring',
           start_datetime = '2026-01-01T12:00',
           end_datetime = '2026-01-01T14:00',
           recurrence_pattern = 'daily',
           recurrence_days = NULL,
           recurrence_until = NULL,
           reason = 'Horario de almuerzo (12:00 p. m. – 2:00 p. m.)',
           is_active = 1,
           updated_at = ?
       WHERE barber_id = ? AND reason = 'Almuerzo y descanso'`
    ).run(now, primaryOwner.id);

    const hasDailyLunch = db
      .prepare(
        `SELECT id FROM schedule_blocks
         WHERE barber_id = ?
           AND is_active = 1
           AND block_type = 'recurring'
           AND recurrence_pattern = 'daily'
           AND substr(start_datetime, 12, 5) = '12:00'
           AND substr(end_datetime, 12, 5) = '14:00'`
      )
      .get(primaryOwner.id) as { id: number } | undefined;

    if (!hasDailyLunch) {
      db.prepare(
        `INSERT INTO schedule_blocks (
          barber_id, block_scope, block_type, start_datetime, end_datetime,
          recurrence_pattern, recurrence_days, recurrence_until, reason, is_active,
          created_by_user_id, updated_by_user_id, created_at, updated_at
        ) VALUES (?, 'time_range', 'recurring', '2026-01-01T12:00', '2026-01-01T14:00', 'daily', NULL, NULL, 'Horario de almuerzo (12:00 p. m. – 2:00 p. m.)', 1, ?, ?, ?, ?)`
      ).run(primaryOwner.id, primaryOwner.id, primaryOwner.id, now, now);
    }

    // Deactivate duplicate active recurring daily lunch blocks (keep only the first one)
    db.prepare(
      `UPDATE schedule_blocks
       SET is_active = 0, updated_at = ?
       WHERE barber_id = ?
         AND is_active = 1
         AND block_type = 'recurring'
         AND recurrence_pattern = 'daily'
         AND substr(start_datetime, 12, 5) = '12:00'
         AND substr(end_datetime, 12, 5) = '14:00'
         AND id NOT IN (
           SELECT MIN(id) FROM schedule_blocks
           WHERE barber_id = ?
             AND is_active = 1
             AND block_type = 'recurring'
             AND recurrence_pattern = 'daily'
             AND substr(start_datetime, 12, 5) = '12:00'
             AND substr(end_datetime, 12, 5) = '14:00'
         )`
    ).run(now, primaryOwner.id, primaryOwner.id);
  }
}

export function triggerCloudDbSync(): void {
  scheduleCloudDbSync(() => {
    if (!globalForDb.__barberiaDb || !globalForDb.__barberiaDbPath) return null;
    return { db: globalForDb.__barberiaDb, dbPath: globalForDb.__barberiaDbPath };
  });
}

function instrumentDbForCloudSync(db: DatabaseSync, targetPath: string): void {
  if (targetPath === ":memory:" || process.env.VITEST) return;

  const origExec = db.exec.bind(db);
  db.exec = ((sql: string) => {
    const res = origExec(sql);
    if (/\bCOMMIT\b/i.test(sql)) {
      triggerCloudDbSync();
    }
    return res;
  }) as typeof db.exec;

  const origPrepare = db.prepare.bind(db);
  db.prepare = ((sql: string) => {
    const stmt = origPrepare(sql);
    const isMutating =
      /^\s*(INSERT|UPDATE|DELETE|REPLACE)\b/i.test(sql) &&
      !/\bINTO\s+sessions\b|\bFROM\s+sessions\b|\bUPDATE\s+sessions\b/i.test(sql);
    if (isMutating) {
      const origRun = stmt.run.bind(stmt);
      stmt.run = ((...args: Parameters<typeof origRun>) => {
        const out = origRun(...args);
        triggerCloudDbSync();
        return out;
      }) as typeof stmt.run;
    }
    return stmt;
  }) as typeof db.prepare;
}

export function getDb(): DatabaseSync {
  const targetPath = getDbPath();
  if (globalForDb.__barberiaDb && globalForDb.__barberiaDbPath === targetPath) {
    return globalForDb.__barberiaDb;
  }

  if (globalForDb.__barberiaDb) {
    try {
      globalForDb.__barberiaDb.close();
    } catch {
      // ignore
    }
  }

  if (targetPath !== ":memory:") {
    const dir = path.dirname(targetPath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    restoreDbFromCloudSyncIfMissing(targetPath);
  }

  const db = new DatabaseSync(targetPath);
  db.exec("PRAGMA busy_timeout = 5000;");
  db.exec("PRAGMA foreign_keys = ON;");
  db.exec(readSchemaSql());
  ensureMigrations(db);

  globalForDb.__barberiaDb = db;
  globalForDb.__barberiaDbPath = targetPath;

  ensureSeedData(db);
  instrumentDbForCloudSync(db, targetPath);
  ensureSelfKeepAlive();
  return db;
}

export function resetDbForTests(dbPath = ":memory:"): DatabaseSync {
  if (globalForDb.__barberiaDb) {
    try {
      globalForDb.__barberiaDb.close();
    } catch {
      // ignore
    }
    globalForDb.__barberiaDb = undefined;
    globalForDb.__barberiaDbPath = undefined;
  }
  process.env.BARBERIA_DB_PATH = dbPath;
  return getDb();
}

export function ensureSeedData(db: DatabaseSync): void {
  const countRow = db.prepare("SELECT COUNT(*) as cnt FROM users").get() as { cnt: number };
  if (countRow.cnt > 0) return;

  const now = new Date().toISOString();
  const initialPassword = process.env.ADMIN_INITIAL_PASSWORD?.trim() || "GrandMaster2026*";
  const adminHash = bcrypt.hashSync(initialPassword, 10);

  db.exec("BEGIN IMMEDIATE;");
  try {
    // 1. Único barbero y propietario: Jhonatan Mier
    const insertUser = db.prepare(`
      INSERT INTO users (name, email, password_hash, role, phone, specialty, active, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)
    `);

    const ownerRes = insertUser.run(
      "Jhonatan Mier",
      "jhonatan@grandmaster.com",
      adminHash,
      "admin",
      "573001234567",
      "Propietario · Master Barber",
      now,
      now
    );

    const ownerId = Number(ownerRes.lastInsertRowid);

    // 2. Dos únicos servicios en Pesos Colombianos (COP): Corte ($25.000) y Corte + Barba ($35.000)
    const insertService = db.prepare(`
      INSERT INTO services (name, description, duration_minutes, price, active, created_at)
      VALUES (?, ?, ?, ?, 1, ?)
    `);
    const sCorte = Number(
      insertService.run(
        "Corte",
        "Corte personalizado a máquina y tijera con perfilado a navaja y acabado limpio.",
        30,
        25000,
        now
      ).lastInsertRowid
    );
    const sCorteBarba = Number(
      insertService.run(
        "Corte + Barba",
        "Corte completo acompañado de perfilado y arreglo de barba con navaja.",
        30,
        35000,
        now
      ).lastInsertRowid
    );

    // 3. Horario laboral base:
    // En producción: Lunes a Domingo 08:00 - 19:00 (8:00 a. m. a 7:00 p. m., incluido domingo).
    // En entorno de tests (:memory: / Vitest): Lunes a Sábado 08:00 - 18:00, Domingo cerrado.
    const isTestEnv = getDbPath() === ":memory:" || Boolean(process.env.VITEST);
    const defaultEndTime = isTestEnv ? "18:00" : "19:00";
    const insertWh = db.prepare(`
      INSERT INTO working_hours (barber_id, day_of_week, start_time, end_time, is_working, updated_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `);
    for (let day = 0; day <= 6; day++) {
      const isWorking = isTestEnv ? (day === 0 ? 0 : 1) : 1;
      insertWh.run(ownerId, day, "08:00", defaultEndTime, isWorking, now);
    }

    // 3.1 Configuración de automatización por defecto (revisión manual de pagos activa, 1h mín. para reagendar, aviso 1.5h antes)
    db.prepare(`
      INSERT OR IGNORE INTO barber_settings (
        barber_id, auto_confirm_bookings, auto_expire_unpaid_minutes, reschedule_min_hours, reminder_hours_before, updated_at
      ) VALUES (?, 0, 15, 1, 1.5, ?)
    `).run(ownerId, now);

    const insertBlock = db.prepare(`
      INSERT INTO schedule_blocks (
        barber_id, block_scope, block_type, start_datetime, end_datetime,
        recurrence_pattern, recurrence_days, recurrence_until, reason, is_active,
        created_by_user_id, updated_by_user_id, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?)
    `);

    // Bloqueo fijo diario de almuerzo (12:00 p. m. - 2:00 p. m.) siempre activo
    insertBlock.run(
      ownerId,
      "time_range",
      "recurring",
      `2026-01-01T12:00`,
      `2026-01-01T14:00`,
      "daily",
      null,
      null,
      "Horario de almuerzo (12:00 p. m. – 2:00 p. m.)",
      ownerId,
      ownerId,
      now,
      now
    );

    if (!isTestEnv) {
      db.exec("COMMIT;");
      return;
    }

    // 4. Bloqueos y citas de ejemplo únicamente para pruebas automatizadas
    const today = formatDateYMD(new Date());
    const monday = getWeekStartMonday(today);
    const tuesday = addDaysYMD(monday, 1);
    const wednesday = addDaysYMD(monday, 2);
    const thursday = addDaysYMD(monday, 3);
    const friday = addDaysYMD(monday, 4);

    const block1Id = Number(
      insertBlock.run(
        ownerId,
        "time_range",
        "one_time",
        `${wednesday}T14:00`,
        `${wednesday}T16:00`,
        null,
        null,
        null,
        "Diligencia personal",
        ownerId,
        ownerId,
        now,
        now
      ).lastInsertRowid
    );

    const insertAppt = db.prepare(`
      INSERT INTO appointments (
        booking_code, barber_id, service_id, client_name, client_phone, client_email,
        start_datetime, end_datetime, status, payment_status, payment_method,
        payment_reference, payment_receipt_url, payment_receipt_name, payment_amount, notes,
        cancelled_at, cancelled_by_user_id, cancelled_by_role, cancellation_reason,
        whatsapp_notified_at, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    // 1. Confirmada
    insertAppt.run(
      "GM-1001",
      ownerId,
      sCorteBarba,
      "Andrés Felipe Gómez",
      "3114567890",
      null,
      `${wednesday}T09:00`,
      `${wednesday}T09:30`,
      "confirmed",
      "verified",
      "Nequi",
      null,
      null,
      null,
      35000,
      null,
      null,
      null,
      null,
      null,
      null,
      now,
      now
    );

    // 2. Pendiente de revisión
    insertAppt.run(
      "GM-1002",
      ownerId,
      sCorte,
      "Santiago Morales",
      "3129876543",
      null,
      `${wednesday}T11:00`,
      `${wednesday}T11:30`,
      "pending_review",
      "pending",
      "Nequi",
      null,
      null,
      null,
      25000,
      null,
      null,
      null,
      null,
      null,
      null,
      now,
      now
    );

    // 3. Confirmada jueves
    insertAppt.run(
      "GM-1003",
      ownerId,
      sCorteBarba,
      "Julián David Torres",
      "3156781234",
      null,
      `${thursday}T10:00`,
      `${thursday}T10:30`,
      "confirmed",
      "verified",
      "Bancolombia",
      null,
      null,
      null,
      35000,
      null,
      null,
      null,
      null,
      null,
      null,
      now,
      now
    );

    // 4. Pendiente viernes
    insertAppt.run(
      "GM-1004",
      ownerId,
      sCorte,
      "Camilo Restrepo",
      "3105559087",
      null,
      `${friday}T15:00`,
      `${friday}T15:30`,
      "pending_review",
      "pending",
      "Daviplata",
      null,
      null,
      null,
      25000,
      null,
      null,
      null,
      null,
      null,
      null,
      now,
      now
    );

    // 5. Rechazada (historial)
    insertAppt.run(
      "GM-1005",
      ownerId,
      sCorte,
      "Esteban Salgado",
      "3201112233",
      null,
      `${tuesday}T10:00`,
      `${tuesday}T10:30`,
      "rejected",
      "rejected",
      "Nequi",
      null,
      null,
      null,
      25000,
      null,
      now,
      ownerId,
      "admin",
      "Comprobante no reflejado en cuenta",
      null,
      now,
      now
    );

    // 6. Cancelada por cliente
    const clientCancelledId = Number(
      insertAppt.run(
        "GM-1006",
        ownerId,
        sCorte,
        "Nicolás Herrera",
        "3182223344",
        null,
        `${tuesday}T14:00`,
        `${tuesday}T14:30`,
        "cancelled_by_client",
        "refunded",
        "Nequi",
        null,
        null,
        null,
        25000,
        null,
        now,
        null,
        "client",
        "Tuve un cambio de horario en el trabajo",
        null,
        now,
        now
      ).lastInsertRowid
    );

    // 7. Cancelada por barbero
    const barberCancelledId = Number(
      insertAppt.run(
        "GM-1007",
        ownerId,
        sCorteBarba,
        "Sebastián Quintero",
        "3149998877",
        null,
        `${thursday}T15:00`,
        `${thursday}T15:30`,
        "cancelled_by_barber",
        "refunded",
        "Bancolombia",
        null,
        null,
        null,
        35000,
        null,
        now,
        ownerId,
        "admin",
        "Calamidad familiar imprevista",
        now,
        now,
        now
      ).lastInsertRowid
    );

    const insertCancel = db.prepare(`
      INSERT INTO appointment_cancellations (
        appointment_id, previous_status, new_status, reason,
        cancelled_by_user_id, cancelled_by_name, cancelled_by_role,
        cancelled_at, whatsapp_message, whatsapp_opened_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    insertCancel.run(
      clientCancelledId,
      "confirmed",
      "cancelled_by_client",
      "Tuve un cambio de horario en el trabajo",
      null,
      "Nicolás Herrera",
      "client",
      now,
      null,
      null
    );

    insertCancel.run(
      barberCancelledId,
      "confirmed",
      "cancelled_by_barber",
      "Calamidad familiar imprevista",
      ownerId,
      "Jhonatan Mier",
      "admin",
      now,
      "Hola, Sebastián Quintero. Te informamos que, debido a un inconveniente, no podremos atenderte en el horario que habías reservado. Lamentamos los inconvenientes ocasionados. Puedes ingresar nuevamente al siguiente enlace para seleccionar otro horario disponible: http://localhost:3000/.",
      now
    );

    db.prepare(`
      INSERT INTO audit_logs (entity_type, entity_id, action, performed_by_user_id, performed_by_name, details_json, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(
      "schedule_block",
      block1Id,
      "created",
      ownerId,
      "Jhonatan Mier",
      JSON.stringify({
        scope: "time_range",
        type: "one_time",
        start_datetime: `${wednesday}T14:00`,
        end_datetime: `${wednesday}T16:00`,
        reason: "Diligencia personal",
      }),
      now
    );

    db.exec("COMMIT;");
  } catch (err) {
    db.exec("ROLLBACK;");
    throw err;
  }
}
