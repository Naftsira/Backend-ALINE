const { createClient } = require('@supabase/supabase-js')
const WebSocket = require('ws')

const { getSupabaseAdminKey, validateSupabaseAdminEnv } = require('./supabaseAdmin')


validateSupabaseAdminEnv()

const supabase = createClient(process.env.SUPABASE_URL, getSupabaseAdminKey(), {
  auth: {
    autoRefreshToken: false,
    persistSession: false,
    detectSessionInUrl: false,
  },
  realtime: {
      transport: WebSocket
    }
})

module.exports = supabase
