const { createClient } = require('@supabase/supabase-js')
const WebSocket = require('ws')

if (!process.env.SUPABASE_URL) {
  throw new Error('Missing required env SUPABASE_URL')
}

if (!process.env.SUPABASE_ANON_KEY) {
  throw new Error('Missing required env SUPABASE_ANON_KEY')
}

const supabaseAuth = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_ANON_KEY, {
  auth: {
    autoRefreshToken: false,
    persistSession: false,
    detectSessionInUrl: false,
  },
  realtime: {
      transport: WebSocket
    }
})


module.exports = supabaseAuth
