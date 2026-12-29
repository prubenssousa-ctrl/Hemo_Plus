import { randomInt } from "node:crypto";
import { transaction } from "./db.js"; import { buildNotifications } from "./notifications.js";
import {
  BAG_VALIDITY_DAYS, BLOOD_TYPES, BOOKING_WINDOW_DAYS, EXPIRY_ALERT_DAYS, addDays, ageOn, bagExpiryAlert, eligibilityProblem,
  formatDate, isCpf, isDate, nextDonationDate, normalizeText, screeningProblem, slotTimes, stockLevel,
} from "./rules.js";

export class AppError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}
const check = (condition, message, status) => {
  if (!condition) throw new AppError(message, status);
};

const text = (value, max = 200) => (typeof value === "string" ? value.trim().slice(0, max) : "");
const digits = (value) => text(value).replace(/\D/g, "");
const integer = (value) => {
  const number = Number(value);
  return Number.isSafeInteger(number) && number > 0 ? number : 0;
};

const CODE_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const newCode = () => Array.from({ length: 8 }, () => CODE_CHARS[randomInt(CODE_CHARS.length)]).join("");

const TIME_ZONE = process.env.HEMO_TZ || "America/Sao_Paulo";
const systemClock = () => {
  const [date, time] = new Date().toLocaleString("sv-SE", { timeZone: TIME_ZONE }).split(" ");
  return { date, time: time.slice(0, 5) };
};

export function createService(db, clock = systemClock) {
  const audit = (userId, action, entity, id) =>
    db.prepare("INSERT INTO audit (user_id, action, entity, entity_id) VALUES (?, ?, ?, ?)").run(userId, action, entity, id);

  const donationDates = (donorId) =>
    db.prepare("SELECT date FROM donations WHERE donor_id = ?").all(donorId).map((row) => row.date);

  const units = () => db.prepare("SELECT id, name FROM units ORDER BY id").all();

  function slots(unitId, date) {
    const unit = db.prepare("SELECT * FROM units WHERE id = ?").get(integer(unitId));
    check(unit, "Selecione uma unidade válida.");
    check(isDate(date), "Informe uma data válida.");
    const now = clock();
    if (date < now.date || date > addDays(now.date, BOOKING_WINDOW_DAYS)) return [];
    const taken = new Map(db.prepare(`SELECT time, COUNT(*) AS n FROM appointments
      WHERE unit_id = ? AND date = ? AND status <> 'cancelado' GROUP BY time`)
      .all(unit.id, date).map((row) => [row.time, row.n]));
    return slotTimes(unit, date)
      .filter((time) => date > now.date || time > now.time)
      .map((time) => ({ time, available: Math.max(0, unit.capacity - (taken.get(time) ?? 0)) }));
  }

  function book(input) {
    const name = text(input.name, 120).replace(/\s+/g, " ");
    const cpf = digits(input.cpf);
    const phone = digits(input.phone);
    const { birthDate, sex, date, time } = input;
    const today = clock().date;
    check(name.length >= 3, "Informe seu nome completo.");
    check(isCpf(cpf), "CPF inválido.");
    check(/^\d{10,11}$/.test(phone), "Informe o telefone com DDD.");
    check(isDate(birthDate) && birthDate < today, "Data de nascimento inválida.");
    check(sex === "M" || sex === "F", "Informe o sexo biológico.");
    check(input.minWeight === true, "É preciso pesar 50 kg ou mais para doar.");
    check(input.consent === true, "É preciso autorizar o uso dos dados para agendar.");

    return transaction(db, () => {
      let donor = db.prepare("SELECT * FROM donors WHERE cpf = ?").get(cpf);
      // Sem isso, qualquer pessoa com um CPF alheio agendaria em nome do titular.
      check(!donor || (donor.birth_date === birthDate && donor.sex === sex),
        "Os dados não conferem com o cadastro deste CPF. Procure a unidade.", 409);

      const slot = slots(input.unitId, date).find((item) => item.time === time);
      check(slot, "Escolha um horário disponível.");
      check(slot.available > 0, "Este horário acabou de lotar. Escolha outro.", 409);

      const donatedBefore = input.donatedBefore === true;
      const problem = eligibilityProblem({ birthDate, sex, donatedBefore }, date, donor ? donationDates(donor.id) : []);
      check(!problem, problem, 422);

      if (donor) {
        const open = db.prepare("SELECT 1 FROM appointments WHERE donor_id = ? AND status = 'agendado' AND date >= ?").get(donor.id, today);
        check(!open, "Você já tem um agendamento ativo. Consulte-o ou cancele-o antes de marcar outro.", 409);
      } else {
        const { lastInsertRowid } = db.prepare(
          "INSERT INTO donors (cpf, name, birth_date, sex, consent_at) VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP)",
        ).run(cpf, name, birthDate, sex);
        donor = { id: lastInsertRowid };
      }
      const code = newCode();
      db.prepare(`INSERT INTO appointments (code, donor_id, unit_id, phone, donated_before, date, time)
        VALUES (?, ?, ?, ?, ?, ?, ?)`).run(code, donor.id, integer(input.unitId), phone, Number(donatedBefore), date, time);
      return { ...lookup({ code, cpf }), minor: ageOn(birthDate, date) < 18 };
    });
  }

  function findByCode({ code, cpf }) {
    const row = db.prepare(`SELECT a.id, a.code, a.date, a.time, a.status, u.name AS unit
      FROM appointments a JOIN donors d ON d.id = a.donor_id JOIN units u ON u.id = a.unit_id
      WHERE a.code = ? AND d.cpf = ?`).get(text(code).toUpperCase(), digits(cpf));
    check(row, "Agendamento não encontrado. Confira o código e o CPF.", 404);
    return row;
  }

  function lookup(input) {
    const { id, ...appointment } = findByCode(input);
    return appointment;
  }

  function cancelByDonor(input) {
    const row = findByCode(input);
    const now = clock();
    check(row.status === "agendado" && `${row.date} ${row.time}` > `${now.date} ${now.time}`,
      "Este agendamento não pode mais ser cancelado.", 409);
    db.prepare("UPDATE appointments SET status = 'cancelado', note = 'Cancelado pelo doador' WHERE id = ?").run(row.id);
    audit(null, "cancelado", "agendamento", row.id);
    return lookup(input);
  }

  function stock() {
    const counts = new Map(db.prepare(`SELECT blood_type, COUNT(*) AS n FROM bags
      WHERE status = 'disponivel' AND expires_on >= ? GROUP BY blood_type`)
      .all(clock().date).map((row) => [row.blood_type, row.n]));
    return BLOOD_TYPES.map((type) => {
      const count = counts.get(type) ?? 0;
      return { type, count, level: stockLevel(count) };
    });
  }

  /** Níveis para o site. Vazio enquanto não houver bolsas, para não anunciar falta sem dados. */
  function publicStock() {
    if (!db.prepare("SELECT 1 FROM bags LIMIT 1").get()) return [];
    return stock().map(({ type, level }) => ({ type, level }));
  }

  // ---- Painel da equipe ----

  /** Doadores que já podem voltar (ou voltam em até 7 dias) e não têm agendamento futuro. */
  function returnReminders() {
    const today = clock().date;
    const rows = db.prepare(`SELECT d.id, d.name, d.sex, d.blood_type AS bloodType,
        (SELECT MAX(date) FROM donations x WHERE x.donor_id = d.id) AS lastDonation,
        (SELECT phone FROM appointments a WHERE a.donor_id = d.id ORDER BY a.date DESC, a.id DESC LIMIT 1) AS phone
      FROM donors d
      WHERE EXISTS (SELECT 1 FROM donations x WHERE x.donor_id = d.id)
        AND NOT EXISTS (SELECT 1 FROM appointments a WHERE a.donor_id = d.id AND a.status = 'agendado' AND a.date >= ?)
      LIMIT 500`).all(today);
    return rows
      .map((row) => ({ ...row, nextDonation: nextDonationDate(row.sex, row.lastDonation) }))
      .filter((row) => row.nextDonation <= addDays(today, 7))
      .sort((a, b) => a.nextDonation.localeCompare(b.nextDonation))
      .slice(0, 50);
  }

  /** Relatório do dia: movimento de hoje para fechar o expediente da equipe. */
  function dailyReport() {
    const today = clock().date;
    const byStatus = Object.fromEntries(db.prepare(
      "SELECT status, COUNT(*) AS n FROM appointments WHERE date = ? GROUP BY status").all(today)
      .map((row) => [row.status, row.n]));
    const inaptos = db.prepare(`SELECT d.name, a.note FROM appointments a JOIN donors d ON d.id = a.donor_id
      WHERE a.date = ? AND a.status = 'inapto' ORDER BY d.name`).all(today);
    const collected = db.prepare(`SELECT b.blood_type AS type, COUNT(*) AS n FROM bags b
      JOIN donations x ON x.id = b.donation_id WHERE x.date = ? GROUP BY b.blood_type`).all(today);
    return {
      date: today,
      scheduled: Object.values(byStatus).reduce((sum, n) => sum + n, 0),
      realizado: byStatus.realizado ?? 0,
      inapto: byStatus.inapto ?? 0,
      faltou: byStatus.faltou ?? 0,
      cancelado: byStatus.cancelado ?? 0,
      pendente: byStatus.agendado ?? 0,
      inaptos: inaptos.map((row) => ({ name: row.name, reason: row.note ?? "" })),
      collected,
      collectedTotal: collected.reduce((sum, row) => sum + row.n, 0),
    };
  }

  /** Bolsas ativas vencidas ou vencendo em até 7 dias, da mais urgente para a menos (HEMO-5). */
  function expiringBags() {
    const today = clock().date;
    return db.prepare(`SELECT b.id, b.blood_type AS bloodType, b.volume, b.expires_on AS expiresOn, b.status,
        u.name AS unit
      FROM bags b JOIN units u ON u.id = b.unit_id
      WHERE b.status IN ('disponivel', 'em_analise') AND b.expires_on <= ?
      ORDER BY b.expires_on, b.id LIMIT 100`).all(addDays(today, EXPIRY_ALERT_DAYS))
      .map((row) => ({ ...row, ...bagExpiryAlert(row.expiresOn, today) }))
      .filter((row) => row.urgency);
  }

  function dashboard() {
    const today = clock().date;
    const count = (sql, ...params) => db.prepare(`SELECT COUNT(*) AS n FROM ${sql}`).get(...params).n;
    return {
      today,
      todayAppointments: count("appointments WHERE date = ? AND status <> 'cancelado'", today),
      overdue: count("appointments WHERE date < ? AND status = 'agendado'", today),
      monthDonations: count("donations WHERE date >= ?", `${today.slice(0, 7)}-01`),
      inAnalysis: count("bags WHERE status = 'em_analise'"),
      expiring: count("bags WHERE status = 'disponivel' AND expires_on BETWEEN ? AND ?", today, addDays(today, 7)),
      expired: count("bags WHERE status IN ('disponivel','em_analise') AND expires_on < ?", today),
      stock: stock(),
      expiringBags: expiringBags(),
      returnReminders: returnReminders(),
      dailyReport: dailyReport(),
    };
  }

  function appointments({ date, unitId, pending }) {
    const where = [];
    const params = [];
    if (pending) {
      where.push("a.status = 'agendado' AND a.date < ?");
      params.push(clock().date);
    } else {
      check(isDate(date), "Informe uma data válida.");
      where.push("a.date = ?");
      params.push(date);
    }
    if (unitId) {
      where.push("a.unit_id = ?");
      params.push(integer(unitId));
    }
    return db.prepare(`SELECT a.id, a.code, a.date, a.time, a.status, a.note, a.phone, a.donor_id AS donorId,
        d.name, d.sex, d.birth_date AS birthDate, u.name AS unit
      FROM appointments a JOIN donors d ON d.id = a.donor_id JOIN units u ON u.id = a.unit_id
      WHERE ${where.join(" AND ")} ORDER BY a.date, a.time, a.id LIMIT 500`).all(...params)
      .map((row) => ({ ...row, minor: ageOn(row.birthDate, row.date) < 18 }));
  }

  function openAppointment(id) {
    const row = db.prepare(`SELECT a.*, d.birth_date, d.sex FROM appointments a
      JOIN donors d ON d.id = a.donor_id WHERE a.id = ?`).get(integer(id));
    check(row, "Agendamento não encontrado.", 404);
    check(row.status === "agendado", "Este agendamento já foi finalizado.", 409);
    return row;
  }

  function closeAppointment(userId, id, input) {
    const { status } = input;
    const note = text(input.note, 300);
    check(["cancelado", "faltou", "inapto"].includes(status), "Situação inválida.");
    check(status !== "inapto" || note, "Informe o motivo da inaptidão.");
    return transaction(db, () => {
      const row = openAppointment(id);
      check(status === "cancelado" || row.date <= clock().date, "Este agendamento ainda não aconteceu.", 409);
      db.prepare("UPDATE appointments SET status = ?, note = ? WHERE id = ?").run(status, note || null, row.id);
      audit(userId, status, "agendamento", row.id);
      return { ok: true };
    });
  }

  function registerDonation(userId, id, input) {
    const weight = Number(input.weight);
    const hemoglobin = Number(input.hemoglobin);
    const volume = integer(input.volume);
    check(weight > 0 && weight < 400, "Informe o peso em kg.");
    check(hemoglobin > 0 && hemoglobin < 30, "Informe a hemoglobina em g/dL.");
    return transaction(db, () => {
      const row = openAppointment(id);
      check(row.date <= clock().date, "Este agendamento ainda não aconteceu.", 409);
      const problem = eligibilityProblem(
        { birthDate: row.birth_date, sex: row.sex, donatedBefore: Boolean(row.donated_before) },
        row.date, donationDates(row.donor_id),
      ) ?? screeningProblem(row.sex, { weight, hemoglobin, volume });
      check(!problem, problem, 422);
      if (ageOn(row.birth_date, row.date) < 18) {
        check(input.guardianConsent === true, "Confirme a autorização do responsável legal.", 422);
      }
      const donation = db.prepare(`INSERT INTO donations (appointment_id, donor_id, date, weight, hemoglobin)
        VALUES (?, ?, ?, ?, ?)`).run(row.id, row.donor_id, row.date, weight, hemoglobin);
      const bag = db.prepare("INSERT INTO bags (donation_id, unit_id, volume, expires_on) VALUES (?, ?, ?, ?)")
        .run(donation.lastInsertRowid, row.unit_id, volume, addDays(row.date, BAG_VALIDITY_DAYS));
      db.prepare("UPDATE appointments SET status = 'realizado' WHERE id = ?").run(row.id);
      audit(userId, "realizado", "agendamento", row.id);
      return { bagId: Number(bag.lastInsertRowid) };
    });
  }

  /** Busca rápida de doador por nome (sem acento/caixa) ou CPF (com ou sem pontuação). */
  function donors({ q }) {
    const term = normalizeText(text(q, 80));
    const number = digits(q);
    const today = clock().date;
    const rows = db.prepare(`SELECT d.id, d.name, d.cpf, d.birth_date AS birthDate, d.sex, d.blood_type AS bloodType,
        (SELECT COUNT(*) FROM donations x WHERE x.donor_id = d.id) AS donations,
        (SELECT MAX(date) FROM donations x WHERE x.donor_id = d.id) AS lastDonation,
        (SELECT phone FROM appointments a WHERE a.donor_id = d.id ORDER BY a.date DESC, a.id DESC LIMIT 1) AS phone,
        (SELECT status FROM appointments a WHERE a.donor_id = d.id ORDER BY a.date DESC, a.id DESC LIMIT 1) AS lastStatus,
        (SELECT date FROM appointments a WHERE a.donor_id = d.id ORDER BY a.date DESC, a.id DESC LIMIT 1) AS lastStatusDate,
        (SELECT note FROM appointments a WHERE a.donor_id = d.id ORDER BY a.date DESC, a.id DESC LIMIT 1) AS lastNote
      FROM donors d ORDER BY d.name COLLATE NOCASE LIMIT 1000`).all();
    return rows
      .filter((row) => !term || normalizeText(row.name).includes(term)
        || (number && row.cpf.includes(number)))
      .slice(0, 100)
      .map((row) => {
        const nextDonation = nextDonationDate(row.sex, row.lastDonation);
        let situation = "pode doar";
        if (row.lastStatus === "inapto" && (!row.lastDonation || row.lastStatusDate >= row.lastDonation)) {
          situation = "inapto na última triagem";
        } else if (nextDonation && nextDonation > today) {
          const days = Math.round((Date.parse(nextDonation) - Date.parse(today)) / 86400000);
          situation = `volta em ${days} ${days === 1 ? "dia" : "dias"}`;
        }
        return { ...row, nextDonation, situation };
      });
  }

  function donor(id) {
    const row = db.prepare(`SELECT id, name, cpf, birth_date AS birthDate, sex, blood_type AS bloodType
      FROM donors WHERE id = ?`).get(integer(id));
    check(row, "Doador não encontrado.", 404);
    const history = db.prepare(`SELECT a.date, a.time, a.status, a.note, a.phone, u.name AS unit, b.id AS bagId
      FROM appointments a JOIN units u ON u.id = a.unit_id
      LEFT JOIN donations x ON x.appointment_id = a.id LEFT JOIN bags b ON b.donation_id = x.id
      WHERE a.donor_id = ? ORDER BY a.date DESC, a.id DESC LIMIT 100`).all(row.id);
    return { ...row, history };
  }

  function bags({ status, type }) {
    const where = ["1 = 1"];
    const params = [];
    if (status) {
      where.push("b.status = ?");
      params.push(status);
    }
    if (type) {
      where.push("b.blood_type = ?");
      params.push(type);
    }
    const today = clock().date;
    return db.prepare(`SELECT b.id, b.blood_type AS bloodType, b.volume, b.expires_on AS expiresOn, b.status, b.note,
        x.date AS collectedOn, u.name AS unit, d.blood_type AS donorType
      FROM bags b JOIN donations x ON x.id = b.donation_id JOIN donors d ON d.id = x.donor_id
      JOIN units u ON u.id = b.unit_id
      WHERE ${where.join(" AND ")} ORDER BY b.expires_on, b.id LIMIT 500`).all(...params)
      .map((row) => ({ ...row, expired: row.expiresOn < today, expiry: bagExpiryAlert(row.expiresOn, today) }));
  }

  function moveBag(userId, id, input) {
    return transaction(db, () => {
      const bag = db.prepare(`SELECT b.*, x.donor_id, d.blood_type AS donor_type FROM bags b
        JOIN donations x ON x.id = b.donation_id JOIN donors d ON d.id = x.donor_id WHERE b.id = ?`).get(integer(id));
      check(bag, "Bolsa não encontrada.", 404);
      const note = text(input.note, 300);
      const expired = bag.expires_on < clock().date;
      if (input.action === "liberar") {
        check(bag.status === "em_analise", "Só bolsas em análise podem ser liberadas.", 409);
        check(!expired, `Bolsa vencida em ${formatDate(bag.expires_on)}: descarte-a.`, 409);
        check(BLOOD_TYPES.includes(input.bloodType), "Informe o tipo sanguíneo.");
        check(input.serologyOk === true, "Confirme que os exames foram não reagentes.");
        check(!bag.donor_type || bag.donor_type === input.bloodType,
          `O doador já foi tipado como ${bag.donor_type}. Refaça a tipagem ou descarte a bolsa.`, 409);
        db.prepare("UPDATE bags SET status = 'disponivel', blood_type = ? WHERE id = ?").run(input.bloodType, bag.id);
        db.prepare("UPDATE donors SET blood_type = ? WHERE id = ?").run(input.bloodType, bag.donor_id);
      } else if (input.action === "utilizar") {
        check(bag.status === "disponivel", "Só bolsas disponíveis podem sair do estoque.", 409);
        check(!expired, `Bolsa vencida em ${formatDate(bag.expires_on)}: descarte-a.`, 409);
        check(note, "Informe o destino da bolsa.");
        db.prepare("UPDATE bags SET status = 'utilizada', note = ? WHERE id = ?").run(note, bag.id);
      } else if (input.action === "descartar") {
        check(["em_analise", "disponivel"].includes(bag.status), "Esta bolsa já saiu do estoque.", 409);
        check(note, "Informe o motivo do descarte.");
        db.prepare("UPDATE bags SET status = 'descartada', note = ? WHERE id = ?").run(note, bag.id);
      } else {
        throw new AppError("Ação inválida.");
      }
      audit(userId, input.action, "bolsa", bag.id);
      return { ok: true };
    });
  }

  /** Avisos automáticos do dia: retorno de doadores + bolsas vencendo (HEMO-9). */ function notifications() { return buildNotifications({ today: clock().date, returnReminders: returnReminders(), expiringBags: expiringBags() }); } return { units, slots, book, lookup, cancelByDonor, publicStock, dashboard, appointments,
    closeAppointment, registerDonation, donors, donor, bags, moveBag, notifications,
  };
}
