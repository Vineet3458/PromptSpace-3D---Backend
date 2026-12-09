# PromptSpace 3D — Server

Backend API repository for **PromptSpace 3D**, built with Node.js, Express, and TypeScript.

> **Current Status:** Step 0 — Project Setup & Skeleton Only.

## Prerequisites

- **Node.js** `>= 20.0.0` (verified on `v26.14.0`)
- **pnpm** `>= 9.0.0` (verified on `12.26.0`)

## Setup

1. Install dependencies:

   ```bash
   pnpm install
   ```

2. Optionally copy `.env.example` to `.env` (defaults are safe for local Step 0 development):

   ```bash
   cp .env.example .env
   ```

## Available Scripts

| Command             | Description                                                                |
| ------------------- | -------------------------------------------------------------------------- |
| `pnpm dev`          | Start the backend API dev server with watch mode (`http://localhost:4000`) |
| `pnpm build`        | Compile TypeScript to `dist/`                                              |
| `pnpm start`        | Run the compiled server from `dist/server.js`                              |
| `pnpm typecheck`    | Run TypeScript typechecking without emitting files                         |
| `pnpm lint`         | Run ESLint                                                                 |
| `pnpm format`       | Format files with Prettier                                                 |
| `pnpm format:check` | Verify formatting without modifying files                                  |

## Verification Endpoints (Step 0)

- **Health Check:** `GET http://localhost:4000/api/health`
