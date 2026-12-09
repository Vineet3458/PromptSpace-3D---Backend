# PromptSpace 3D — Server

Backend API repository for **PromptSpace 3D**, built with Node.js, Express 5, TypeScript, Zod, and Mongoose (MongoDB Community Edition).

> **Current Status:** Step 6 — Backend API Foundation & MongoDB Persistence.

## Prerequisites

- **Node.js** `>= 20.0.0` (verified on `v26.14.0`)
- **pnpm** `>= 9.0.0` (verified on `12.26.0`)
- **MongoDB Community Edition** (local `mongod` or `docker compose up -d` via `docker-compose.yml`)

## Setup

1. Install dependencies:

   ```bash
   pnpm install
   ```

2. Copy `.env.example` to `.env`:

   ```bash
   cp .env.example .env
   ```

3. Optionally start local MongoDB Community Edition with Docker Compose:

   ```bash
   docker compose up -d
   ```

   _(If MongoDB is not running, the server still starts and reports `database: "disconnected"` on `/api/health`, returning `503 DATABASE_UNAVAILABLE` on database routes. Automated integration tests use `mongodb-memory-server`.)_

## Available Scripts

| Command             | Description                                                                |
| ------------------- | -------------------------------------------------------------------------- |
| `pnpm dev`          | Start the backend API dev server with watch mode (`http://localhost:4000`) |
| `pnpm build`        | Compile TypeScript to `dist/`                                              |
| `pnpm start`        | Run the compiled server from `dist/server.js`                              |
| `pnpm test`         | Run Vitest + Supertest + MongoMemoryServer integration tests               |
| `pnpm typecheck`    | Run TypeScript typechecking without emitting files                         |
| `pnpm lint`         | Run ESLint                                                                 |
| `pnpm format`       | Format files with Prettier                                                 |
| `pnpm format:check` | Verify formatting without modifying files                                  |

## Endpoints

- **Health Check:** `GET http://localhost:4000/api/health`
- **OpenAPI Spec:** `GET http://localhost:4000/api/docs.json`
- **Swagger UI Docs:** `http://localhost:4000/api/docs`
- **Projects CRUD:** `GET/POST /api/projects`, `GET/PUT/DELETE /api/projects/:projectId`
