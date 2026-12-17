// npm run user -- maria "Maria Silva"   (cria, ou redefine a senha se já existir)
import { saveUser } from "./auth.js";
import { openDb } from "./db.js";

const [username, name] = process.argv.slice(2);
if (!/^[a-z0-9._-]{3,40}$/.test(username ?? "") || !name?.trim()) {
  console.error('Uso: npm run user -- usuario "Nome completo"\n(usuário: 3 a 40 letras minúsculas, números, ponto, hífen ou _)');
  process.exit(1);
}
const password = await saveUser(openDb(), username, name.trim());
console.log(`usuário: ${username}\nsenha:   ${password}`);
