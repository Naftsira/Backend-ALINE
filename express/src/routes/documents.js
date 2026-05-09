const express = require('express')

const { requireAuth } = require('../middleware/auth')
const { requireRole } = require('../middleware/rbac')
const { uploadSingle } = require('../middleware/upload')
const auditService = require('../services/auditService')
const storage = require('../services/storage')
const supabase = require('../services/supabase')


const router = express.Router()
const allowedDocTypes = new Set(['purchase_order', 'certificate_of_analysis'])
const allowedMimeTypes = new Set([
  'application/pdf',
  'text/csv',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
])


function getClientIp(req) {
  return req.headers['x-forwarded-for']?.split(',')[0]?.trim() || req.ip
}


function sanitizeFilename(filename) {
  return filename.replace(/[^a-zA-Z0-9._-]/g, '_')
}


function triggerDocumentParsing(documentId) {
  fetch('http://fastapi:8000/documents/parse', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Internal-Key': process.env.INTERNAL_SECRET,
    },
    body: JSON.stringify({ document_id: documentId }),
  }).catch((err) => {
    console.error('Failed to trigger document parsing', err)
  })
}


router.post(
  '/upload',
  requireAuth,
  requireRole('admin'),
  uploadSingle,
  async (req, res) => {
    const { doc_type: docType } = req.body

    if (!req.file) {
      return res.status(400).json({ detail: 'File is required' })
    }

    if (!allowedMimeTypes.has(req.file.mimetype)) {
      return res.status(400).json({ detail: 'Invalid file type' })
    }

    if (!allowedDocTypes.has(docType)) {
      return res.status(400).json({ detail: 'Invalid document type' })
    }

    const timestamp = new Date().toISOString().replace(/[:.]/g, '-')
    const filename = req.file.originalname
    const storagePath = [
      req.user.company_id,
      docType,
      `${timestamp}_${sanitizeFilename(filename)}`,
    ].join('/')

    await storage.uploadFile('documents', storagePath, req.file.buffer, req.file.mimetype)

    const { data, error } = await supabase
      .from('documents')
      .insert({
        company_id: req.user.company_id,
        uploaded_by: req.user.id,
        doc_type: docType,
        filename,
        storage_path: storagePath,
        parse_status: 'pending',
      })
      .select('id, filename, doc_type, parse_status, created_at')
      .single()

    if (error) throw error

    triggerDocumentParsing(data.id)

    await auditService.log({
      userId: req.user.id,
      companyId: req.user.company_id,
      action: 'document_uploaded',
      payload: {
        document_id: data.id,
        doc_type: docType,
        filename,
        storage_path: storagePath,
      },
      ipAddress: getClientIp(req),
      userAgent: req.get('user-agent'),
    })

    return res.status(201).json(data)
  }
)


router.get('/', requireAuth, async (req, res) => {
  const { doc_type: docType, parse_status: parseStatus } = req.query
  let query = supabase
    .from('documents')
    .select('id, doc_type, filename, storage_path, parse_status, created_at, uploaded_by')
    .eq('company_id', req.user.company_id)
    .order('created_at', { ascending: false })

  if (docType) {
    query = query.eq('doc_type', docType)
  }

  if (parseStatus) {
    query = query.eq('parse_status', parseStatus)
  }

  const { data, error } = await query

  if (error) throw error

  return res.json(data)
})


router.get('/:id', requireAuth, async (req, res) => {
  const { data, error } = await supabase
    .from('documents')
    .select('*')
    .eq('id', req.params.id)
    .eq('company_id', req.user.company_id)
    .maybeSingle()

  if (error) throw error

  if (!data) {
    return res.status(404).json({ detail: 'Document not found' })
  }

  return res.json(data)
})


module.exports = router
