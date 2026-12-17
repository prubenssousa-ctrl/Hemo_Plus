# HemoPlus

Sistema para bancos de sangue: site de agendamento para doadores e painel da equipe com agenda, triagem, doadores e estoque de bolsas.

## Como rodar

Requer Node.js 24 ou mais recente. Não há dependências para instalar.

```
npm start
```

- Site: http://127.0.0.1:3000
- Painel: http://127.0.0.1:3000/admin

Na primeira execução, o terminal mostra uma única vez a senha do usuário `admin`.

| Comando | O que faz |
| --- | --- |
| `npm run dev` | Inicia e reinicia a cada alteração no servidor |
| `npm test` | Roda os testes |
| `npm run user -- maria "Maria Silva"` | Cria um usuário do painel ou redefine a senha dele |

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
- Bolsa válida por 35 dias. Estoque crítico abaixo de 5 bolsas do tipo e baixo abaixo de 10.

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

## Antes de usar com dados reais

- Publique com HTTPS e `COOKIE_SECURE=1`. Atrás de um proxy reverso, o limite de tentativas passa a contar o IP do proxy; configure o limite nele.
- Faça backup do arquivo do banco e restrinja o acesso a ele: contém CPF e dados de saúde, sem criptografia.
- Defina política de privacidade, prazo de retenção e atendimento aos titulares (LGPD).
