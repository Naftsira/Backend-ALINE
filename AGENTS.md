# AGENTS.md — ALINE Backend

> File ini dibaca otomatis oleh OpenAI Codex sebelum mengerjakan task apapun.
> Jangan hapus atau rename file ini.

---

## Model & Intelligence Level

**Gunakan:** `o3` (bukan o1, bukan GPT-4o)
**Reasoning effort:** `high`

Alasan: backend ini menyentuh auth security, RLS policy, JWT verification, dan rule-based validation yang memerlukan reasoning multi-step yang dalam. o3 dengan reasoning high adalah satu-satunya pilihan yang reliabel untuk tugas seperti ini. Jangan turunkan ke medium kecuali task-nya murni boilerplate (misal: tambah route CRUD sederhana).

Untuk task scaffolding ringan (generate file kosong, rename, format), boleh turunkan ke `o3-mini` dengan reasoning `medium` untuk hemat token.

---

## Konteks Proyek

**Nama:** ALINE — Automated Label Inspection Engine
**Domain:** Verifikasi material farmasi berbasis OCR + AI
**Role kamu:** Backend Engineer (Theo Jesen)
**Repo ini:** `aline-backend` — berjalan di VPS dengan Docker
**Frontend:** Repo terpisah `aline-frontend`, di-deploy ke Vercel

Arsitektur backend terdiri dari dua server yang berjalan di VPS yang sama:
- **FastAPI** (port 8000) — AI pipeline: OCR, validation, report generation, GPT narasi
- **Express** (port 3001) — REST CRUD + Socket.IO realtime
- **Nginx** — reverse proxy, satu pintu masuk semua traffic
- **Redis** — cache hasil OCR
- **Supabase** — database PostgreSQL + Auth + Storage (hosted, bukan self-host)

---

## Struktur Repo

```
aline-backend/
├── fastapi/
│   ├── Dockerfile
│   ├── requirements.txt
│   ├── main.py
│   └── app/
│       ├── api/          → router endpoint (auth, scan, documents, reports, explain)
│       ├── core/         → config, supabase client, redis, security/JWT
│       ├── services/     → azure_ocr, validator, gpt_explainer, report_generator, audit_service
│       ├── models/       → pydantic request/response models
│       ├── templates/    → Jinja2 HTML untuk WeasyPrint PDF
│       └── tests/
├── express/
│   ├── Dockerfile
│   ├── package.json
│   ├── server.js
│   └── src/
│       ├── middleware/   → auth.js (JWT verify), rbac.js (role check), upload.js (multer)
│       ├── routes/       → sessions, documents, users, scans, reports
│       ├── sockets/      → Socket.IO namespace + session room handler
│       └── services/     → supabase.js, storage.js, auditService.js
├── nginx/
│   └── nginx.conf
├── supabase/
│   ├── schema.sql        → schema utama (sudah final, jangan overwrite)
│   ├── auth_tables.sql   → tabel auth extension (sudah final)
│   └── migrations/
├── docker-compose.yml
└── .env.example
```

---

## Database Schema

### Tables yang sudah ada (JANGAN ubah struktur kecuali diminta)

```
companies           → hierarki company (parent_id self-ref)
users               → extend auth.users, kolom: role, company_id, last_login_at, failed_attempts, locked_until
user_invitations    → invitation-based registration, kolom: token, status, expires_at
user_sessions       → audit layer sesi aktif, kolom: jwt_jti, ip_address, is_active
documents           → metadata PO & CoA, kolom: doc_type, parsed_data (JSONB), parse_status
verification_sessions → satu session = satu shipment PO
scan_results        → hasil scan tiap label: extracted_fields (JSONB), confidence_score, initial_status, final_status
audit_logs          → IMMUTABLE — tidak ada UPDATE/DELETE policy, insert via service_role only
reports             → metadata laporan PDF/Excel
```

### ENUMs

```sql
user_role:         'admin' | 'inspector' | 'qc_supervisor'
doc_type:          'purchase_order' | 'certificate_of_analysis'
parse_status:      'pending' | 'processing' | 'success' | 'failed'
session_status:    'open' | 'in_progress' | 'locked' | 'cancelled'
scan_status:       'match' | 'warning' | 'reject' | 'pending_review'
invitation_status: 'pending' | 'accepted' | 'expired' | 'revoked'
audit_action:      'session_created' | 'session_locked' | 'scan_submitted' |
                   'scan_override' | 'document_uploaded' | 'report_generated' |
                   'user_login' | 'user_logout'
report_format:     'pdf' | 'excel'
```

### Helper functions di DB (sudah ada, langsung pakai)

```sql
get_user_company_id()              → UUID dari JWT
get_user_role()                    → user_role dari JWT
generate_invitation_token()        → random 64-char hex
validate_invitation(token TEXT)    → row user_invitations atau NULL
accept_invitation(token, user_id)  → BOOLEAN
increment_failed_attempts(email)   → VOID (lock setelah 5x gagal, 15 menit)
is_account_locked(email)           → BOOLEAN
```

---

## Auth Architecture

### Prinsip utama

1. **Supabase Auth** handle semua: password hashing, JWT signing, email confirmation, refresh token
2. **Backend verify JWT lokal** — decode pakai `JWT_SECRET` tanpa ping ke Supabase per request
3. **RLS Supabase** filter data otomatis berdasarkan `company_id` — tidak perlu filter manual di query
4. **service_role key** untuk semua operasi backend ke Supabase (bypass RLS) — JANGAN pakai anon key di backend
5. **Invitation-only registration** — user tidak bisa daftar bebas, harus ada token invitation dari admin

### JWT verification (FastAPI)

```python
# app/core/security.py
import jwt

def verify_jwt(token: str) -> dict:
    payload = jwt.decode(
        token,
        settings.SUPABASE_JWT_SECRET,
        algorithms=["HS256"],
        audience="authenticated"
    )
    return payload
    # payload berisi: sub (user_id), email, role, company_id, exp, jti
```

### JWT verification (Express)

```javascript
// src/middleware/auth.js
const jwt = require('jsonwebtoken')

function requireAuth(req, res, next) {
  const token = req.headers.authorization?.split(' ')[1]
  if (!token) return res.status(401).json({ detail: 'No token provided' })

  try {
    const payload = jwt.verify(token, process.env.JWT_SECRET, { audience: 'authenticated' })
    req.user = {
      id: payload.sub,
      email: payload.email,
      role: payload.user_metadata?.role,
      company_id: payload.user_metadata?.company_id,
      jti: payload.jti
    }
    next()
  } catch (err) {
    return res.status(401).json({ detail: 'Invalid or expired token' })
  }
}
```

### RBAC middleware (Express)

```javascript
// src/middleware/rbac.js
function requireRole(...roles) {
  return (req, res, next) => {
    if (!roles.includes(req.user?.role)) {
      return res.status(403).json({ detail: `Forbidden. Required role: ${roles.join(' or ')}` })
    }
    next()
  }
}
// Penggunaan: router.post('/upload', requireAuth, requireRole('admin'), handler)
```

### Invitation flow

```
1. Admin → POST /api/users/invite (email, role)
   → INSERT user_invitations dengan generate_invitation_token()
   → Kirim email dengan link: https://[FRONTEND_URL]/register?token=<token>

2. User klik link → GET /api/invitations/validate?token=<token>
   → SELECT validate_invitation(token) → return { email, role, company_id }

3. User submit form → POST /api/auth/register (token, full_name, password)
   → Cek is_account_locked terlebih dahulu (redundant tapi aman)
   → supabase.auth.admin.createUser({ email, password, user_metadata: { full_name, role, company_id } })
   → accept_invitation(token, user_id)
   → INSERT audit_logs: action = 'user_registered'

4. User login → POST /api/auth/login (email, password)
   → Cek is_account_locked(email) → 423 jika locked
   → supabase.auth.signInWithPassword({ email, password })
   → Jika berhasil: reset failed_attempts, insert user_sessions, update last_login_at
   → Jika gagal: increment_failed_attempts(email)
   → Return JWT + user profile
```

---

## Nginx Routing

```nginx
# /api/ai/* → FastAPI:8000
location /api/ai/ {
    proxy_pass http://fastapi:8000/;
}

# /api/* → Express:3001
location /api/ {
    proxy_pass http://express:3001/;
}

# /socket.io/* → Express:3001 (WebSocket upgrade)
location /socket.io/ {
    proxy_pass http://express:3001/socket.io/;
    proxy_http_version 1.1;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection "upgrade";
}
```

CORS handle di masing-masing service (FastAPI & Express), bukan di Nginx. `ALLOWED_ORIGINS` diisi URL Vercel frontend dari env.

---

## Environment Variables

Semua env vars ada di `.env` di root repo. Diload via docker-compose ke masing-masing service.

```env
# Supabase
SUPABASE_URL=https://xxxxxxxxxxxx.supabase.co
SUPABASE_SERVICE_ROLE_KEY=eyJ...     # untuk backend — bypass RLS
SUPABASE_ANON_KEY=eyJ...             # untuk validasi JWT saja
SUPABASE_JWT_SECRET=your-jwt-secret  # dari Settings > API > JWT Secret

# Azure AI Document Intelligence
AZURE_DOCUMENT_ENDPOINT=https://xxx.cognitiveservices.azure.com/
AZURE_DOCUMENT_KEY=xxx

# Azure OpenAI
AZURE_OPENAI_ENDPOINT=https://xxx.openai.azure.com/
AZURE_OPENAI_KEY=xxx
AZURE_OPENAI_DEPLOYMENT=gpt-4o-mini

# Redis
REDIS_URL=redis://redis:6379

# App
ALLOWED_ORIGINS=https://aline.vercel.app,http://localhost:5173
FRONTEND_URL=https://aline.vercel.app
PORT_FASTAPI=8000
PORT_EXPRESS=3001
```

### Cara akses di FastAPI

```python
# app/core/config.py
from pydantic_settings import BaseSettings

class Settings(BaseSettings):
    SUPABASE_URL: str
    SUPABASE_SERVICE_ROLE_KEY: str
    SUPABASE_JWT_SECRET: str
    AZURE_DOCUMENT_ENDPOINT: str
    AZURE_DOCUMENT_KEY: str
    AZURE_OPENAI_ENDPOINT: str
    AZURE_OPENAI_KEY: str
    AZURE_OPENAI_DEPLOYMENT: str = "gpt-4o-mini"
    REDIS_URL: str = "redis://redis:6379"
    ALLOWED_ORIGINS: str = ""

    class Config:
        env_file = ".env"

settings = Settings()
```

Jangan import `os.environ` langsung di manapun — selalu pakai `settings`.

---

## Supabase Client Setup

### FastAPI (service_role — bypass RLS)

```python
# app/core/supabase.py
from supabase import create_client, Client
from app.core.config import settings

_client: Client | None = None

def get_supabase() -> Client:
    global _client
    if _client is None:
        _client = create_client(settings.SUPABASE_URL, settings.SUPABASE_SERVICE_ROLE_KEY)
    return _client
```

### Express (service_role — bypass RLS)

```javascript
// src/services/supabase.js
const { createClient } = require('@supabase/supabase-js')

const supabase = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY
)

module.exports = supabase
```

---

## Audit Log — Aturan Wajib

`audit_logs` adalah tabel IMMUTABLE. Setiap aksi yang mengubah data HARUS dilog.

```python
# app/services/audit_service.py — FastAPI
async def log(user_id: str, company_id: str, action: str, payload: dict = {},
              session_id: str = None, scan_result_id: str = None,
              ip_address: str = None):
    get_supabase().table("audit_logs").insert({
        "user_id": user_id,
        "company_id": company_id,
        "action_type": action,
        "payload": payload,
        "session_id": session_id,
        "scan_result_id": scan_result_id,
        "ip_address": ip_address,
    }).execute()
```

```javascript
// src/services/auditService.js — Express
const supabase = require('./supabase')

async function log({ userId, companyId, action, payload = {}, sessionId, scanResultId, ipAddress }) {
  await supabase.from('audit_logs').insert({
    user_id: userId,
    company_id: companyId,
    action_type: action,
    payload,
    session_id: sessionId,
    scan_result_id: scanResultId,
    ip_address: ipAddress,
  })
}

module.exports = { log }
```

Actions yang WAJIB dilog: `session_created`, `session_locked`, `scan_submitted`, `scan_override`, `document_uploaded`, `report_generated`, `user_login`, `user_logout`.

---

## Error Response Format

Semua error di FastAPI dan Express HARUS menggunakan format ini:

```json
{ "detail": "Pesan error yang jelas" }
```

Status codes:
- `400` — request tidak valid
- `401` — token tidak ada / expired / invalid
- `403` — role tidak punya akses
- `404` — resource tidak ditemukan
- `409` — conflict (session sudah locked, scan sudah finalized, dll)
- `422` — validation error (field missing / format salah)
- `423` — account locked (brute force)
- `500` — server error

---

## Socket.IO Events

Express menghandle Socket.IO. Frontend join room per session ID.

```javascript
// Emit saat scan baru masuk (dari routes/scans.js)
io.to(sessionId).emit('scan:created', {
  scan_id, initial_status, is_quarantined, extracted_fields
})

// Emit saat supervisor override (dari routes/scans.js)
io.to(sessionId).emit('scan:updated', {
  scan_id, final_status, override_reason, finalized_at
})

// Emit saat session dikunci (dari routes/sessions.js)
io.to(sessionId).emit('session:updated', {
  session_id, status, locked_at
})
```

Socket.IO auth middleware verify JWT saat handshake — sama seperti REST middleware.

---

## API Endpoints Summary

### FastAPI (prefix `/api/ai/` via Nginx)

| Method | Path | Role | Keterangan |
|--------|------|------|------------|
| POST | `/auth/verify` | semua | Validasi JWT, return user payload |
| POST | `/scan/label` | inspector, admin | OCR gambar label via Azure |
| POST | `/scan/validate` | inspector, admin | Rule-based validation vs PO & CoA |
| POST | `/documents/parse` | admin | Parse file PO/CoA dari Storage |
| POST | `/reports/generate` | supervisor, admin | Generate PDF via WeasyPrint |
| POST | `/explain` | internal | GPT-4o-mini narasi hasil validasi |

### Express (prefix `/api/` via Nginx)

| Method | Path | Role | Keterangan |
|--------|------|------|------------|
| POST | `/auth/login` | — | Login, return JWT + profile |
| POST | `/auth/register` | — | Register via invitation token |
| GET | `/invitations/validate` | — | Cek token invitation |
| POST | `/users/invite` | admin | Buat invitation baru |
| GET | `/users` | admin | List users dalam company |
| PATCH | `/users/:id` | admin | Update role / status user |
| POST | `/documents/upload` | admin | Upload PO/CoA ke Storage |
| GET | `/documents` | semua | List dokumen company |
| GET | `/documents/:id` | semua | Detail dokumen + parsed_data |
| POST | `/sessions` | inspector, admin | Buat session baru |
| GET | `/sessions` | semua | List sessions company |
| GET | `/sessions/:id` | semua | Detail session |
| PATCH | `/sessions/:id/lock` | supervisor, admin | Kunci session |
| GET | `/sessions/:id/scans` | semua | List scan results |
| PATCH | `/scans/:id/override` | supervisor, admin | Override keputusan scan |
| POST | `/reports/generate` | supervisor, admin | Trigger generate laporan |
| GET | `/reports/:id/download` | semua | Signed URL download |
| GET | `/reports` | semua | List laporan company |

---

## Coding Rules

### Umum
- Bahasa kode: English (nama variable, fungsi, komentar kode)
- Bahasa komentar blok panjang / penjelasan logika: boleh Bahasa Indonesia
- Semua timestamp pakai UTC (`TIMESTAMPTZ` di DB, `datetime.utcnow()` di Python, `new Date().toISOString()` di JS)
- Tidak ada hardcoded credential atau URL di dalam kode — semua dari `settings` atau `process.env`
- Setiap file baru HARUS ada di lokasi yang sesuai dengan struktur repo di atas

### FastAPI
- Selalu pakai `async def` untuk endpoint dan fungsi yang hit DB atau external API
- Dependency injection via `Depends()` untuk auth: `user: dict = Depends(get_current_user)`
- Pydantic models untuk semua request body dan response — jangan return dict mentah
- Gunakan `HTTPException` dengan status code yang tepat, bukan raise Exception biasa

### Express
- Semua route handler pakai `async/await` dengan `try/catch`
- Error selalu diteruskan ke `next(err)` atau di-return langsung dengan `res.status(xxx).json({ detail: '...' })`
- Supabase query pakai destructuring: `const { data, error } = await supabase.from(...)`
- Cek `if (error) throw error` setelah setiap query Supabase

### Database
- JANGAN ubah schema yang sudah ada tanpa membuat file migration baru di `supabase/migrations/`
- Format nama migration: `NNN_deskripsi_singkat.sql` (misal: `002_add_notification_table.sql`)
- JANGAN tambah UPDATE atau DELETE policy ke tabel `audit_logs`
- Selalu pakai `service_role` key di backend untuk write operations

---

## Hal yang DILARANG

- Jangan pakai `anon` key di backend untuk apapun selain validasi JWT
- Jangan bypass RLS dengan query langsung ke `auth.users` — selalu lewat `public.users`
- Jangan store JWT atau credential apapun di Redis atau database
- Jangan buat endpoint yang bisa diakses tanpa `requireAuth` kecuali: `/auth/login`, `/auth/register`, `/invitations/validate`
- Jangan edit file `supabase/schema.sql` atau `supabase/auth_tables.sql` langsung — buat migration baru
- Jangan commit file `.env` ke git

---

## Task Format

Saat menerima task, Codex harus:

1. Sebutkan file mana yang akan dibuat / diubah sebelum mulai
2. Implementasi sesuai struktur repo di atas
3. Sertakan audit log call di setiap endpoint yang mengubah data
4. Pastikan error response menggunakan format `{ detail: "..." }`
5. Jangan buat file di luar struktur yang sudah ditentukan

Jika task ambigu, tanyakan klarifikasi sebelum implementasi — jangan asumsi sendiri untuk keputusan yang menyentuh auth, RLS, atau schema.