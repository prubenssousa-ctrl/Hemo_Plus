import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

// Fora da pasta do projeto: dados de saúde não devem ir para o Git nem para
// a sincronização do OneDrive (que também pode corromper um banco em uso).
export const DB_PATH = process.env.DB_PATH || join(homedir(), ".hemoplus", "hemoplus.db");

const SCHEMA = `
CREATE TABLE IF NOT EXISTS units (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  open_time TEXT NOT NULL DEFAULT '08:00',
  close_time TEXT NOT NULL DEFAULT '17:00',
  saturday_close TEXT NOT NULL DEFAULT '12:00',
  slot_minutes INTEGER NOT NULL DEFAULT 30,
  capacity INTEGER NOT NULL DEFAULT 4
);
CREATE TABLE IF NOT EXISTS donors (
  id INTEGER PRIMARY KEY,
  cpf TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  birth_date TEXT NOT NULL,
  sex TEXT NOT NULL CHECK (sex IN ('M','F')),
  blood_type TEXT,
  consent_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS appointments (
  id INTEGER PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  donor_id INTEGER NOT NULL REFERENCES donors(id),
  unit_id INTEGER NOT NULL REFERENCES units(id),
  phone TEXT NOT NULL,
  donated_before INTEGER NOT NULL DEFAULT 0,
  date TEXT NOT NULL,
  time TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'agendado'
    CHECK (status IN ('agendado','realizado','inapto','faltou','cancelado')),
  note TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_appointments_slot ON appointments(unit_id, date, time);
CREATE INDEX IF NOT EXISTS idx_appointments_date ON appointments(date);
CREATE INDEX IF NOT EXISTS idx_appointments_donor ON appointments(donor_id);
CREATE TABLE IF NOT EXISTS donations (
  id INTEGER PRIMARY KEY,
  appointment_id INTEGER NOT NULL UNIQUE REFERENCES appointments(id),
  donor_id INTEGER NOT NULL REFERENCES donors(id),
  date TEXT NOT NULL,
  weight REAL NOT NULL,
  hemoglobin REAL NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_donations_donor ON donations(donor_id);
CREATE TABLE IF NOT EXISTS bags (
  id INTEGER PRIMARY KEY,
  donation_id INTEGER NOT NULL UNIQUE REFERENCES donations(id),
  unit_id INTEGER NOT NULL REFERENCES units(id),
  blood_type TEXT,
  volume INTEGER NOT NULL,
  expires_on TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'em_analise'
    CHECK (status IN ('em_analise','disponivel','utilizada','descartada')),
  note TEXT
);
CREATE INDEX IF NOT EXISTS idx_bags_status ON bags(status, blood_type);
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY,
  username TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  password_hash TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id),
  expires_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS audit (
  id INTEGER PRIMARY KEY,
  user_id INTEGER REFERENCES users(id),
  action TEXT NOT NULL,
  entity TEXT NOT NULL,
  entity_id INTEGER,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
`;

export function openDb(path = DB_PATH) {
  if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec("PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;");
  db.exec(SCHEMA);
  if (db.prepare("SELECT COUNT(*) AS n FROM units").get().n === 0) {
    const insert = db.prepare("INSERT INTO units (name) VALUES (?)");
    for (const name of ["Hemocentro Central", "Posto Norte", "Posto Sul"]) insert.run(name);
  }
  return db;
}

export function transaction(db, fn) {
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = fn();
    db.exec("COMMIT");
    return result;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}
