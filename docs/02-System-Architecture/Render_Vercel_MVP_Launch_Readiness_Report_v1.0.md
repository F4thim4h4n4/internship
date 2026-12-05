# Smart Municipal Assistance System - Render / Vercel MVP Launch Readiness Report v1.0

**Document ID:** `SMAS-INF-009-LAUNCH-READINESS`  
**Task ID:** `TASK-INF-009` — Deployment Preparation  
**Module:** Infrastructure  
**Assigned To:** Adithyan N + Muhammad Sanish  
**Priority:** Medium  
**Target Due Day:** Day 7  
**Dependencies:** None  
**Deliverable:** Render/Vercel MVP Launch Readiness Report  
**Status:** Architecture & Configuration Prepared — Pending Application Implementation & Dependency Installation  

---

## Document Baseline & Reference Audit

This report was authored against the verified repository state of the **AI-Powered Smart Municipal Citizen Assistance and Staff Attendance Management System (Kottakkal Municipality)**.

> [!NOTE]
> **Reference Document Audit (`MASTER_ARCHITECTURE_v1.md`):** The task specification lists `docs/02-System-Architecture/MASTER_ARCHITECTURE_v1.md` as the primary reference document. Inspection of `docs/02-System-Architecture/` confirms that `MASTER_ARCHITECTURE_v1.md` has not yet been committed to the repository (only `docs/02-System-Architecture/README.md` exists). Accordingly, this report is strictly aligned with all verified baseline architecture and configuration documents currently present in the repository:
> - [README.md](file:///c:/Users/muham/OneDrive/Documents/internship/github-internship/README.md)
> - [environment-configuration.md](file:///c:/Users/muham/OneDrive/Documents/internship/github-internship/docs/environment-configuration.md)
> - [Security_Access_Control_Architecture_Document.md](file:///c:/Users/muham/OneDrive/Documents/internship/github-internship/docs/architecture/security/Security_Access_Control_Architecture_Document.md)
> - [SmartCity_DB_Architecture_v4.0_AI_Extension_Updated.md](file:///c:/Users/muham/OneDrive/Documents/internship/github-internship/docs/architecture/database/SmartCity_DB_Architecture_v4.0_AI_Extension_Updated.md)
> - [Logging_Infrastructure_Architecture_v1.0.md](file:///c:/Users/muham/OneDrive/Documents/internship/github-internship/docs/03-Security-Architecture/Logging_Infrastructure_Architecture_v1.0.md)
> - [Final_Compliance_Report.md](file:///c:/Users/muham/OneDrive/Documents/internship/github-internship/docs/reports/Final_Compliance_Report.md)
> - [BRANCH_STRATEGY.md](file:///c:/Users/muham/OneDrive/Documents/internship/github-internship/docs/BRANCH_STRATEGY.md)

---

## 1. Executive Scope & MVP Deployment Architecture

### 1.1 Purpose
The **Render / Vercel MVP Launch Readiness Report v1.0** defines the hosting prerequisites, build pipelines, environment configuration parity, Cross-Origin Resource Sharing (CORS) security policies, dependency readiness audit, and go-live validation gates required to deploy the Smart Municipal Assistance System (SMAS) Minimum Viable Product (MVP) cleanly across **Vercel** (frontend client) and **Render** (backend API and service tier).

### 1.2 Objectives
- Establish reproducible, Infrastructure-as-Code deployment configurations in `deployment/` (`render.yaml`, `vercel.json`, and `CORS_Policy_Guidelines.md`).
- Eliminate cross-origin (`CORS`) failures between Vercel preview/staging/production domains and Render API services.
- Audit all package manifests (`backend/package.json`, `frontend/package.json`) and environment templates (`.env.example`) to surface blocking build gaps before MVP launch.
- Enforce government-grade security controls (TLS end-to-end, no committed secrets, strict CORS allowlisting, security headers, and backend-only AI/DB access).
- Provide an actionable pre-launch, launch, and rollback checklist aligned with the repository branch strategy (`feature/*` -> `develop` -> `main`).

### 1.3 MVP Hosting Topology

For the MVP release, responsibilities are split across managed cloud platforms to minimize operational complexity while preserving strict trust boundaries defined in the Security & Access Control Architecture:

| Layer | Directory | Target Platform | Runtime / Build Stack | Public Exposure |
| :--- | :--- | :--- | :--- | :--- |
| **Client Portal (Public, Citizen, Staff, Admin)** | `frontend/` | **Vercel** | React.js + Vite static bundle (`dist/`) | Public HTTPS Edge CDN |
| **Core REST API & AI Gateway** | `backend/` | **Render Web Service** | Node.js + Express.js | Public HTTPS API (`https://<service>.onrender.com`) |
| **AI Chatbot & Face Recognition** | `ai-services/` | **Render (Co-located or Private/Internal Web Service)** | Node.js Gemini client + Python face recognition service | Internal/Backend-authenticated only |
| **Database & Vector Store** | `database/` (schemas/indexes) | **MongoDB Atlas** | Managed MongoDB + Atlas Search + Vector Search | Restricted TLS + Network Allowlist |
| **Object / File Storage** | Cloud Bucket | **AWS S3 (or S3-compatible)** | KMS-encrypted private bucket | Pre-signed / Backend-mediated only |

```mermaid
flowchart LR
    Citizen["Citizen / Staff / Admin Browser"] -->|"HTTPS (TLS 1.3)"| Vercel["Vercel Edge CDN<br/>React + Vite SPA (frontend/)"]
    Vercel -->|"HTTPS REST + CORS Allowlist<br/>X-Request-ID / X-Correlation-ID"| RenderAPI["Render Web Service<br/>Node.js + Express API (backend/)"]
    RenderAPI -->|"Internal Auth / API Key"| RenderAI["Render Service / AI Gateway<br/>Gemini + Face Recognition (ai-services/)"]
    RenderAPI -->|"TLS SRV + FLE"| Atlas["MongoDB Atlas<br/>42 Collections + Vector Search"]
    RenderAPI -->|"HTTPS API"| Gemini["Google Gemini API"]
    RenderAPI -->|"IAM / KMS"| S3["Encrypted File & Log Archive Storage"]
```

---

## 2. Hosting Prerequisites & Environment Matrix

### 2.1 Render Web Service Prerequisites (`backend/`)
1. **GitHub Repository Connection:** Render connected to `F4thim4h4n4/internship` with branch mapping:
   - **Staging Service:** Tracks `develop` branch (`autoDeploy: true`).
   - **Production Service:** Tracks `main` branch (`autoDeploy: true` or manual release gate).
2. **Root Directory Isolation:** Must be set to `backend` so Render runs `npm ci` and `npm start` inside `backend/` rather than the repository root.
3. **Node.js Version Pinning:** Add `"engines": { "node": ">=20.11.0 <23.0.0" }` to `backend/package.json` (or `.nvmrc` in `backend/`) so Render does not drift across Node major versions, especially given `bcrypt` native bindings (`^6.0.0`).
4. **Reverse Proxy Trust:** Render terminates TLS at its load balancer and forwards `X-Forwarded-For` and `X-Forwarded-Proto`. Express **must** set `app.set('trust proxy', 1)` so `express-rate-limit` and Morgan/Winston IP extraction log the real client IP rather than Render's internal proxy IP.
5. **Health Check Endpoint:** Render requires a fast, unauthenticated `GET /healthz` endpoint returning `HTTP 200` within 5 seconds, excluded from verbose Morgan logging per [Logging_Infrastructure_Architecture_v1.0.md](file:///c:/Users/muham/OneDrive/Documents/internship/github-internship/docs/03-Security-Architecture/Logging_Infrastructure_Architecture_v1.0.md).
6. **Plan & Ephemeral Filesystem Consideration:**
   - Render's **Free** tier spins down after 15 minutes of inactivity (causing 30–50s cold starts that break demo/citizen UX and trigger CORS/timeout perception errors in browsers). **Starter plan (or higher)** is strongly recommended for Staging/Production demos.
   - Render web services use an **ephemeral local filesystem** unless a persistent disk is attached. While Winston writes to `logs/` during runtime, production Render deployments should also stream structured JSON logs to `stdout` so Render's log drain / external aggregators retain logs across container restarts.

### 2.2 Vercel Client Deployment Prerequisites (`frontend/`)
1. **Root Directory Isolation:** Set Vercel **Root Directory** to `frontend`.
2. **Build & Output Settings:**
   - Framework Preset: `Vite`
   - Install Command: `npm ci`
   - Build Command: `npm run build`
   - Output Directory: `dist`
3. **SPA Routing Fallback:** React Router client-side routes (`/citizen/grievances`, `/staff/attendance`, `/admin/triage`) must rewrite to `/index.html` via [vercel.json](file:///c:/Users/muham/OneDrive/Documents/internship/github-internship/deployment/vercel.json); otherwise direct navigation or page refresh returns Vercel `404 NOT_FOUND`.
4. **Build-Time Variable Injection:** Vite embeds `VITE_*` variables statically into `dist/` at build time. Changing `VITE_API_BASE_URL` in the Vercel dashboard requires triggering a **redeploy** for changes to take effect.
5. **Biometric Webcam Security Context:** Browser `navigator.mediaDevices.getUserMedia()` for the Staff Face Attendance Scanner requires **HTTPS** (provided automatically by Vercel) and an explicit `Permissions-Policy: camera=(self)` header (configured in `deployment/vercel.json`).

### 2.3 MongoDB Atlas Network & TLS Prerequisites
1. **Cluster Tier & TLS:** MongoDB Atlas cluster with TLS enforced on all connections (`mongodb+srv://...`).
2. **Least-Privilege DB User:** Application user granted `readWrite` on `municipality_db` only (never Atlas Project Owner / Admin credentials).
3. **Network Allowlist Strategy:**
   - **Render Starter/Standard:** Add Render's static outbound IP addresses (published per region in Render Dashboard) to MongoDB Atlas IP Access List.
   - **Avoid `0.0.0.0/0` in Production:** Only acceptable temporarily during initial MVP sandbox testing if static outbound IPs are unavailable; must be replaced by Render outbound IP allowlisting or VPC peering before municipal go-live.

### 2.4 Environment Variable Parity Matrix

Cross-checking the repository's `.env.example`, `backend/.env.example`, `frontend/.env.example`, `ai-services/.env.example`, and `docs/environment-configuration.md` reveals minor naming/default differences that must be standardized before MVP deployment:

| Variable | Scope | Local Default | Staging (Render/Vercel) | Production (Render/Vercel) | Parity Notes |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `NODE_ENV` | Backend (Render) | `development` | `production` (or `staging`) | `production` | Keep `production` on Render so Express/Mongoose optimizations apply; differentiate via `APP_ENV=staging`. |
| `PORT` | Backend (Render) | `5000` | `10000` (Render injected) | `10000` (Render injected) | App must read `process.env.PORT || 5000` and bind `0.0.0.0`. |
| `MONGODB_URI` | Backend (Render) | Local/Dev Atlas URI | Staging Atlas Cluster URI | Prod Atlas Cluster URI | Secret; never commit. |
| `DB_NAME` | Backend (Render) | `municipality_db` | `municipality_staging` | `municipality_db` | Present in root `.env.example`; missing in `backend/.env.example`. |
| `JWT_SECRET` | Backend (Render) | Dev placeholder | >= 32-byte random hex | >= 32-byte random hex (rotated) | Secret; must differ between Staging and Production. |
| `JWT_EXPIRES_IN` | Backend (Render) | `7d` / `24h` | `15m` (access) / `7d` (refresh) | `15m` (access) / `7d` (refresh) | **Mismatch noted:** `backend/.env.example` specifies `7d`, root `.env.example` specifies `24h`. Align to short-lived access JWT + `auth_sessions` refresh token. |
| `CORS_ORIGIN` | Backend (Render) | `http://localhost:3000,http://localhost:5173` | `https://staging-kottakkal.vercel.app` | `https://kottakkal.municipality.gov.in` | Note: Vite defaults to port `5173` while `.env.example` lists `3000`. Support both locally. |
| `CORS_ALLOW_VERCEL_PREVIEWS` | Backend (Render) | `false` | `true` | `false` | New deployment variable enabling scoped Vercel preview URL matching in staging only. |
| `VERCEL_PROJECT_SLUG` | Backend (Render) | *(empty)* | `kottakkal-portal` | *(empty)* | Scopes staging regex so arbitrary third-party `*.vercel.app` sites are still blocked. |
| `LOG_LEVEL` | Backend (Render) | `debug` | `verbose` | `info` | Matches `Logging_Infrastructure_Architecture_v1.0.md`. |
| `GEMINI_API_KEY` | Backend/AI (Render) | Placeholder | Staging API Key | Production API Key | Strictly backend-only; never prefix with `VITE_`. |
| `VITE_API_BASE_URL` | Frontend (Vercel) | `http://localhost:5000/api` | `https://kottakkal-api-staging.onrender.com/api` | `https://api.kottakkal.municipality.gov.in/api` | Must use `https://` in staging/prod to prevent Mixed Content blocks. |
| `VITE_ENABLE_CHATBOT` | Frontend (Vercel) | `true` | `true` | `true` | Feature toggle compiled at build time. |
| `VITE_ENABLE_ATTENDANCE` | Frontend (Vercel) | `true` | `true` | `true` | Feature toggle compiled at build time. |
| `VITE_ENABLE_FILE_TRACKING` | Frontend (Vercel) | `true` | `true` | `true` | Feature toggle compiled at build time. |
| `VITE_DEFAULT_LANGUAGE` | Frontend (Vercel) | `en` | `en` | `en` | Supports `en`, `ml` (Malayalam). |

---

## 3. Render Web Service Configuration & Pipeline

The Infrastructure-as-Code blueprint has been created at [deployment/render.yaml](file:///c:/Users/muham/OneDrive/Documents/internship/github-internship/deployment/render.yaml).

### 3.1 Key Pipeline Decisions
- **Build Command:** `npm ci --omit=dev` ensures deterministic installs from `backend/package-lock.json` while excluding dev/test dependencies.
- **Start Command:** `npm start` (requires adding `"start": "node src/server.js"` or `"node src/app.js"` in `backend/package.json`).
- **Region Selection:** `singapore` (closest Render region to Kerala/India municipal users and Mumbai/Singapore MongoDB Atlas clusters, minimizing round-trip database latency).
- **Graceful Shutdown:** Render sends `SIGTERM` during zero-downtime deploys and allows up to 30 seconds before `SIGKILL`. The Node.js server must handle `SIGTERM` by closing the HTTP server, flushing Winston log transports, and closing the Mongoose connection cleanly.

### 3.2 Required Health Endpoints (`backend/`)
To integrate cleanly with Render zero-downtime deployments:
- `GET /healthz`: Lightweight liveness probe returning `200 OK` (`{ status: "ok", uptime: process.uptime() }`) without querying MongoDB.
- `GET /readyz`: Readiness probe verifying `mongoose.connection.readyState === 1`, returning `200 OK` when ready or `503 Service Unavailable` during startup/failover.

---

## 4. Vercel Client Deployment Configuration

The Vercel configuration blueprint has been created at [deployment/vercel.json](file:///c:/Users/muham/OneDrive/Documents/internship/github-internship/deployment/vercel.json).

### 4.1 Routing & Caching Rules
- **SPA Rewrite:** All non-file routes rewrite to `/index.html` so React Router handles deep links cleanly.
- **Static Asset Immutability:** Vite outputs content-hashed bundles under `/assets/*`. Setting `Cache-Control: public, max-age=31536000, immutable` maximizes CDN edge hit ratios while guaranteeing instant cache busting on new builds.
- **HTML Entry Revalidation:** `/index.html` uses `Cache-Control: no-cache, no-store, must-revalidate` so browsers always fetch the latest manifest after a deployment.

### 4.2 Edge Security Headers
Configured in `deployment/vercel.json`:
- `Strict-Transport-Security`: Enforces HTTPS for 2 years with subdomains.
- `X-Frame-Options: DENY`: Prevents clickjacking of citizen/admin portals.
- `X-Content-Type-Options: nosniff`: Prevents MIME-type confusion.
- `Referrer-Policy: strict-origin-when-cross-origin`: Prevents leaking query tokens or file tracking IDs in `Referer` headers to external sites.
- `Permissions-Policy: camera=(self), geolocation=(self), microphone=()`: Restricts camera and GPS access exclusively to the municipal origin (required for Staff Face Attendance and Complaint GPS tagging) while disabling microphone access.

---

## 5. CORS Policy Guidelines & Cross-Origin Security

Because the React frontend on Vercel (`https://*.vercel.app` or custom `.gov.in` domain) communicates with the Node.js API on Render (`https://*.onrender.com` or `api.*` custom domain), every state-changing or credentialed browser request triggers CORS checks and `OPTIONS` preflight requests.

The complete specification and Express middleware code are maintained in [deployment/CORS_Policy_Guidelines.md](file:///c:/Users/muham/OneDrive/Documents/internship/github-internship/deployment/CORS_Policy_Guidelines.md).

### 5.1 Core Rules Summary
1. **Strict Origin Allowlist:** `Access-Control-Allow-Origin` must dynamically echo only validated origins from `CORS_ORIGIN`. Wildcard `*` is forbidden because `credentials: true` is enabled.
2. **Staging Vercel Preview Handling:** Vercel creates unique URLs per PR/commit (`https://<project>-git-<branch>-<scope>.vercel.app`). In **Staging only** (`NODE_ENV !== 'production'` and `CORS_ALLOW_VERCEL_PREVIEWS=true`), the CORS origin callback validates against a strict project-scoped regex (`^https://<VERCEL_PROJECT_SLUG>(-[a-z0-9-]+)?\.vercel\.app$`) so staging PR previews work without opening the API to unrelated Vercel apps.
3. **Production Lockdown:** In Production, `CORS_ALLOW_VERCEL_PREVIEWS` must be `"false"`. Only exact production origin(s) in `CORS_ORIGIN` are permitted.
4. **Tracing & Auth Header Support:** `allowedHeaders` must permit `Authorization`, `Content-Type`, `X-Request-ID`, `X-Correlation-ID`, and `Accept-Language`. `exposedHeaders` must expose `X-Request-ID`, `X-Correlation-ID`, `X-RateLimit-Remaining`, and `X-RateLimit-Reset`.
5. **Middleware Ordering:** `cors(buildCorsOptions(securityLogger))` must be mounted **before** JWT authentication and rate-limiting middlewares so browser `OPTIONS` preflight requests receive `204 No Content` with valid CORS headers instead of `401 Unauthorized`.
6. **CORS Rejection Auditing:** Rejected origins trigger `securityLogger.warn` (`SEC-CORS-001`) with `requestId` and `correlationId`.

---

## 6. Build Dependency Verification & Gap Audit

An inspection of the current repository files on `feature/backend` reveals that **application code and build dependencies are not yet populated** (consistent with the Phase 1/2 architecture-first gate in `docs/PROJECT_ROADMAP.md` and `docs/ARCHITECTURE_REVIEW_CHECKLIST.md`). The following table documents the exact verified state and the blocking gaps that must be resolved before running Render/Vercel builds.

### 6.1 Backend Dependency Audit (`backend/package.json`)

**Verified Current State:**
- `scripts`: `{}` *(empty)*
- `dependencies`: `bcrypt` (`^6.0.0`), `mongodb` (`^7.4.0`), `mongoose` (`^9.7.3`)
- `devDependencies`: `dotenv` (`^17.4.2`)
- `backend/src/app.js`: Placeholder comment only.

| Audit Item | Current Status | Severity | Required Action Before Render Build |
| :--- | :---: | :---: | :--- |
| **Start & Lint Scripts** | Missing (`{}`) | **Blocker** | Add `"start": "node src/server.js"`, `"dev": "nodemon src/server.js"`, `"lint": "eslint ."`, `"test": "..."` to `backend/package.json`. |
| **Core Web & Security Packages** | Not Installed | **Blocker** | Install `express`, `cors`, `helmet`, `express-rate-limit`, `jsonwebtoken`, `cookie-parser`, `compression`. |
| **Logging Packages (TASK-INF-008)** | Not Installed | **Blocker** | Install `winston`, `winston-daily-rotate-file`, `morgan` as specified in `Logging_Infrastructure_Architecture_v1.0.md`. |
| **Validation & File Upload** | Not Installed | **High** | Install `joi` or `zod` (request validation) and `multer` (attachment/proof handling with MIME/size guards). |
| **`dotenv` Placement** | In `devDependencies` | **Medium** | On Render (`npm ci --omit=dev`), `dotenv` is skipped. Either move `dotenv` to `dependencies` or guard import: `if (process.env.NODE_ENV !== 'production') require('dotenv').config();`. |
| **Node.js `engines` Field** | Missing | **Medium** | Add `"engines": { "node": ">=20.11.0 <23.0.0" }` to prevent `bcrypt` native ABI mismatches on Render. |
| **Utility Scripts in `backend/`** | Present (`extract_docs.js`, `list_dbs.js`) | **Low** | Verify utility scripts are excluded from production runtime startup and do not expose local paths or DB listings. |

### 6.2 Frontend Dependency Audit (`frontend/package.json`)

**Verified Current State:**
- `scripts`: `{}` *(empty)*
- `dependencies`: `{}` *(empty)*
- `devDependencies`: `{}` *(empty)*
- `frontend/src/App.jsx`: Placeholder comment only.

| Audit Item | Current Status | Severity | Required Action Before Vercel Build |
| :--- | :---: | :---: | :--- |
| **Build & Lint Scripts** | Missing (`{}`) | **Blocker** | Add `"dev": "vite"`, `"build": "vite build"`, `"preview": "vite preview"`, `"lint": "eslint ."`. |
| **React & Router Packages** | Not Installed | **Blocker** | Install `react`, `react-dom`, `react-router-dom`, `axios` (or fetch wrapper configured with `VITE_API_BASE_URL` and `withCredentials`). |
| **Vite Toolchain** | Not Installed | **Blocker** | Install `vite`, `@vitejs/plugin-react` in `devDependencies`. |
| **Vercel Config Placement** | In `deployment/vercel.json` | **High** | When Vercel Root Directory is set to `frontend`, copy or symlink `deployment/vercel.json` to `frontend/vercel.json` so Vercel reads SPA rewrites and security headers automatically. |

### 6.3 AI Services Dependency Audit (`ai-services/`)
- `ai-services/chatbot/geminiClient.js` exists on `feature/ai`, while `ai-services/` currently lacks a standalone `package.json` or `requirements.txt`.
- **Action Required:** Confirm whether the Gemini chatbot runs in-process inside `backend/` (via Express AI Gateway routes) or as a separate Render service; ensure `ai-services` dependencies (`@google/genai` / Python face recognition packages) have locked manifest files (`package-lock.json` / `requirements.txt`) before container/service deployment.

---

## 7. Deployment Pipelines & Git Branch Promotion Flow

Deployment automation follows the mandatory branch promotion workflow documented in `CONTRIBUTING.md` and `docs/BRANCH_STRATEGY.md`:

```mermaid
sequenceDiagram
    autonumber
    actor Dev as Developer (feature/backend / feature/frontend)
    participant GH as GitHub PR & Lint Checks
    participant Develop as develop Branch
    participant Staging as Staging (Vercel Preview + Render Staging)
    participant Main as main Branch
    participant Prod as Production (Vercel Prod + Render Prod)

    Dev->>GH: Push feature branch & open PR -> develop
    GH->>GH: Run npm run lint & secret scan
    GH-->>Develop: Merge after peer review
    Develop->>Staging: Auto-deploy Frontend (Vercel) & Backend (Render)
    Staging->>Staging: Smoke test /healthz, CORS preflight, Login, DB Atlas TLS
    Develop->>GH: Open Release PR: develop -> main
    GH-->>Main: Merge after QA & Security sign-off
    Main->>Prod: Deploy Vercel Production & Render Production
```

### 7.1 Pipeline Guardrails
1. **No Direct Pushes to `main`:** Protected branch rules require PR approval from `develop`.
2. **Pre-Commit & CI Lint Gate:** `npm run lint` must pass in `backend/` and `frontend/` prior to PR merge.
3. **Secret Scanning Gate:** GitHub Secret Scanning / pre-commit checks must confirm zero `.env` files, `MONGODB_URI` strings, `JWT_SECRET` keys, or `GEMINI_API_KEY` values are committed.

---

## 8. Security, Privacy & Compliance Controls for Launch

Aligned with [Security_Access_Control_Architecture_Document.md](file:///c:/Users/muham/OneDrive/Documents/internship/github-internship/docs/architecture/security/Security_Access_Control_Architecture_Document.md):

1. **End-to-End TLS:** Vercel enforces HTTPS on all frontend edges; Render enforces HTTPS on API endpoints; MongoDB Atlas enforces TLS in transit. No plain `http://` calls are permitted in staging or production.
2. **Cookie vs. Bearer Token Cross-Site Policy:** Because Vercel (`*.vercel.app`) and Render (`*.onrender.com`) are different eTLD+1 sites (cross-site under browser SameSite rules), any `HttpOnly` refresh cookie **must** set `Secure: true`, `HttpOnly: true`, `SameSite: 'none'`, and Express must have `app.set('trust proxy', 1)` so `Secure` cookies are issued behind Render's TLS terminator. Alternatively, custom subdomains under `municipality.gov.in` (`portal.municipality.gov.in` and `api.municipality.gov.in`) convert requests to **same-site**, allowing stricter `SameSite=Lax` or `SameSite=Strict`.
3. **Rate Limiting & DoS Protection:** Apply `express-rate-limit` on `/api/v1/auth/*`, `/api/v1/public/*`, `/api/v1/chatbot/*`, `/api/v1/uploads/*`, and `/api/v1/reports/export` before launch.
4. **NoSQL Injection & Sanitization:** Validate ObjectIds, strip `$` / `.` MongoDB operators from request queries/bodies, and enforce `helmet()` secure headers on Render alongside edge headers on Vercel.
5. **Biometric & AI Safety Boundaries:** `GEMINI_API_KEY` and biometric encryption keys remain exclusively on backend/AI services. Frontend never communicates directly with Gemini or MongoDB Atlas.

---

## 9. Pre-Launch, Launch & Rollback Checklists

### 9.1 Pre-Launch Build & Dependency Gate
- [ ] Populate `backend/package.json` with `express`, `cors`, `helmet`, `winston`, `winston-daily-rotate-file`, `morgan`, `jsonwebtoken`, `express-rate-limit`, `start`, and `lint` scripts.
- [ ] Pin Node.js runtime via `engines` in `backend/package.json` and commit updated `backend/package-lock.json`.
- [ ] Populate `frontend/package.json` with `react`, `react-dom`, `react-router-dom`, `vite`, `@vitejs/plugin-react`, `build`, and `lint` scripts.
- [ ] Copy `deployment/vercel.json` to `frontend/vercel.json` once `frontend/` application scaffolding begins.
- [ ] Guard `dotenv` initialization so production builds using `npm ci --omit=dev` do not fail if `dotenv` remains in `devDependencies`.

### 9.2 Staging CORS & Hosting Verification Gate
- [ ] Render Staging service deployed from `develop` with `Root Directory: backend` and `Health Check Path: /healthz`.
- [ ] Vercel Staging/Preview deployed from `develop` with `Root Directory: frontend` and `VITE_API_BASE_URL` pointing to Render Staging HTTPS URL.
- [ ] Run browser preflight test (`OPTIONS` + `POST` with `Authorization` and `X-Correlation-ID` headers) from Vercel Preview domain to Render Staging -> confirm `204` / `200` and exact `Access-Control-Allow-Origin` header match.
- [ ] Run negative CORS test from unauthorized origin (e.g., `https://evil.example.com`) -> confirm `403` rejection and `SEC-CORS-001` entry in `security.log`.
- [ ] Verify React deep-link refresh (e.g., `/citizen/grievances`) resolves without Vercel `404`.

### 9.3 Production Launch Gate
- [ ] `CORS_ALLOW_VERCEL_PREVIEWS` set to `"false"` in Render Production; `CORS_ORIGIN` set strictly to the production frontend origin(s).
- [ ] Production `JWT_SECRET`, `MONGODB_URI`, and `GEMINI_API_KEY` rotated and stored exclusively in Render Secret Environment Variables.
- [ ] MongoDB Atlas IP Allowlist restricted to Render Production outbound IPs (remove temporary `0.0.0.0/0` if used in dev/staging).
- [ ] Verify `GET /healthz` and `GET /readyz` return `200 OK` after Render Production deploy.
- [ ] Verify webcam permission prompt works on HTTPS Production Vercel URL for Staff Attendance Scanner (`Permissions-Policy: camera=(self)`).

### 9.4 Rollback Plan
1. **Frontend Rollback (Vercel):** Instant 1-click **Promote Previous Deployment** in Vercel Dashboard (under 30 seconds).
2. **Backend Rollback (Render):** Trigger **Rollback to Previous Deploy** in Render Dashboard Events tab; if a schema/index migration occurred, execute corresponding down-migration script from `database/migrations/` before traffic restoration.
3. **CORS Emergency Hotfix:** Update `CORS_ORIGIN` in Render Environment Variables and trigger a config-only restart (no code rebuild required).

---

## 10. Final MVP Launch Readiness Verdict

### 10.1 Strengths
- **Deployment Configurations Prepared:** `deployment/render.yaml`, `deployment/vercel.json`, and `deployment/CORS_Policy_Guidelines.md` provide complete, security-hardened blueprints ready for immediate use.
- **Strong Environment Hygiene:** `.gitignore` properly excludes all `.env*` files, logs, keys, and backups; environment variable templates exist across all modules.
- **Security-First CORS & Headers:** Wildcard origins are banned, Vercel staging preview URLs are safely project-scoped, and edge security headers (`HSTS`, `X-Frame-Options`, `Permissions-Policy`) are explicitly defined.

### 10.2 Current Blockers & Risks Observed
1. **Unpopulated Application Entrypoints & Dependencies (Blocker):** `backend/src/app.js` and `frontend/src/App.jsx` are still architecture-phase placeholders, and `backend/package.json` / `frontend/package.json` lack Express, React, Vite, Winston, Morgan, CORS, and `start`/`build`/`lint` scripts. Builds on Render and Vercel will fail until implementation dependencies are added.
2. **Missing `MASTER_ARCHITECTURE_v1.md`:** Referenced by `TASK-INF-009` metadata, though not yet present in `docs/02-System-Architecture/`.
3. **Render Free-Tier Cold Starts & Ephemeral Logs:** Using Render Free tier for MVP demos risks 30–50s cold-start timeouts and loss of local Winston log files upon container restarts unless Starter tier + stdout log streaming are used.
4. **Environment Variable Minor Drift:** `JWT_EXPIRES_IN` (`24h` vs `7d`) and local port (`3000` vs `5173`) differ across `.env.example` files and should be harmonized during backend implementation.

### 10.3 Final Verdict

**VERDICT: DEPLOYMENT PIPELINE & CORS ARCHITECTURE APPROVED — CONDITIONAL ON APPLICATION BUILD & DEPENDENCY INSTALLATION**

All infrastructure configuration blueprints, Render/Vercel hosting prerequisites, and production CORS policies for `TASK-INF-009` are complete and ready. Actual cloud deployment execution should proceed as soon as the Phase 6 application implementation tasks populate `backend/package.json`, `frontend/package.json`, and the `/healthz` + CORS middleware entrypoints.

---

*Prepared by: Adithyan N + Muhammad Sanish*  
*Task Reference: TASK-INF-009 (Infrastructure — Deployment Preparation)*
