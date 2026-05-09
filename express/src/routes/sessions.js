const express = require('express')

const { requireAuth } = require('../middleware/auth')
const { requireRole } = require('../middleware/rbac')
const auditService = require('../services/auditService')
const supabase = require('../services/supabase')


const router = express.Router()


function getClientIp(req) {
  return req.headers['x-forwarded-for']?.split(',')[0]?.trim() || req.ip
}


function getTodayStart() {
  const now = new Date()
  return new Date(Date.UTC(
    now.getUTCFullYear(),
    now.getUTCMonth(),
    now.getUTCDate()
  ))
}


function formatDateCode(date) {
  const year = date.getUTCFullYear()
  const month = String(date.getUTCMonth() + 1).padStart(2, '0')
  const day = String(date.getUTCDate()).padStart(2, '0')
  return `${year}${month}${day}`
}


async function generateSessionCode(companyId) {
  const todayStart = getTodayStart()
  const { count, error } = await supabase
    .from('verification_sessions')
    .select('id', { count: 'exact', head: true })
    .eq('company_id', companyId)
    .gte('created_at', todayStart.toISOString())

  if (error) throw error

  return `SESS-${formatDateCode(todayStart)}-${String((count || 0) + 1).padStart(4, '0')}`
}


async function getSuccessfulPoDocument(documentId, companyId) {
  const { data, error } = await supabase
    .from('documents')
    .select('id, parsed_data, parse_status, company_id')
    .eq('id', documentId)
    .eq('company_id', companyId)
    .eq('parse_status', 'success')
    .eq('doc_type', 'purchase_order')
    .maybeSingle()

  if (error) throw error

  return data
}


async function getSessionScanSummaries(sessionIds) {
  if (sessionIds.length === 0) {
    return new Map()
  }

  const { data, error } = await supabase
    .from('scan_results')
    .select('session_id, initial_status, final_status, is_quarantined')
    .in('session_id', sessionIds)

  if (error) throw error

  const summaries = new Map()
  for (const sessionId of sessionIds) {
    summaries.set(sessionId, {
      scan_count: 0,
      quarantine_count: 0,
      match_count: 0,
      warning_count: 0,
      reject_count: 0,
    })
  }

  for (const scan of data) {
    const summary = summaries.get(scan.session_id)
    if (!summary) continue

    const status = scan.final_status || scan.initial_status
    summary.scan_count += 1
    if (scan.is_quarantined) summary.quarantine_count += 1
    if (status === 'match') summary.match_count += 1
    if (status === 'warning') summary.warning_count += 1
    if (status === 'reject') summary.reject_count += 1
  }

  return summaries
}


async function getPoNumberByDocumentIds(documentIds) {
  if (documentIds.length === 0) {
    return new Map()
  }

  const { data, error } = await supabase
    .from('documents')
    .select('id, parsed_data')
    .in('id', documentIds)

  if (error) throw error

  return new Map(data.map((document) => [
    document.id,
    document.parsed_data?.po_number || null,
  ]))
}


router.use(requireAuth)


router.post('/', requireRole('inspector', 'admin'), async (req, res) => {
  const { po_document_id: poDocumentId, notes } = req.body

  if (!poDocumentId) {
    return res.status(400).json({ detail: 'po_document_id is required' })
  }

  const poDocument = await getSuccessfulPoDocument(poDocumentId, req.user.company_id)
  if (!poDocument) {
    return res.status(400).json({ detail: 'Purchase order document not found or not parsed' })
  }

  const sessionCode = await generateSessionCode(req.user.company_id)
  const { data, error } = await supabase
    .from('verification_sessions')
    .insert({
      company_id: req.user.company_id,
      created_by: req.user.id,
      po_document_id: poDocumentId,
      session_code: sessionCode,
      notes,
      status: 'open',
    })
    .select('*')
    .single()

  if (error) throw error

  await auditService.log({
    userId: req.user.id,
    companyId: req.user.company_id,
    action: 'session_created',
    payload: {
      session_id: data.id,
      session_code: data.session_code,
      po_document_id: poDocumentId,
    },
    sessionId: data.id,
    ipAddress: getClientIp(req),
    userAgent: req.get('user-agent'),
  })

  req.app.get('io')?.to(`company:${req.user.company_id}`).emit('session:created', data)

  return res.status(201).json(data)
})


router.get('/', async (req, res) => {
  const limit = Number.parseInt(req.query.limit, 10) || 20
  const offset = Number.parseInt(req.query.offset, 10) || 0
  const normalizedLimit = Math.min(Math.max(limit, 1), 100)
  const normalizedOffset = Math.max(offset, 0)

  let countQuery = supabase
    .from('verification_sessions')
    .select('id', { count: 'exact', head: true })
    .eq('company_id', req.user.company_id)

  let dataQuery = supabase
    .from('verification_sessions')
    .select('*')
    .eq('company_id', req.user.company_id)
    .order('created_at', { ascending: false })
    .range(normalizedOffset, normalizedOffset + normalizedLimit - 1)

  if (req.query.status) {
    countQuery = countQuery.eq('status', req.query.status)
    dataQuery = dataQuery.eq('status', req.query.status)
  }

  const [{ count, error: countError }, { data, error: dataError }] = await Promise.all([
    countQuery,
    dataQuery,
  ])

  if (countError) throw countError
  if (dataError) throw dataError

  const sessionIds = data.map((session) => session.id)
  const poDocumentIds = [...new Set(data.map((session) => session.po_document_id).filter(Boolean))]
  const [scanSummaries, poNumbers] = await Promise.all([
    getSessionScanSummaries(sessionIds),
    getPoNumberByDocumentIds(poDocumentIds),
  ])

  return res.json({
    data: data.map((session) => ({
      ...session,
      po_number: poNumbers.get(session.po_document_id) || null,
      scan_count: scanSummaries.get(session.id)?.scan_count || 0,
      quarantine_count: scanSummaries.get(session.id)?.quarantine_count || 0,
    })),
    total: count || 0,
    limit: normalizedLimit,
    offset: normalizedOffset,
  })
})


router.get('/:id', async (req, res) => {
  const { data: session, error } = await supabase
    .from('verification_sessions')
    .select('*')
    .eq('id', req.params.id)
    .eq('company_id', req.user.company_id)
    .maybeSingle()

  if (error) throw error

  if (!session) {
    return res.status(404).json({ detail: 'Session not found' })
  }

  const [scanSummaries, poNumbers] = await Promise.all([
    getSessionScanSummaries([session.id]),
    getPoNumberByDocumentIds(session.po_document_id ? [session.po_document_id] : []),
  ])
  const summary = scanSummaries.get(session.id) || {
    scan_count: 0,
    quarantine_count: 0,
    match_count: 0,
    warning_count: 0,
    reject_count: 0,
  }

  return res.json({
    ...session,
    po_number: poNumbers.get(session.po_document_id) || null,
    ...summary,
  })
})


router.patch('/:id/lock', requireRole('qc_supervisor', 'admin'), async (req, res) => {
  const { data: session, error: sessionError } = await supabase
    .from('verification_sessions')
    .select('*')
    .eq('id', req.params.id)
    .eq('company_id', req.user.company_id)
    .maybeSingle()

  if (sessionError) throw sessionError

  if (!session) {
    return res.status(404).json({ detail: 'Session not found' })
  }

  if (['locked', 'cancelled'].includes(session.status)) {
    return res.status(409).json({ detail: 'Session cannot be locked' })
  }

  const lockedAt = new Date().toISOString()
  const { data, error } = await supabase
    .from('verification_sessions')
    .update({
      status: 'locked',
      locked_at: lockedAt,
    })
    .eq('id', req.params.id)
    .eq('company_id', req.user.company_id)
    .select('*')
    .single()

  if (error) throw error

  await auditService.log({
    userId: req.user.id,
    companyId: req.user.company_id,
    action: 'session_locked',
    payload: {
      session_id: data.id,
      locked_at: data.locked_at,
    },
    sessionId: data.id,
    ipAddress: getClientIp(req),
    userAgent: req.get('user-agent'),
  })

  const payload = {
    session_id: data.id,
    status: 'locked',
    locked_at: data.locked_at,
  }
  req.app.get('io')?.to(data.id).emit('session:updated', payload)

  return res.json(data)
})


module.exports = router
