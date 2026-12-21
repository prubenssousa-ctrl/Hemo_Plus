// Regras de negócio da doação, sem acesso a banco nem HTTP.
export const BLOOD_TYPES = ["O-", "O+", "A-", "A+", "B-", "B+", "AB-", "AB+"];
export const BAG_VALIDITY_DAYS = 35;
export const STOCK_CRITICAL = 5;
export const STOCK_LOW = 10;
export const BOOKING_WINDOW_DAYS = 90;
export const EXPIRY_ALERT_DAYS = 7;
export const EXPIRY_CRITICAL_DAYS = 2;

const SEX_RULES = {
  M: { intervalDays: 60, maxPerYear: 4, minHemoglobin: 13, mlPerKg: 9 },
  F: { intervalDays: 90, maxPerYear: 3, minHemoglobin: 12.5, mlPerKg: 8 },
};

export function isDate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value);
}

export function addDays(date, days) {
  const result = new Date(`${date}T00:00:00Z`);
  result.setUTCDate(result.getUTCDate() + days);
  return result.toISOString().slice(0, 10);
}

export function ageOn(birthDate, date) {
  const years = Number(date.slice(0, 4)) - Number(birthDate.slice(0, 4));
  return date.slice(5) < birthDate.slice(5) ? years - 1 : years;
}

export const formatDate = (date) => date.split("-").reverse().join("/");

export function isCpf(cpf) {
  if (!/^\d{11}$/.test(cpf) || /^(\d)\1{10}$/.test(cpf)) return false;
  const digit = (length) => {
    let sum = 0;
    for (let i = 0; i < length; i++) sum += Number(cpf[i]) * (length + 1 - i);
    return ((sum * 10) % 11) % 10;
  };
  return digit(9) === Number(cpf[9]) && digit(10) === Number(cpf[10]);
}

/** Retorna o motivo do impedimento, ou null se a pessoa pode doar na data. */
export function eligibilityProblem({ birthDate, sex, donatedBefore }, date, donationDates) {
  const age = ageOn(birthDate, date);
  if (age < 16) return "É preciso ter pelo menos 16 anos na data da doação.";
  if (age > 69) return "A idade máxima para doar é 69 anos.";
  if (age > 60 && !donatedBefore && donationDates.length === 0) {
    return "A primeira doação deve ser feita até os 60 anos.";
  }
  const rule = SEX_RULES[sex];
  const last = [...donationDates].sort().at(-1);
  if (last) {
    const next = addDays(last, rule.intervalDays);
    if (date < next) return `Pelo intervalo entre doações, a próxima pode ser feita a partir de ${formatDate(next)}.`;
  }
  const yearAgo = addDays(date, -365);
  if (donationDates.filter((d) => d > yearAgo).length >= rule.maxPerYear) {
    return `O limite é de ${rule.maxPerYear} doações em 12 meses.`;
  }
  return null;
}

/** Valida as medidas da triagem; retorna o motivo da recusa ou null. */
export function screeningProblem(sex, { weight, hemoglobin, volume }) {
  const rule = SEX_RULES[sex];
  if (weight < 50) return "Peso abaixo de 50 kg: registre como inapto.";
  if (hemoglobin < rule.minHemoglobin) {
    return `Hemoglobina abaixo do mínimo (${rule.minHemoglobin.toFixed(1).replace(".", ",")} g/dL): registre como inapto.`;
  }
  if (volume < 400 || volume > 500) return "O volume deve ficar entre 400 e 500 mL.";
  const max = Math.floor(weight * rule.mlPerKg);
  if (volume > max) return `Para este peso, o volume máximo é ${max} mL.`;
  return null;
}

/** Minúsculas e sem acentos, para busca por nome tolerante ("joao" acha "João"). */
export const normalizeText = (value) =>
  String(value ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();

/** Data a partir da qual a pessoa pode doar de novo, pelo intervalo mínimo. */
export function nextDonationDate(sex, lastDonation) {
  if (!lastDonation) return null;
  return addDays(lastDonation, SEX_RULES[sex].intervalDays);
}

export function stockLevel(count) {
  if (count < STOCK_CRITICAL) return "critico";
  return count < STOCK_LOW ? "baixo" : "estavel";
}

/**
 * Alerta de validade de uma bolsa (HEMO-5): vencida, crítica (vence em até
 * 2 dias, incluindo hoje) ou atenção (vence em até 7 dias). Fora da janela,
 * retorna null. daysLeft é negativo quando já venceu.
 */
export function bagExpiryAlert(expiresOn, today) {
  const daysLeft = Math.round((Date.parse(expiresOn) - Date.parse(today)) / 86400000);
  if (daysLeft < 0) return { daysLeft, urgency: "vencida" };
  if (daysLeft <= EXPIRY_CRITICAL_DAYS) return { daysLeft, urgency: "critica" };
  if (daysLeft <= EXPIRY_ALERT_DAYS) return { daysLeft, urgency: "atencao" };
  return null;
}

const toMinutes = (time) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));

/** Horários de funcionamento de uma unidade na data. Domingo não abre. */
export function slotTimes(unit, date) {
  const weekday = new Date(`${date}T00:00:00Z`).getUTCDay();
  if (weekday === 0) return [];
  const end = toMinutes(weekday === 6 ? unit.saturday_close : unit.close_time);
  const times = [];
  for (let m = toMinutes(unit.open_time); m + unit.slot_minutes <= end; m += unit.slot_minutes) {
    times.push(`${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`);
  }
  return times;
}
