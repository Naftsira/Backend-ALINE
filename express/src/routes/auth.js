const express = require('express')
const jwt = require('jsonwebtoken')

const { requireAuth } = require('../middleware/auth')
const auditService = require('../services/auditService')
const supabase = require('../services/supabase')


const router = express.Router()


function getClientIp(req) {
  return req.headers['x-forwarded-for']?.split(',')[0]?.trim() || req.ip
}


function getInvitation(data) {
  if (Array.isArray(data)) {
    return data[0] || null
  }

  return data || null
}


function getJwtPayload(accessToken) {
  return jwt.decode(accessToken) || {}
}


async function getUserProfile(userId) {
  const { data, error } = await supabase
    .from('users')
    .select('id, email, full_name, role, company_id')
    .eq('id', userId)
    .single()

  if (error) throw error
  return data
}


router.post('/auth/login', async (req, res) => {
  const { email, password } = req.body

  if (!email || !password) {
    return res.status(400).json({ detail: 'Email and password are required' })
  }

  const { data: isLocked, error: lockError } = await supabase.rpc(
    'is_account_locked',
    { email }
  )
  if (lockError) throw lockError

  if (isLocked) {
    return res
      .status(423)
      .json({ detail: 'Account locked. Try again in 15 minutes.' })
  }

  const { data: authData, error: signInError } = await supabase.auth.signInWithPassword({
    email,
    password,
  })

  if (signInError) {
    const { error: incrementError } = await supabase.rpc(
      'increment_failed_attempts',
      { email }
    )
    if (incrementError) console.error('Failed to increment login attempts', incrementError)

    return res.status(401).json({ detail: 'Invalid email or password' })
  }

  const accessToken = authData.session?.access_token
  const authUser = authData.user
  const jwtPayload = getJwtPayload(accessToken)
  const expiresAt = jwtPayload.exp
    ? new Date(jwtPayload.exp * 1000).toISOString()
    : authData.session?.expires_at
      ? new Date(authData.session.expires_at * 1000).toISOString()
      : null

  const { error: sessionError } = await supabase.from('user_sessions').insert({
    user_id: authUser.id,
    jwt_jti: jwtPayload.jti,
    ip_address: getClientIp(req),
    user_agent: req.get('user-agent'),
    expires_at: expiresAt,
  })
  if (sessionError) throw sessionError

  const { error: updateError } = await supabase
    .from('users')
    .update({
      last_login_at: new Date().toISOString(),
      failed_attempts: 0,
    })
    .eq('id', authUser.id)
  if (updateError) throw updateError

  const profile = await getUserProfile(authUser.id)

  await auditService.log({
    userId: authUser.id,
    companyId: profile.company_id,
    action: 'user_login',
    payload: { source: 'express_auth_login' },
    ipAddress: getClientIp(req),
    userAgent: req.get('user-agent'),
  })

  return res.json({
    access_token: accessToken,
    user: {
      id: profile.id,
      email: profile.email,
      full_name: profile.full_name,
      role: profile.role,
      company_id: profile.company_id,
    },
  })
})


router.post('/auth/register', async (req, res) => {
  const { token, full_name: fullName, password } = req.body

  if (!token || !fullName || !password) {
    return res.status(400).json({ detail: 'Token, full_name, and password are required' })
  }

  const { data: invitationData, error: invitationError } = await supabase.rpc(
    'validate_invitation',
    { token }
  )
  if (invitationError) throw invitationError

  const invitation = getInvitation(invitationData)
  if (!invitation) {
    return res.status(400).json({ detail: 'Invalid or expired invitation token' })
  }

  const { data: createdUser, error: createUserError } = await supabase.auth.admin.createUser({
    email: invitation.email,
    password,
    email_confirm: true,
    user_metadata: {
      full_name: fullName,
      role: invitation.role,
      company_id: invitation.company_id,
    },
  })

  if (createUserError) {
    return res.status(400).json({ detail: createUserError.message })
  }

  const userId = createdUser.user.id
  const { data: accepted, error: acceptError } = await supabase.rpc(
    'accept_invitation',
    { token, user_id: userId }
  )
  if (acceptError) throw acceptError

  if (!accepted) {
    return res.status(400).json({ detail: 'Invalid or expired invitation token' })
  }

  await auditService.log({
    userId,
    companyId: invitation.company_id,
    action: 'user_login',
    payload: { source: 'express_auth_register', registered: true },
    ipAddress: getClientIp(req),
    userAgent: req.get('user-agent'),
  })

  return res.json({ message: 'Registration successful. Please login.' })
})


router.get('/invitations/validate', async (req, res) => {
  const { token } = req.query

  if (!token) {
    return res.status(400).json({ detail: 'Invitation token is required' })
  }

  const { data, error } = await supabase.rpc('validate_invitation', { token })
  if (error) throw error

  const invitation = getInvitation(data)
  if (!invitation) {
    return res.status(400).json({ detail: 'Invalid or expired invitation token' })
  }

  return res.json({
    email: invitation.email,
    role: invitation.role,
    company_id: invitation.company_id,
  })
})


router.post('/auth/logout', requireAuth, async (req, res) => {
  const { error } = await supabase
    .from('user_sessions')
    .update({ is_active: false })
    .eq('jwt_jti', req.user.jti)
  if (error) throw error

  await auditService.log({
    userId: req.user.id,
    companyId: req.user.company_id,
    action: 'user_logout',
    payload: { source: 'express_auth_logout' },
    ipAddress: getClientIp(req),
    userAgent: req.get('user-agent'),
  })

  return res.json({ message: 'Logged out successfully' })
})


module.exports = router
