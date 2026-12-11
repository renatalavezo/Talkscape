# Ensaio da migração — projeto `talkscapensaio`

Este roteiro executa a migração inteira num projeto Firebase **separado**: `talkscapensaio`, apelido `ensaio` em `.firebaserc`.

**O ensaio não usa nenhum dado real nem nenhuma credencial real de aluna.** Ele tem duas partes:
- **Parte local, no seu computador (passo 1):** o backup real da produção é verificado com `prepare.mjs --check-only`. Esse comando só **lê** o backup. Ele não grava nenhum arquivo de migração e mostra só contagens e tipos de problema, sem nomes. O único arquivo que ele pode gravar é o `perfil.json`, que contém **contagens numéricas e um identificador textual fixo de formato (`"formato": "talkscape-perfil-v1"`)**: quantas alunas, quantas senhas de cada formato, tamanhos aproximados. Nenhum texto vindo dos dados.
- **Parte no Firebase de ensaio (passos 2 em diante):** o projeto recebe um export **fictício**, gerado a partir do `perfil.json`. Os nomes são inventados, os emails são `@example.com` (que não entregam nada a ninguém) e as senhas são criadas pelo gerador.
  - Como nenhuma conta real existe no ensaio, ninguém consegue entrar nele com as credenciais antigas, mesmo com o Hosting público.
  - As senhas fictícias são gravadas exatamente como o app antigo gravava, uma de cada formato que ele usava. Assim, o ensaio prova a conversão dos hashes sem precisar das senhas reais.
  - O que só a produção pode provar (as senhas **reais** funcionando no login) continua coberto na própria janela, **antes de reabrir**: pelos canários (passo B5) e pela aluna `canario.teste` (passo B10).

> **Regras do ensaio**
> - Todo comando `firebase` aqui leva **`-P ensaio`**. Se esquecer o `-P`, o comando vai para a **produção** (o projeto padrão de `.firebaserc`). Por isso, leia cada comando antes de apertar Enter.
> - **Proteção contra engano:**
>   - um build de ensaio não pode ser publicado na produção, nem o contrário (`scripts/check-deploy-target.mjs` recusa o deploy);
>   - a sonda de regras com `--ensaio` confere a chave, o banco e o projeto antes de qualquer gravação, e para se não forem do `talkscapensaio`;
>   - os scripts de login não têm projeto padrão: exigem `FIREBASE_API_KEY`.
> - **Nenhum script executa `firebase deploy`, `database:set`, `auth:import` nem qualquer outra operação sozinho.** Todos esses comandos estão escritos aqui, para você executar. Um teste automático (`npm run test:migration`) garante isso.
> - Duas pastas, **fora** do projeto e fora de pastas sincronizadas (OneDrive, Dropbox, iCloud, Google Drive):
>   - `talkscape-backup` (variável `$B`): o backup **real**. Ele nunca vai para a pasta do ensaio nem para o Firebase de ensaio.
>   - `talkscapensaio-arquivos` (variável `$W`): o perfil e os arquivos **fictícios** do ensaio.

Anote o resultado de cada passo. Os passos marcados com 📋 produzem uma saída que você deve me mandar (veja "O que me mandar", no fim).

## Bash ou PowerShell

**Requisito:** Node 22 ou mais recente. Confira com `node --version`. Os testes (`npm run test:migration`) também conferem isso.

Os comandos funcionam nos dois shells:
- **Bash:** macOS, Linux, Git Bash ou WSL no Windows.
- **Windows PowerShell 5.1 ou PowerShell 7.**

Quando um comando é **igual nos dois**, ele aparece uma vez só, num bloco sem rótulo. Isso é possível porque os comandos seguem 4 regras:
1. Usam as variáveis `$B` (pasta do backup real), `$W` (pasta do ensaio) e `$TEACHER_UID` (UID da professora). Os dois shells expandem `"$W/out/arquivo.json"` do mesmo jeito, e o Windows aceita `/` em caminhos.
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
   B="$HOME/talkscape-backup"
   W="$HOME/talkscapensaio-arquivos"
   mkdir -p "$B" "$W"
   export FIREBASE_API_KEY=AIzaSyAI_TF67jqOlUoc2W2jiHJecVnPj0qXJBQ
   export DATABASE_URL=https://talkscapensaio-default-rtdb.firebaseio.com
   ```
   **PowerShell**
   ```powershell
   $B = "$HOME/talkscape-backup"
   $W = "$HOME/talkscapensaio-arquivos"
   New-Item -ItemType Directory -Force -Path $B, $W | Out-Null
   $env:FIREBASE_API_KEY = "AIzaSyAI_TF67jqOlUoc2W2jiHJecVnPj0qXJBQ"
   $env:DATABASE_URL = "https://talkscapensaio-default-rtdb.firebaseio.com"
   ```
   - São a chave web pública e a URL do banco **do ensaio**. Use a URL que você copiou no item 1.
   - Não use `~` nos caminhos: o PowerShell não expande `~` quando passa o caminho para o `node` ou o `firebase`. Por isso o roteiro usa `$HOME` e `$W`.
   - **No Windows**, confira que `$HOME` **não** está dentro do OneDrive. Rode `echo $B` e `echo $W` para ver os caminhos. Se aparecer `OneDrive`, escolha pastas fora dele, por exemplo `$B = "C:/talkscape-backup"`.

## 1. Verificar o backup real, só no seu computador 📋
1. Exporte a produção (somente leitura): Console do **`talkscape-by-renata`** → *Realtime Database* → ⋮ → **Export JSON**. O navegador salva o arquivo em *Downloads*. **Mova-o** (não copie) para a pasta `$B`, com o nome `backup-ensaio.json`; o caminho completo aparece com `echo "$B/backup-ensaio.json"`.

   Isso não altera nada na produção.
2. Verifique o backup e gere o perfil:
   ```
   node scripts/migration/prepare.mjs "$B/backup-ensaio.json" --check-only --perfil "$W/perfil.json"
   ```
   - O backup só é **lido**. Nenhum arquivo de migração é gravado: nem `auth-import.json`, nem `talkscape_v1.json`, nem `report.md`.
   - A saída na tela tem só contagens e tipos de problema, sem nenhum nome, email, usuário, id ou senha. Mande-me essa saída inteira.
   - O perfil é o **único** arquivo gravado. Ele contém contagens numéricas e um identificador textual fixo de formato (`"formato": "talkscape-perfil-v1"`): quantas alunas, quantas senhas de cada formato, quantas chaves e de que tamanho aproximado. Os nomes dos campos são fixos, definidos no código; nenhum texto vem dos dados. Você pode abrir e conferir.
   - O comando **nunca sobrescreve** um arquivo: se `perfil.json` já existir, ele recusa. Escolha outro nome ou apague o antigo.
   - **Formatos de senha:** o comando reconhece exatamente os formatos que o app antigo gravava (hash SHA-256 em hexadecimal, texto puro, senha trocada em `pwd_`, sem senha). Qualquer outro formato aparece como "formato desconhecido" e **bloqueia** a migração.
3. Se a saída disser **BLOQUEADO**, a migração real pararia com esses dados. Para ver **quem** tem cada problema, rode o `prepare` normal **no seu computador**, com saída na pasta do backup, e leia o `report.md` lá:
   ```
   node scripts/migration/prepare.mjs "$B/backup-ensaio.json" "$B/verificacao"
   ```
   Corrija no app atual o que for preciso. Esse relatório tem nomes: não me mande.

O backup real termina aqui. **Ele não vai para a pasta `$W` nem para o Firebase de ensaio.**

## 2. Gerar os dados fictícios
```
node scripts/migration/synthetic-export.mjs "$W/antigo.json" --perfil "$W/perfil.json"
```
O gerador lê **só** o `perfil.json`.
- Ele valida o perfil contra um esquema fixo (nomes de campo predefinidos, números inteiros e o identificador de formato `talkscape-perfil-v1`) e recusa qualquer outro arquivo, inclusive um backup.
- Ele **nunca sobrescreve** arquivos: se `antigo.json`, `antigo.logins.json` ou `antigo.todas.logins.json` já existir, ou se um deles for o próprio perfil, ele recusa e não grava nada.
- Ele grava, todos fictícios:
  - `antigo.json`: o export no formato do app antigo;
  - `antigo.logins.json`: logins e senhas das alunas de ensaio;
  - `antigo.todas.logins.json`: logins e senhas de todas as alunas geradas.

As alunas de ensaio, uma para cada caso:

| Aluna | Perfil | Caso |
|---|---|---|
| `canario.teste` | ativa | senha de 5 caracteres |
| `joão.teste` | ativa | usuário com acento |
| `josé.nfd` | ativa | usuário gravado em Unicode decomposto (digitado normalmente) |
| `legado.teste` | ativa | senha antiga em texto puro, com espaços |
| `ensaio.email` (entra pelo email `ensaio.email.…@example.com`) | ativa | email e usuário; senha trocada (`pwd_`) |
| `ensaio.inativa.…@example.com` | **inativa** | aluna desativada |
| `ensaio.curso.…@example.com` | **curso** | aluna do curso |

Além delas, o gerador cria alunas fictícias até atingir as quantidades do perfil, com os mesmos formatos de senha e tamanhos aproximados de dados. Todas as relações são válidas: cada dado pertence a uma aluna existente, as marcações de tarefa apontam para tarefas existentes, os pagamentos apontam para alunas existentes e as jornadas existem no app.

## 3. Montar a "produção antiga" fictícia no ensaio
O projeto `talkscapensaio` está vazio. Aqui ele recebe o `antigo.json` e fica como a produção estará no dia da janela: dados no formato antigo, banco travado e site em manutenção. A ordem (primeiro travar, depois carregar) é a mesma da produção.

1. Publique o bloqueio (`database.rules.lockdown.json`, nega tudo a todos) e a página de manutenção no ensaio:
   ```
   firebase deploy --only "hosting,database" --config firebase.maintenance.json -P ensaio
   ```
   Confira no Console do **`talkscapensaio`** → *Realtime Database → Regras* que aparece `".read": false` e `".write": false`.
2. Carregue os dados fictícios:
   ```
   firebase database:set / "$W/antigo.json" -P ensaio
   ```
   - O CLI pergunta se pode sobrescrever: **confira que a pergunta cita `talkscapensaio`** e responda `y`.
   - O CLI grava com o seu login de administrador, que não passa pelas regras. Por isso o bloqueio não impede a carga.
3. Confira que o banco do ensaio ficou igual ao arquivo:
   ```
   firebase database:get / -o "$W/carregado.json" -P ensaio
   ```
   ```
   node scripts/migration/tools.mjs same "$W/carregado.json" "$W/antigo.json"
   ```
   ```
   node scripts/migration/tools.mjs count "$W/carregado.json"
   ```
   O primeiro precisa responder `IGUAIS`. O segundo mostra as contagens geradas.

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
Mande-me o `out/report.md`, da pasta de trabalho. Como os dados são fictícios, ele pode ir inteiro.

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
3. Confira as alunas de ensaio e, depois, todas as geradas:
   ```
   node scripts/migration/verify-login.mjs --file "$W/antigo.logins.json"
   ```
   ```
   node scripts/migration/verify-login.mjs --file "$W/antigo.todas.logins.json"
   ```
   Todas precisam responder OK, com "projeto talkscapensaio". As contas sem senha salva não aparecem nesses arquivos: elas ficam listadas no relatório, como na produção.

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
2. **Sonde as regras publicadas** como três alunas: ativa, inativa e do curso. A opção `--ensaio` faz também gravações reais e as desfaz no fim. Antes de qualquer gravação, ela confere que a chave, o banco e o projeto são do `talkscapensaio`; se não forem, para sem acessar nada.

   Os logins, as senhas e os ids vêm de `antigo.logins.json`: você não digita nenhuma senha.
   ```
   node scripts/migration/probe-rules.mjs --logins "$W/antigo.logins.json" --como canario.teste --outra legado.teste --ensaio
   ```
   ```
   node scripts/migration/probe-rules.mjs --logins "$W/antigo.logins.json" --como inativa --outra canario.teste --ensaio
   ```
   ```
   node scripts/migration/probe-rules.mjs --logins "$W/antigo.logins.json" --como curso --outra canario.teste --ensaio
   ```
   Cada um precisa terminar com "tudo como esperado".

   **Como a sonda decide:** só duas respostas contam. "Permitido" é HTTP 200. "Negado" é HTTP 401 com `Permission denied`, que é o que o banco responde quando uma regra recusa. Qualquer outra resposta aparece como **ERRO**, com o tipo (rede, autenticação, configuração, caminho ou dado inválido, limite de requisições, servidor), e a verificação **falha**, mesmo quando o esperado era "negado". Se ela não conseguir ler os próprios dados da aluna, não tenta nenhuma gravação.

   O que a sonda testa:
   - **leitura:** os próprios dados; e, sem permissão, a base, as listas, o perfil, a pasta, as tarefas, as marcações, o nível e as dúvidas de outra aluna, as notas privadas, os pagamentos e os papéis;
   - **aluna inativa:** lê o próprio perfil e os próprios dados, não lê o conteúdo das jornadas e não grava nada;
   - **enunciados:** a aluna não consegue regravar, alterar, acrescentar nem apagar `hw_`;
   - **marcações:** `hwd_` aceita verdadeiro/falso e recusa texto, número, objeto e um valor que não seja mapa;
   - **exclusão e alteração:** a aluna não apaga o próprio perfil nem o feedback; não muda o nível, a ativação nem o papel; não grava na pasta de outra aluna nem no conteúdo.

   O teste `npm run test:probe` comprova que a sonda **detecta** falhas: com as regras quebradas de propósito em 8 pontos diferentes (9 casos), ela acusa FALHOU em cada um.
3. Rode o app de ensaio no seu computador:
   ```
   npm run preview:ensaio
   ```
   Abra o endereço indicado e teste:
   - como **professora**: a lista de alunas aparece;
   - como **`canario.teste`**, **`joão.teste`** (digite com o acento), **`josé.nfd`** e **`legado.teste`**: todas entram, marcam uma tarefa como feita e desmarcam;
   - como a **aluna inativa**: não entra;
   - como a **aluna do curso**: entra no curso e envia uma dúvida; a professora responde.

   As senhas estão em `antigo.logins.json`.

## 12. (B11) Reabrir no Hosting do ensaio, testar o app instalado e a manutenção no celular 📋
1. Gere e publique o app de ensaio:
   ```
   npm run build:ensaio
   ```
   ```
   firebase deploy --only hosting -P ensaio
   ```
2. No celular, abra `https://talkscapensaio.web.app`, entre com uma aluna de ensaio e **instale o app**. O site fica público durante o teste, mas só existem contas fictícias, cujas senhas estão no seu arquivo.
   - **Android (Chrome):** use o convite "Instalar" do app ou o menu ⋮ → *Instalar app*.
   - **iPhone (Safari):** *Compartilhar* → *Adicionar à Tela de Início*.
3. **Teste o app instalado.** É o mesmo app que a produção vai receber, então o que der errado aqui daria errado lá. Anote, para o Android e para o iPhone:
   1. O ícone na tela inicial é o do TalkScape e o nome aparece como "TalkScape".
   2. Ao abrir pelo ícone, ele ocupa a tela toda, sem a barra de endereço do navegador, com a tela de abertura e a barra de status nas cores do TalkScape.
   3. Feche o app, ative o **modo avião** e abra de novo pelo ícone:
      - a página inicial abre, inclusive a foto da Renata (role até "Sobre a professora");
      - ao tentar entrar, aparece o aviso de que não há conexão, e não um erro em branco.
   4. Desative o modo avião. O app volta a carregar os dados da aluna sem precisar reinstalar.
   5. No computador, no Chrome, abra `https://talkscapensaio.web.app` → F12 → aba *Application* → *Manifest*: não deve haver erros nem avisos em vermelho, inclusive na parte de instalação (*Installability*).
4. Ative a manutenção:
   ```
   firebase deploy --only "hosting,database" --config firebase.maintenance.json -P ensaio
   ```
   Abra o app instalado. Ele deve mostrar "Estamos em manutenção"; pode ser preciso fechar e abrir uma vez.
5. Volte ao normal:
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
2. **Recuperação R2** (restaurar o **banco** ao formato antigo; veja o que ela não desfaz em `docs/SECURITY.md` §6):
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
O ensaio só teve dados fictícios, mas é bom não deixar nada para trás.

1. Apague o banco do ensaio (confira que a pergunta cita `talkscapensaio`):
   ```
   firebase database:remove / -P ensaio
   ```
2. *Authentication → Users*: selecione todas as contas e apague.
3. Console do `talkscapensaio` → *Configurações do projeto* → **Excluir projeto** (o Google o mantém por 30 dias antes de apagar de vez).
4. Apague a pasta do ensaio. Confira antes o caminho com `echo $W`: estes comandos apagam tudo o que está nela.

   **Bash**
   ```bash
   rm -rf "$W"
   ```
   **PowerShell**
   ```powershell
   Remove-Item -Recurse -Force -LiteralPath $W
   ```
5. O backup real em `$B` (`backup-ensaio.json` e, se você criou, `verificacao/`) tem dados pessoais e hashes. Apague-o quando não precisar mais dele, ou guarde-o criptografado. Confira também que não sobrou nada em *Downloads*.

## O que me mandar
As saídas dos passos 📋:
- a saída do `--check-only` (passo 1). Ela não tem nomes; se você quiser, mande também o `perfil.json`, que só tem contagens numéricas e o identificador de formato;
- o relatório fictício (passo 5);
- os canários;
- `verify-login`;
- `auth-plan`;
- `check-db`;
- as três sondagens das regras;
- o resultado dos testes do app instalado (passo 12.3), para Android e iPhone: o que funcionou e o que não funcionou, com uma captura de tela se algo parecer errado;
- a resposta do teste de reimportação;
- o tempo total;
- qualquer coisa que pareceu estranha.

**Nunca mande** o backup real, nada da pasta `$B` nem o `report.md` do passo 1.3 (esses têm dados pessoais).
