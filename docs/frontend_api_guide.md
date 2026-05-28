# ALINE Frontend API Guide

Panduan ini untuk frontend pemula yang ingin menghubungkan UI ke backend ALINE lewat URL tunnel Cloudflare.

## 1. Base URL

Kalau backend lokal ditunnel dengan `cloudflared`, kamu akan punya URL seperti:

```txt
https://nama-tunnel.trycloudflare.com
```

Simpan di env frontend:

```env
VITE_API_BASE_URL=https://nama-tunnel.trycloudflare.com
```

Di React/Vite:

```js
const API_BASE_URL = import.meta.env.VITE_API_BASE_URL
```

Semua request Express pakai prefix `/api`.

Contoh:

```txt
GET  https://nama-tunnel.trycloudflare.com/api/health
POST https://nama-tunnel.trycloudflare.com/auth/login
GET  https://nama-tunnel.trycloudflare.com/api/documents
```

Catatan: backend juga punya alias `/auth/login`, tapi untuk frontend sebaiknya konsisten pakai `/auth/login`.

## 2. CORS

Pastikan origin frontend masuk ke `ALLOWED_ORIGINS` di backend.

Contoh kalau frontend jalan di Vite lokal:

```env
ALLOWED_ORIGINS=http://localhost:5173
```

Kalau frontend sudah di Vercel:

```env
ALLOWED_ORIGINS=https://nama-frontend.vercel.app
```

Kalau dua-duanya dipakai:

```env
ALLOWED_ORIGINS=http://localhost:5173,https://nama-frontend.vercel.app
```

Yang dimasukkan adalah URL frontend, bukan URL tunnel API.

## 3. Login

Endpoint:

```txt
POST /auth/login
```

Request:

```js
async function login(email, password) {
  const response = await fetch(`${API_BASE_URL}/auth/login`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ email, password }),
  })

  const data = await response.json()

  if (!response.ok) {
    throw new Error(data.detail || 'Login gagal')
  }

  localStorage.setItem('aline_access_token', data.access_token)
  localStorage.setItem('aline_user', JSON.stringify(data.user))

  return data
}
```

Response sukses:

```json
{
  "access_token": "jwt_token_di_sini",
  "user": {
    "id": "uuid",
    "email": "admin@aline.app",
    "full_name": "Admin ALINE",
    "role": "admin",
    "company_id": "uuid"
  }
}
```

Role yang dipakai UI:

```txt
admin
inspector
qc_supervisor
```

## 4. Request Dengan Token

Setelah login, semua endpoint protected harus mengirim header:

```txt
Authorization: Bearer <access_token>
```

Buat helper supaya tidak menulis ulang header di semua tempat:

```js
function getToken() {
  return localStorage.getItem('aline_access_token')
}

async function apiFetch(path, options = {}) {
  const token = getToken()

  const response = await fetch(`${API_BASE_URL}${path}`, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(options.headers || {}),
    },
  })

  const data = await response.json().catch(() => null)

  if (!response.ok) {
    if (response.status === 401) {
      localStorage.removeItem('aline_access_token')
      localStorage.removeItem('aline_user')
    }

    throw new Error(data?.detail || 'Request gagal')
  }

  return data
}
```

Contoh ambil dokumen:

```js
const documents = await apiFetch('/api/documents')
```

Contoh ambil session:

```js
const sessions = await apiFetch('/api/sessions?limit=20&offset=0')
```

## 5. Logout

Endpoint:

```txt
POST /auth/logout
```

Contoh:

```js
async function logout() {
  await apiFetch('/auth/logout', {
    method: 'POST',
  })

  localStorage.removeItem('aline_access_token')
  localStorage.removeItem('aline_user')
}
```

Kalau logout API gagal karena token sudah expired, tetap boleh hapus token lokal.

## 6. Invitation Register

User baru tidak daftar bebas. Admin harus membuat invitation dulu.

Admin membuat invitation:

```txt
POST /api/users/invite
```

Body:

```json
{
  "email": "userbaru@example.com",
  "role": "inspector"
}
```

Role invitation yang boleh:

```txt
inspector
qc_supervisor
```

Response berisi `token`. Untuk development, token ini dipakai di halaman register:

```txt
/register?token=TOKEN_DI_SINI
```

Frontend validasi token:

```js
async function validateInvitation(token) {
  return apiFetch(`/invitations/validate?token=${encodeURIComponent(token)}`)
}
```

Register user:

```txt
POST /auth/register
```

Request:

```js
async function registerWithInvitation(token, fullName, password) {
  const response = await fetch(`${API_BASE_URL}/auth/register`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      token,
      full_name: fullName,
      password,
    }),
  })

  const data = await response.json()

  if (!response.ok) {
    throw new Error(data.detail || 'Register gagal')
  }

  return data
}
```

Setelah register sukses, arahkan user ke halaman login.

## 7. Upload Dokumen

Upload dokumen harus memakai `FormData`, jadi jangan set `Content-Type` manual.

Endpoint:

```txt
POST /api/documents/upload
```

Hanya role `admin`.

`doc_type` yang valid:

```txt
purchase_order
certificate_of_analysis
```

Contoh:

```js
async function uploadDocument(file, docType) {
  const token = getToken()
  const formData = new FormData()

  formData.append('file', file)
  formData.append('doc_type', docType)

  const response = await fetch(`${API_BASE_URL}/api/documents/upload`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
    },
    body: formData,
  })

  const data = await response.json()

  if (!response.ok) {
    throw new Error(data.detail || 'Upload gagal')
  }

  return data
}
```

File yang diterima:

```txt
PDF
CSV
XLSX
```

Maksimal file: 10 MB.

## 8. Endpoint Yang Sering Dipakai UI

Health check:

```txt
GET /api/health
```

Auth:

```txt
POST /auth/login
POST /auth/logout
POST /auth/register
GET  /invitations/validate?token=...
```

Users admin:

```txt
GET    /api/users
POST   /api/users/invite
GET    /api/users/invitations
DELETE /api/users/invitations/:id
PATCH  /api/users/:id
```

Documents:

```txt
GET  /api/documents
GET  /api/documents/:id
POST /api/documents/upload
```

Sessions:

```txt
GET   /api/sessions
GET   /api/sessions/:id
POST  /api/sessions
PATCH /api/sessions/:id/lock
GET   /api/sessions/:id/scans
```

Reports:

```txt
GET  /api/reports
POST /api/reports/generate
GET  /api/reports/:id/download
```

## 9. Error Handling

Backend selalu mengembalikan error seperti ini:

```json
{
  "detail": "Pesan error"
}
```

Contoh handling di UI:

```js
try {
  const docs = await apiFetch('/api/documents')
  console.log(docs)
} catch (err) {
  alert(err.message)
}
```

Status yang umum:

```txt
400 request salah
401 token tidak ada, invalid, atau expired
403 role tidak boleh akses
404 data tidak ditemukan
409 conflict
423 account locked
500 server error
```

## 10. Socket.IO

Untuk realtime, connect ke URL tunnel yang sama.

Install:

```bash
npm install socket.io-client
```

Contoh:

```js
import { io } from 'socket.io-client'

const socket = io(API_BASE_URL, {
  auth: {
    token: localStorage.getItem('aline_access_token'),
  },
})

socket.on('connect', () => {
  console.log('socket connected')
})

socket.on('scan:created', (payload) => {
  console.log('scan baru', payload)
})

socket.on('scan:updated', (payload) => {
  console.log('scan update', payload)
})

socket.on('session:updated', (payload) => {
  console.log('session update', payload)
})
```

## 11. Checklist Cepat Untuk Frontend

1. Isi `VITE_API_BASE_URL` dengan URL cloudflared backend.
2. Pastikan `ALLOWED_ORIGINS` backend berisi URL frontend.
3. Login ke `/auth/login`.
4. Simpan `access_token`.
5. Kirim token di header `Authorization: Bearer <token>`.
6. Jika dapat `401`, hapus token dan arahkan ke login.
7. Jangan simpan service role key, secret key, atau Supabase admin key di frontend.
8. Jangan panggil Supabase Auth Admin dari frontend.
