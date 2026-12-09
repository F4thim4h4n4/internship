# SmartCity Department Schema & Employee Mapping Guide (TASK-DB-004)

## Overview

This document outlines the `departments` collection schema, staff allocation rules, `User` schema integration, indexing strategy, query helpers, and idempotent seeding implemented in **TASK-DB-004**.

## Files

- `backend/models/Department.js` (+ proxy `backend/src/models/Department.js`)
- `backend/models/User.js` (optional `department` ObjectId reference + `department_id` virtual alias)
- `backend/seed/departmentSeeder.js` (+ proxy `backend/seeders/departmentSeeder.js`)
- `backend/seed/initDatabase.js` (runs `seedDepartments` after role/permission initialization)
- `backend/tests/department.test.js`

## Relationships

- `Department.departmentLead` → `User` (`ObjectId` ref `'User'`, optional, validated active staff)
- `Department.staffMembers` → `[User]` (`[ObjectId]` ref `'User'`, unique active staff references)
- `User.department` → `Department` (`ObjectId` ref `'Department'`, optional, `default: null` for citizens)

## Primary Municipal Departments

1. `ADMIN` — Administration Department
2. `HEALTH` — Health Department
3. `ENGINEERING` — Engineering Department
4. `REVENUE` — Revenue Department
5. `SANITATION` — Sanitation Department
6. `PUBLIC_WORKS` — Public Works Department

