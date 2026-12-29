import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { login, logout, sessionUser } from "./auth.js";
import { AppError, createService } from "./service.js";

const PUBLIC_DIR = fileURLToPath(new URL("../public", import.meta.url));
const MIME = {
  ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8", ".svg": "image/svg+xml", ".png": "image/png", ".ico": "image/x-icon",
  ".webmanifest": "application/manifest+json; charset=utf-8",
};
const SECURITY_HEADERS = {
  "Content-Security-Policy": "default-src 'self'; style-src 'self' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; frame-ancestors 'none'; base-uri 'none'; form-action 'self'; manifest-src 'self'; worker-src 'self'",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "same-origin",
};

async function readJson(req) {
  if (!req.headers["content-type"]?.startsWith("application/json")) throw new AppError("Envie os dados em JSON.", 415);
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 16 * 1024) throw new AppError("Requisição muito grande.", 413);
    chunks.push(chunk);
  }
  let body;
  try {
    body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new AppError("JSON inválido.");
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new AppError("JSON inválido.");
  return body;
}

function rateLimiter() {
  const hits = new Map();
  return (key, limit, windowMs) => {
    const now = Date.now();
    if (hits.size > 5000) for (const [k, v] of hits) if (v.until < now) hits.delete(k);
    let entry = hits.get(key);
    if (!entry || entry.until < now) hits.set(key, (entry = { count: 0, until: now + windowMs }));
    if (++entry.count > limit) throw new AppError("Muitas tentativas. Aguarde alguns minutos.", 429);
  };
}

const sessionToken = (req) => /(?:^|;\s*)hemo_session=([\w-]+)/.exec(req.headers.cookie ?? "")?.[1];

export function createApp(db, { clock, secureCookie = process.env.COOKIE_SECURE === "1" } = {}) {
  const service = createService(db, clock);
  const limit = rateLimiter();
  const MINUTES = 60 * 1000;
  const cookie = (value, maxAge) =>
    `hemo_session=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${secureCookie ? "; Secure" : ""}`;

  // [método, caminho, handler, pública?] — rotas são privadas por padrão.
  const routes = [
    ["GET", /^\/api\/units$/, () => service.units(), true],
    ["GET", /^\/api\/slots$/, ({ query }) => service.slots(query.unitId, query.date), true],
    ["GET", /^\/api\/stock$/, () => service.publicStock(), true],
    ["POST", /^\/api\/appointments$/, ({ body, ip }) => {
      limit(`book:${ip}`, 30, 60 * MINUTES);
      return service.book(body);
    }, true],
    ["POST", /^\/api\/appointments\/lookup$/, ({ body, ip }) => {
      limit(`lookup:${ip}`, 20, 15 * MINUTES);
      return service.lookup(body);
    }, true],
    ["POST", /^\/api\/appointments\/cancel$/, ({ body, ip }) => {
      limit(`lookup:${ip}`, 20, 15 * MINUTES);
      return service.cancelByDonor(body);
    }, true],
    ["POST", /^\/api\/login$/, async ({ body, ip, res }) => {
      limit(`login:${ip}`, 10, 15 * MINUTES);
      const session = await login(db, String(body.username ?? "").trim().toLowerCase(), String(body.password ?? ""));
      if (!session) throw new AppError("Usuário ou senha incorretos.", 401);
      res.setHeader("Set-Cookie", cookie(session.token, session.maxAge));
      return session.user;
    }, true],
    ["POST", /^\/api\/logout$/, ({ req, res }) => {
      logout(db, sessionToken(req));
      res.setHeader("Set-Cookie", cookie("", 0));
      return { ok: true };
    }, true],
    ["GET", /^\/api\/admin\/me$/, ({ user }) => user],
    ["GET", /^\/api\/admin\/dashboard$/, () => service.dashboard()],    ["GET", /^\/api\/admin\/notifications$/, () => service.notifications()],
    ["GET", /^\/api\/admin\/appointments$/, ({ query }) => service.appointments(query)],
    ["POST", /^\/api\/admin\/appointments\/(\d+)\/close$/, ({ user, id, body }) => service.closeAppointment(user.id, id, body)],
    ["POST", /^\/api\/admin\/appointments\/(\d+)\/donation$/, ({ user, id, body }) => service.registerDonation(user.id, id, body)],
    ["GET", /^\/api\/admin\/donors$/, ({ query }) => service.donors(query)],
    ["GET", /^\/api\/admin\/donors\/(\d+)$/, ({ id }) => service.donor(id)],
    ["GET", /^\/api\/admin\/bags$/, ({ query }) => service.bags(query)],
    ["POST", /^\/api\/admin\/bags\/(\d+)$/, ({ user, id, body }) => service.moveBag(user.id, id, body)],
  ];

  async function handleApi(req, res, url) {
    if (req.method !== "GET" && req.headers.origin) {
      const origin = URL.canParse(req.headers.origin) ? new URL(req.headers.origin).host : null;
      if (origin !== req.headers.host) throw new AppError("Origem não permitida.", 403);
    }
    for (const [method, pattern, handler, isPublic] of routes) {
      const match = method === req.method && pattern.exec(url.pathname);
      if (!match) continue;
      const user = isPublic ? null : sessionUser(db, sessionToken(req));
      if (!isPublic && !user) throw new AppError("Entre para continuar.", 401);
      const body = method === "POST" ? await readJson(req) : null;
      return handler({
        req, res, user, body, id: match[1], ip: req.socket.remoteAddress, query: Object.fromEntries(url.searchParams),
      });
    }
    throw new AppError("Rota não encontrada.", 404);
  }

  async function serveFile(req, res, url) {
    if (req.method !== "GET" && req.method !== "HEAD") throw new AppError("Método não permitido.", 405);
    let pathname;
    try {
      pathname = decodeURIComponent(url.pathname);
    } catch {
      throw new AppError("Endereço inválido.");
    }
    if (pathname === "/") pathname = "/index.html";
    if (pathname === "/admin") pathname = "/admin.html";
    const file = normalize(join(PUBLIC_DIR, pathname));
    const type = MIME[extname(file)];
    const content = type && file.startsWith(PUBLIC_DIR + sep) ? await readFile(file).catch(() => null) : null;
    if (!content) throw new AppError("Página não encontrada.", 404);
    res.writeHead(200, { "Content-Type": type, "Cache-Control": "no-cache" });
    res.end(req.method === "HEAD" ? undefined : content);
  }

  return createServer(async (req, res) => {
    for (const [name, value] of Object.entries(SECURITY_HEADERS)) res.setHeader(name, value);
    const sendJson = (status, data) => {
      res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
      res.end(JSON.stringify(data));
    };
    try {
      if (!URL.canParse(req.url, "http://localhost")) throw new AppError("Endereço inválido.");
      const url = new URL(req.url, "http://localhost");
      if (url.pathname.startsWith("/api/")) sendJson(200, await handleApi(req, res, url));
      else await serveFile(req, res, url);
    } catch (error) {
      if (!(error instanceof AppError)) console.error(error);
      if (res.headersSent) return res.destroy();
      if (error instanceof AppError) sendJson(error.status, { error: error.message });
      else sendJson(500, { error: "Erro interno. Tente novamente." });
    }
  });
}
