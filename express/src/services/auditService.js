const supabase = require('./supabase')


async function log({
  userId,
  companyId,
  action,
  payload = {},
  sessionId,
  scanResultId,
  ipAddress,
  userAgent,
}) {
  try {
    const { error } = await supabase.from('audit_logs').insert({
      user_id: userId,
      company_id: companyId,
      action_type: action,
      payload,
      session_id: sessionId,
      scan_result_id: scanResultId,
      ip_address: ipAddress,
      user_agent: userAgent,
    })

    if (error) {
      console.error('Failed to write audit log', error)
    }
  } catch (err) {
    console.error('Failed to write audit log', err)
  }
}


module.exports = { log }
