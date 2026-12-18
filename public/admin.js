import { LEVELS, STATUS, api, formatCpf, formatDate, formatPhone, h, onSubmit, toast } from "./api.js";

const TYPES = ["O-", "O+", "A-", "A+", "B-", "B+", "AB-", "AB+"];
const loginView = document.getElementById("login");
const panel = document.getElementById("panel");
const view = document.getElementById("view");
const dialog = document.getElementById("dialog");
const loginForm = document.getElementById("login-form");

let units = [];
let today = "";
// Filtros mantidos ao trocar de aba e ao atualizar a lista após uma ação.
const filters = { date: "", unitId: "", pending: false, q: "", status: "", type: "" };
let renderId = 0;

const bagCode = (id) => `HP-${String(id).padStart(6, "0")}`;
const badge = (status, label = STATUS[status]) => h("span", { class: `badge badge-${status}` }, label);
const option = (value, label, selected) => h("option", { value, selected: value === selected }, label);
const button = (label, onclick, main) => h("button", { type: "button", class: `small-button${main ? " main" : ""}`, onclick }, label);

function showLogin() {
  panel.hidden = true;
  if (dialog.open) dialog.close();
  view.replaceChildren();
  loginView.hidden = false;
  loginForm.elements.username.focus();
}

async function guard(action) {
  try {
    await action();
  } catch (error) {
    if (error.status === 401) showLogin();
    else toast(error.message);
  }
}

async function start(user) {
  const [unitList, summary] = await Promise.all([api("/units"), api("/admin/dashboard")]);
  units = unitList;
  today = summary.today;
  filters.date ||= today;
  document.getElementById("user-name").textContent = user.name;
  loginView.hidden = true;
  panel.hidden = false;
  render();
}

function table(headers, rows, empty) {
  if (!rows.length) return h("div", { class: "table-wrap" }, h("p", { class: "empty" }, empty));
  return h("div", { class: "table-wrap" }, h("table", {},
    h("thead", {}, h("tr", {}, headers.map((label) => h("th", { scope: "col" }, label)))),
    h("tbody", {}, rows.map((cells) => h("tr", {}, cells.map((cell) => h("td", {}, cell)))))));
}

/** Abre um formulário em diálogo; onsave recebe os dados e, se der certo, a tela é atualizada. */
function openForm({ title, hint, fields, submit, onsave }) {
  const form = h("form", {},
    h("h2", {}, title), hint && h("p", { class: "hint" }, hint), fields,
    h("p", { class: "form-error", role: "alert", hidden: true }),
    h("div", { class: "dialog-actions" },
      button("Voltar", () => dialog.close()),
      h("button", { type: "submit", class: "small-button main" }, submit)));
  onSubmit(form, async (data) => {
    try {
      toast(await onsave(data));
    } catch (error) {
      if (error.status === 401) return showLogin();
      throw error;
    }
    dialog.close();
    render();
  });
  dialog.className = "";
  dialog.replaceChildren(form);
  dialog.showModal();
}

const noteField = (label, required = true, placeholder = "") =>
  h("label", {}, label, h("textarea", { name: "note", maxlength: 300, required, placeholder }));

// Motivos comuns de inaptidão: atalhos que preenchem a observação (texto livre continua permitido).
const INAPTO_REASONS = [
  "Hemoglobina abaixo do mínimo",
  "Peso abaixo de 50 kg",
  "Pressão arterial alterada",
  "Tatuagem recente",
  "Uso de medicação",
  "Intervalo entre doações",
];

function inaptoField() {
  const textarea = h("textarea", {
    name: "note", maxlength: 300, required: true,
    placeholder: "Ex.: hemoglobina 12,1 g/dL na triagem de hoje",
  });
  const chips = h("div", { class: "reason-chips" }, INAPTO_REASONS.map((reason) =>
    h("button", {
      type: "button", class: "reason-chip",
      onclick: () => {
        const parts = textarea.value.split(";").map((part) => part.trim()).filter(Boolean);
        if (!parts.includes(reason)) parts.push(reason);
        textarea.value = parts.join("; ");
        textarea.focus();
      },
    }, reason)));
  return h("div", {}, h("label", {}, "Observação — motivo da inaptidão", textarea), chips);
}
const checkField = (name, label) => h("label", { class: "check" }, h("input", { type: "checkbox", name, required: true }), h("span", {}, label));

// ---- Resumo ----

async function summaryView() {
  const data = await api("/admin/dashboard");
  today = data.today;
  const item = (value, label, href, { alert, before } = {}) =>
    h("a", { href, class: alert && value > 0 && "alert", onclick: before }, h("strong", {}, String(value)), h("span", {}, label));
  const bagsWith = (status) => () => Object.assign(filters, { status, type: "" });
  return [
    h("h1", {}, "Resumo"),
    h("div", { class: "summary" },
      item(data.todayAppointments, "agendamentos hoje", "#agenda", { before: () => Object.assign(filters, { pending: false, date: today }) }),
      item(data.overdue, "agendamentos passados sem desfecho", "#agenda", { alert: true, before: () => { filters.pending = true; } }),
      item(data.monthDonations, "coletas neste mês", "#doadores"),
      item(data.inAnalysis, "bolsas em análise", "#estoque", { before: bagsWith("em_analise") }),
      item(data.expiring, "bolsas vencem em até 7 dias", "#estoque", { alert: true, before: bagsWith("disponivel") }),
      item(data.expired, "bolsas vencidas a descartar", "#estoque", { alert: true, before: bagsWith("") })),
    h("h2", {}, "Bolsas disponíveis por tipo"),
    table(["Tipo", "Bolsas", "Nível"], data.stock.map((row) => [h("strong", {}, row.type), String(row.count), badge(row.level, LEVELS[row.level])])),
  ];
}

// ---- Agenda ----

function donationForm(row) {
  openForm({
    title: "Registrar coleta",
    hint: `${row.name}, ${row.sex === "F" ? "sexo feminino" : "sexo masculino"}, nascimento ${formatDate(row.birthDate)}. A bolsa entra em análise até a liberação dos exames.`,
    fields: [
      h("label", {}, "Peso (kg)", h("input", { name: "weight", type: "number", min: 1, max: 399, step: "0.1", required: true })),
      h("label", {}, "Hemoglobina (g/dL)", h("input", { name: "hemoglobin", type: "number", min: 1, max: 29, step: "0.1", required: true })),
      h("label", {}, "Volume coletado (mL)", h("input", { name: "volume", type: "number", min: 400, max: 500, value: 450, required: true })),
      row.minor && checkField("guardianConsent", "Autorização do responsável legal conferida"),
    ],
    submit: "Registrar coleta",
    onsave: async (data) => {
      const { bagId } = await api(`/admin/appointments/${row.id}/donation`, {
        weight: Number(data.get("weight")), hemoglobin: Number(data.get("hemoglobin")),
        volume: Number(data.get("volume")), guardianConsent: data.has("guardianConsent"),
      });
      return `Coleta registrada. Bolsa ${bagCode(bagId)} em análise.`;
    },
  });
}

function closeForm(row, status) {
  const copy = {
    inapto: { title: "Registrar como inapto", submit: "Registrar inaptidão", label: "Motivo" },
    faltou: { title: "Registrar falta", submit: "Registrar falta", label: "Observação (opcional)" },
    cancelado: { title: "Cancelar agendamento", submit: "Cancelar agendamento", label: "Motivo (opcional)" },
  }[status];
  openForm({
    title: copy.title,
    hint: `${row.name}, ${formatDate(row.date)} às ${row.time}. Esta ação não pode ser desfeita.`,
    fields: status === "inapto" ? inaptoField() : noteField(copy.label, false),
    submit: copy.submit,
    onsave: async (data) => {
      await api(`/admin/appointments/${row.id}/close`, { status, note: data.get("note") });
      return "Agendamento atualizado.";
    },
  });
}

async function scheduleView() {
  const query = new URLSearchParams({ unitId: filters.unitId });
  if (filters.pending) query.set("pending", "1");
  else query.set("date", filters.date);
  const rows = await api(`/admin/appointments?${query}`);
  const update = (key) => (event) => {
    const value = event.target.type === "checkbox" ? event.target.checked : event.target.value;
    if (key === "date" && !value) return;
    filters[key] = value;
    render();
  };
  return [
    h("h1", {}, "Agenda"),
    h("div", { class: "filters" },
      !filters.pending && h("label", {}, "Data", h("input", { type: "date", value: filters.date, onchange: update("date") })),
      h("label", {}, "Unidade", h("select", { onchange: update("unitId") },
        option("", "Todas", filters.unitId), units.map((unit) => option(String(unit.id), unit.name, filters.unitId)))),
      h("label", {}, "Mostrar", h("select", { onchange: (event) => { filters.pending = event.target.value === "pending"; render(); } },
        option("day", "Dia escolhido", filters.pending ? "pending" : "day"),
        option("pending", "Passados sem desfecho", filters.pending ? "pending" : "day")))),
    table(["Horário", "Doador", "Telefone", "Unidade", "Situação", "Ações"], rows.map((row) => [
      [h("strong", {}, row.time), filters.pending && h("small", {}, formatDate(row.date))],
      [h("button", { type: "button", class: "link-button", onclick: () => guard(() => donorDialog(row.donorId)) }, row.name),
        row.minor && h("small", {}, "Menor de 18: exige responsável")],
      formatPhone(row.phone), row.unit,
      [badge(row.status), row.note && h("small", {}, row.note)],
      row.status !== "agendado" ? "—" : h("div", { class: "actions" },
        row.date <= today && [
          button("Coletar", () => donationForm(row), true),
          button("Inapto", () => closeForm(row, "inapto")),
          button("Faltou", () => closeForm(row, "faltou")),
        ],
        button("Cancelar", () => closeForm(row, "cancelado"))),
    ]), filters.pending ? "Nenhum agendamento passado sem desfecho." : "Nenhum agendamento nesta data."),
  ];
}

// ---- Doadores ----

async function donorDialog(id) {
  const donor = await api(`/admin/donors/${id}`);
  dialog.className = "wide";
  dialog.replaceChildren(
    h("h2", {}, donor.name),
    h("p", { class: "hint" }, `CPF ${formatCpf(donor.cpf)} · Nascimento ${formatDate(donor.birthDate)} · Sexo ${donor.sex === "F" ? "feminino" : "masculino"} · Tipo ${donor.bloodType ?? "ainda não definido"}`),
    table(["Data", "Unidade", "Telefone", "Situação", "Bolsa"], donor.history.map((row) => [
      `${formatDate(row.date)} ${row.time}`, row.unit, formatPhone(row.phone),
      [badge(row.status), row.note && h("small", {}, row.note)], row.bagId ? bagCode(row.bagId) : "—",
    ]), "Sem histórico."),
    h("div", { class: "dialog-actions" }, button("Fechar", () => dialog.close())));
  dialog.showModal();
}

async function donorsView() {
  const results = h("div");
  let searchId = 0;
  const search = async () => {
    const id = ++searchId;
    const rows = await api(`/admin/donors?${new URLSearchParams({ q: filters.q })}`);
    if (id !== searchId) return;
    results.replaceChildren(table(["Nome", "CPF", "Tipo", "Coletas", "Última coleta"], rows.map((row) => [
      h("button", { type: "button", class: "link-button", onclick: () => guard(() => donorDialog(row.id)) }, row.name),
      formatCpf(row.cpf), row.bloodType ?? "—", String(row.donations), formatDate(row.lastDonation),
    ]), filters.q ? "Nenhum doador encontrado." : "Os doadores aparecem aqui após o primeiro agendamento."));
  };
  let timer;
  const input = h("input", { type: "search", value: filters.q, placeholder: "Nome ou CPF", oninput: () => {
    filters.q = input.value;
    clearTimeout(timer);
    timer = setTimeout(() => guard(search), 250);
  } });
  await search();
  return [h("h1", {}, "Doadores"), h("div", { class: "filters" }, h("label", {}, "Buscar", input)), results];
}

// ---- Estoque ----

function bagForm(bag, action) {
  const hint = `Bolsa ${bagCode(bag.id)}, ${bag.volume} mL, validade ${formatDate(bag.expiresOn)}.`;
  const send = (body, message) => async (data) => {
    await api(`/admin/bags/${bag.id}`, { action, ...body(data) });
    return message;
  };
  if (action === "liberar") {
    return openForm({
      title: "Liberar bolsa",
      hint: bag.donorType ? `${hint} Tipo já registrado para o doador: ${bag.donorType}.` : hint,
      fields: [
        h("label", {}, "Tipo sanguíneo confirmado", h("select", { name: "bloodType", required: true },
          option("", "Selecione"), TYPES.map((type) => option(type, type)))),
        checkField("serologyOk", "Todos os exames sorológicos foram não reagentes"),
      ],
      submit: "Liberar para o estoque",
      onsave: send((data) => ({ bloodType: data.get("bloodType"), serologyOk: data.has("serologyOk") }), "Bolsa liberada para o estoque."),
    });
  }
  const isUse = action === "utilizar";
  openForm({
    title: isUse ? "Registrar saída" : "Descartar bolsa",
    hint: `${hint} Esta ação não pode ser desfeita.`,
    fields: noteField(isUse ? "Hospital ou serviço de destino" : "Motivo do descarte"),
    submit: isUse ? "Registrar saída" : "Descartar bolsa",
    onsave: send((data) => ({ note: data.get("note") }), isUse ? "Saída registrada." : "Bolsa descartada."),
  });
}

async function stockView() {
  const rows = await api(`/admin/bags?${new URLSearchParams({ status: filters.status, type: filters.type })}`);
  const select = (label, key, options) => h("label", {}, label, h("select", {
    onchange: (event) => { filters[key] = event.target.value; render(); },
  }, options.map(([value, name]) => option(value, name, filters[key]))));
  return [
    h("h1", {}, "Estoque de bolsas"),
    h("div", { class: "filters" },
      select("Situação", "status", [["", "Todas"], ...["em_analise", "disponivel", "utilizada", "descartada"].map((s) => [s, STATUS[s]])]),
      select("Tipo", "type", [["", "Todos"], ...TYPES.map((type) => [type, type])])),
    table(["Bolsa", "Tipo", "Volume", "Coleta", "Validade", "Situação", "Ações"], rows.map((bag) => {
      const active = bag.status === "em_analise" || bag.status === "disponivel";
      return [
        [h("strong", {}, bagCode(bag.id)), h("small", {}, bag.unit)], bag.bloodType ?? "—", `${bag.volume} mL`,
        formatDate(bag.collectedOn), formatDate(bag.expiresOn),
        [active && bag.expired ? badge("vencida", "Vencida") : badge(bag.status), bag.note && h("small", {}, bag.note)],
        !active ? "—" : h("div", { class: "actions" },
          !bag.expired && (bag.status === "em_analise"
            ? button("Liberar", () => bagForm(bag, "liberar"), true)
            : button("Dar saída", () => bagForm(bag, "utilizar"), true)),
          button("Descartar", () => bagForm(bag, "descartar"))),
      ];
    }), "Nenhuma bolsa com estes filtros."),
  ];
}

// ---- Navegação ----

const views = { resumo: summaryView, agenda: scheduleView, doadores: donorsView, estoque: stockView };

function render() {
  const name = location.hash.slice(1) in views ? location.hash.slice(1) : "resumo";
  document.querySelectorAll(".panel-bar nav a").forEach((link) => {
    if (link.hash === `#${name}`) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  });
  const id = ++renderId;
  return guard(async () => {
    const content = await views[name]();
    // Ignora respostas atrasadas de uma aba ou filtro anterior.
    if (id === renderId) view.replaceChildren(...content.filter(Boolean));
  });
}

window.addEventListener("hashchange", () => { if (!panel.hidden) render(); });
onSubmit(loginForm, async (data) => {
  const user = await api("/login", { username: data.get("username"), password: data.get("password") });
  loginForm.reset();
  await start(user);
});
document.getElementById("logout").addEventListener("click", () => guard(async () => {
  await api("/logout", {});
  showLogin();
}));

guard(async () => start(await api("/admin/me")));
