const { createClient } = require('@supabase/supabase-js')
const WebSocket = require('ws')

const INVALID_ADMIN_KEY_MESSAGE = (
  'Invalid admin Supabase key: use service_role or secret key on server only.'
)


function getSupabaseAdminKey() {
  return process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SECRET_KEY
}


function decodeJwtPayload(token) {
  try {
    const payload = token.split('.')[1]
    if (!payload) return null

    const normalized = payload.replace(/-/g, '+').replace(/_/g, '/')
    return JSON.parse(Buffer.from(normalized, 'base64').toString('utf8'))
  } catch (err) {
    return null
  }
}


function validateSupabaseAdminEnv() {
  if (!process.env.SUPABASE_URL) {
    throw new Error('Missing required env SUPABASE_URL')
  }

  const adminKey = getSupabaseAdminKey()
  if (!adminKey) {
    throw new Error('Missing required env SUPABASE_SERVICE_ROLE_KEY or SUPABASE_SECRET_KEY')
  }

  if (
    adminKey.startsWith('sb_temp_') ||
    adminKey.startsWith('sb_publishable_') ||
    adminKey.startsWith('sb_anon_')
  ) {
    throw new Error(INVALID_ADMIN_KEY_MESSAGE)
  }

  const jwtPayload = decodeJwtPayload(adminKey)
  if (jwtPayload && jwtPayload.role !== 'service_role') {
    throw new Error(INVALID_ADMIN_KEY_MESSAGE)
  }

  if (!jwtPayload && !adminKey.startsWith('sb_secret_')) {
    throw new Error(INVALID_ADMIN_KEY_MESSAGE)
  }
}


validateSupabaseAdminEnv()

const supabaseAdmin = createClient(process.env.SUPABASE_URL, getSupabaseAdminKey(), {
  auth: {
    autoRefreshToken: false,
    persistSession: false,
    detectSessionInUrl: false,
  },
  realtime: {
    transport: WebSocket
  }
})


module.exports = supabaseAdmin
module.exports.getSupabaseAdminKey = getSupabaseAdminKey
module.exports.validateSupabaseAdminEnv = validateSupabaseAdminEnv
module.exports.INVALID_ADMIN_KEY_MESSAGE = INVALID_ADMIN_KEY_MESSAGE
