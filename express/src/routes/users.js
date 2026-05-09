const express = require('express')

const { requireAuth } = require('../middleware/auth')
const { requireRole } = require('../middleware/rbac')
const auditService = require('../services/auditService')
const supabase = require('../services/supabase')


const router = express.Router()
const allowedInviteRoles = new Set(['inspector', 'qc_supervisor'])
const allowedUpdateFields = new Set(['role', 'is_active'])


function getClientIp(req) {
  return req.headers['x-forwarded-for']?.split(',')[0]?.trim() || req.ip
}


router.use(requireAuth)


router.get('/', requireRole('admin'), async (req, res) => {
  const { data, error } = await supabase
    .from('users')
    .select('id, email, full_name, role, is_active, last_login_at, created_at')
    .eq('company_id', req.user.company_id)
    .order('created_at', { ascending: false })

  if (error) throw error

  return res.json(data)
})


router.patch('/:id', requireRole('admin'), async (req, res) => {
  const updates = {}

  for (const [key, value] of Object.entries(req.body)) {
    if (allowedUpdateFields.has(key)) {
      updates[key] = value
    }
  }

  if (Object.keys(updates).length === 0) {
    return res.status(400).json({ detail: 'No valid fields provided' })
  }

  const { data: targetUser, error: targetError } = await supabase
    .from('users')
    .select('id')
    .eq('id', req.params.id)
    .eq('company_id', req.user.company_id)
    .maybeSingle()

  if (targetError) throw targetError

  if (!targetUser) {
    return res.status(404).json({ detail: 'User not found' })
  }

  const { data, error } = await supabase
    .from('users')
    .update(updates)
    .eq('id', req.params.id)
    .eq('company_id', req.user.company_id)
    .select('id, email, full_name, role, is_active, last_login_at, created_at')
    .single()

  if (error) throw error

  return res.json(data)
})


router.post('/invite', requireRole('admin'), async (req, res) => {
  const { email, role } = req.body

  if (!email || !role) {
    return res.status(400).json({ detail: 'Email and role are required' })
  }

  if (!allowedInviteRoles.has(role)) {
    return res.status(400).json({ detail: 'Role must be inspector or qc_supervisor' })
  }

  const { data: existingUser, error: userError } = await supabase
    .from('users')
    .select('id')
    .eq('email', email)
    .maybeSingle()

  if (userError) throw userError

  if (existingUser) {
    return res.status(409).json({ detail: 'Email is already registered' })
  }

  const { data: pendingInvitation, error: invitationCheckError } = await supabase
    .from('user_invitations')
    .select('id')
    .eq('email', email)
    .eq('status', 'pending')
    .maybeSingle()

  if (invitationCheckError) throw invitationCheckError

  if (pendingInvitation) {
    return res.status(409).json({ detail: 'Pending invitation already exists' })
  }

  const { data: token, error: tokenError } = await supabase.rpc('generate_invitation_token')
  if (tokenError) throw tokenError

  const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString()

  const { data, error } = await supabase
    .from('user_invitations')
    .insert({
      email,
      role,
      company_id: req.user.company_id,
      token,
      status: 'pending',
      expires_at: expiresAt,
      invited_by: req.user.id,
    })
    .select('id, email, role, expires_at, token')
    .single()

  if (error) throw error

  console.log(`Invitation URL: ${process.env.FRONTEND_URL}/register?token=${token}`)

  await auditService.log({
    userId: req.user.id,
    companyId: req.user.company_id,
    action: 'document_uploaded',
    payload: {
      source: 'express_users_invite',
      invited_email: email,
      invited_role: role,
      invitation_id: data.id,
    },
    ipAddress: getClientIp(req),
    userAgent: req.get('user-agent'),
  })

  return res.status(201).json(data)
})


router.delete('/invitations/:id', requireRole('admin'), async (req, res) => {
  const { data, error } = await supabase
    .from('user_invitations')
    .update({ status: 'revoked' })
    .eq('id', req.params.id)
    .eq('company_id', req.user.company_id)
    .select('id')
    .maybeSingle()

  if (error) throw error

  if (!data) {
    return res.status(404).json({ detail: 'Invitation not found' })
  }

  return res.json({ message: 'Invitation revoked' })
})


router.get('/invitations', requireRole('admin'), async (req, res) => {
  const { data, error } = await supabase
    .from('user_invitations')
    .select('id, email, role, status, expires_at, created_at')
    .eq('company_id', req.user.company_id)
    .order('created_at', { ascending: false })

  if (error) throw error

  return res.json(data)
})


module.exports = router
