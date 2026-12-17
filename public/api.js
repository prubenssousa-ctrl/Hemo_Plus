// Utilidades compartilhadas entre o site e o painel.
export async function api(path, body) {
  let response;
  try {
    response = await fetch(`/api${path}`, body && {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  } catch {
    throw new Error("Sem conexão com o servidor. Tente novamente.");
  }
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw Object.assign(new Error(data.error ?? "Não foi possível concluir. Tente novamente."), { status: response.status });
  }
  return data;
}

/** Cria um elemento. Textos entram como nós de texto, nunca como HTML. */
export function h(tag, props = {}, ...children) {
  const element = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null || value === false) continue;
    if (key.startsWith("on")) element.addEventListener(key.slice(2), value);
    else element.setAttribute(key, value === true ? "" : value);
  }
  element.append(...children.flat().filter((child) => child !== null && child !== undefined && child !== false));
  return element;
}

export const formatDate = (date) => (date ? date.split("-").reverse().join("/") : "—");
export const formatCpf = (cpf) => cpf.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, "$1.$2.$3-$4");
export const formatPhone = (phone) => phone.replace(/^(\d{2})(\d{4,5})(\d{4})$/, "($1) $2-$3");

export const LEVELS = { critico: "Crítico", baixo: "Baixo", estavel: "Estável" };
export const STATUS = {
  agendado: "Agendado", realizado: "Coleta realizada", inapto: "Inapto", faltou: "Faltou", cancelado: "Cancelado",
  em_analise: "Em análise", disponivel: "Disponível", utilizada: "Utilizada", descartada: "Descartada",
};

let toastTimer;
export function toast(message) {
  const element = document.querySelector(".toast");
  element.textContent = message;
  element.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => element.classList.remove("show"), 4000);
}

export function showError(form, message) {
  const element = form.querySelector(".form-error");
  element.textContent = message ?? "";
  element.hidden = !message;
}

/** Envia um formulário bloqueando cliques repetidos e mostrando erros nele. */
export function onSubmit(form, handler) {
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const button = form.querySelector('[type="submit"]');
    if (button.disabled) return;
    button.disabled = true;
    showError(form);
    try {
      await handler(new FormData(form));
    } catch (error) {
      showError(form, error.message);
    } finally {
      button.disabled = false;
    }
  });
}
