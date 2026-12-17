import { LEVELS, STATUS, api, formatDate, h, onSubmit, toast } from "./api.js";

const menuButton = document.querySelector(".menu-button");
const navLinks = document.querySelector(".nav-links");

function setMenu(open) {
  navLinks.classList.toggle("open", open);
  menuButton.setAttribute("aria-expanded", String(open));
}
menuButton.addEventListener("click", () => setMenu(!navLinks.classList.contains("open")));
navLinks.querySelectorAll("a").forEach((link) => link.addEventListener("click", () => setMenu(false)));

document.querySelectorAll("[data-scroll]").forEach((button) => {
  button.addEventListener("click", () => {
    document.getElementById(button.dataset.scroll)?.scrollIntoView({ behavior: "smooth" });
  });
});

// ---- Máscaras ----

function mask(input, limit, format) {
  input.addEventListener("input", () => {
    input.value = format(input.value.replace(/\D/g, "").slice(0, limit));
  });
}
document.querySelectorAll('input[name="cpf"]').forEach((input) => mask(input, 11, (digits) => digits
  .replace(/(\d{3})(\d)/, "$1.$2")
  .replace(/(\d{3})\.(\d{3})(\d)/, "$1.$2.$3")
  .replace(/(\d{3})\.(\d{3})\.(\d{3})(\d)/, "$1.$2.$3-$4")));
mask(document.querySelector('input[name="phone"]'), 11, (digits) => (digits.length <= 10
  ? digits.replace(/(\d{2})(\d{4})(\d{0,4})/, "($1) $2-$3")
  : digits.replace(/(\d{2})(\d{5})(\d{4})/, "($1) $2-$3")));

// ---- Agendamento ----

const form = document.getElementById("booking-form");
const result = document.getElementById("booking-result");
const { unitId, date, time, birthDate } = form.elements;

const localDate = (offsetDays) => {
  const day = new Date();
  day.setDate(day.getDate() + offsetDays);
  return day.toLocaleDateString("sv-SE");
};
date.min = localDate(0);
date.max = localDate(90);
birthDate.max = localDate(-1);

let slotRequest = 0;
async function loadSlots() {
  const id = ++slotRequest;
  const setMessage = (message) => {
    time.replaceChildren(h("option", { value: "" }, message));
    time.disabled = true;
  };
  if (!unitId.value || !date.value) return setMessage("Escolha unidade e data");
  setMessage("Carregando horários…");
  try {
    const slots = (await api(`/slots?${new URLSearchParams({ unitId: unitId.value, date: date.value })}`))
      .filter((slot) => slot.available > 0);
    if (id !== slotRequest) return;
    if (!slots.length) return setMessage("Sem horários nesta data");
    time.replaceChildren(h("option", { value: "" }, "Selecione"), ...slots.map((slot) => h("option", { value: slot.time }, slot.time)));
    time.disabled = false;
  } catch (error) {
    if (id === slotRequest) setMessage(error.message);
  }
}
unitId.addEventListener("change", loadSlots);
date.addEventListener("change", loadSlots);

const details = (booking) => h("dl", { class: "details" },
  h("dt", {}, "Unidade"), h("dd", {}, booking.unit),
  h("dt", {}, "Data"), h("dd", {}, `${formatDate(booking.date)} às ${booking.time}`),
  h("dt", {}, "Situação"), h("dd", {}, STATUS[booking.status]));

onSubmit(form, async (data) => {
  if (!time.value) throw new Error("Escolha um horário disponível.");
  let booking;
  try {
    booking = await api("/appointments", {
      ...Object.fromEntries(data),
      minWeight: data.has("minWeight"), donatedBefore: data.has("donatedBefore"), consent: data.has("consent"),
    });
  } catch (error) {
    if (error.status === 409) loadSlots();
    throw error;
  }
  form.reset();
  loadSlots();
  result.replaceChildren(
    h("h3", {}, "Doação agendada"),
    h("p", {}, "Guarde este código. Ele é necessário para consultar ou cancelar."),
    h("p", { class: "booking-code" }, booking.code),
    details(booking),
    h("p", {}, booking.minor
      ? "Leve documento oficial com foto e a autorização do responsável legal, que deve acompanhar o atendimento."
      : "Leve um documento oficial com foto, durma bem e não venha em jejum."),
    h("button", { type: "button", class: "plain-button", onclick: () => {
      result.hidden = true;
      form.hidden = false;
    } }, "Fazer outro agendamento"));
  form.hidden = true;
  result.hidden = false;
  result.focus();
});

// ---- Consulta e cancelamento ----

const lookupForm = document.getElementById("lookup-form");
const lookupResult = document.getElementById("lookup-result");

onSubmit(lookupForm, async (data) => {
  lookupResult.replaceChildren();
  const key = { code: data.get("code"), cpf: data.get("cpf") };
  const show = (booking) => lookupResult.replaceChildren(details(booking),
    ...(booking.status === "agendado" ? [h("button", { type: "button", class: "plain-button", onclick: async (event) => {
      if (!confirm("Cancelar este agendamento?")) return;
      event.target.disabled = true;
      try {
        show(await api("/appointments/cancel", key));
        toast("Agendamento cancelado.");
        loadSlots();
      } catch (error) {
        event.target.disabled = false;
        toast(error.message);
      }
    } }, "Cancelar agendamento")] : []));
  show(await api("/appointments/lookup", key));
});

// ---- Dados iniciais ----

api("/units")
  .then((units) => unitId.append(...units.map((unit) => h("option", { value: unit.id }, unit.name))))
  .catch((error) => toast(error.message));

api("/stock").then((stock) => {
  if (!stock.length) return;
  document.getElementById("stock-list").append(...stock.map(({ type, level }) =>
    h("li", {}, h("strong", {}, type), h("span", { class: `badge badge-${level}` }, LEVELS[level]))));
  document.getElementById("estoque").hidden = false;
}).catch(() => {}); // seção informativa: sem dados, continua oculta
