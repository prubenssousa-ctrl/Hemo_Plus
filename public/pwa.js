// Registro do service worker e botão discreto "Instalar app" (PWA).
if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => navigator.serviceWorker.register("/sw.js").catch(() => {}));
}

let installPrompt = null;
window.addEventListener("beforeinstallprompt", (event) => {
  event.preventDefault();
  installPrompt = event;
  if (document.getElementById("install-app")) return;
  const button = document.createElement("button");
  button.id = "install-app";
  button.type = "button";
  button.textContent = "Instalar app";
  button.style.cssText = "position:fixed;right:16px;bottom:16px;z-index:50;border:0;border-radius:999px;"
    + "background:#022356;color:#fff;font:700 14px 'DM Sans',sans-serif;padding:12px 18px;"
    + "box-shadow:0 10px 24px rgba(2,35,86,.35);cursor:pointer";
  button.addEventListener("click", async () => {
    button.remove();
    installPrompt?.prompt();
    await installPrompt?.userChoice.catch(() => {});
    installPrompt = null;
  });
  document.body.append(button);
});
window.addEventListener("appinstalled", () => document.getElementById("install-app")?.remove());
