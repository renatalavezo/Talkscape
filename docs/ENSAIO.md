# Ensaio da migração — projeto `talkscapensaio`

Este roteiro executa a migração inteira num projeto Firebase **separado**: `talkscapensaio`, apelido `ensaio` em `.firebaserc`. A produção (`talkscape-by-renata`) só é tocada no passo 1, e só para **ler** (exportar).

> **Regras do ensaio**
> - Todo comando `firebase` aqui leva **`-P ensaio`**. Se esquecer o `-P`, o comando vai para a **produção** (o projeto padrão de `.firebaserc`). Por isso, leia cada comando antes de apertar Enter.
> - **Proteção contra engano:** um build de ensaio não pode ser publicado na produção, nem o contrário. `scripts/check-deploy-target.mjs` recusa o deploy.
> - Os arquivos de trabalho ficam na pasta **`talkscapensaio-arquivos`**, dentro da sua pasta pessoal e **fora** do projeto. O nome repete o do projeto de propósito, para não existir um segundo nome parecido. Eles contêm dados pessoais e hashes de senha (veja "Cuidados com os dados pessoais", no passo 3).
> - O projeto de ensaio vai receber uma **cópia completa** dos dados das alunas. Deixe só você com acesso a ele e apague-o no fim (passo 14).

Anote o resultado de cada passo. Os passos marcados com 📋 produzem uma saída que você deve me mandar (veja "O que me mandar", no fim).

## Bash ou PowerShell

Os comandos funcionam nos dois shells:
- **Bash:** macOS, Linux, Git Bash ou WSL no Windows.
- **Windows PowerShell 5.1 ou PowerShell 7.**

Quando um comando é **igual nos dois**, ele aparece uma vez só, num bloco sem rótulo. Isso é possível porque os comandos seguem 4 regras:
1. Usam as variáveis `$W` (pasta de trabalho) e `$TEACHER_UID` (UID da professora). Os dois shells expandem `"$W/out/arquivo.json"` do mesmo jeito, e o Windows aceita `/` em caminhos.
2. Todo caminho fica **entre aspas duplas**, porque a pasta pessoal pode ter espaço no nome.
3. Os scripts são chamados com **`node scripts/migration/….mjs`**, e não com `npm run … --`. No PowerShell, o `--` pode ser engolido antes de chegar ao npm, e aí `--file` vira uma opção do próprio npm.
4. Listas com vírgula ficam entre aspas (`--only "hosting,database"`). No PowerShell, uma vírgula fora de aspas cria uma lista e quebra o argumento.

Quando os dois shells precisam de comandos diferentes, eles aparecem lado a lado, rotulados **Bash** e **PowerShell**.

> ⚠️ **Os comandos de PowerShell não foram executados** por mim; só os escrevi seguindo as regras do shell. Se algum der erro, pare e me mande a mensagem.
>
> Se o PowerShell recusar rodar `firebase` por causa da política de execução de scripts, use `firebase.cmd` no lugar de `firebase` (mesmos argumentos).

## 0. Preparar o projeto de ensaio (Console do `talkscapensaio`)
1. **Realtime Database → Criar banco de dados**, em **modo bloqueado**.
   - Esse é o estado seguro: com o banco ainda vazio e bloqueado, nada do que vem depois fica exposto, nem por um minuto.
   - Copie a URL que aparece no alto da aba *Data*.
   - Se for diferente de `https://talkscapensaio-default-rtdb.firebaseio.com`, corrija `databaseURL` em `.env.ensaio`.
2. **Authentication → Começar → Email/senha** ativado (sem "link por email").
   - *Settings*: ative a proteção contra enumeração de email.
   - *Política de senha*: **sem** exigência no login.
3. **Configurações do projeto → Usuários e permissões:** só você.
4. **Hosting → Começar** (basta abrir; não precisa seguir o assistente). O passo 3 publica a página de manutenção nele.
5. No terminal, **entre na pasta do projeto** (todos os comandos rodam de lá). Crie a pasta de trabalho e defina as variáveis da sessão. Elas valem só para esse terminal: se abrir outro, defina de novo.

   **Bash**
   ```bash
   W="$HOME/talkscapensaio-arquivos"
   mkdir -p "$W"
   export FIREBASE_API_KEY=AIzaSyAI_TF67jqOlUoc2W2jiHJecVnPj0qXJBQ
   export DATABASE_URL=https://talkscapensaio-default-rtdb.firebaseio.com
   ```
   **PowerShell**
   ```powershell
   $W = "$HOME/talkscapensaio-arquivos"
   New-Item -ItemType Directory -Force -Path $W | Out-Null
   $env:FIREBASE_API_KEY = "AIzaSyAI_TF67jqOlUoc2W2jiHJecVnPj0qXJBQ"
   $env:DATABASE_URL = "https://talkscapensaio-default-rtdb.firebaseio.com"
   ```
   - São a chave web pública e a URL do banco **do ensaio**. Use a URL que você copiou no item 1.
   - Não use `~` nos caminhos: o PowerShell não expande `~` quando passa o caminho para o `node` ou o `firebase`. Por isso o roteiro usa `$HOME` e `$W`.
   - **No Windows**, confira que `$HOME` **não** está dentro do OneDrive. Rode `echo $W` para ver o caminho. Se aparecer `OneDrive`, escolha uma pasta fora dele, por exemplo `$W = "C:/talkscapensaio-arquivos"`.

## 1. Exportar a produção (somente leitura)
Console do **`talkscape-by-renata`** → *Realtime Database* → ⋮ → **Export JSON**.

O navegador salva o arquivo em *Downloads*. **Mova-o** (não copie) para a pasta de trabalho, com o nome `producao.json`. O caminho completo aparece com `echo "$W/producao.json"`.

Isso não altera nada na produção.

## 2. Alunas de ensaio com senhas conhecidas (na cópia)
```
node scripts/migration/add-rehearsal-learners.mjs "$W/producao.json" "$W/antigo.json"
```
O script adiciona 5 alunas no formato do app antigo, cada uma testando um caso:

| Aluna | Caso |
|---|---|
| `canario.teste` | senha de 5 caracteres |
| `joão.teste` | usuário com acento |
| `legado.teste` | senha antiga em texto puro |
| `ensaio.email` | login por email (`…@example.com`, que não entrega nada a ninguém) |
| `ensaio.curso` | aluna do curso |

As senhas aparecem na tela e ficam em `antigo.logins.json`, na pasta de trabalho.

O arquivo `producao.json` não é mais usado depois deste passo.

## 3. Montar a "produção antiga" no ensaio

O projeto `talkscapensaio` está vazio. Aqui ele recebe a cópia `antigo.json`, que fica **igual à produção no dia da janela**: dados no formato antigo, banco travado e site em manutenção. É desse estado que o bloco B parte.

**A ordem importa:** primeiro trave, depois carregue. Assim os dados copiados nunca ficam acessíveis, nem por um instante.

1. Publique o bloqueio (`database.rules.lockdown.json`, nega tudo a todos) e a página de manutenção no ensaio:
   ```
   firebase deploy --only "hosting,database" --config firebase.maintenance.json -P ensaio
   ```
   Confira no Console do **`talkscapensaio`** → *Realtime Database → Regras* que aparece `".read": false` e `".write": false`.
2. Carregue a cópia:
   ```
   firebase database:set / "$W/antigo.json" -P ensaio
   ```
   - O CLI pergunta se pode sobrescrever: **confira que a pergunta cita `talkscapensaio`** e responda `y`.
   - O CLI grava com o seu login de administrador, que não passa pelas regras. Por isso o bloqueio não impede a carga.
3. Confira que o banco do ensaio ficou igual à cópia:
   ```
   firebase database:get / -o "$W/carregado.json" -P ensaio
   ```
   ```
   node scripts/migration/tools.mjs same "$W/carregado.json" "$W/antigo.json"
   ```
   ```
   node scripts/migration/tools.mjs count "$W/carregado.json"
   ```
   O primeiro precisa responder `IGUAIS`. O segundo mostra quantas alunas foram carregadas (devem ser as da produção mais as 5 de ensaio).

### Cuidados com os dados pessoais copiados
A cópia é **completa**. Ela tem nomes, emails, telefones, pagamentos, notas da professora, hashes de senha, senhas antigas em **texto puro** e o campo `teacherPass` (a senha antiga da professora, também em texto puro).

- **Por que uma cópia completa, e não anonimizada:** o ensaio precisa provar que os hashes **reais** funcionam no login e que os dados reais passam pelo `prepare.mjs` sem bloqueio. Uma versão anonimizada não provaria isso. (Não existe script de anonimização no projeto.)
- **Onde guardar:** só na pasta de trabalho.
  - Nunca dentro do projeto.
  - Nunca numa pasta sincronizada (OneDrive, Dropbox, iCloud, Google Drive).
  - Nunca anexada a email ou mensagem.
  - De preferência, num disco criptografado (BitLocker no Windows, FileVault no macOS).
- **Nunca publique no ensaio** as regras antigas (abertas) nem o app antigo. Só publique o que este roteiro manda.
- **`teacherPass` some na migração:** o `prepare.mjs` descarta esse campo, e o `check-db` confirma que não sobrou nenhuma senha no banco. Mas ele continua em `producao.json`, `antigo.json`, `carregado.json` e `backup.json` até a limpeza (passo 14).
- **Contas no Authentication do ensaio:** elas recebem os emails reais das alunas.
  - Não use *Users → Redefinir senha* nem "Esqueci minha senha" com contas de alunas reais no ensaio: o Firebase do ensaio mandaria um email de verdade para elas.
  - Teste só com as alunas de ensaio (`…@example.com` e usuários).
- **Hosting do ensaio** (passo 12): o app fica público em `talkscapensaio.web.app`, com as regras definitivas, durante o teste. Faça esse passo e a limpeza no mesmo dia.
- **O que me mandar:** só contagens e resultados (veja o fim). Nunca nomes, emails, ids, arquivos `.json` ou senhas.

A partir daqui, siga o bloco **B** de `docs/SECURITY.md` §5. Os comandos abaixo são os mesmos, já com `-P ensaio`. **Marque o horário de início.**

## 4. (B1–B2) Manutenção e backup
O modo manutenção já está ativo desde o passo 3.
```
firebase database:get / -o "$W/backup.json" -P ensaio
```
```
node scripts/migration/tools.mjs count "$W/backup.json"
```
O resultado precisa mostrar as mesmas contagens do passo 3, e `(formato antigo)`.

## 5. (B3) Preparar 📋
```
node scripts/migration/prepare.mjs "$W/backup.json" "$W/out"
```
Leia `out/report.md`, na pasta de trabalho.

**Não me mande o arquivo inteiro**: ele tem nomes e emails das alunas. Mande só:
- a seção **Resumo**, que só tem contagens;
- o título de cada outra seção com o número entre parênteses, por exemplo `Precisa de atenção (2)`;
- para cada item de "Precisa de atenção", **o tipo do problema, sem o nome**.

## 6. (B4) Conta da professora no ensaio
*Authentication → Users → Add user* com o seu email e uma senha forte. **Copie o UID** e guarde-o numa variável:

**Bash**
```bash
TEACHER_UID="cole-o-UID-aqui"
```
**PowerShell**
```powershell
$TEACHER_UID = "cole-o-UID-aqui"
```
(No Bash, não use o nome `UID`: ele já existe e é somente leitura.)

## 7. (B5) Canários 📋
```
firebase auth:import "$W/out/canary.json" --hash-algo=SHA256 --rounds=1 -P ensaio
```
```
node scripts/migration/verify-login.mjs --file "$W/out/canary-logins.json"
```
Os 4 precisam responder OK. **Se algum falhar, pare e me mande a saída.** Depois apague as 4 contas `migration-canary-*` em *Users*.

## 8. (B6) Contas das alunas — com uma interrupção de propósito 📋

Três arquivos entram neste passo. Os nomes vêm do código (`prepare.mjs` e `auth-plan.mjs`):

| Arquivo | Quem gera | O que tem | Vai para `auth:import`? |
|---|---|---|---|
| `out/auth-import.json` | `prepare.mjs` (passo 5) | **todas** as contas das alunas | **Nunca** (exceto no teste proposital do passo 13) |
| `out/auth-before.json` | `firebase auth:export` | as contas que **já** estão no Authentication | não |
| `out/to-import.json` | `auth-plan.mjs` | **só as que faltam**: `auth-import.json` menos as que já existem | **sim, é o único** |

1. Importe só as 3 primeiras contas, simulando uma queda no meio (só existe no ensaio):
   ```
   node scripts/migration/tools.mjs partial "$W/out/auth-import.json" "$W/out/parcial.json" 3
   ```
   ```
   firebase auth:import "$W/out/parcial.json" --hash-algo=SHA256 --rounds=1 -P ensaio
   ```
2. Retome do jeito certo:
   ```
   firebase auth:export "$W/out/auth-before.json" --format=json -P ensaio
   ```
   ```
   node scripts/migration/auth-plan.mjs "$W/out/auth-before.json" "$W/out/auth-import.json" "$W/out/to-import.json"
   ```
   O `auth-plan` precisa dizer que 3 contas já existem e serão puladas. Se mostrar **CONFLITOS**, ele não gera nada: pare e me mande a saída.
   ```
   firebase auth:import "$W/out/to-import.json" --hash-algo=SHA256 --rounds=1 -P ensaio
   ```
3. Confira as alunas de ensaio:
   ```
   node scripts/migration/verify-login.mjs --file "$W/antigo.logins.json"
   ```

## 9. (B7) Dados e papel
```
firebase database:set /talkscape_v1 "$W/out/talkscape_v1.json" -P ensaio
```
```
firebase database:set "/roles/$TEACHER_UID" scripts/migration/teacher-role.json -P ensaio
```
O arquivo `teacher-role.json` contém só `"teacher"`. Ele substitui `--data '"teacher"'`, cujas aspas o PowerShell e o Bash tratam de jeitos diferentes.

## 10. (B8) Verificação 📋
```
firebase database:get / -o "$W/out/after.json" -P ensaio
```
```
firebase auth:export "$W/out/auth-after.json" --format=json -P ensaio
```
```
node scripts/migration/auth-plan.mjs "$W/out/auth-after.json" "$W/out/auth-import.json" "$W/out/to-import.json"
```
```
node scripts/migration/check-db.mjs "$W/out/after.json" "$W/out/talkscape_v1.json" --teacher-uid "$TEACHER_UID" --auth "$W/out/auth-after.json"
```
O resultado esperado é "Importação completa" (o `to-import.json` regravado fica vazio) e "Tudo certo".

## 11. (B9–B10) Regras definitivas e testes antes de reabrir 📋
1. Publique as regras definitivas:
   ```
   firebase deploy --only database -P ensaio
   ```
2. **Sonde as regras publicadas** como aluna (só leitura; as gravações reenviam o valor que já existe).
   - A senha de `legado.teste` está em `antigo.logins.json`.
   - O id de `canario.teste` é o `localId` dela em `out/auth-import.json`, ou aparece no Console (*Data → talkscape_v1 → users*): começa com `st_` e termina com `_ens1`.

   **Bash**
   ```bash
   SENHA='senha-de-legado.teste'
   OTHER_ID='id-de-canario.teste'
   ```
   **PowerShell**
   ```powershell
   $SENHA = 'senha-de-legado.teste'
   $OTHER_ID = 'id-de-canario.teste'
   ```
   ```
   node scripts/migration/probe-rules.mjs legado.teste "$SENHA" "$OTHER_ID"
   ```
   Precisa terminar com "tudo como esperado".
3. Rode o app de ensaio no seu computador:
   ```
   npm run preview:ensaio
   ```
   Abra o endereço indicado e teste:
   - como **professora**: a lista de alunas aparece;
   - como **`canario.teste`**, **`joão.teste`** (digite com o acento) e **`legado.teste`**: todas entram, marcam uma tarefa como feita e desmarcam;
   - como **`ensaio.curso`**: entra no curso e envia uma dúvida; a professora responde.

## 12. (B11) Reabrir no Hosting do ensaio e testar a manutenção no celular
1. Gere e publique o app de ensaio:
   ```
   npm run build:ensaio
   ```
   ```
   firebase deploy --only hosting -P ensaio
   ```
2. No celular, abra `https://talkscapensaio.web.app`, entre com uma aluna de ensaio e **instale o app**.
3. Ative a manutenção:
   ```
   firebase deploy --only "hosting,database" --config firebase.maintenance.json -P ensaio
   ```
   Abra o app instalado. Ele deve mostrar "Estamos em manutenção"; pode ser preciso fechar e abrir uma vez.
4. Volte ao normal:
   ```
   firebase deploy --only database -P ensaio
   ```
   ```
   firebase deploy --only hosting -P ensaio
   ```
   O app deve voltar a abrir.

**Anote o tempo total.** Essa é a duração real da janela de manutenção.

## 13. Testes que só o ensaio responde 📋
1. **Reimportar sobrescreve uma senha trocada?**
   1. Entre no app de ensaio como `ensaio.email` (com o email dela, que está em `antigo.logins.json`), vá em *Perfil* e **troque a senha**.
   2. Reimporte o arquivo **inteiro**, de propósito. É isso que o procedimento proíbe; aqui é só para descobrir o comportamento:
      ```
      firebase auth:import "$W/out/auth-import.json" --hash-algo=SHA256 --rounds=1 -P ensaio
      ```
   3. Me diga **qual senha funciona agora: a nova ou a antiga.**
2. **Recuperação R2** (voltar ao estado de antes da janela):
   ```
   firebase deploy --only "hosting,database" --config firebase.maintenance.json -P ensaio
   ```
   ```
   firebase database:set / "$W/backup.json" -P ensaio
   ```
   Depois confira que o banco voltou ao formato antigo:
   ```
   firebase database:get / -o "$W/restaurado.json" -P ensaio
   ```
   ```
   node scripts/migration/tools.mjs same "$W/restaurado.json" "$W/backup.json"
   ```
   Precisa responder `IGUAIS`.

## 14. Limpeza
Ao excluir um projeto, o Google o mantém por **30 dias** antes de apagar de vez. Por isso, apague os dados **antes** de excluir o projeto.

1. Apague o banco do ensaio (confira que a pergunta cita `talkscapensaio`):
   ```
   firebase database:remove / -P ensaio
   ```
2. *Authentication → Users*: selecione todas as contas e apague.
3. Console do `talkscapensaio` → *Configurações do projeto* → **Excluir projeto**.
4. Apague a pasta de trabalho. Confira antes o caminho com `echo $W`: estes comandos apagam tudo o que está nela.

   **Bash**
   ```bash
   rm -rf "$W"
   ```
   **PowerShell**
   ```powershell
   Remove-Item -Recurse -Force -LiteralPath $W
   ```
5. Esvazie a Lixeira e confira que não sobrou `producao.json` em *Downloads*.

## O que me mandar
As saídas dos passos 📋, **sem nomes, emails, ids ou senhas**:
- o resumo e as contagens do relatório (passo 5);
- os canários;
- `verify-login`;
- `auth-plan`;
- `check-db`;
- a sondagem das regras;
- a resposta do teste de reimportação;
- o tempo total;
- qualquer coisa que pareceu estranha.

Se uma saída tiver nome ou email de alguém, troque por "aluna 1", "aluna 2"…

**Não mande** os arquivos `.json` (eles têm hashes e dados pessoais) nem as senhas.
