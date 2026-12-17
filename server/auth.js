import { createHash, randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";

const scryptAsync = promisify(scrypt);
const SESSION_MS = 8 * 60 * 60 * 1000;
const sha256 = (value) => createHash("sha256").update(value).digest("hex");

export async function hashPassword(password) {
  const salt = randomBytes(16);
  const key = await scryptAsync(password, salt, 64);
  return `${salt.toString("hex")}:${key.toString("hex")}`;
}

// Usado quando o usuário não existe, para o tempo de resposta não revelar isso.
const DUMMY_HASH = `${"00".repeat(16)}:${"00".repeat(64)}`;

async function verifyPassword(password, stored) {
  const [salt, key] = stored.split(":").map((part) => Buffer.from(part, "hex"));
  return timingSafeEqual(await scryptAsync(password, salt, 64), key);
}

/** Cria o usuário ou redefine a senha de um existente, encerrando suas sessões. */
export async function saveUser(db, username, name, password = randomBytes(12).toString("base64url")) {
  const hash = await hashPassword(password);
  db.prepare(`INSERT INTO users (username, name, password_hash) VALUES (?, ?, ?)
    ON CONFLICT(username) DO UPDATE SET name = excluded.name, password_hash = excluded.password_hash`)
    .run(username, name, hash);
  db.prepare("DELETE FROM sessions WHERE user_id = (SELECT id FROM users WHERE username = ?)").run(username);
  return password;
}

export async function login(db, username, password) {
  const user = db.prepare("SELECT * FROM users WHERE username = ?").get(username);
  const valid = await verifyPassword(password, user?.password_hash ?? DUMMY_HASH);
  if (!user || !valid) return null;
  const token = randomBytes(32).toString("base64url");
  db.prepare("DELETE FROM sessions WHERE expires_at < ?").run(Date.now());
  db.prepare("INSERT INTO sessions VALUES (?, ?, ?)").run(sha256(token), user.id, Date.now() + SESSION_MS);
  return { token, maxAge: SESSION_MS / 1000, user: { id: user.id, name: user.name } };
}

export function sessionUser(db, token) {
  if (!token) return null;
  return db.prepare(`SELECT u.id, u.name FROM sessions s JOIN users u ON u.id = s.user_id
    WHERE s.token_hash = ? AND s.expires_at > ?`).get(sha256(token), Date.now()) ?? null;
}

export function logout(db, token) {
  if (token) db.prepare("DELETE FROM sessions WHERE token_hash = ?").run(sha256(token));
}
