# CORS Policy Guidelines — Render & Vercel Deployment

**Project:** Smart Municipal Citizen Assistance and Staff Attendance Management System  
**Task ID:** `TASK-INF-009`  
**Owners:** Adithyan N + Muhammad Sanish  
**Alignment:** `Security_Access_Control_Architecture_Document.md` (Section 11), `Logging_Infrastructure_Architecture_v1.0.md` (Section 5 & Section 9)

---

## 1. Core Security Principles

1. **No Wildcard Origin (`*`) with Credentials:** Because the backend uses authenticated sessions (`Authorization: Bearer <token>` and/or `HttpOnly` refresh cookies), `Access-Control-Allow-Origin: *` is strictly prohibited.
2. **Exact Origin Matching:** Origins must match scheme (`https://` in staging/production), hostname, and port exactly without trailing slashes (e.g., `https://kottakkal-portal.vercel.app`, never `https://kottakkal-portal.vercel.app/`).
3. **Environment Isolation:** Production API services on Render must reject localhost and staging preview origins. Staging API services may allow scoped Vercel preview domains matching the project slug.
4. **Preflight Observability & Security Logging:** Blocked CORS origins must be logged at `warn` level with `requestId`, `correlationId`, `origin`, and `ip` via Winston (`securityLogger`), without leaking internal allowlists in HTTP error responses.

---

## 2. Environment Origin Matrix

| Environment | Frontend Hosting | Allowed `CORS_ORIGIN` Pattern | Dynamic Preview Subdomains | `credentials` |
| :--- | :--- | :--- | :--- | :---: |
| **Development** | Local Vite (`localhost`) | `http://localhost:3000,http://localhost:5173` | Disabled | `true` |
| **Staging** | Vercel Preview / Staging | `https://staging-kottakkal.vercel.app` | Allowed *only* via strict regex `^https://kottakkal-[a-z0-9-]+-[a-z0-9]+\.vercel\.app$` when `CORS_ALLOW_VERCEL_PREVIEWS=true` | `true` |
| **Production** | Vercel Production | `https://kottakkal.municipality.gov.in` (and/or assigned Vercel prod domain) | **Disabled** (`CORS_ALLOW_VERCEL_PREVIEWS=false`) | `true` |

---

## 3. Standard CORS Headers & Methods

| Directive | Approved Value | Purpose |
| :--- | :--- | :--- |
| `methods` | `["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"]` | Restricts HTTP verbs to REST API requirements; blocks `TRACE` / `CONNECT`. |
| `allowedHeaders` | `["Content-Type", "Authorization", "X-Request-ID", "X-Correlation-ID", "Accept-Language"]` | Supports JWT auth, multilingual header (`en`/`ml`), and distributed request tracing. |
| `exposedHeaders` | `["X-Request-ID", "X-Correlation-ID", "X-RateLimit-Remaining", "X-RateLimit-Reset"]` | Allows the React client to display support `requestId` values on errors and respect rate limits. |
| `credentials` | `true` | Required if refresh tokens are delivered via `HttpOnly; Secure; SameSite=None` cookies across Vercel/Render domains. |
| `maxAge` | `86400` (24 hours) | Caches preflight `OPTIONS` responses in browsers, reducing Render latency and cold-start overhead. |
| `optionsSuccessStatus` | `204` | Clean empty response for preflight checks. |

---

## 4. Express CORS Configuration Blueprint

This specification must be mounted **before** route handlers and rate limiters (or immediately after `requestContextMiddleware` so `req.id` and `req.correlationId` exist for CORS rejection logs).

```javascript
// Blueprint: backend/src/config/cors.js
const cors = require('cors');

function buildCorsOptions(securityLogger) {
  const rawOrigins = process.env.CORS_ORIGIN || '';
  const exactAllowlist = new Set(
    rawOrigins
      .split(',')
      .map((origin) => origin.trim().replace(/\/+$/, ''))
      .filter(Boolean)
  );

  const allowVercelPreviews =
    process.env.NODE_ENV !== 'production' &&
    process.env.CORS_ALLOW_VERCEL_PREVIEWS === 'true';

  const vercelSlug = process.env.VERCEL_PROJECT_SLUG || '';
  const previewRegex = vercelSlug
    ? new RegExp(`^https://${vercelSlug}(-[a-z0-9-]+)?\\.vercel\\.app$`)
    : null;

  return {
    origin(origin, callback) {
      // Allow server-to-server, curl/health checks, or same-origin calls with no Origin header
      if (!origin) {
        return callback(null, true);
      }

      const normalized = origin.replace(/\/+$/, '');
      if (exactAllowlist.has(normalized)) {
        return callback(null, true);
      }

      if (allowVercelPreviews && previewRegex && previewRegex.test(normalized)) {
        return callback(null, true);
      }

      if (securityLogger) {
        securityLogger.warn('CORS origin rejected', {
          eventCode: 'SEC-CORS-001',
          blockedOrigin: normalized
        });
      }

      const err = new Error('Origin not allowed by CORS policy');
      err.statusCode = 403;
      return callback(err, false);
    },
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: [
      'Content-Type',
      'Authorization',
      'X-Request-ID',
      'X-Correlation-ID',
      'Accept-Language'
    ],
    exposedHeaders: [
      'X-Request-ID',
      'X-Correlation-ID',
      'X-RateLimit-Remaining',
      'X-RateLimit-Reset'
    ],
    credentials: true,
    maxAge: 86400,
    optionsSuccessStatus: 204
  };
}

module.exports = { buildCorsOptions, cors };
```

---

## 5. Staging & Production Troubleshooting Playbook

| Symptom | Root Cause | Resolution |
| :--- | :--- | :--- |
| `No 'Access-Control-Allow-Origin' header is present` on Vercel Preview | Preview URL changes per commit (`<slug>-git-<branch>-<team>.vercel.app`) and is missing from `CORS_ORIGIN`. | Enable `CORS_ALLOW_VERCEL_PREVIEWS=true` and set `VERCEL_PROJECT_SLUG` in Render **Staging** only. |
| `The value of the 'Access-Control-Allow-Origin' header must not be '*'` | `CORS_ORIGIN=*` used alongside `credentials: true`. | Replace `*` with explicit comma-separated origins in Render env vars. |
| `Request header field x-correlation-id is not allowed` | Custom tracing headers omitted from `allowedHeaders`. | Add `X-Request-ID` and `X-Correlation-ID` to `allowedHeaders`. |
| Preflight `OPTIONS` fails with `401 Unauthorized` | JWT auth middleware ran before `app.use(cors(...))`. | Mount `cors` middleware **above** authentication and RBAC middlewares in `app.js`. |
| Trailing slash mismatch (`https://app.vercel.app/` vs `https://app.vercel.app`) | Admin added trailing `/` in Render environment variable. | Normalize origins via `.replace(/\/+$/, '')` and enforce no-slash convention in `.env.example`. |
| Cookies dropped between Vercel and Render | Cross-site cookie lacks `SameSite=None; Secure` and `app.set('trust proxy', 1)`. | Enable `trust proxy` on Express (required behind Render's TLS proxy) and set `SameSite=None; Secure; HttpOnly`. |
