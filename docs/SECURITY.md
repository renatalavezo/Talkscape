# Segurança do TalkScape — autenticação, permissões e migração

## 1. O que existia antes (e por que não era seguro)

| Ponto | Antes |
|---|---|
| Senha da professora | Comparada **no navegador** com `db.teacherPass` (texto puro, legível por qualquer pessoa) ou com `VITE_TEACHER_PASS`, que o Vite **copia em texto puro para o JavaScript público** (padrão: `teacher123`). |
| Regras do banco | `.read: true, .write: true`: qualquer pessoa na internet podia ler e apagar tudo, incluindo hashes de senha, telefones e pagamentos. |
| Login das alunas | Feito no navegador, comparando com hashes SHA-256 baixados junto com o banco inteiro. |

Nada disso era validado pelo Firebase. **`VITE_TEACHER_PASS` não deve ser usada**: ela foi removida do código.

## 2. Como funciona agora

- **Firebase Authentication (email + senha)** para todo mundo. As senhas ficam só no Firebase Auth; não há mais nenhuma senha no banco nem no código.
- **Papéis no servidor:** `/roles/{uid}` = `"teacher"` ou `"admin"`.
  - **Somente identidades administrativas confiáveis do projeto podem alterar os papéis:** quem é Proprietário ou Editor no Google Cloud/Firebase, pelo Console, pelo Firebase CLI ou por uma conta de serviço (Admin SDK). Essas identidades não passam pelas regras do banco; por isso o acesso ao projeto fica restrito (§5, A2) e não existe nenhuma chave de conta de serviço do TalkScape (não crie uma).
  - **Aplicativos clientes não podem:** as regras negam qualquer gravação em `/roles` vinda do app ou da API pública, inclusive da professora logada. Nenhuma aluna nem a professora consegue se promover pelo app. Coberto pelo teste `roles cannot be written by any client` e pela sonda de regras.
- **Realtime Database Security Rules** (`database.rules.json`), aplicadas pelos servidores do Google:

| Quem | Pode |
|---|---|
| Visitante (sem login) | Nada. A landing page não lê o banco. |
| Cadastrada (registrou-se) | Criar **uma vez** o próprio perfil, sempre **inativo** e só com campos básicos. Ler o próprio perfil. Nenhum conteúdo, nenhuma gravação de progresso. |
| Aluna ativa (particular ou curso) | Ler o próprio perfil, os próprios dados (`users/{uid}`) e o conteúdo editado pela professora (`content/`). Gravar **apenas** o próprio progresso, hábitos, avatar, respostas, dúvidas e a marcação de tarefa feita. Não pode mudar nível, jornada, feedback, o enunciado das tarefas nem a própria ativação. |
| Professora / admin | Ler e gravar todos os dados da plataforma (`talkscape_v1`). Não pode gravar papéis. |

- **Dados organizados por dona:**
  - `users/{id}`: o que a aluna vê.
  - `private/{id}`: diário, rascunhos de boas-vindas e notas, só a professora.
  - `content/`: atividades e semanas editadas.
  - Pagamentos e cadastros pendentes: só a professora.
- **Gravações por chave** (`update()` em caminhos específicos): nenhuma ação sobrescreve mais o banco inteiro.
- **Storage:** o app não usa Storage. `storage.rules` nega tudo.
- **Firestore:** o TalkScape não usa Firestore. Regras do Firestore não protegeriam os dados, que estão no Realtime Database. As regras equivalentes estão em `database.rules.json`.

### Limites conhecidos (por honestidade)
- **O currículo-base das jornadas está no JavaScript do app** (`src/constants/journeys.js`, `defaultActivities.js`). Quem inspecionar o código consegue ler esse texto. O que está protegido são os dados das alunas e o conteúdo **editado** pela professora.
- **A professora não consegue redefinir a senha de uma aluna** (isso exige um servidor: Cloud Function, plano Blaze). Hoje:
  - Alunas com email usam **"Esqueci minha senha"**.
  - Alunas só com usuário precisam que a professora apague o perfil (e a conta em *Authentication*) e crie de novo.
- **Apagar uma aluna no painel** remove o perfil e o acesso, mas a conta continua em *Authentication → Users*. Apague lá também.
- **Quem tem email e usuário passa a entrar com o email** (o relatório da migração lista quem é).
- **Cadastro público revela se um email já existe** ("Este email já está cadastrado"). É assim em qualquer cadastro do Firebase. Não revela nenhum outro dado.
- **Tarefas de casa: o enunciado é da professora; a marcação é da aluna.** Ficam em chaves separadas:
  - `hw_<id>` guarda os enunciados (texto, categoria, prazo, link). A aluna **lê, mas não grava**.
  - `hwd_<id>` guarda só o que a aluna marcou como feito: `{ idDaTarefa: true/false }`. As regras aceitam ali **apenas** um mapa de valores verdadeiro/falso.

  Antes, enunciado e marcação ficavam juntos em `hw_<id>`, e a aluna precisava gravar a lista inteira para marcar uma tarefa. Com isso, ela também conseguia alterar o texto que a professora passou. A separação muda o modelo de dados, e foi feita porque era a única forma de garantir que a aluna não altere o enunciado. A migração (`prepare.mjs`) move as marcações antigas (`done: true`) para `hwd_` e tira o campo `done` dos enunciados. Coberto pelo teste `homework: the learner ticks…` e pelo teste de ponta a ponta.
- **Dúvidas do curso (`cq_<id>`) ainda têm o mesmo tipo de problema:** a aluna grava a lista inteira de dúvidas dela, e as respostas da professora ficam dentro dessa lista. Uma aluna com conhecimento técnico consegue alterar ou apagar as respostas que recebeu (só as dela; nunca as de outra aluna). Isso não expõe dados de ninguém, mas, se for importante, a correção é a mesma das tarefas: separar as respostas numa chave que só a professora grava. **Ainda não foi feito.**
- Não há limite de tamanho nos dados de progresso da aluna.
- **Decisão da Renata (dez/2026): uma aluna desativada continua podendo ler os próprios dados** (histórico, feedbacks, tarefas). Ela não acessa o conteúdo das jornadas nem grava nada. Coberto pelo teste `inactive learners…`.
- **Decisão da Renata (dez/2026): o cadastro público continua sem confirmação de email.** Alguém pode se cadastrar com o email de outra pessoa, mas o perfil fica inativo até a professora confirmar a identidade e ativar manualmente.
- **Os campos do cadastro público** (nome, telefone…) têm tipo e tamanho validados pelas regras, para que um cadastro malicioso não quebre o painel. O app também tolera perfis malformados.
- **Idioma:** agora é preferência de cada aparelho.

## 3. Login por usuário (alunas sem email)

O Firebase Authentication (Email/Senha) só aceita um email como identificador. Para as alunas que só têm usuário, o app usa um **email sintético**, derivado do usuário por uma regra fixa (`src/auth/loginId.js`):

```
bia            →  bia@alunos.talkscape-by-renata.firebaseapp.com
Maria.Souza    →  maria.souza@alunos.talkscape-by-renata.firebaseapp.com
joão           →  jo~0000e3o@alunos.talkscape-by-renata.firebaseapp.com   (fora de a-z0-9._- vira ~ + 6 dígitos hexadecimais)
.bia           →  ~00002ebia@alunos.talkscape-by-renata.firebaseapp.com   (ponto no início, no fim ou repetido também é codificado)
```

- **A regra:**
  - tira os espaços das pontas e passa para minúsculas, como o app antigo fazia;
  - normaliza o Unicode (NFC), então "joão" digitado em qualquer aparelho é o mesmo usuário;
  - converte esse **usuário canônico** (o resultado dos dois passos acima) em email com códigos de **tamanho fixo**.
- **O que é garantido, e em relação a quê:**
  - Dois usuários com **forma canônica diferente** nunca geram o mesmo email. A codificação é reversível **a partir da forma canônica**: do email dá para recuperar o usuário canônico, não a grafia original.
  - Grafias que só diferem em maiúsculas, espaços nas pontas ou forma Unicode (por exemplo, `João`, ` joão ` e `joa\u0303o`) **são o mesmo usuário de propósito**, porque o app antigo já as tratava como iguais. Duas alunas cadastradas assim colidem; o `prepare.mjs` detecta isso e **para** ("mesmo usuário em duas alunas", §4).
  - A garantia vem da construção: cada caractere vira ele mesmo (`a-z`, `0-9`, `_`, `-`, `.` em posição válida) ou `~` + exatamente 6 dígitos hexadecimais. O `~` também é codificado, então não há duas leituras possíveis. Um teste com 20 mil usuários canônicos aleatórios é uma **evidência adicional**, não a prova.
- **Usuários inválidos:** não podem conter `@` nem ser longos demais. O painel da professora recusa esses usuários, e a migração bloqueia se encontrar algum.
- **Como o login funciona:** a aluna digita o usuário no campo "Email ou usuário". Se o texto não tem `@`, o próprio navegador calcula o email sintético e chama o login normal do Firebase. Igual ao app antigo, maiúsculas e espaços nas pontas não importam.
- **Não existe tabela de busca nem servidor.** O app nunca consulta "qual é o email deste usuário". Por isso:
  - nenhum email real é exposto;
  - não há lista de usuários para baixar.

  É também por isso que quem tem email **e** usuário passa a entrar pelo email: oferecer o usuário exigiria uma busca de usuário → email, e essa busca revelaria o email real.
- **O domínio `alunos.talkscape-by-renata.firebaseapp.com` não recebe emails.** Ninguém consegue receber nada lá, então "Esqueci minha senha" não se aplica a essas contas, e o app avisa isso.
- **Proteção contra "reservar" um usuário:** qualquer pessoa consegue criar uma conta no Firebase com um endereço `@alunos…`. Mas:
  - as regras **recusam** um cadastro público com esse domínio, então essa conta não ganha perfil, conteúdo nem acesso;
  - o app recusa esse email no formulário antes de criar qualquer coisa.

  O teste `nobody can self-register with a username address` comprova isso. Na migração, `auth-plan.mjs` **bloqueia** a importação se um desses endereços já pertencer a outra conta.
- **Configuração recomendada:** *Authentication → Settings → User actions → Email enumeration protection* **ativada**. Assim, o login e o "Esqueci minha senha" não revelam se um email existe.

## 4. Migração das senhas

### De onde vêm
Hoje, cada aluna tem em `talkscape_v1/students[]` ou `courseStudents[]` um campo `password` que guarda:
- 64 caracteres hexadecimais minúsculos: SHA-256 (UTF-8) da senha sem espaços nas pontas; **ou**
- texto puro, nos cadastros antigos.

Se a aluna trocou a senha, `pwd_<id>` guarda o novo hash e vale no lugar do campo `password`. O script segue exatamente as regras de `checkPassword` do app antigo (commit `258ac60`).

### Conversão (`scripts/migration/prepare.mjs`)
```js
function legacyToFirebaseHash(stored) {
  if (/^[0-9a-f]{64}$/.test(stored))   // hash do app antigo: os mesmos 32 bytes, só re-codificados
    return Buffer.from(stored, 'hex').toString('base64')
  return sha256(stored.trim()).base64  // texto puro: o hash é calculado aqui, como o login antigo comparava
}
```
- **O `uid` de cada conta é o id atual da aluna.** Todo o progresso continua ligado a ela.
- **Importação:** `firebase auth:import … --hash-algo=SHA256 --rounds=1`. No login, o Firebase calcula SHA-256 do que a aluna digitou e compara com esses bytes. O app novo também tira os espaços das pontas antes de enviar, como o antigo. O app antigo também calculava o hash da senha já sem espaços ao gravar.
- **`--rounds=1` é o valor correto para estes hashes**, porque o app antigo aplicava SHA-256 **uma única vez**. O CLI aceita outros valores para SHA256 (de 1 a 8192; recusa `0`), mas eles significam "aplicar SHA-256 N vezes" e não bateriam com nenhuma senha migrada. Não existe "plano B" com outro valor: se o canário falhar, a migração para.
- **O que os testes offline provam:** a conversão preserva os 32 bytes (testado com 10 mil hashes aleatórios). O hash calculado pelo app antigo (WebCrypto, como no navegador) é igual ao que o Firebase deveria calcular, para senhas com espaços, acentos, Unicode decomposto, emoji, aspas e tabulação. Os arquivos passam pela validação do próprio `firebase-tools`.
- **O que só o canário num projeto real prova:** que o Firebase de fato faz SHA-256 × 1 sem sal; que aceita no login uma senha com menos de 6 caracteres; e que aceita os endereços com `~`.
- **Ninguém precisa criar senha nova.** No primeiro login, o Firebase passa a guardar a senha no formato seguro dele.

### Teste-canário
`prepare.mjs` gera 4 contas descartáveis (`migration-canary-1…4@alunos…`) que passam pela **mesma função** das contas reais:

| Canário | Caso do app antigo |
|---|---|
| 1 | hash SHA-256 como o app antigo gravava |
| 2 | senha em texto puro com espaços em volta |
| 3 | senha curta (5 caracteres): o app antigo aceitava, o Firebase só exige 6 ao **criar** |
| 4 | acentos, `ç` e espaço no meio |

1. Importe só o `canary.json`.
2. Rode `node scripts/migration/verify-login.mjs --file migration-output/canary-logins.json`. O script faz um login de verdade em cada conta.
3. **Sucesso = os 4 respondem OK.** Uma falha que seja: **não importe as contas reais** (veja §6, R1).

Se só o canário 3 falhar, as senhas curtas não entram. Nesse caso:
- as alunas com email usam "Esqueci minha senha";
- as outras são recriadas pela professora.

Os testes offline (`npm run test:migration`) também comprovam, para cada caso e para as contas do arquivo de teste, que SHA-256 da senha digitada é igual ao hash importado. É exatamente a conta que o Firebase faz.

### Senhas inválidas e contas duplicadas
- **Sem senha salva:** listada em "Precisa de atenção". Com email, usa "Esqueci minha senha". Sem email, a professora recria.
- **Sem email nem usuário:** listado em "Precisa de atenção". Ela também não conseguia entrar no app antigo.
- **Usuário com `@` ou longo demais, email inválido, id repetido ou inválido:** `prepare.mjs` **para e não gera nenhum arquivo de importação**. Corrija os dados e exporte de novo.
- **Mesmo email ou usuário em duas alunas:** `prepare.mjs` **para e não gera nenhum arquivo de importação**.
- **Email que já pertence a outra conta no Authentication** (a professora, um canário, alguém que "reservou" o endereço): `auth-plan.mjs` **para e não gera nada**. Isso é necessário porque a importação em massa do Firebase não confere duplicidade de email de forma confiável.

## 5. Passo a passo da virada para produção

> Ferramentas: Node 22 ou mais recente (veja "Requirements" no README) e Firebase CLI (`npm i -g firebase-tools`, depois `firebase login`). Todos os comandos rodam na pasta do projeto e usam `-P talkscape-by-renata` (`-P` é a abreviação de `--project`).
>
> **Bash e PowerShell:** os blocos sem rótulo funcionam iguais nos dois shells, pelas mesmas regras de `docs/ENSAIO.md` ("Bash ou PowerShell"): variáveis `$B` (pasta do backup) e `$TEACHER_UID`, caminhos entre aspas, `node scripts/migration/….mjs` em vez de `npm run … --`, e `--only "hosting,database"` entre aspas. Os comandos de PowerShell **não foram executados**; foram escritos seguindo as regras do shell e precisam ser confirmados no ensaio.
>
> **Variáveis dos scripts de login** (`verify-login` e `probe-rules` não têm projeto padrão). Use a chave web pública e a URL do banco **da produção**, que estão em `src/firebase.js`:
>
>   **Bash**
>   ```bash
>   export FIREBASE_API_KEY=AIzaSyB95bx2d_rf6IRxGP3XM3byz-tTGDJ3xWE
>   export DATABASE_URL=https://talkscape-by-renata-default-rtdb.firebaseio.com
>   ```
>   **PowerShell**
>   ```powershell
>   $env:FIREBASE_API_KEY = "AIzaSyB95bx2d_rf6IRxGP3XM3byz-tTGDJ3xWE"
>   $env:DATABASE_URL = "https://talkscape-by-renata-default-rtdb.firebaseio.com"
>   ```
>
> **Arquivos sensíveis** (backup, exports, `migration-output/`): contêm hashes e dados pessoais.
> - O `.gitignore` já os ignora.
> - `prepare.mjs` se recusa a gravar dentro de `dist/`, `public/`, `src/` ou em pasta não ignorada.
> - Mesmo assim, guarde o backup **fora** do projeto e fora de pastas sincronizadas (OneDrive, Dropbox), num disco criptografado. Defina a pasta uma vez por terminal:
>
>   **Bash**
>   ```bash
>   B="$HOME/talkscape-backup"; mkdir -p "$B"
>   ```
>   **PowerShell**
>   ```powershell
>   $B = "$HOME/talkscape-backup"; New-Item -ItemType Directory -Force -Path $B | Out-Null
>   ```

### A. Antes (não afeta ninguém)
1. **Ensaio obrigatório num projeto separado:** o projeto **`talkscapensaio`** (apelido `ensaio` em `.firebaserc`). O roteiro passo a passo, com comandos para Bash e PowerShell, está em `docs/ENSAIO.md`.
   1. O projeto já existe e é gratuito. Crie nele o Realtime Database **em modo bloqueado** e ative o Email/Senha.
   2. **Nenhum dado real e nenhuma conta real vão para o ensaio** (ENSAIO, passos 1–3):
      - **No seu computador:** o backup real é verificado com `prepare.mjs --check-only`. O comando só lê o backup, não grava arquivos de migração e mostra só contagens e tipos de problema. Ele também detecta qualquer formato de senha que o app antigo não gravava. O único arquivo gravado é o `perfil.json`, com contagens numéricas e um identificador textual fixo de formato (`"formato": "talkscape-perfil-v1"`); ele nunca sobrescreve um arquivo existente.
      - **No ensaio:** `synthetic-export.mjs` gera, a partir do perfil, um export **fictício** no formato antigo. Ele tem as mesmas quantidades, todos os formatos de senha do app antigo, tamanhos aproximados e relações válidas entre os registros. O gerador lê só o perfil e recusa qualquer outro arquivo.
      - O ensaio é montado como a produção estará no dia: primeiro o bloqueio e a página de manutenção, depois a carga do export fictício.

      Por que não uma cópia real: com contas reais no Authentication do ensaio e o Hosting público, as alunas poderiam entrar no ensaio com as credenciais antigas e ver a cópia dos próprios dados. Com dados fictícios, isso não existe.

      O que só as senhas **reais** provam fica para a própria janela, **antes de reabrir**: os canários (B5) e a aluna `canario.teste` (B10).
   3. Rode **todo** o bloco B lá, cronometrando:
      - use `-P ensaio`;
      - o app de ensaio é gerado com `npm run build:ensaio`, que usa a configuração pública de `.env.ensaio`;
      - os scripts de login usam a variável `FIREBASE_API_KEY` com a chave web do ensaio.
   4. Ensaie também a recuperação (§6).
   5. **O ensaio só passa se provar o que os testes locais não conseguem:**
      - os 4 canários entram (SHA-256 × 1 sem sal, senha curta, acentos);
      - um usuário com acento (por exemplo `joão.teste`) é importado e entra digitando o usuário;
      - `firebase database:get`/`database:set`, `auth:export` e `auth:import` funcionam com os arquivos gerados;
      - importar de novo **o mesmo** arquivo, de propósito, **não** muda a senha de uma conta já existente (troque a senha de uma aluna de ensaio antes). Se mudar, fica provado por que o §7 proíbe reimportar;
      - as regras publicadas se comportam como nos testes. A sonda `probe-rules.mjs --ensaio` roda como aluna ativa, inativa e do curso, e testa leitura, gravação, exclusão e validação de tipos (ENSAIO, passo 11). O cadastro público fica inativo;
      - o modo manutenção, publicado de verdade no Hosting, aparece num celular com o app instalado.
   6. No fim, apague os dados e as contas do ensaio e depois o projeto (ENSAIO, passo 14).
2. **Acesso ao projeto:** em *Configurações do projeto → Usuários e permissões*, deixe só você. Quem tem papel de Proprietário ou Editor consegue gravar `/roles` pelo Console. Ative a verificação em duas etapas na sua conta Google.
3. **Uma aluna-canário real (recomendado):** no app atual, crie pelo painel a aluna `canario.teste` com uma senha que você saiba. Ela será migrada como uma aluna de verdade, e é a única conta usada para testar o login e as regras na produção (B10). Apague-a depois.

### B. Janela de manutenção (cerca de 40 minutos; o app fica indisponível)
1. **Modo manutenção (trava tudo):**
   ```
   firebase deploy --only "hosting,database" --config firebase.maintenance.json -P talkscape-by-renata
   ```
   - O site passa a mostrar "Estamos em manutenção", inclusive em celulares com o app instalado (`maintenance/sw.js` remove a cópia antiga).
   - O banco **nega tudo a todos** (`database.rules.lockdown.json`). Só você, pelo Console ou pelo CLI, alcança os dados.
2. **Backup:**
   ```
   firebase database:get / -o "$B/backup-AAAA-MM-DD.json" -P talkscape-by-renata
   ```
   Faça também *Realtime Database → ⋮ → Export JSON* como segunda cópia. Confira que o arquivo abre e tem as alunas:
   ```
   node scripts/migration/tools.mjs count "$B/backup-AAAA-MM-DD.json"
   ```
3. Prepare os arquivos:
   ```
   node scripts/migration/prepare.mjs "$B/backup-AAAA-MM-DD.json" migration-output
   ```
   Leia `migration-output/report.md`. **Se houver bloqueio ou algo em "Precisa de atenção" que impeça alguém de entrar, pare aqui** (§6, R1).
4. **Authentication:**
   1. *Sign-in method* → **Email/Password** ativado (sem "link por email").
   2. *Settings* → Email enumeration protection ativada; política de senha **sem** exigência no login.
   3. *Templates* → idioma Português (Brasil).
   4. *Users* → *Add user* com o **seu** email (que nenhuma aluna use). **Copie o UID** para uma variável: no Bash, `TEACHER_UID="cole-o-UID-aqui"`; no PowerShell, `$TEACHER_UID = "cole-o-UID-aqui"`. (No Bash, não use o nome `UID`: ele já existe e é somente leitura.)
5. **Canários:**
   ```
   firebase auth:import migration-output/canary.json --hash-algo=SHA256 --rounds=1 -P talkscape-by-renata
   ```
   ```
   node scripts/migration/verify-login.mjs --file migration-output/canary-logins.json
   ```
   Os 4 precisam responder OK. Depois apague as 4 contas `migration-canary-*` em *Users*.
6. **Contas das alunas** (este passo pode ser repetido; veja §7). Os nomes dos arquivos vêm do código, e cada um tem um papel:
   - `auth-import.json`: gerado pelo `prepare.mjs` no passo B3, com **todas** as contas. **Nunca** é passado ao `auth:import`.
   - `auth-before.json`: gerado pelo `firebase auth:export`; o que **já** está no Authentication.
   - `to-import.json`: gerado pelo `auth-plan.mjs` (3º argumento); **só as contas que faltam**. É o **único** arquivo importado.
   ```
   firebase auth:export migration-output/auth-before.json --format=json -P talkscape-by-renata
   ```
   ```
   node scripts/migration/auth-plan.mjs migration-output/auth-before.json migration-output/auth-import.json migration-output/to-import.json
   ```
   ```
   firebase auth:import migration-output/to-import.json --hash-algo=SHA256 --rounds=1 -P talkscape-by-renata
   ```
   Se `auth-plan` mostrar **CONFLITOS**, ele não gera nada: resolva o que ele indicar e repita.
7. **Dados** (gravação única e atômica do nó; repetir não duplica nada):
   ```
   firebase database:set /talkscape_v1 migration-output/talkscape_v1.json -P talkscape-by-renata
   ```
   ```
   firebase database:set "/roles/$TEACHER_UID" scripts/migration/teacher-role.json -P talkscape-by-renata
   ```
   `teacher-role.json` contém só `"teacher"`. Ele substitui `--data '"teacher"'`, cujas aspas o Bash e o PowerShell tratam de jeitos diferentes.
8. **Verificação** (só leitura):
   ```
   firebase database:get / -o migration-output/after.json -P talkscape-by-renata
   ```
   ```
   firebase auth:export migration-output/auth-after.json --format=json -P talkscape-by-renata
   ```
   ```
   node scripts/migration/auth-plan.mjs migration-output/auth-after.json migration-output/auth-import.json migration-output/to-import.json
   ```
   ```
   node scripts/migration/check-db.mjs migration-output/after.json migration-output/talkscape_v1.json --teacher-uid "$TEACHER_UID" --auth migration-output/auth-after.json
   ```
   O resultado precisa ser "Importação completa" (o `to-import.json` regravado fica vazio) e "Tudo certo". Isso confirma:
   - `/roles` tem **só** o seu UID;
   - não sobrou nenhuma senha no banco;
   - os dados batem com o arquivo preparado;
   - toda aluna tem conta;
   - não sobrou nenhum canário.
9. **Regras definitivas:** `firebase deploy --only database -P talkscape-by-renata`. O site continua em manutenção.
10. **Teste antes de reabrir:**
    1. Sonde as regras publicadas como `canario.teste`, no **modo seguro** (sem `--ensaio`). Nesse modo, a sonda só lê e regrava o valor que já existe: mesmo uma regra errada não muda nenhum dado. Guarde a senha dela e o id de outra aluna (qualquer `localId` de `migration-output/auth-import.json`) em variáveis:

       **Bash**
       ```bash
       SENHA='senha-de-canario.teste'
       OTHER_ID='id-de-outra-aluna'
       ```
       **PowerShell**
       ```powershell
       $SENHA = 'senha-de-canario.teste'
       $OTHER_ID = 'id-de-outra-aluna'
       ```
       ```
       node scripts/migration/probe-rules.mjs canario.teste "$SENHA" "$OTHER_ID"
       ```
       Precisa terminar com "tudo como esperado" e mostrar "Projeto: talkscape-by-renata".
    2. Rode o app novo **no seu computador** contra a produção (`npm run build && npm run preview`). Entre como professora e como `canario.teste`, marque uma tarefa e desmarque.

    Se algo falhar, vá para §6, R2.
11. **Reabrir:** `firebase deploy --only hosting -P talkscape-by-renata`.
12. **Limpeza:**
    - apague a aluna `canario.teste` (perfil e conta) e a pasta `migration-output/` (Bash: `rm -rf migration-output`; PowerShell: `Remove-Item -Recurse -Force migration-output`);
    - guarde só o backup do passo 2, criptografado.

### C. Depois
- *Authentication → Settings → Authorized domains*: inclua o domínio próprio, se houver.
- Google Cloud Console → *APIs & Services → Credentials*: restrinja a chave web aos domínios do TalkScape.
- Avise as alunas listadas em "Alunas que passam a entrar com o email".
- Faça um backup periódico (`firebase database:get /`), já que os backups automáticos do Realtime Database exigem o plano Blaze.

## 6. Recuperação (sem nunca reabrir o banco)

**Princípio:** as regras antigas (abertas) e o app antigo **nunca** voltam. O app antigo só funciona com o banco aberto, então ele não é uma opção de recuperação, nem pelo *Rollback* do Hosting para versões anteriores à migração.

O estado seguro de recuperação é sempre o **modo manutenção** do passo B1:
- site fora do ar;
- banco negando tudo a todos;
- dados intactos e alcançáveis só por você.

Ficar nesse estado pelo tempo que for preciso, mesmo dias, é preferível a expor os dados.

| Situação | O que fazer | Perda de dados |
|---|---|---|
| **R1.** Falha antes do passo B7 (canário, conflitos, relatório) | Os dados ainda estão no formato antigo, intactos e travados. Corrija a causa e recomece do passo B3, ou deixe em manutenção e remarque a janela. Contas já importadas no Authentication não dão acesso a nada sozinhas; o `auth-plan` não as duplica na próxima tentativa. | Nenhuma |
| **R2.** Falha nos passos B7–B10 (dados errados, teste falhou) | Continue em manutenção (o passo B1 já travou o banco; se você já fez o B9, refaça o B1). Para repetir a importação, rode `firebase database:set /talkscape_v1 …` de novo. Para **restaurar o banco ao formato antigo**: `firebase database:set / "$B/backup-AAAA-MM-DD.json" -P talkscape-by-renata`, que apaga também `/roles`. Depois, R1. **Isso não restaura o sistema inteiro:** as contas continuam no Authentication (sem acesso a nada enquanto o banco estiver travado; o `auth-plan` as reconhece na próxima tentativa), as regras continuam no bloqueio, o Hosting continua na página de manutenção, e o app antigo **não** volta. | Nenhuma (o app esteve fechado) |
| **R3.** Problema de segurança depois de reabrir | **Imediatamente:** passo B1 (um comando, cerca de 1 minuto). Investigue com o banco travado. Para reabrir: passos B9 e B11. | Nenhuma; só indisponibilidade |
| **R4.** Defeito no app (não de segurança) depois de reabrir | *Hosting → Release history → Rollback*, **somente para uma versão posterior à migração** (ou para a página de manutenção). Ou publique uma correção. | Nenhuma |
| **R5.** Dados danificados depois de reabrir | Passo B1. Depois restaure só o caminho afetado a partir do backup mais recente: `firebase database:set "/talkscape_v1/users/ID_DA_ALUNA" trecho.json -P talkscape-by-renata` (troque `ID_DA_ALUNA` pelo id). | O que mudou naquele caminho desde o backup |
| **R6.** Uma aluna não consegue entrar | Caso individual, sem rollback: confira a conta em *Users*; ela usa "Esqueci minha senha", ou a professora recria. | Nenhuma |

Tudo o que muda a produção é feito por você, com o seu login do Firebase CLI. Nenhuma senha ou chave privada fica no repositório.

## 7. Repetir a migração com segurança (idempotência)
- **`prepare.mjs`** só lê o export e grava arquivos locais. Com o mesmo export, gera sempre os mesmos arquivos. Ele também recusa um export que já está no formato novo.
- **Contas (`auth:import`):** nunca reimporte o arquivo inteiro.
  - O Firebase não confere duplicidade de email de forma confiável.
  - Reimportar um uid existente pode sobrescrever uma senha que a aluna já trocou.

  Por isso o passo B6 sempre faz `auth:export`, depois `auth-plan`, e importa **só o que falta**. Se a importação parar no meio, repita o passo B6: as contas já importadas são puladas. Quando terminar, `auth-plan` responde "Importação completa".
- **Dados (`database:set /talkscape_v1`):** é uma única gravação atômica. Ou grava o nó inteiro, ou nada muda. Repetir grava o mesmo conteúdo.
- **Papel (`database:set "/roles/$TEACHER_UID"`):** repetir grava o mesmo valor. `check-db` confirma que não existe nenhum outro papel.

## 8. Desenvolvimento e testes locais (sem tocar em produção)
- `npm run test:migration`: testes offline dos scripts de migração (conversão de hashes, canários, duplicados, `auth-plan`, `check-db`, pastas proibidas, marcações de tarefas movidas para `hwd_`).
- `scripts/migration/tools.mjs`: utilitários offline usados no procedimento (`count`, `same`, `partial`), no lugar de comandos `node -e` cujas aspas mudam entre Bash e PowerShell.
- `npm run test:rules`: testes das regras, das regras de bloqueio e da importação interrompida e retomada, nos emuladores (sobem e descem sozinhos).
- `npm run test:probe`: a sonda de regras (`probe-rules.mjs`) nos emuladores, como projeto `talkscapensaio` e com dados fictícios. Com as regras corretas, passa para aluna ativa, inativa e do curso. Com as regras quebradas de propósito em 8 pontos (banco aberto, enunciados graváveis, `hwd_` sem tipo, inativa lendo conteúdo, inativa gravando, leitura da pasta de outra aluna, exclusão do próprio perfil, papel gravável), ela **falha** em cada um.
- `node scripts/migration/prepare.mjs <backup> --check-only [--perfil <arquivo>]`: verificação local de um backup, sem gravar arquivos de migração e sem mostrar dados pessoais.
- `node scripts/migration/synthetic-export.mjs <saída.json> [--perfil <arquivo>]`: export fictício para o ensaio.
- `npm run emulators` sobe o Auth e o Database localmente. Em outro terminal:
  - `node tests/emulator/seed.mjs` carrega dados **fictícios**;
  - `VITE_USE_EMULATORS=true npm run dev` roda o app contra os emuladores.
- `tests/emulator/app.e2e.cjs`: teste de ponta a ponta do app com Playwright.
- `tests/emulator/maintenance.e2e.cjs`: confirma que o app instalado passa para a página de manutenção e volta ao normal.
- Contas de teste: `ana@example.com` / `senhaAna1`, usuário `bia` / `legacyBia`, `teacher@example.com` / `professora1` (veja `tests/emulator/seed.mjs`).
- Limitação: o emulador de Auth não verifica hashes SHA-256 importados. Por isso a importação real é validada pelos canários, primeiro no projeto de ensaio e depois na produção (passo B5).

## 9. Situação atual da produção (antes da migração)

**Como está:** a versão publicada das regras saiu do repositório antes desta migração (commit `a4c37c0`) e é `".read": true, ".write": true`. O app antigo só funciona com o banco aberto. Nenhuma regra nova foi publicada desde então. Não consegui confirmar isso de fora: o ambiente onde trabalho não tem acesso à rede da produção, e não tentei contornar.

**Como você confirma, sem alterar nada:**
- Console → *Realtime Database → Regras*: aparece `".read": true` e `".write": true`?
- Ou abra numa janela anônima `https://talkscape-by-renata-default-rtdb.firebaseio.com/.json?shallow=true`. Esse endereço mostra só os nomes do topo do banco. `{"talkscape_v1":true}` significa leitura aberta; "Permission denied" significa fechada.

**Risco enquanto estiver aberto:** a URL do banco está no JavaScript público do site. Qualquer pessoa consegue:
- **ler tudo:** nomes, emails, telefones, pagamentos e notas da professora. Também os hashes de senha (SHA-256 sem sal, que se quebram rápido quando a senha é fraca), as senhas antigas em texto puro e o `teacherPass`;
- **alterar ou apagar tudo** com uma única requisição. No plano gratuito não há backup automático.

Não há como saber se alguém já leu os dados.

**Opções de proteção** (nenhuma foi executada; todas dependem de você):

| Opção | Efeito | Custo |
|---|---|---|
| A. Backup agora (`firebase database:get / -o "$B/backup-AAAA-MM-DD.json" -P talkscape-by-renata`, só leitura) | Protege contra perda | Não fecha a exposição |
| B. Antecipar o passo B1 (manutenção + bloqueio) | Fecha a exposição na hora | O app fica fora do ar até a migração |
| C. Regra intermediária que impede apagar a raiz | Evita perda total | A leitura continua aberta; precisa ser testada com o app antigo |
| D. Encurtar o prazo até a janela | Reduz o tempo exposto | — |

**Recomendação:** A já, e B ou D o quanto antes. Depois da migração:
- troque qualquer senha sua que tenha sido igual ao `teacherPass`;
- avalie pedir às alunas que troquem a senha, já que os hashes estiveram públicos. Essa decisão é sua.
