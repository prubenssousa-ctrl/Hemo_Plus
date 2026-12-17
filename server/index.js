import { createApp } from "./app.js";
import { saveUser } from "./auth.js";
import { DB_PATH, openDb } from "./db.js";

const db = openDb();
if (db.prepare("SELECT COUNT(*) AS n FROM users").get().n === 0) {
  const password = await saveUser(db, "admin", "Administração");
  console.log(`\nPrimeiro acesso ao painel\n  usuário: admin\n  senha:   ${password}\n(anote agora: ela não será exibida de novo)\n`);
}

const port = Number(process.env.PORT) || 3000;
const host = process.env.HOST || "127.0.0.1";
createApp(db).listen(port, host, () => {
  console.log(`Site:   http://${host}:${port}\nPainel: http://${host}:${port}/admin\nBanco:  ${DB_PATH}`);
});
