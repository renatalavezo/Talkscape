# Ensaio da migração — projeto `talkscapensaio`

Este roteiro executa a migração inteira num projeto Firebase **separado**. A produção (`talkscape-by-renata`) só é tocada no passo 1, e só para **ler** (exportar).

> **Regras do ensaio**
> - Todo comando `firebase` aqui leva **`-P ensaio`** (o apelido de `talkscapensaio` em `.firebaserc`). Se esquecer o `-P`, o comando vai para a **produção**. Por isso, leia cada comando antes de apertar Enter.
> - **Proteção contra engano:** um build de ensaio não pode ser publicado na produção, nem o contrário. `scripts/check-deploy-target.mjs` recusa o deploy.
> - Guarde todos os arquivos em `~/talkscape-ensaio/`, **fora** do projeto. Eles contêm dados pessoais e hashes de senha.
> - O projeto de ensaio vai receber uma **cópia completa** dos dados das alunas. Deixe só você com acesso a ele e apague-o no fim (passo 14).

Anote o resultado de cada passo. Os passos marcados com 📋 produzem uma saída que você deve me mandar.

## 0. Preparar o projeto de ensaio (Console do `talkscapensaio`)
1. **Realtime Database → Criar banco de dados**, em modo bloqueado.
   - Copie a URL que aparece no alto da aba *Data*.
   - Se for diferente de `https://talkscapensaio-default-rtdb.firebaseio.com`, corrija `databaseURL` em `.env.ensaio`.
2. **Authentication → Começar → Email/senha** ativado (sem "link por email").
   - *Settings*: ative a proteção contra enumeração de email.
   - *Política de senha*: **sem** exigência no login.
3. **Configurações do projeto → Usuários e permissões:** só você.
4. No terminal, na pasta do projeto, crie a pasta de trabalho e defina as variáveis da sessão:
   ```bash
   mkdir -p ~/talkscape-ensaio
   ```
   ```bash
   export FIREBASE_API_KEY=AIzaSyAI_TF67jqOlUoc2W2jiHJecVnPj0qXJBQ
   export DATABASE_URL=https://talkscapensaio-default-rtdb.firebaseio.com
   ```
   - São a chave web pública e a URL do banco **do ensaio**. Use a URL que você copiou no item 1.
   - Essas variáveis valem só para esse terminal.

## 1. Exportar a produção (somente leitura)
Console do **`talkscape-by-renata`** → *Realtime Database* → ⋮ → **Export JSON**. Salve como `~/talkscape-ensaio/producao.json`.

Isso não altera nada na produção.

## 2. Alunas de ensaio com senhas conhecidas (na cópia)
```bash
npm run migrate:rehearsal-learners -- ~/talkscape-ensaio/producao.json ~/talkscape-ensaio/antigo.json
```
O script adiciona 5 alunas no formato do app antigo, cada uma testando um caso:

| Aluna | Caso |
|---|---|
| `canario.teste` | senha de 5 caracteres |
| `joão.teste` | usuário com acento |
| `legado.teste` | senha antiga em texto puro |
| `ensaio.email` | login por email |
| `ensaio.curso` | aluna do curso |

As senhas aparecem na tela e ficam em `antigo.logins.json`.

## 3. Montar a "produção antiga" no ensaio
1. Publique o bloqueio e a página de manutenção no ensaio:
   ```bash
   firebase deploy --only hosting,database --config firebase.maintenance.json -P ensaio
   ```
2. Carregue a cópia:
   ```bash
   firebase database:set / ~/talkscape-ensaio/antigo.json -P ensaio
   ```
   Confirme com `y`.

A partir daqui, siga o bloco **B** de `docs/SECURITY.md` §5. Os comandos abaixo são os mesmos, já com `-P ensaio`. **Marque o horário de início.**

## 4. (B1–B2) Manutenção e backup
O modo manutenção já está ativo desde o passo 3.
```bash
firebase database:get / -o ~/talkscape-ensaio/backup.json -P ensaio
```

## 5. (B3) Preparar 📋
```bash
npm run migrate:prepare -- ~/talkscape-ensaio/backup.json ~/talkscape-ensaio/out
```
Mande-me o `~/talkscape-ensaio/out/report.md`. Ele só tem contagens e nomes; não tem hashes.

## 6. (B4) Conta da professora no ensaio
*Authentication → Users → Add user* com o seu email e uma senha forte. **Anote o UID.**

## 7. (B5) Canários 📋
```bash
firebase auth:import ~/talkscape-ensaio/out/canary.json --hash-algo=SHA256 --rounds=1 -P ensaio
```
```bash
npm run migrate:verify-login -- --file ~/talkscape-ensaio/out/canary-logins.json
```
Os 4 precisam responder OK. **Se algum falhar, pare e me mande a saída.** Depois apague as 4 contas `migration-canary-*` em *Users*.

## 8. (B6) Contas das alunas — com uma interrupção de propósito 📋
1. Importe só as 3 primeiras contas, simulando uma queda:
   ```bash
   node -e "const f=require(process.argv[1]);f.users=f.users.slice(0,3);require('fs').writeFileSync(process.argv[2],JSON.stringify(f))" ~/talkscape-ensaio/out/auth-import.json ~/talkscape-ensaio/out/parcial.json
   ```
   ```bash
   firebase auth:import ~/talkscape-ensaio/out/parcial.json --hash-algo=SHA256 --rounds=1 -P ensaio
   ```
2. Retome do jeito certo:
   ```bash
   firebase auth:export ~/talkscape-ensaio/out/auth-before.json --format=json -P ensaio
   ```
   ```bash
   npm run migrate:auth-plan -- ~/talkscape-ensaio/out/auth-before.json ~/talkscape-ensaio/out/auth-import.json
   ```
   ```bash
   firebase auth:import ~/talkscape-ensaio/out/to-import.json --hash-algo=SHA256 --rounds=1 -P ensaio
   ```
3. Confira as alunas de ensaio:
   ```bash
   npm run migrate:verify-login -- --file ~/talkscape-ensaio/antigo.logins.json
   ```

## 9. (B7) Dados e papel
```bash
firebase database:set /talkscape_v1 ~/talkscape-ensaio/out/talkscape_v1.json -P ensaio
```
```bash
firebase database:set /roles/<SEU_UID_DO_ENSAIO> --data '"teacher"' -P ensaio
```

## 10. (B8) Verificação 📋
```bash
firebase database:get / -o ~/talkscape-ensaio/out/after.json -P ensaio
```
```bash
firebase auth:export ~/talkscape-ensaio/out/auth-after.json --format=json -P ensaio
```
```bash
npm run migrate:auth-plan -- ~/talkscape-ensaio/out/auth-after.json ~/talkscape-ensaio/out/auth-import.json
```
```bash
npm run migrate:check-db -- ~/talkscape-ensaio/out/after.json ~/talkscape-ensaio/out/talkscape_v1.json --teacher-uid <SEU_UID_DO_ENSAIO> --auth ~/talkscape-ensaio/out/auth-after.json
```
O resultado esperado é "Importação completa" e "Tudo certo".

## 11. (B9–B10) Regras definitivas e testes antes de reabrir 📋
1. Publique as regras definitivas:
   ```bash
   firebase deploy --only database -P ensaio
   ```
2. **Sonde as regras publicadas** como aluna (só leitura; as gravações reenviam o valor que já existe):
   ```bash
   npm run migrate:probe-rules -- legado.teste '<senha dela>' <id de canario.teste>
   ```
   Os ids das alunas de ensaio aparecem em `out/report.md` ou no Console (*Data → talkscape_v1 → students*). Precisa terminar com "tudo como esperado".
3. Rode o app de ensaio no seu computador:
   ```bash
   npm run preview:ensaio
   ```
   Abra o endereço indicado e teste:
   - como **professora**: a lista de alunas aparece;
   - como **`canario.teste`**, **`joão.teste`** (digite com o acento) e **`legado.teste`**: todas entram e marcam uma tarefa;
   - como **`ensaio.curso`**: entra no curso e envia uma dúvida; a professora responde.

## 12. (B11) Reabrir no Hosting do ensaio e testar a manutenção no celular
1. Gere e publique o app de ensaio:
   ```bash
   npm run build:ensaio
   ```
   ```bash
   firebase deploy --only hosting -P ensaio
   ```
2. No celular, abra `https://talkscapensaio.web.app`, entre com uma aluna de ensaio e **instale o app**.
3. Ative a manutenção:
   ```bash
   firebase deploy --only hosting,database --config firebase.maintenance.json -P ensaio
   ```
   Abra o app instalado. Ele deve mostrar "Estamos em manutenção"; pode ser preciso fechar e abrir uma vez.
4. Volte ao normal:
   ```bash
   firebase deploy --only database -P ensaio
   ```
   ```bash
   firebase deploy --only hosting -P ensaio
   ```
   O app deve voltar a abrir.

**Anote o tempo total.** Essa é a duração real da janela de manutenção.

## 13. Testes que só o ensaio responde 📋
1. **Reimportar sobrescreve uma senha trocada?**
   1. Entre no app de ensaio como `ensaio.email` (com o email dela, que está em `antigo.logins.json`), vá em *Perfil* e **troque a senha**.
   2. Reimporte o arquivo **inteiro**, de propósito (é isso que o procedimento proíbe; aqui é só para descobrir o comportamento):
      ```bash
      firebase auth:import ~/talkscape-ensaio/out/auth-import.json --hash-algo=SHA256 --rounds=1 -P ensaio
      ```
   3. Me diga **qual senha funciona agora: a nova ou a antiga.**
2. **Recuperação R2** (voltar ao estado de antes da janela):
   ```bash
   firebase deploy --only hosting,database --config firebase.maintenance.json -P ensaio
   ```
   ```bash
   firebase database:set / ~/talkscape-ensaio/backup.json -P ensaio
   ```
   Depois confira que o banco voltou ao formato antigo:
   ```bash
   firebase database:get / -o ~/talkscape-ensaio/restaurado.json -P ensaio
   ```
   ```bash
   node -e "const a=require(process.argv[1]),b=require(process.argv[2]);console.log('igual ao backup:',JSON.stringify(a)===JSON.stringify(b))" ~/talkscape-ensaio/restaurado.json ~/talkscape-ensaio/backup.json
   ```

## 14. Limpeza
1. Console do `talkscapensaio` → *Configurações do projeto* → **Excluir projeto**.
2. Apague a pasta local:
   ```bash
   rm -rf ~/talkscape-ensaio
   ```

## O que me mandar
As saídas dos passos 📋:
- o relatório;
- os canários;
- `verify-login`;
- `auth-plan`;
- `check-db`;
- a sondagem das regras;
- a resposta do teste de reimportação;
- o tempo total;
- qualquer coisa que pareceu estranha.

**Não mande** os arquivos `.json` (eles têm hashes e dados pessoais) nem as senhas.
