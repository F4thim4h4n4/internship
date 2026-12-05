# Deployment Configuration Package

**Project:** Smart Municipal Citizen Assistance and Staff Attendance Management System (Kottakkal Municipality)  
**Task ID:** `TASK-INF-009` — Deployment Preparation  
**Maintainers:** Adithyan N, Muhammad Sanish

---

## Contents

| File | Target Platform | Purpose |
| :--- | :--- | :--- |
| [render.yaml](file:///c:/Users/muham/OneDrive/Documents/internship/github-internship/deployment/render.yaml) | Render.com | Infrastructure-as-Code blueprint for `kottakkal-backend-api` (Node.js/Express). |
| [vercel.json](file:///c:/Users/muham/OneDrive/Documents/internship/github-internship/deployment/vercel.json) | Vercel | SPA rewrite rules, immutable asset caching, and HTTP security headers for the React/Vite frontend (`Root Directory: frontend`). |
| [CORS_Policy_Guidelines.md](file:///c:/Users/muham/OneDrive/Documents/internship/github-internship/deployment/CORS_Policy_Guidelines.md) | Express API Gateway | Cross-Origin Resource Sharing policy rules, environment origin matrices, and Express middleware specification. |

## Primary Deliverable Report

The full launch readiness assessment, dependency audit, hosting prerequisites, and go-live checklists are documented in:
- [Render_Vercel_MVP_Launch_Readiness_Report_v1.0.md](file:///c:/Users/muham/OneDrive/Documents/internship/github-internship/docs/02-System-Architecture/Render_Vercel_MVP_Launch_Readiness_Report_v1.0.md)

## Quick Usage Notes

1. **Vercel Setup:** In the Vercel Project Settings, set **Root Directory** to `frontend`. Vercel will automatically detect `deployment/vercel.json` only if copied or referenced at `frontend/vercel.json` during frontend build setup (or configured via Project Root). Ensure all `VITE_*` variables are configured before triggering a build.
2. **Render Setup:** Connect the repository on Render, select **Blueprint** (`deployment/render.yaml`) or manually configure a Web Service with **Root Directory** set to `backend`. Populate all `sync: false` secrets directly in Render's Dashboard.
3. **Security Rule:** Never commit `.env` files, `MONGODB_URI`, `JWT_SECRET`, `GEMINI_API_KEY`, or SMTP credentials into this directory.
