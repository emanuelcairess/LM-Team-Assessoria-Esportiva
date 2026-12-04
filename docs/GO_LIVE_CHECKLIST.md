# Checklist e Runbook de Go-Live em Produção — LM Team Assessoria Esportiva

> **Objetivo:** Guia operacional prático para colocar a plataforma **LM Team Assessoria Esportiva** (Vite + React 19 SPA, API Express/Node 22 em `dist/server.cjs`, Firebase Auth, Cloud Firestore, Cloud Storage e App Check) em produção no Google Cloud Platform com isolamento total do ambiente de desenvolvimento/homologação (`thermal-tune-blcf1`).

---

## Pré-requisitos Locais & CI

Antes de iniciar a janela de Go-Live, valide localmente e no pipeline (`.github/workflows/ci.yml`):

```bash
# 1. Instalar dependências e validar TypeScript + ESLint
npm ci
npm run lint

# 2. Executar suíte unitária/API e testes das Firestore Security Rules no emulador
npm run test:unit
npm run test:rules

# 3. Validar build de produção (Vite SPA + esbuild server.ts -> dist/server.cjs)
npm run build
```

Defina as variáveis base do shell operacional antes de executar os comandos abaixo:

```bash
export PROD_PROJECT_ID="lm-team-assessoria-prod"   # Substitua pelo ID real do projeto de produção
export REGION="southamerica-east1"                 # Região recomendada (São Paulo); alternativa: us-east1
export SERVICE_NAME="lm-team-web"
export RUNTIME_SA_NAME="lm-team-cloudrun-sa"
export RUNTIME_SA_EMAIL="${RUNTIME_SA_NAME}@${PROD_PROJECT_ID}.iam.gserviceaccount.com"
export APP_DOMAIN="app.lmteam.com.br"
export APP_URL="https://${APP_DOMAIN}"
```

---

## 1. Provisionamento Firebase de Produção

> ⚠️ **Regra Crítica de Isolamento:** Nunca utilize o projeto `thermal-tune-blcf1` (presente apenas como fallback legado em `firebase-applet-config.json`) para dados reais de pacientes/atletas em produção.

### 1.1. Criar Projeto Dedicado e Habilitar APIs GCP

- [ ] Criar projeto GCP dedicado (fora de `thermal-tune-blcf1`) e vincular uma **Billing Account** ativa (plano Blaze obrigatório para Cloud Run, Cloud Storage, Firestore backups e App Check).
- [ ] Adicionar o projeto ao **Firebase Console** e registrar um novo **Web App** de produção para obter `VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_AUTH_DOMAIN`, `VITE_FIREBASE_PROJECT_ID`, `VITE_FIREBASE_STORAGE_BUCKET`, `VITE_FIREBASE_MESSAGING_SENDER_ID`, `VITE_FIREBASE_APP_ID` e `VITE_FIREBASE_MEASUREMENT_ID`.
- [ ] Habilitar todas as APIs necessárias no GCP:

```bash
gcloud config set project "${PROD_PROJECT_ID}"

gcloud services enable \
  identitytoolkit.googleapis.com \
  firestore.googleapis.com \
  firebasestorage.googleapis.com \
  firebaseappcheck.googleapis.com \
  recaptchaenterprise.googleapis.com \
  run.googleapis.com \
  cloudbuild.googleapis.com \
  artifactregistry.googleapis.com \
  secretmanager.googleapis.com \
  logging.googleapis.com \
  monitoring.googleapis.com \
  clouderrorreporting.googleapis.com \
  --project="${PROD_PROJECT_ID}"
```

### 1.2. Ativar Firebase Authentication (Email/Senha + Custom Claims)

- [ ] No **Firebase Console > Authentication > Sign-in method**, ativar o provedor **Email/Password** (desabilitar criação anônima).
- [ ] Em **Authentication > Settings > Authorized domains**, adicionar:
  - `${APP_DOMAIN}` (domínio customizado oficial)
  - `<CLOUD_RUN_URL_SEM_HTTPS>` (URL `.run.app` gerada após o primeiro deploy)
  - Remover domínios de desenvolvimento desnecessários em produção.
- [ ] Confirmar que o backend (`server/routes/adminRoutes.ts`) e o script de bootstrap (`scripts/provision-team.ts`) usam **Custom Claims** (`role`, `admin`, `isMaster`) via `adminAuth.setCustomUserClaims(...)` em conjunto com `/admins/{uid}` e `/users/{uid}`.

### 1.3. Criar Cloud Firestore `(default)` e Cloud Storage

- [ ] Criar o banco **Cloud Firestore** em modo **Native** com database ID `(default)` na região `southamerica-east1` (preferida para baixa latência no Brasil e residência LGPD) ou `us-east1`:

```bash
gcloud firestore databases create \
  --database="(default)" \
  --location="${REGION}" \
  --type=firestore-native \
  --project="${PROD_PROJECT_ID}"
```

- [ ] Ativar o **Cloud Storage** no Firebase Console (`${PROD_PROJECT_ID}.firebasestorage.app`) na mesma região (ou multi-região compatível) e validar que o bucket aceita uploads via `src/services/storageService.ts`.

### 1.4. Deploy Não-Interativo de Regras e Índices

O repositório já define `firebase.json` apontando para `firestore.rules`, `firestore.indexes.json` e `storage.rules`. Execute o deploy não-interativo exclusivamente contra o projeto de produção:

```bash
# Autenticação recomendada em CI/VM headless: FIREBASE_TOKEN ou GOOGLE_APPLICATION_CREDENTIALS
npx -y firebase-tools@latest projects:list --non-interactive

npx -y firebase-tools@latest deploy \
  --only firestore:rules,firestore:indexes,storage \
  --project "${PROD_PROJECT_ID}" \
  --non-interactive
```

- [ ] Confirmar no Firebase Console que os 5 índices compostos/coleção de `firestore.indexes.json` (`athletes` por `coachId`/`nutritionistId`/`doctorId` + `status`, e `audit_logs` por `timestamp` / `resource`) atingiram status **Enabled**.
- [ ] Confirmar que `firestore.rules` (Zero-Trust com isolamento por modalidade e LGPD) e `storage.rules` (limite 5 MB, apenas `image/(jpeg|jpg|png|webp|gif)`) estão ativas no projeto `${PROD_PROJECT_ID}`.

### 1.5. Provisionamento Idempotente da Equipe Inicial (`scripts/provision-team.ts`)

O servidor Express **não** executa provisionamento automático no startup. Execute explicitamente via CLI usando credencial administrativa (`GOOGLE_APPLICATION_CREDENTIALS` ou `gcloud auth application-default login`):

```bash
GOOGLE_CLOUD_PROJECT="${PROD_PROJECT_ID}" \
FIRESTORE_DATABASE_ID="(default)" \
ADMIN_EMAIL="emanuelcairess@gmail.com" \
NODE_ENV=production \
npx tsx scripts/provision-team.ts
```

- [ ] Verificar a saída `[PROVISION SUCCESS]`:
  - Usuário Admin Master criado/localizado no Firebase Auth (sem sobrescrever senha existente);
  - Custom Claims `{ admin: true, isMaster: true, role: 'admin' }` atribuídas;
  - Documentos sincronizados em `admins/{adminUid}`, `users/{adminUid}` e `prescribers/coach-1` + equipe inicial (`presc-master-01`, `presc-nutri-01`, `presc-med-01`, `presc-fisio-01`).
- [ ] Caso o Admin Master seja recém-criado sem senha, realizar o fluxo de **Esqueci minha senha / Redefinição segura** no primeiro acesso para definir senha forte definitiva.

---

## 2. Deploy no Google Cloud Run (`Dockerfile`)

O `Dockerfile` na raiz utiliza build multi-stage (`node:22-alpine`):
- Stage `builder`: injeta variáveis `VITE_*` em tempo de compilação do Vite SPA e empacota o backend (`dist/server.cjs`) via `npm run build`.
- Stage `runner`: executa como usuário não-root `node` na porta `8080`, expondo `/api/health` e servindo a SPA + rotas `/api/*`.

### 2.1. Service Account Dedicada com IAM Mínima

Nunca execute o Cloud Run com a Compute Engine Default Service Account. Crie uma Service Account dedicada com o menor privilégio necessário:

```bash
gcloud iam service-accounts create "${RUNTIME_SA_NAME}" \
  --display-name="LM Team Cloud Run Runtime SA" \
  --project="${PROD_PROJECT_ID}"

# 1. Leitura e escrita no Cloud Firestore (Admin SDK)
gcloud projects add-iam-policy-binding "${PROD_PROJECT_ID}" \
  --member="serviceAccount:${RUNTIME_SA_EMAIL}" \
  --role="roles/datastore.user"

# 2. Gestão de usuários, verificação de ID tokens e custom claims no Firebase Auth
gcloud projects add-iam-policy-binding "${PROD_PROJECT_ID}" \
  --member="serviceAccount:${RUNTIME_SA_EMAIL}" \
  --role="roles/firebaseauth.admin"

# 3. Limpeza de arquivos no Storage (ex.: anonimização LGPD de avatares e fotos)
gcloud projects add-iam-policy-binding "${PROD_PROJECT_ID}" \
  --member="serviceAccount:${RUNTIME_SA_EMAIL}" \
  --role="roles/storage.objectAdmin"

# 4. Escrita de logs estruturados no Cloud Logging
gcloud projects add-iam-policy-binding "${PROD_PROJECT_ID}" \
  --member="serviceAccount:${RUNTIME_SA_EMAIL}" \
  --role="roles/logging.logWriter"
```

### 2.2. Armazenar Segredos Sensíveis no Secret Manager

```bash
# Exemplo para FIREBASE_API_KEY (Web API Key usada pelo Identity Toolkit no backend)
printf '%s' "COLE_SUA_WEB_API_KEY_PROD_AQUI" | \
  gcloud secrets create firebase-web-api-key --data-file=- --project="${PROD_PROJECT_ID}" || \
printf '%s' "COLE_SUA_WEB_API_KEY_PROD_AQUI" | \
  gcloud secrets versions add firebase-web-api-key --data-file=- --project="${PROD_PROJECT_ID}"

gcloud secrets add-iam-policy-binding firebase-web-api-key \
  --member="serviceAccount:${RUNTIME_SA_EMAIL}" \
  --role="roles/secretmanager.secretAccessor" \
  --project="${PROD_PROJECT_ID}"
```

### 2.3. Variáveis de Build vs. Variáveis de Runtime

| Tipo | Variável | Obrigatória | Descrição / Origem |
|---|---|---|---|
| **Build (`--build-arg`)** | `VITE_FIREBASE_API_KEY` | Sim | Web API Key pública do projeto Firebase prod |
| **Build (`--build-arg`)** | `VITE_FIREBASE_AUTH_DOMAIN` | Sim | `<PROD_PROJECT_ID>.firebaseapp.com` |
| **Build (`--build-arg`)** | `VITE_FIREBASE_PROJECT_ID` | Sim | ID do projeto Firebase de produção |
| **Build (`--build-arg`)** | `VITE_FIREBASE_STORAGE_BUCKET` | Sim | `<PROD_PROJECT_ID>.firebasestorage.app` |
| **Build (`--build-arg`)** | `VITE_FIREBASE_MESSAGING_SENDER_ID` | Sim | Sender ID do Web App Firebase prod |
| **Build (`--build-arg`)** | `VITE_FIREBASE_APP_ID` | Sim | App ID (`1:...:web:...`) do projeto prod |
| **Build (`--build-arg`)** | `VITE_FIREBASE_MEASUREMENT_ID` | Opcional | ID do Google Analytics (se habilitado) |
| **Build (`--build-arg`)** | `VITE_FIREBASE_DATABASE_ID` | Sim | `(default)` |
| **Build (`--build-arg`)** | `VITE_RECAPTCHA_SITE_KEY` | Sim (App Check) | Chave de site pública **reCAPTCHA Enterprise** |
| **Runtime (`--set-env-vars`)** | `NODE_ENV` | Sim | `production` (desativa rotas `/api/demo/*` e fallback dev) |
| **Runtime (Cloud Run)** | `PORT` | Auto (`8080`) | Porta HTTP esperada pelo container (`8080` no `Dockerfile`) |
| **Runtime (`--set-env-vars`)** | `APP_URL` | Sim | URL canônica pública (`https://app.lmteam.com.br`), exigida em `getCanonicalAppUrl()` |
| **Runtime (`--set-env-vars`)** | `ALLOWED_ORIGINS` | Sim | Origens CORS permitidas separadas por vírgula (`https://app.lmteam.com.br`) |
| **Runtime (`--set-env-vars`)** | `GOOGLE_CLOUD_PROJECT` | Sim | ID do projeto de produção (`${PROD_PROJECT_ID}`) |
| **Runtime (`--set-env-vars`)** | `FIRESTORE_DATABASE_ID` | Sim | `(default)` |
| **Runtime (`--set-secrets`)** | `FIREBASE_API_KEY` | Recomendada | Secret Manager `firebase-web-api-key:latest` (usada em `callIdentityToolkit`) |

> **Nota sobre `VITE_RECAPTCHA_SITE_KEY` no `Dockerfile`:** O `Dockerfile` já declara `ARG VITE_RECAPTCHA_SITE_KEY=""` e `ENV VITE_RECAPTCHA_SITE_KEY=$VITE_RECAPTCHA_SITE_KEY` no stage `builder`, garantindo que `src/lib/firebase.ts` inicialize o `ReCaptchaEnterpriseProvider` no bundle estático do Vite quando `--build-arg VITE_RECAPTCHA_SITE_KEY=...` for informado.

### 2.4. Build da Imagem (Artifact Registry) e Deploy no Cloud Run

```bash
export AR_REPO="lm-team-repo"
export IMAGE_URI="${REGION}-docker.pkg.dev/${PROD_PROJECT_ID}/${AR_REPO}/${SERVICE_NAME}:$(git rev-parse --short HEAD)"

# Criar repositório no Artifact Registry (uma única vez)
gcloud artifacts repositories create "${AR_REPO}" \
  --repository-format=docker \
  --location="${REGION}" \
  --project="${PROD_PROJECT_ID}" || true

# Build local/CI com --build-arg e push (ou equivalente via Cloud Build)
docker build \
  --build-arg VITE_FIREBASE_API_KEY="SUA_API_KEY_PROD" \
  --build-arg VITE_FIREBASE_AUTH_DOMAIN="${PROD_PROJECT_ID}.firebaseapp.com" \
  --build-arg VITE_FIREBASE_PROJECT_ID="${PROD_PROJECT_ID}" \
  --build-arg VITE_FIREBASE_STORAGE_BUCKET="${PROD_PROJECT_ID}.firebasestorage.app" \
  --build-arg VITE_FIREBASE_MESSAGING_SENDER_ID="SEU_SENDER_ID" \
  --build-arg VITE_FIREBASE_APP_ID="SEU_APP_ID" \
  --build-arg VITE_FIREBASE_MEASUREMENT_ID="" \
  --build-arg VITE_FIREBASE_DATABASE_ID="(default)" \
  --build-arg VITE_RECAPTCHA_SITE_KEY="SUA_CHAVE_SITE_RECAPTCHA_ENTERPRISE" \
  -t "${IMAGE_URI}" .

docker push "${IMAGE_URI}"

# Deploy no Google Cloud Run
gcloud run deploy "${SERVICE_NAME}" \
  --image="${IMAGE_URI}" \
  --region="${REGION}" \
  --project="${PROD_PROJECT_ID}" \
  --platform=managed \
  --service-account="${RUNTIME_SA_EMAIL}" \
  --allow-unauthenticated \
  --port=8080 \
  --cpu=1 \
  --memory=512Mi \
  --min-instances=1 \
  --max-instances=10 \
  --timeout=60 \
  --set-env-vars="NODE_ENV=production,APP_URL=${APP_URL},ALLOWED_ORIGINS=${APP_URL},GOOGLE_CLOUD_PROJECT=${PROD_PROJECT_ID},FIRESTORE_DATABASE_ID=(default)" \
  --set-secrets="FIREBASE_API_KEY=firebase-web-api-key:latest"
```

- [ ] Mapear domínio customizado (`${APP_DOMAIN}`) ou Load Balancer HTTPS gerenciado para o serviço `${SERVICE_NAME}` e confirmar TLS válido.
- [ ] Confirmar que `curl -fsS "${APP_URL}/api/health"` retorna HTTP `200` com `"status":"ok"` e que `curl -s "${APP_URL}/api/demo/athletes"` retorna HTTP `404` JSON com `{"error":"NOT_FOUND"}` (rotas demo desabilitadas em `NODE_ENV=production`).

---

## 3. Backups Automáticos do Cloud Firestore (PITR + Agendamento Diário)

Para proteger dados clínicos, prescrições e históricos antropométricos contra exclusões acidentais, falhas operacionais ou incidentes graves, habilite **ambas** as camadas: **PITR (Point-in-Time Recovery)** e **Backups Diários Agendados**.

### 3.1. Habilitar PITR (Recuperação Granular até 7 dias)

```bash
gcloud firestore databases update \
  --database="(default)" \
  --project="${PROD_PROJECT_ID}" \
  --enable-pitr
```

### 3.2. Criar Agendamento Diário com Retenção de 14 Dias

```bash
gcloud firestore backups schedules create \
  --database="(default)" \
  --project="${PROD_PROJECT_ID}" \
  --recurrence=daily \
  --retention=14d
```

Verificar a configuração aplicada:

```bash
gcloud firestore databases describe --database="(default)" --project="${PROD_PROJECT_ID}"
gcloud firestore backups schedules list --database="(default)" --project="${PROD_PROJECT_ID}"
gcloud firestore backups list --project="${PROD_PROJECT_ID}" --location="${REGION}"
```

### 3.3. Teste Obrigatório de Restauração (Restore Drill)

Nunca confie em backups nunca testados. Realize a restauração em um **banco isolado** (sem sobrescrever `(default)`):

```bash
# 1. Obter o recurso completo do backup mais recente
gcloud firestore backups list --project="${PROD_PROJECT_ID}" --location="${REGION}"

export BACKUP_NAME="projects/${PROD_PROJECT_ID}/locations/${REGION}/backups/SEU_BACKUP_ID"
export DRILL_DB="restore-drill-$(date +%Y%m%d)"

# 2. Restaurar em um banco temporário de validação
gcloud firestore databases restore \
  --source-backup="${BACKUP_NAME}" \
  --destination-database="${DRILL_DB}" \
  --project="${PROD_PROJECT_ID}"

# 3. Validar integridade dos documentos restaurados via script/console (users, athletes, prescribers, prescriptions)
# ...

# 4. Remover o banco de drill após validação para evitar custos extras
gcloud firestore databases delete \
  --database="${DRILL_DB}" \
  --project="${PROD_PROJECT_ID}" \
  --quiet
```

- [ ] PITR habilitado (`pointInTimeRecoveryEnablement: POINT_IN_TIME_RECOVERY_ENABLED`).
- [ ] Backup diário com retenção `14d` ativo.
- [ ] Pelo menos 1 Restore Drill validado e documentado antes do Go-Live.

---

## 4. Observabilidade, Alertas e Budget

### 4.1. Cloud Logging (Erros de Backend e Telemetria `CLIENT_ERROR`)

Configure filtros salvos e **Log-based Alerts** no **Cloud Logging / Cloud Monitoring**:

- **Erros de Servidor / API / Firestore Admin SDK:**
  ```text
  resource.type="cloud_run_revision"
  resource.labels.service_name="lm-team-web"
  severity>=ERROR
  ```
- **Erros Capturados no Frontend (`POST /api/telemetry/client-error` -> `CLIENT_ERROR`):**
  ```text
  resource.type="cloud_run_revision"
  resource.labels.service_name="lm-team-web"
  jsonPayload.event="CLIENT_ERROR"
  ```

- [ ] Criar métrica baseada em log para `jsonPayload.event="CLIENT_ERROR"` e política de alerta para disparo em caso de taxa anômala (> 5 eventos em 5 min).
- [ ] Criar alerta imediato (e-mail/Slack/PagerDuty) para qualquer pico de `severity>=ERROR` ou HTTP `5xx` no Cloud Run.

### 4.2. Google Cloud Error Reporting

- [ ] Confirmar no console **GCP > Error Reporting** que exceções com stack trace emitidas pelo processo `node dist/server.cjs` (e logs estruturados `pino`) estão sendo agrupadas automaticamente para o serviço `${SERVICE_NAME}`.
- [ ] Ativar notificações de **New Errors** para o time de engenharia responsável.

### 4.3. Cloud Monitoring Uptime Check (`/api/health`)

O backend expõe `GET /api/health` em `server/app.ts` retornando HTTP `200` e JSON `{ "status": "ok", ... }`.

- [ ] Criar **Uptime Check** no **Cloud Monitoring > Uptime checks**:
  - **Protocolo:** `HTTPS`
  - **Hostname:** `${APP_DOMAIN}`
  - **Path:** `/api/health`
  - **Frequência:** `1 minute`
  - **Timeout:** `10s`
  - **Content Match:** `"status":"ok"` (ou regex `"status"\s*:\s*"ok"`)
  - **Alert Policy:** Notificar se falhar em 2 ou mais regiões por > 2 minutos.

### 4.4. GCP Billing Budgets & Alertas de Custo

- [ ] Acessar **GCP Console > Billing > Budgets & alerts** na conta de faturamento vinculada ao `${PROD_PROJECT_ID}`.
- [ ] Criar orçamento mensal dedicado ao projeto `${PROD_PROJECT_ID}` (ou via CLI `gcloud billing budgets create` informando `--billing-account` e valor mensal alvo).
- [ ] Configurar os **3 limiares obrigatórios** (tanto em **Actual spend** quanto em **Forecasted spend**):
  - **50%** — Alerta informativo para engenharia/operação
  - **90%** — Alerta prioritário de revisão de uso (Firestore reads/writes, Cloud Run scaling, Storage egress)
  - **100%** — Alerta crítico imediato para gestores e engenharia

---

## 5. Firebase App Check (Proteção contra Abuso de APIs e Clientes Não Autorizados)

### 5.1. Criar Chave reCAPTCHA Enterprise

- [ ] No **Google Cloud Console > Security > reCAPTCHA Enterprise**, criar uma chave do tipo **Website** (baseada em pontuação / invisível).
- [ ] Adicionar apenas os domínios autorizados de produção (`${APP_DOMAIN}` e o domínio `.run.app` se aplicável).
- [ ] Copiar a **Site Key** pública para uso em `VITE_RECAPTCHA_SITE_KEY` no build do Cloud Run.

### 5.2. Registrar Provedor no Firebase Console & Configurar `VITE_RECAPTCHA_SITE_KEY`

- [ ] Acessar **Firebase Console > App Check > Apps**, selecionar o Web App do projeto `${PROD_PROJECT_ID}` e vincular o provedor **reCAPTCHA Enterprise** informando a Site Key criada.
- [ ] Definir TTL adequado para o token (ex.: `1 hour` — padrão recomendado).
- [ ] Reconstruir e reimplantar o container no Cloud Run passando `--build-arg VITE_RECAPTCHA_SITE_KEY="<SITE_KEY>"`.

### 5.3. Monitoramento e Ativação de Enforcement

- [ ] Abrir **App Check > APIs** e observar durante a janela inicial de validação se **100% das requisições legítimas** do app em produção chegam como **Verified**.
- [ ] Ativar **Enforce** (imposição estrita) para:
  - **Cloud Firestore**
  - **Cloud Storage**
- [ ] Confirmar que requisições diretas sem token App Check válido passam a ser rejeitadas com `PERMISSION_DENIED` / `403`, enquanto o portal web autenticado opera normalmente.

---

## 6. Matriz de Testes E2E Pré-Go-Live

Execute todos os cenários abaixo no ambiente de produção (com contas de validação antes da liberação aos alunos) e registre evidência de aprovação:

### 6.1. Validação dos 5 Perfis Reais

| Perfil | Claims / Papel Esperado | Cenário Obrigatório de Validação | Status |
|---|---|---|---|
| **1. `admin`** | `role: 'admin'`, `admin: true`, `isMaster: true` | Login, visualização global de equipe/atletas, criação/edição de prescritor, atribuição de vínculos (`update-athlete-assignments`), leitura de `/audit_logs` via `AuditLogsModal`. | [ ] |
| **2. `coach`** | `role: 'coach'` | Visualiza somente atletas vinculados (`coachId` / `assignedPrescriberIds`), cria/edita prescrições em `prescriptions/workouts/athletes/{id}`, cria exercícios/templates. | [ ] |
| **3. `nutritionist`** | `role: 'nutritionist'` | Visualiza somente atletas vinculados, cria/edita planos em `prescriptions/nutrition/athletes/{id}` e `supplements` (quando aplicável). | [ ] |
| **4. `doctor`** | `role: 'doctor'` | Visualiza somente atletas vinculados, cria/edita protocolos em `prescriptions/supplements/athletes/{id}` e avaliações clínicas. | [ ] |
| **5. `athlete`** | `role: 'athlete'` | Login, visualização apenas do próprio perfil e próprias prescrições (treino, dieta, suplementos), registro de check-ins de séries/refeições/suplementos/peso. | [ ] |

### 6.2. Isolamento entre Alunos e Modalidades (`firestore.rules`)

- [ ] **Cross-Athlete Isolation:** Autenticado como **Atleta A**, tentar ler/alterar documentos de **Atleta B** (`/athletes/{B}`, subcoleções de check-in ou `/prescriptions/*/athletes/{B}`) -> deve retornar `PERMISSION_DENIED`.
- [ ] **Read-Only Prescriptions:** Autenticado como **Atleta A**, tentar editar suas próprias prescrições em `/prescriptions/workouts/athletes/{A}` -> deve retornar `PERMISSION_DENIED`.
- [ ] **Modality Isolation:**
  - `coach` tentando gravar em `/prescriptions/nutrition/athletes/{A}` -> `PERMISSION_DENIED`.
  - `nutritionist` tentando gravar em `/prescriptions/workouts/athletes/{A}` -> `PERMISSION_DENIED`.
  - `doctor` tentando gravar em `/prescriptions/workouts/athletes/{A}` ou `nutrition` -> `PERMISSION_DENIED`.
- [ ] **Unlinked Professional Isolation:** Profissional não vinculado ao Atleta B tentando ler `/athletes/{B}` ou escrever prescrição -> `PERMISSION_DENIED`.
- [ ] **Anti-Privilege Escalation:** Usuário não-admin tentando atualizar `role`, `isAdmin`, `isMaster` ou `assignedAthleteIds` em `/users/{uid}` -> `PERMISSION_DENIED` (e rejeitado pelo backend `/api/users/profile`).

### 6.3. Upload e Segurança no Cloud Storage (`storage.rules`)

- [ ] **Upload válido de avatar/avaliação:** Atleta autenticado envia imagem JPEG/PNG/WebP <= 5 MB para `athletes/{uid}/avatars/...` e `athletes/{uid}/assessments/...` -> upload concluído e URL exibida.
- [ ] **Rejeição por tamanho/MIME:** Tentativa de upload > 5 MB ou arquivo não-imagem (ex.: `.pdf`, `.svg`, `.html`) -> bloqueado pelas `storage.rules` e validado em `storageService.ts`.
- [ ] **Isolamento cross-athlete no Storage:** Atleta A tentando ler ou enviar arquivo para `athletes/{uidB}/assessments/...` -> negado (`403 Forbidden`).

### 6.4. Fluxo Completo LGPD (Compliance Gate, Portabilidade e Anonimização)

- [ ] **1º Login / Gate Obrigatório (`LgpdConsentModal` -> `GET /api/lgpd/consent-status` e `POST /api/lgpd/consent`):**
  - Usuário sem `lgpdConsent` (ou versão desatualizada) é bloqueado na entrada pelo modal LGPD;
  - Pressionar `Esc` ou clicar fora do modal **não** fecha o modal;
  - Botão `"Aceitar e Continuar"` permanece desabilitado até marcar os **3 checkboxes** (Termos de Uso, Política de Privacidade e Dados Sensíveis de Saúde Art. 11);
  - Ao aceitar, grava registro com `version`, `termsVersion`, `privacyVersion`, `healthDataConsent: true`, `acceptedAt` e gera evento `LGPD_CONSENT_ACCEPTED` em `audit_logs`;
  - Clicar em `"Sair da Conta"` encerra a sessão Firebase Auth com segurança.
- [ ] **Portabilidade de Dados (`LgpdPrivacyModal` — Art. 18, V -> `GET /api/lgpd/my-data` e `GET /api/lgpd/export/:subjectUid`):**
  - Atleta ou profissional clica em `"Baixar Meus Dados (JSON)"` -> download do arquivo JSON completo sem erros e registro de auditoria `LGPD_DATA_EXPORTED`;
  - Administrador seleciona outro titular (ou informa Firebase UID) e clica em `"Exportar Dados do Titular Selecionado"` -> download do pacote JSON do titular selecionado.
- [ ] **Anonimização / Eliminação Administrativa (`LgpdPrivacyModal` — Art. 18, VI -> `POST /api/admin/lgpd/anonymize-user`):**
  - Aba `"Anonimização / Eliminação"` é visível **apenas** para `admin`;
  - Tentativa de selecionar ou digitar o próprio `currentUserUid` é bloqueada visualmente e no envio;
  - Exigência de justificativa (>= 5 caracteres) e confirmação literal `ANONIMIZAR`;
  - Execução remove PII de `users`, `athletes`, subcoleções (`checkins`, `exercise_set_checkins`, `meal_checkins`, `supplement_checkins`, `anthropometric_evaluations`), arquivos no Cloud Storage e exclui o usuário no Firebase Auth, gravando `LGPD_DATA_ANONYMIZED` em `audit_logs`.

---

## Aprovação Final (Go / No-Go)

| Área | Responsável | Critério de Aprovação | Assinatura / Data |
|---|---|---|---|
| **Infraestrutura & Cloud Run** | DevOps / SRE | Projeto dedicado, SA mínima, Secret Manager, `/api/health` 200 | ________________ |
| **Segurança & App Check** | AppSec | `firestore.rules`, `storage.rules`, App Check Enforce, `NODE_ENV=production` | ________________ |
| **Dados & Continuidade** | DBA / SRE | PITR ativo, backup diário `14d`, Restore Drill aprovado | ________________ |
| **LGPD & Produto** | Admin / DPO | Fluxos de consentimento, portabilidade JSON e anonimização validados | ________________ |
