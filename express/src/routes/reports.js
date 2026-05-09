const express = require('express')

const { requireAuth } = require('../middleware/auth')
const { requireRole } = require('../middleware/rbac')
const storage = require('../services/storage')
const supabase = require('../services/supabase')


const router = express.Router()


async function getCompanySession(sessionId, companyId) {
  const { data, error } = await supabase
    .from('verification_sessions')
    .select('id, company_id, session_code')
    .eq('id', sessionId)
    .eq('company_id', companyId)
    .maybeSingle()

  if (error) throw error

  return data
}


router.use(requireAuth)


router.get('/', async (req, res) => {
  const { data: sessions, error: sessionsError } = await supabase
    .from('verification_sessions')
    .select('id, session_code, status, locked_at')
    .eq('company_id', req.user.company_id)

  if (sessionsError) throw sessionsError

  const sessionById = new Map(sessions.map((session) => [session.id, session]))
  const sessionIds = sessions.map((session) => session.id)

  if (sessionIds.length === 0) {
    return res.json([])
  }

  const { data: reports, error: reportsError } = await supabase
    .from('reports')
    .select('*')
    .in('session_id', sessionIds)
    .order('generated_at', { ascending: false })

  if (reportsError) throw reportsError

  return res.json(reports.map((report) => ({
    ...report,
    verification_sessions: sessionById.get(report.session_id) || null,
  })))
})


router.get('/:id/download', async (req, res) => {
  const { data: report, error: reportError } = await supabase
    .from('reports')
    .select('*')
    .eq('id', req.params.id)
    .maybeSingle()

  if (reportError) throw reportError

  if (!report) {
    return res.status(404).json({ detail: 'Report not found' })
  }

  const session = await getCompanySession(report.session_id, req.user.company_id)
  if (!session) {
    return res.status(404).json({ detail: 'Report not found' })
  }

  const downloadUrl = await storage.getSignedUrl('reports', report.storage_path, 3600)
  const urlExpiresAt = new Date(Date.now() + 3600 * 1000).toISOString()

  return res.json({
    download_url: downloadUrl,
    url_expires_at: urlExpiresAt,
  })
})


router.post('/generate', requireRole('qc_supervisor', 'admin'), async (req, res) => {
  const response = await fetch('http://fastapi:8000/reports/generate', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: req.get('authorization') || '',
    },
    body: JSON.stringify(req.body),
  })

  const responseBody = await response.json()

  return res.status(response.status).json(responseBody)
})


module.exports = router
