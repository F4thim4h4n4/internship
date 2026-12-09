# TASK-DB-012: Chatbot Session Schema Architecture (`chatbot_sessions`)

- **Model**: `ChatbotSession` (`backend/models/ChatbotSession.js`, proxy `backend/src/models/ChatbotSession.js`)
- **Collection**: `chatbot_sessions`
- **Dependency**: `User` (`TASK-DB-001`)

## Schema Design

- **`sessionId`**: Required, unique, immutable server-generated ID (`CHAT-<uuid>`), never trusting client-supplied IDs in `createSession()`.
- **`citizenId` & Ownership**: ObjectId referencing `User` (verified via `pre('save')` when DB connected or `$locals.userModel`), required unless `isAnonymous === true`. Query helpers enforce `citizenId` matching for authenticated sessions.
- **Embedded `messages` Array**:
  - Supports `role` enum (`user`, `assistant`, `system`), role-specific `queryMessage` / `aiResponse`, `timestamp`, `language` (`en`, `ml`), `status` (`Pending`, `Completed`, `Failed`), optional per-message `tokenUsage`, and `ragSources`.
  - Preserves English and Malayalam Unicode (including ZWJ/ZWNJ characters) while stripping unsafe control chars and redacting accidental credential/API key/JWT strings.
- **Token Usage (`tokenUsage`)**: Non-negative integers (`promptTokens`, `completionTokens`, `totalTokens`) with `totalTokens === promptTokens + completionTokens` validation and atomic `$inc` updates in `appendAssistantResponse()`.
- **RAG Sources (`ragSources`)**: Non-empty validated storage path references with deduplication (`documentPath`, `documentName`, `pageNumber`, `chunkId`, `retrievedAt`). `toCitizenSafeJSON()` masks internal server filesystem roots.

## TTL Retention Policy & Indexes

- **TTL Index**: `{ expiresAt: 1 }` with `{ expireAfterSeconds: 0 }` at the **session level** (not message timestamps).
- **Retention Policy**: Defaults to **180 days (6 months)** per `SmartCity_DB_Architecture_v4.0_AI_Extension_Updated.md`, configurable via `CHATBOT_SESSION_RETENTION_DAYS`.
- **Application Expiry Checks**: Because MongoDB's TTL background monitor runs asynchronously (~60s cycles), `findBySessionId`, `findSessionsByCitizen`, `findActiveSessions`, `appendUserMessage`, and `appendAssistantResponse` explicitly filter `expiresAt > now`, `isActive: true`, and `status !== 'expired'`.
- **Indexes**: `{ sessionId: 1 }` (unique), `{ citizenId: 1 }`, `{ lastActivityAt: -1 }`, `{ expiresAt: 1 }` (TTL), `{ citizenId: 1, lastActivityAt: -1 }`, `{ status: 1, lastActivityAt: -1 }`, `{ correlationId: 1 }` (sparse).
