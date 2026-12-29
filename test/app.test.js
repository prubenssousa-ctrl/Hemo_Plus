import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { createApp } from "../server/app.js";
import { saveUser } from "../server/auth.js";
import { openDb } from "../server/db.js"; import { buildNotifications } from "../server/notifications.js";
import { ageOn, bagExpiryAlert, eligibilityProblem, isCpf, isDate, nextDonationDate, normalizeText, screeningProblem, slotTimes } from "../server/rules.js";

// 2026-03-02 é segunda-feira.
let now;
let db;
let server;
let base;
let cookie;

before(async () => {
  db = openDb(":memory:");
  await saveUser(db, "admin", "Admin", "senha-de-teste");
  server = createApp(db, { clock: () => now });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${server.address().port}`;
  const res = await post("/api/login", { username: "admin", password: "senha-de-teste" });
  cookie = res.headers.get("set-cookie").split(";")[0];
});
after(() => server.close());
beforeEach(() => {
  now = { date: "2026-03-02", time: "07:00" };
  db.exec("DELETE FROM bags; DELETE FROM donations; DELETE FROM appointments; DELETE FROM donors;");
});

const post = (path, body, headers = {}) => fetch(base + path, {
  method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body),
});
async function call(method, path, body) {
  const res = await (method === "GET" ? fetch(base + path, { headers: { cookie } }) : post(path, body, { cookie }));
  return { status: res.status, data: await res.json() };
}
function cpfFor(seed) {
  const digits = String(seed).padStart(9, "12345678");
  for (let i = 0; i < 100; i++) {
    const cpf = digits + String(i).padStart(2, "0");
    if (isCpf(cpf)) return cpf;
  }
}
const person = (seed, extra = {}) => ({
  name: "Ana Teste", cpf: cpfFor(seed), phone: "(11) 91234-5678", birthDate: "1990-05-10", sex: "F",
  unitId: 1, date: "2026-03-02", time: "09:00", minWeight: true, consent: true, ...extra,
});
const firstId = () => db.prepare("SELECT MAX(id) AS id FROM appointments").get().id;
const screening = { weight: 65, hemoglobin: 13.5, volume: 450 };

test("regras: CPF, datas, idade e horários", () => {
  assert.ok(isCpf("52998224725"));
  assert.ok(!isCpf("52998224724"));
  assert.ok(!isCpf("11111111111"));
  assert.ok(!isDate("2026-02-30"));
  assert.equal(ageOn("2010-03-03", "2026-03-02"), 15);
  assert.equal(ageOn("2010-03-02", "2026-03-02"), 16);
  const unit = { open_time: "08:00", close_time: "17:00", saturday_close: "12:00", slot_minutes: 30 };
  assert.equal(slotTimes(unit, "2026-03-02").length, 18);
  assert.equal(slotTimes(unit, "2026-03-07").at(-1), "11:30");
  assert.deepEqual(slotTimes(unit, "2026-03-08"), []);
});

test("regras: intervalo, limite anual e idade", () => {
  const man = { birthDate: "1990-01-01", sex: "M" };
  assert.match(eligibilityProblem(man, "2026-03-01", ["2026-01-01"]), /02\/03\/2026/);
  assert.equal(eligibilityProblem(man, "2026-03-02", ["2026-01-01"]), null);
  assert.match(eligibilityProblem({ ...man, sex: "F" }, "2026-03-31", ["2026-01-01"]), /01\/04\/2026/);
  assert.match(eligibilityProblem(man, "2026-12-01", ["2026-01-01", "2026-03-10", "2026-06-01", "2026-08-10"]), /4 doações/);
  const older = { birthDate: "1964-01-01", sex: "M" };
  assert.match(eligibilityProblem(older, "2026-03-02", []), /primeira doação/);
  assert.equal(eligibilityProblem({ ...older, donatedBefore: true }, "2026-03-02", []), null);
  assert.ok(eligibilityProblem({ birthDate: "1956-03-02", sex: "M", donatedBefore: true }, "2026-03-02", []));
});

test("regras: triagem", () => {
  assert.equal(screeningProblem("F", screening), null);
  assert.match(screeningProblem("F", { ...screening, weight: 49.9 }), /Peso/);
  assert.match(screeningProblem("M", { ...screening, hemoglobin: 12.9 }), /Hemoglobina/);
  assert.match(screeningProblem("F", { ...screening, weight: 52 }), /416 mL/);
});

test("agenda, consulta e cancela, liberando a vaga", async () => {
  assert.deepEqual((await call("GET", "/api/stock")).data, []);
  const booked = await call("POST", "/api/appointments", person(1));
  assert.equal(booked.status, 200);
  assert.equal(booked.data.unit, "Hemocentro Central");
  const key = { code: booked.data.code, cpf: cpfFor(1) };
  assert.equal((await call("POST", "/api/appointments", person(1, { time: "10:00" }))).status, 409);
  assert.equal((await call("POST", "/api/appointments/lookup", { ...key, cpf: cpfFor(2) })).status, 404);
  assert.equal((await call("POST", "/api/appointments/cancel", key)).data.status, "cancelado");
  assert.equal((await call("POST", "/api/appointments/cancel", key)).status, 409);
  assert.equal((await call("POST", "/api/appointments", person(1))).status, 200);
});

test("não ultrapassa a capacidade do horário", async () => {
  const results = await Promise.all([1, 2, 3, 4, 5, 6].map((n) => call("POST", "/api/appointments", person(n))));
  assert.equal(results.filter((r) => r.status === 200).length, 4);
  assert.equal(results.filter((r) => r.status === 409).length, 2);
});

test("recusa dados inválidos e horários passados", async () => {
  const { createService } = await import("../server/service.js");
  const { book } = createService(db, () => now);
  const bad = [{ cpf: "123" }, { consent: false }, { minWeight: false }, { birthDate: "2015-01-01" }, { date: "2026-03-01" },
    { date: "2026-03-08" }, { time: "09:10" }, { unitId: 99 }, { phone: "123" }, { sex: "X" }, { date: "2026-12-01" }];
  for (const extra of bad) {
    assert.throws(() => book(person(1, extra)), (e) => e.status === 400 || e.status === 422, JSON.stringify(extra));
  }
  now.time = "09:00";
  assert.throws(() => book(person(1)), { status: 400 });
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM donors").get().n, 0);
});

test("CPF cadastrado exige dados iguais", async () => {
  const { data } = await call("POST", "/api/appointments", person(1));
  await call("POST", "/api/appointments/cancel", { code: data.code, cpf: cpfFor(1) });
  assert.equal((await call("POST", "/api/appointments", person(1, { birthDate: "1991-05-10" }))).status, 409);
});

test("coleta gera bolsa que percorre análise, estoque e saída", async () => {
  await call("POST", "/api/appointments", person(1));
  const path = `/api/admin/appointments/${firstId()}/donation`;
  assert.equal((await call("POST", path, { ...screening, hemoglobin: 10 })).status, 422);
  const { status, data } = await call("POST", path, screening);
  assert.equal(status, 200);
  assert.equal((await call("POST", path, screening)).status, 409);
  const bag = `/api/admin/bags/${data.bagId}`;
  const available = async () => (await call("GET", "/api/admin/dashboard")).data.stock.find((s) => s.type === "O-").count;

  // O site recebe só o nível, nunca a quantidade.
  assert.deepEqual((await call("GET", "/api/stock")).data[0], { type: "O-", level: "critico" });
  assert.equal(await available(), 0);
  assert.equal((await call("POST", bag, { action: "utilizar", note: "Hospital" })).status, 409);
  assert.equal((await call("POST", bag, { action: "liberar", bloodType: "O-" })).status, 400);
  assert.equal((await call("POST", bag, { action: "liberar", bloodType: "O-", serologyOk: true })).status, 200);
  assert.equal(await available(), 1);
  assert.equal((await call("GET", "/api/admin/donors?q=ana")).data[0].bloodType, "O-");

  now.date = "2026-04-07"; // um dia após os 35 de validade
  assert.equal(await available(), 0);
  assert.equal((await call("POST", bag, { action: "utilizar", note: "Hospital" })).status, 409);
  now.date = "2026-04-06";
  assert.equal((await call("POST", bag, { action: "utilizar", note: "Hospital" })).status, 200);
  assert.equal(await available(), 0);
  assert.equal((await call("POST", "/api/appointments", person(1, { date: "2026-04-20" }))).status, 422);
});

test("menor de idade exige autorização do responsável", async () => {
  const booked = await call("POST", "/api/appointments", person(1, { birthDate: "2009-01-01" }));
  assert.equal(booked.data.minor, true);
  const path = `/api/admin/appointments/${firstId()}/donation`;
  assert.equal((await call("POST", path, screening)).status, 422);
  assert.equal((await call("POST", path, { ...screening, guardianConsent: true })).status, 200);
});

test("agendamento futuro não aceita coleta nem falta", async () => {
  await call("POST", "/api/appointments", person(1, { date: "2026-03-03" }));
  const path = `/api/admin/appointments/${firstId()}`;
  assert.equal((await call("POST", `${path}/donation`, screening)).status, 409);
  assert.equal((await call("POST", `${path}/close`, { status: "faltou" })).status, 409);
  assert.equal((await call("POST", `${path}/close`, { status: "cancelado" })).status, 200);
});

test("segurança: painel fechado, origem, arquivos e limite de login", async () => {
  for (const path of ["me", "dashboard", "appointments", "donors", "donors/1", "bags"]) {
    assert.equal((await fetch(`${base}/api/admin/${path}`)).status, 401, path);
  }
  assert.equal((await post("/api/admin/bags/1", { action: "descartar" })).status, 401);
  assert.equal((await post("/api/appointments", person(1), { Origin: "http://outro.site" })).status, 403);
  assert.equal((await fetch(`${base}/..%2fpackage.json`)).status, 404);
  assert.equal((await fetch(`${base}/..%2fserver%2fapp.js`)).status, 404);
  assert.equal((await fetch(`${base}/admin`)).status, 200);
  let last;
  for (let i = 0; i < 11; i++) last = await post("/api/login", { username: "admin", password: "errada" });
  assert.equal(last.status, 429);
});

test("lembrete de retorno: intervalo por sexo e lista no painel", async () => {
  assert.equal(nextDonationDate("M", "2026-01-01"), "2026-03-02");
  assert.equal(nextDonationDate("F", "2026-01-01"), "2026-04-01");
  assert.equal(nextDonationDate("M", null), null);
  await call("POST", "/api/appointments", person(1));
  await call("POST", `/api/admin/appointments/${firstId()}/donation`, screening);
  let dash = await call("GET", "/api/admin/dashboard");
  assert.equal(dash.data.returnReminders.length, 0);
  now = { date: "2026-05-25", time: "07:00" };
  dash = await call("GET", "/api/admin/dashboard");
  assert.equal(dash.data.returnReminders.length, 1);
  assert.equal(dash.data.returnReminders[0].nextDonation, "2026-05-31");
});

test("relatório do dia resume agendamentos, coletas e inaptos", async () => {
  await call("POST", "/api/appointments", person(1));
  await call("POST", `/api/admin/appointments/${firstId()}/donation`, screening);
  await call("POST", "/api/appointments", person(2, { time: "10:00" }));
  await call("POST", `/api/admin/appointments/${firstId()}/close`, { status: "inapto", note: "hemoglobina baixa" });
  const dash = await call("GET", "/api/admin/dashboard");
  const r = dash.data.dailyReport;
  assert.equal(r.scheduled, 2);
  assert.equal(r.realizado, 1);
  assert.equal(r.inapto, 1);
  assert.equal(r.collectedTotal, 1);
  assert.match(r.inaptos[0].reason, /hemoglobina/);
});

test("busca rápida de doador por nome sem acento e por CPF pontuado", async () => {
  assert.equal(normalizeText("João Ávila"), "joao avila");
  await call("POST", "/api/appointments", person(7, { name: "João Ávila" }));
  await call("POST", `/api/admin/appointments/${firstId()}/donation`, screening);
  await call("POST", "/api/appointments", person(8, { name: "Maria Souza", time: "10:00" }));
  await call("POST", `/api/admin/appointments/${firstId()}/close`, { status: "inapto", note: "hemoglobina baixa" });

  const byName = (await call("GET", "/api/admin/donors?q=joao%20avila")).data;
  assert.equal(byName.length, 1);
  assert.equal(byName[0].name, "João Ávila");
  assert.equal(byName[0].phone, "11912345678");
  assert.match(byName[0].situation, /volta em \d+ dias/); // doou hoje; intervalo de 90 dias (F)
  assert.equal(byName[0].nextDonation, "2026-05-31");

  const cpf = cpfFor(7);
  const formatted = `${cpf.slice(0, 3)}.${cpf.slice(3, 6)}.${cpf.slice(6, 9)}-${cpf.slice(9)}`;
  const byCpf = (await call("GET", `/api/admin/donors?q=${encodeURIComponent(formatted)}`)).data;
  assert.equal(byCpf.length, 1);
  assert.equal(byCpf[0].cpf, cpf);
  assert.equal((await call("GET", `/api/admin/donors?q=${cpf.slice(3, 9)}`)).data.length, 1);

  const inapto = (await call("GET", "/api/admin/donors?q=maria")).data;
  assert.equal(inapto[0].situation, "inapto na última triagem");
  assert.match(inapto[0].lastNote, /hemoglobina/);
  assert.deepEqual((await call("GET", "/api/admin/donors?q=zzzninguem")).data, []);
});

test("alerta de validade: janela de 7 dias, urgências e lista no painel (HEMO-5)", async () => {
  assert.deepEqual(bagExpiryAlert("2026-03-01", "2026-03-02"), { daysLeft: -1, urgency: "vencida" });
  assert.deepEqual(bagExpiryAlert("2026-03-02", "2026-03-02"), { daysLeft: 0, urgency: "critica" });
  assert.deepEqual(bagExpiryAlert("2026-03-04", "2026-03-02"), { daysLeft: 2, urgency: "critica" });
  assert.deepEqual(bagExpiryAlert("2026-03-09", "2026-03-02"), { daysLeft: 7, urgency: "atencao" });
  assert.equal(bagExpiryAlert("2026-03-10", "2026-03-02"), null);

  // Três coletas hoje; depois ajustamos validade/situação direto no banco.
  const bagIds = [];
  for (const [seed, time] of [[11, "08:00"], [12, "09:00"], [13, "10:00"]]) {
    await call("POST", "/api/appointments", person(seed, { time }));
    const { data } = await call("POST", `/api/admin/appointments/${firstId()}/donation`, screening);
    bagIds.push(data.bagId);
  }
  const set = (id, status, type, expires) =>
    db.prepare("UPDATE bags SET status = ?, blood_type = ?, expires_on = ? WHERE id = ?").run(status, type, expires, id);
  set(bagIds[0], "disponivel", "O-", "2026-03-01"); // vencida ontem
  set(bagIds[1], "disponivel", "A+", "2026-03-05"); // vence em 3 dias
  set(bagIds[2], "disponivel", "B+", "2026-03-20"); // fora da janela

  const dash = (await call("GET", "/api/admin/dashboard")).data;
  assert.equal(dash.expiringBags.length, 2);
  assert.equal(dash.expiringBags[0].id, bagIds[0]);
  assert.equal(dash.expiringBags[0].urgency, "vencida");
  assert.equal(dash.expiringBags[0].bloodType, "O-");
  assert.equal(dash.expiringBags[1].daysLeft, 3);
  assert.equal(dash.expiringBags[1].urgency, "atencao");

  // Bolsa utilizada não entra no alerta, mesmo vencida.
  set(bagIds[0], "utilizada", "O-", "2026-03-01");
  assert.equal((await call("GET", "/api/admin/dashboard")).data.expiringBags.length, 1);

  // A lista de estoque também carrega a urgência para o destaque visual.
  const bags = (await call("GET", "/api/admin/bags?status=disponivel")).data;
  assert.equal(bags.find((b) => b.id === bagIds[1]).expiry.urgency, "atencao");
  assert.equal(bags.find((b) => b.id === bagIds[2]).expiry, null);
});

test("PWA: manifest, service worker sem cache de API e ícones (HEMO-6)", async () => {
  const manifestRes = await fetch(`${base}/manifest.webmanifest`);
  assert.equal(manifestRes.status, 200);
  assert.match(manifestRes.headers.get("content-type"), /manifest/);
  const manifest = await manifestRes.json();
  assert.equal(manifest.short_name, "HemoPlus");
  assert.equal(manifest.display, "standalone");
  assert.ok(manifest.icons.some((icon) => icon.sizes === "512x512"));
  assert.ok(manifest.icons.some((icon) => icon.purpose === "maskable"));

  const sw = await (await fetch(`${base}/sw.js`)).text();
  assert.match(sw, /startsWith\("\/api\/"\)/); // API fora do cache
  assert.match(sw, /hemoplus-v1/);

  for (const path of ["/icon-192.png", "/icon-512.png", "/icon-maskable-512.png", "/apple-touch-icon.png", "/pwa.js"]) {
    assert.equal((await fetch(base + path)).status, 200, path);
  }
  for (const path of ["/", "/admin"]) {
    const html = await (await fetch(base + path)).text();
    assert.match(html, /rel="manifest"/, path);
    assert.match(html, /name="theme-color"/, path);
    assert.match(html, /pwa\.js/, path);
  }
});


test("notificações automáticas: retorno e bolsa vencendo viram avisos (HEMO-9)", async () => {
  const data = buildNotifications({ today: "2026-05-31", returnReminders: [{ id: 1, name: "Ana Fictícia", bloodType: "O+", nextDonation: "2026-05-31" }, { id: 2, name: "Beto Fictício", bloodType: "A-", nextDonation: "2026-06-03" }], expiringBags: [{ id: 1, bloodType: "O-", expiresOn: "2026-05-30", daysLeft: -1, urgency: "vencida" }, { id: 2, bloodType: "B+", expiresOn: "2026-06-05", daysLeft: 5, urgency: "atencao" }] });
  assert.equal(data.total, 4);
  assert.equal(data.urgent, 2);
  assert.equal(data.notifications[0].urgency, "agora");
  assert.match(data.notifications.find((n) => n.kind === "retorno").body, /já pode doar/);
  assert.equal((await fetch(base + "/api/admin/notifications")).status, 401);
  await call("POST", "/api/appointments", person(21));
  const donation = await call("POST", `/api/admin/appointments/${firstId()}/donation`, screening);
  assert.ok(donation.data.bagId, JSON.stringify(donation.data));
  let avisos = (await call("GET", "/api/admin/notifications")).data;
  assert.equal(avisos.notifications.filter((n) => n.kind === "retorno").length, 0);
  now.date = "2026-05-31";
  avisos = (await call("GET", "/api/admin/notifications")).data;
  const retorno = avisos.notifications.filter((n) => n.kind === "retorno");
  assert.equal(retorno.length, 1);
  assert.equal(retorno[0].urgency, "agora");
});
