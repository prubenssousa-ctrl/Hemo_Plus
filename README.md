<p align="center"><img src="public/logo.png" alt="HemoPlus — Conectando doadores, salvando vidas" width="420" /></p>

# 🩸 HemoPlus

Sistema para bancos de sangue que reúne site institucional, pré-cadastro de doadores e painel administrativo com triagem, controle de bolsas, movimentação de estoque e auditoria.

![JavaScript](https://img.shields.io/badge/JavaScript-F7DF1E?style=flat&logo=javascript&logoColor=black)
![Node.js](https://img.shields.io/badge/Node.js-24%2B-339933?style=flat&logo=node.js&logoColor=white)
![SQLite](https://img.shields.io/badge/SQLite-003B57?style=flat&logo=sqlite&logoColor=white)
![Sem dependências externas](https://img.shields.io/badge/depend%C3%AAncias-nenhuma-blue?style=flat)

## ▶️ Demo pública

Teste o HemoPlus direto no celular ou no computador, sem instalar nada — site do doador com agendamento e painel da equipe, com dados fictícios de demonstração:

**[Abrir a demo do HemoPlus](https://muse.ai/s/hemoplus-demo-publica-cxq79xlxwxmxvhxqa/-Cj5edv9APb3eNIZL7D5eV6LEor2uMmXsZpn2V81FwY)**

## 🖼️ Telas do sistema

Capturas do sistema rodando localmente, somente com dados fictícios de demonstração.

### Site do doador

![Site do doador do HemoPlus](docs/screenshots/01-site-do-doador.png)

### Painel da equipe — Resumo

Estoque por tipo sanguíneo, alerta de validade das bolsas, relatório do dia e lembrete de retorno do doador.

![Resumo do painel da equipe](docs/screenshots/02-painel-resumo.png)

### Busca rápida de doador

![Busca rápida de doador por nome](docs/screenshots/03-busca-rapida-e-retornos.png)

### Estoque de bolsas

![Estoque de bolsas com alerta de validade](docs/screenshots/04-estoque-de-bolsas.png)

## ✨ Funcionalidades

- **Site institucional** do banco de sangue
- **Pré-cadastro de doadores** pelo site
- **Painel administrativo** (`/admin`) com:
  - Busca rápida de doador por nome ou CPF, com tipo, telefone e situação
  - Estoque por tipo sanguíneo com alerta crítico/baixo/estável
  - Alerta de bolsas vencidas ou vencendo em até 7 dias, com urgência e atalho para o estoque
  - Lembrete de retorno do doador (60/90 dias) com botão de WhatsApp
  - **Avisos automáticos** no Resumo: o sistema gera sozinho os avisos de doadores aptos a retornar e de bolsas vencendo (endpoint `/api/admin/notifications`), com notificação do navegador opcional — sem depender de WhatsApp manual
  - Relatório do dia com botão de copiar
  - Triagem de doadores
  - Controle de bolsas de sangue
  - Movimentação de estoque
  - Auditoria das operações
- **PWA instalável** no celular e no computador (manifest + service worker; dados da API nunca vão para o cache)
- **Regras de triagem e estoque** centralizadas em `server/rules.js`
- **Banco SQLite** criado automaticamente, sem dependências externas

## 🛠️ Tecnologias

- JavaScript
- Node.js 24 ou superior
- npm
- SQLite

## 🚀 Como rodar

```bash
git clone https://github.com/prubenssousa-ctrl/Hemo_Plus.git
cd Hemo_Plus
npm start
```

Depois, acesse:

- Site: http://127.0.0.1:3000
- Painel administrativo: http://127.0.0.1:3000/admin

Na primeira execução, o terminal mostra uma única vez a senha do usuário `admin`.

| Comando | O que faz |
| --- | --- |
| `npm run dev` | Inicia e reinicia a cada alteração no servidor |
| `npm test` | Roda os testes |
| `npm run user -- maria "Maria Silva"` | Cria um usuário do painel ou redefine a senha dele |

## 📱 Instalar como app (PWA)

Com o HemoPlus rodando (de preferência publicado com HTTPS), abra o site no celular:

- **Android (Chrome):** toque no botão **Instalar app** que aparece na tela, ou no menu ⋮ → **Instalar aplicativo** / **Adicionar à tela inicial**.
- **iPhone (Safari):** toque em **Compartilhar** → **Adicionar à Tela de Início**.

O ícone do HemoPlus entra na tela inicial e o app abre em tela cheia, sem barra do navegador. A casca do app fica em cache para abrir rápido; agendamentos, painel e demais dados continuam vindo do servidor (nada de dado de saúde em cache).

## 🧪 Testes

```bash
npm test
```

## 📁 Estrutura do projeto

```text
Hemo_Plus/
├── docs/
│   └── screenshots/  # Capturas das telas do sistema
├── public/       # Site e arquivos públicos
├── server/       # Servidor e regras de negócio (rules.js)
├── test/         # Testes automatizados
├── LICENSE
├── package.json
└── README.md
```

## Fluxo

1. O doador agenda no site e recebe um código para consultar ou cancelar.
2. A equipe registra a coleta, a inaptidão ou a falta na **Agenda**.
3. A coleta gera uma bolsa **em análise**, que não conta no estoque.
4. Com os exames não reagentes e o tipo confirmado, a bolsa é **liberada**.
5. A bolsa sai com destino registrado ou é descartada com motivo.

## Regras aplicadas

- Idade de 16 a 69 anos; primeira doação até os 60; menores de 18 com autorização do responsável.
- Homens: intervalo de 60 dias e até 4 doações em 12 meses. Mulheres: 90 dias e até 3.
- Peso mínimo de 50 kg; hemoglobina mínima de 13,0 g/dL (homens) e 12,5 g/dL (mulheres).
- Volume de 400 a 500 mL, limitado a 9 mL/kg (homens) e 8 mL/kg (mulheres).
- Bolsa válida por 35 dias, com alerta no painel quando vence em até 7 dias (crítico até 2 dias). Estoque crítico abaixo de 5 bolsas do tipo e baixo abaixo de 10.

Ficam em `server/rules.js`. O responsável técnico do serviço deve conferi-las com a norma vigente. O sistema não substitui a triagem clínica nem separa hemocomponentes.

## Configuração

| Variável | Padrão | Uso |
| --- | --- | --- |
| `PORT` | `3000` | Porta |
| `HOST` | `127.0.0.1` | Endereço de escuta |
| `DB_PATH` | `.hemoplus/hemoplus.db` na pasta do usuário | Arquivo do banco SQLite |
| `HEMO_TZ` | `America/Sao_Paulo` | Fuso horário da agenda |
| `COOKIE_SECURE` | desligado | Use `1` quando o acesso for por HTTPS |

As unidades, os horários e a capacidade ficam na tabela `units`. As três unidades iniciais são exemplos.

## 🔒 Segurança

- Senhas da equipe armazenadas com scrypt e salt aleatório, nunca em texto puro.
- Sessões de 8 horas com token aleatório; no banco fica apenas o hash SHA-256 do token.
- Cookie de sessão HttpOnly e SameSite=Strict (Secure em produção, com `COOKIE_SECURE=1`).
- Limite de tentativas de login por IP e rotas administrativas privadas por padrão.
- Auditoria das operações do painel: usuário, ação e registro afetado.
- A redefinição de senha encerra as sessões ativas do usuário.

## Antes de usar com dados reais

- Publique com HTTPS e `COOKIE_SECURE=1`. Atrás de um proxy reverso, o limite de tentativas passa a contar o IP do proxy; configure o limite nele.
- Faça backup do arquivo do banco e restrinja o acesso a ele: contém CPF e dados de saúde, sem criptografia.
- Defina política de privacidade, prazo de retenção e atendimento aos titulares (LGPD).

## 👨‍💻 Autor

**Pedro Rubem** — estudante de TADS no IFPI Floriano

- GitHub: [@prubenssousa-ctrl](https://github.com/prubenssousa-ctrl)
- Instagram: [@pedrubem](https://www.instagram.com/pedrubem)
- LinkedIn: [Pedro Rubem de Sousa Oliveira](https://www.linkedin.com/in/pedro-rubem-dev)

## 📄 Licença

Este projeto está licenciado sob a [Licença MIT](LICENSE).
