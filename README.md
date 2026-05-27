# ALINE Backend

## Overview

ALINE — Automated Label Inspection Engine adalah backend untuk verifikasi material farmasi berbasis OCR, validasi rule-based, AI explanation, realtime updates, dan report generation. Repo ini berisi FastAPI untuk pipeline AI/reporting, Express untuk REST CRUD dan Socket.IO, Nginx sebagai reverse proxy, serta Redis untuk cache OCR.

## Prerequisites

- Docker
- Docker Compose
- Supabase project dengan Auth, PostgreSQL, dan Storage

## Setup

```bash
git clone <repository-url>
cd aline-backend
cp .env.example .env
```

Isi nilai environment di `.env`, terutama Supabase keys, JWT secret, Azure credentials, frontend URL, dan `INTERNAL_SECRET`.

Jalankan stack:

```bash
docker-compose up --build
```

## Jalankan Schema

Di Supabase SQL Editor, jalankan file berikut secara berurutan:

1. `supabase/schema.sql`
2. `supabase/auth_tables.sql`

Pastikan RLS policy, enum, helper function, dan storage bucket yang dibutuhkan sudah tersedia sebelum menjalankan backend.

## Port Mapping

- Nginx: `80`
- FastAPI: `8000` internal Docker network
- Express: `3001` internal Docker network
- Redis: `6379` internal Docker network

Traffic eksternal masuk melalui Nginx:

- `/api/ai/*` ke FastAPI
- `/api/*` ke Express
- `/socket.io/*` ke Express Socket.IO

## Struktur Repo

```text
aline-backend/
├── fastapi/        # AI pipeline, OCR, validation, reports
├── express/        # REST API, auth routes, CRUD, Socket.IO
├── nginx/          # Reverse proxy config
├── supabase/       # Schema, auth extension, migrations
├── docs/           # Dokumentasi teknis
└── docker-compose.yml
```

## API Docs

Lihat dokumentasi API di [docs/api_reference.md](docs/api_reference.md).

## Auth Flow

Lihat catatan Supabase Auth dan `public.users` di [docs/auth-flow.md](docs/auth-flow.md).
