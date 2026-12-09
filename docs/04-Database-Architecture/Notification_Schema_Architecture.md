# SmartCity System Notification Schema (TASK-DB-010)

## Overview

Implements `Notification` (`backend/models/Notification.js` and proxy `backend/src/models/Notification.js`) for the `notifications` collection, integrating with `User` (`TASK-DB-001`).

## Features

- Role-agnostic target user reference (`userId`, `ref: 'User'`) validated via pre-save `User.exists()`.
- Trimmed, non-empty `title` (2–150 chars) and `message` (2–1000 chars).
- Read/unread tracking (`isRead` default `false`, automatic `readAt` synchronization via `markRead()`, `markUnread()`, `markAsRead()`, and `markAllAsRead()`).
- Efficient unread query index `{ userId: 1, isRead: 1, createdAt: -1 }` plus filtering by `type` and v4.0 AI traceability fields (`source_system`, `event_type`, `severity`, `review_queue_id`, `ai_audit_log_id`, `correlation_id`).
