# TASK-DB-011: Audit Log Schema Architecture (`audit_logs`)

- **Model**: `AuditLog` (`backend/models/AuditLog.js`, proxy `backend/src/models/AuditLog.js`)
- **Collection**: `audit_logs`
- **Dependency**: `User` (`TASK-DB-001`)

## Schema Structure

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `operator` | `ObjectId` (`User`) | Conditional | Required unless `isSystemEvent === true`; verified against `User.exists()` when DB connected |
| `isSystemEvent` | `Boolean` | No (default `false`) | Enables system-originated events without fabricating a User ID |
| `action` | `String` | Yes | Uppercase trimmed identifier (`/^[A-Z][A-Z0-9_]*$/`) |
| `endpoint` | `String` | Yes | API path starting with `/` (max 300 chars) |
| `method` | `String` | Yes | Enum: `GET`, `POST`, `PUT`, `PATCH`, `DELETE` |
| `timestamp` | `Date` | Yes | Default `Date.now`; single event timestamp (`timestamps: false`) |
| `eventPayload` | `Mixed` | No | Automatically sanitized via `sanitizePayload()` |
| `ipAddress` | `String` | Yes | Validated IPv4/IPv6 via `net.isIP` (or `'unknown'`); strips `::ffff:` |
| `userAgent` | `String` | No | Trimmed client user agent (max 512 chars) |
| `correlationId` | `String` | No | Optional request/trace correlation ID (max 128 chars) |

## Security & Append-Only Controls

- All schema fields are marked `immutable: true`, and `strict: true` rejects undocumented fields.
- `pre('save')` rejects any save where `!this.isNew` (`ImmutableAuditLogError`).
- Query middleware blocks `updateOne`, `updateMany`, `findOneAndUpdate`, `findByIdAndUpdate`, `replaceOne`, `findOneAndReplace`, `deleteOne`, `deleteMany`, `findOneAndDelete`, `findByIdAndDelete`, and `findOneAndRemove`.
- Document middleware `pre('deleteOne', { document: true, query: false })` blocks instance deletion.
- `sanitizePayload()` redacts sensitive keys (`password`, `passwordHash`, `token`, `secret`, `apiKey`, `authorization`, `cookie`, `aadhaar`, `biometric`, `embedding`, etc.), inline `data:` base64 URIs, binary `Buffer` values, and oversized strings/depth.
- `extractClientIp(req)` reads Express `req.ip` (respecting `trust proxy`) rather than trusting raw `x-forwarded-for` headers.

## Indexes

- `{ operator: 1, timestamp: -1 }`
- `{ action: 1, timestamp: -1 }`
- `{ endpoint: 1, method: 1, timestamp: -1 }`
- `{ timestamp: -1 }`
- `{ ipAddress: 1, timestamp: -1 }`
- `{ correlationId: 1 }` (`sparse: true`)
