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
- **Papéis no servidor:** `/roles/{uid}` = `"teacher"` ou `"admin"`. Esse nó **só pode ser gravado pelo Console do Firebase**: nenhum app, nem a própria professora, consegue se promover.
- **Realtime Database Security Rules** (`database.rules.json`), aplicadas pelos servidores do Google:

| Quem | Pode |
|---|---|
| Visitante (sem login) | Nada. A landing page não lê o banco. |
| Cadastrada (registrou-se) | Criar **uma vez** o próprio perfil, sempre **inativo** e só com campos básicos. Ler o próprio perfil. Nenhum conteúdo, nenhuma gravação de progresso. |
| Aluna ativa (particular ou curso) | Ler o próprio perfil, os próprios dados (`users/{uid}`) e o conteúdo editado pela professora (`content/`). Gravar **apenas** o próprio progresso, hábitos, avatar, respostas e dúvidas. Não pode mudar nível, jornada, feedback nem a própria ativação. |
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
- **O currículo-base das jornadas está no JavaScript do app** (`src/constants/journeys.js`, `defaultActivities.js`). Quem inspecionar o código consegue ler esse texto. O que está protegido são os dados das alunas e o conteúdo **editado** pela professora. Para proteger o currículo inteiro, ele precisaria ir para `content/` no banco (trabalho futuro).
- **A professora não consegue redefinir a senha de uma aluna.** Isso exige um servidor (Cloud Function, plano Blaze). Hoje:
  - Alunas com email usam **"Esqueci minha senha"**.
  - Alunas só com usuário precisam que a professora apague o perfil (e a conta em Authentication) e crie de novo.
- **Apagar uma aluna no painel** remove o perfil e o acesso, mas a conta continua em *Authentication → Users*. Apague lá também.
- **Mudança para as alunas:** quem tem email **e** usuário passa a entrar com o **email** (o relatório da migração lista quem é). Quem só tem usuário continua entrando com o usuário.
- **Idioma:** o idioma da interface agora é preferência de cada aparelho. Antes, a troca de idioma valia para todo mundo.

## 3. Passo a passo da virada para produção

> Ferramentas: Node 18+ e Firebase CLI (`npm i -g firebase-tools`, depois `firebase login`). Todos os comandos rodam na pasta do projeto.

### Antes da janela de manutenção (não afeta ninguém)
1. **Ativar o login por email:** Console → *Authentication* → *Get started* → *Sign-in method* → **Email/Password** → ativar (deixe o "link por email" desativado).
2. **Criar a conta da professora:** *Authentication* → *Users* → *Add user* → email da Renata + senha forte. **Copie o UID** que aparece na lista.
3. **Idioma dos emails:** *Authentication* → *Templates* → idioma **Português (Brasil)**. Isso vale para o email de "Esqueci minha senha".
4. **Teste-canário** (prova que as senhas atuais vão funcionar):
   1. *Realtime Database* → ⋮ → **Export JSON** → salve como `export.json`, **fora** do repositório.
   2. `npm run migrate:prepare -- export.json`. Isso imprime um email e uma senha de canário e gera `migration-output/`.
   3. `firebase auth:import migration-output/canary.json --hash-algo=SHA256 --rounds=1`
   4. `npm run migrate:verify-login -- <email-canário> <senha-canário>` deve responder **OK**.
      - Se responder **FALHOU**: apague o canário em *Users*, repita o passo 3 com `--rounds=0` e verifique de novo. **Use nos passos seguintes o valor de `--rounds` que deu OK.** Se nenhum funcionar, pare aqui.
   5. Apague a conta `migration-canary@…` em *Authentication → Users*.
5. Leia `migration-output/report.md` e resolva o que estiver em **"Precisa de atenção"**: emails repetidos, alunas sem email nem usuário. Corrija no Console (*Data*) e repita o export.

### Janela de manutenção (cerca de 20 minutos; o app fica indisponível)
6. **Travar o banco com as regras novas:** `firebase deploy --only database`. A partir daqui, o app antigo para de funcionar, e é isso que impede uma aba aberta de sobrescrever a migração.
7. **Export final (backup):** *Realtime Database* → ⋮ → **Export JSON**. Guarde esse arquivo em lugar seguro: é o seu ponto de volta.
8. `npm run migrate:prepare -- <export-final>.json` e confira o `report.md`.
9. **Importar as contas:** `firebase auth:import migration-output/auth-import.json --hash-algo=SHA256 --rounds=1` (ou o `--rounds` que passou no canário).
10. **Importar os dados:** *Realtime Database* → *Data* → clique no nó **`talkscape_v1`** → ⋮ → **Import JSON** → `migration-output/talkscape_v1.json`. Isso substitui só esse nó.
11. **Dar o papel de professora:** na raiz do banco, `+` → nome `roles` → dentro dele, `+` → nome = **UID da Renata**, valor = `teacher` (como texto).
12. **Publicar o app:** `npm run build && firebase deploy --only hosting`.
13. **Testar:** entrar como professora (rodapé → "acesso restrito"), conferir a lista de alunas, entrar como uma aluna e marcar uma tarefa.
14. **Apagar** a pasta `migration-output/` e as cópias locais dos exports que não forem o backup. Elas contêm hashes de senha e dados pessoais.

### Depois
- *Authentication* → *Settings* → **Authorized domains**: inclua o domínio próprio, se houver (os domínios `*.web.app` e `*.firebaseapp.com` já vêm incluídos).
- Google Cloud Console → *APIs & Services* → *Credentials* → restrinja a chave web aos domínios do TalkScape.
- Storage: se for ativado no futuro, `firebase deploy --only storage` publica `storage.rules`, que nega tudo.
- Avise as alunas listadas em "Alunas que passam a entrar com o email".

### Voltar atrás (se algo der errado)
1. *Realtime Database* → raiz → ⋮ → **Import JSON** → o backup do passo 7.
2. Regras antigas: `git show 258ac60:database.rules.json > /tmp/old-rules.json`, coloque esse arquivo no lugar de `database.rules.json` **só para o deploy**, e rode `firebase deploy --only database`.
3. App antigo: Console → *Hosting* → *Release history* → **Rollback** para a versão anterior.

## 4. Desenvolvimento e testes locais (sem tocar em produção)
- `npm run emulators` sobe o Auth e o Database localmente. Em outro terminal: `node tests/emulator/seed.mjs` carrega dados **fictícios** (`tests/fixtures/legacy-export.json`, passado pela migração), e `VITE_USE_EMULATORS=true npm run dev` roda o app contra os emuladores.
  - Contas de teste: `ana@example.com` / `senhaAna1`, usuário `bia` / `legacyBia`, `teacher@example.com` / `professora1` e outras (veja `tests/emulator/seed.mjs`).
- `npm run test:rules` roda os testes das regras de segurança (sobe e derruba os emuladores sozinho).
- `tests/emulator/app.e2e.cjs` é o teste de ponta a ponta do app com Playwright (instruções no topo do arquivo).
- Limitação: o emulador de Auth não verifica hashes SHA-256 importados. Por isso a importação real é validada com o canário (passo 4).
