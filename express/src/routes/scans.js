const express = require('express')

const { requireAuth } = require('../middleware/auth')
const { requireRole } = require('../middleware/rbac')
const auditService = require('../services/auditService')
const supabase = require('../services/supabase')


const router = express.Router()
const internalRouter = express.Router()
const allowedFinalStatuses = new Set(['match', 'reject'])


function getClientIp(req) {
  return req.headers['x-forwarded-for']?.split(',')[0]?.trim() || req.ip
}


function parseBoolean(value) {
  if (value === undefined) return undefined
  if (value === 'true' || value === true) return true
  if (value === 'false' || value === false) return false
  return undefined
}


async function getCompanySession(sessionId, companyId) {
  const { data, error } = await supabase
    .from('verification_sessions')
    .select('id, company_id')
    .eq('id', sessionId)
    .eq('company_id', companyId)
    .maybeSingle()

  if (error) throw error

  return data
}


router.get('/sessions/:id/scans', requireAuth, async (req, res) => {
  const session = await getCompanySession(req.params.id, req.user.company_id)
  if (!session) {
    return res.status(404).json({ detail: 'Session not found' })
  }

  let query = supabase
    .from('scan_results')
    .select('*')
    .eq('session_id', req.params.id)
    .order('created_at', { ascending: false })

  if (req.query.status) {
    query = query.or(
      `initial_status.eq.${req.query.status},final_status.eq.${req.query.status}`
    )
  }

  const quarantined = parseBoolean(req.query.quarantined)
  if (quarantined !== undefined) {
    query = query.eq('is_quarantined', quarantined)
  }

  const { data, error } = await query
  if (error) throw error

  return res.json(data)
})


router.patch(
  '/scans/:id/override',
  requireAuth,
  requireRole('qc_supervisor', 'admin'),
  async (req, res) => {
    const { final_status: finalStatus, override_reason: overrideReason } = req.body

    if (!allowedFinalStatuses.has(finalStatus)) {
      return res.status(400).json({ detail: 'final_status must be match or reject' })
    }

    if (!overrideReason || !overrideReason.trim()) {
      return res.status(400).json({ detail: 'override_reason is required' })
    }

    const { data: scan, error: scanError } = await supabase
      .from('scan_results')
      .select('*')
      .eq('id', req.params.id)
      .maybeSingle()

    if (scanError) throw scanError

    if (!scan) {
      return res.status(404).json({ detail: 'Scan result not found' })
    }

    const session = await getCompanySession(scan.session_id, req.user.company_id)
    if (!session) {
      return res.status(404).json({ detail: 'Scan result not found' })
    }

    if (scan.final_status) {
      return res.status(409).json({ detail: 'Scan result already finalized' })
    }

    const finalizedAt = new Date().toISOString()
    const { data, error } = await supabase
      .from('scan_results')
      .update({
        final_status: finalStatus,
        override_reason: overrideReason,
        supervisor_id: req.user.id,
        finalized_at: finalizedAt,
      })
      .eq('id', req.params.id)
      .select('*')
      .single()

    if (error) throw error

    await auditService.log({
      userId: req.user.id,
      companyId: req.user.company_id,
      action: 'scan_override',
      payload: {
        final_status: finalStatus,
        override_reason: overrideReason,
      },
      sessionId: scan.session_id,
      scanResultId: scan.id,
      ipAddress: getClientIp(req),
      userAgent: req.get('user-agent'),
    })

    const payload = {
      scan_id: data.id,
      final_status: data.final_status,
      override_reason: data.override_reason,
      finalized_at: data.finalized_at,
    }
    req.app.get('io')?.to(scan.session_id).emit('scan:updated', payload)

    return res.json(data)
  }
)


internalRouter.post('/emit-scan-created', (req, res) => {
  if (req.get('X-Internal-Key') !== process.env.INTERNAL_SECRET) {
    return res.status(403).json({ detail: 'Invalid internal key' })
  }

  const {
    session_id: sessionId,
    scan_id: scanId,
    initial_status: initialStatus,
    is_quarantined: isQuarantined,
    extracted_fields: extractedFields,
  } = req.body

  req.app.get('io')?.to(sessionId).emit('scan:created', {
    scan_id: scanId,
    initial_status: initialStatus,
    is_quarantined: isQuarantined,
    extracted_fields: extractedFields,
  })

  return res.json({ ok: true })
})


module.exports = router
module.exports.internalRouter = internalRouter
