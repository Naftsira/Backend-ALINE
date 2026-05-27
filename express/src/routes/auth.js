const express = require('express')
const jwt = require('jsonwebtoken')

const { requireAuth } = require('../middleware/auth')
const auditService = require('../services/auditService')
const supabase = require('../services/supabase')
const supabaseAdmin = require('../services/supabaseAdmin')
const supabaseAuth = require('../services/supabaseAuth')


const router = express.Router()


function getClientIp(req) {
  return req.headers['x-forwarded-for']?.split(',')[0]?.trim() || req.ip
}


function getJwtPayload(accessToken) {
  if (!accessToken) return {}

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


async function ensureCompanyExists(companyId) {
  const { data, error } = await supabase
    .from('companies')
    .select('id')
    .eq('id', companyId)
    .maybeSingle()

  if (error) throw error

  return Boolean(data)
}


async function createAuthUserWithProfile({
  email,
  password,
  fullName,
  companyId,
  role,
}) {
  const companyExists = await ensureCompanyExists(companyId)
  if (!companyExists) {
    return {
      data: null,
      error: new Error('Invalid company_id'),
      statusCode: 400,
    }
  }

  const { data: createdUser, error: createUserError } = await supabaseAdmin
    .auth
    .admin
    .createUser({
      email,
      password,
      email_confirm: true,
      user_metadata: {
        full_name: fullName,
        company_id: companyId,
        role,
      },
    })

  if (createUserError) {
    return {
      data: null,
      error: createUserError,
      statusCode: 400,
    }
  }

  const authUser = createdUser.user
  const { error: profileError } = await supabase
    .from('users')
    .upsert(
      {
        id: authUser.id,
        company_id: companyId,
        email,
        full_name: fullName,
        role,
      },
      { onConflict: 'id' }
    )

  if (profileError) {
    const { error: rollbackError } = await supabaseAdmin.auth.admin.deleteUser(authUser.id)
    if (rollbackError) {
      console.error('Failed to rollback auth user after public.users insert failure', rollbackError)
    }

    return {
      data: null,
      error: new Error(`Failed to create public user profile: ${profileError.message}`),
      statusCode: 500,
    }
  }

  return {
    data: authUser,
    error: null,
    statusCode: 201,
  }
}


async function validateInvitationToken(token) {
  const { data, error } = await supabase
    .from('user_invitations')
    .select('*')
    .eq('token', token)
    .eq('status', 'pending')
    .gt('expires_at', new Date().toISOString())
    .maybeSingle()

  if (error) throw error

  return data
}


async function acceptInvitationToken(token, userId) {
  const { data, error } = await supabase
    .from('user_invitations')
    .update({ status: 'accepted' })
    .eq('token', token)
    .eq('status', 'pending')
    .select('id')
    .maybeSingle()

  if (error) throw error

  return Boolean(data)
}


router.post('/auth/login', async (req, res) => {
  const { email, password } = req.body

  if (!email || !password) {
    return res.status(400).json({ detail: 'Email and password are required' })
  }

  const { data: isLocked, error: lockError } = await supabase.rpc(
    'is_account_locked',
    { p_email: email }
  )
  if (lockError) throw lockError

  if (isLocked) {
    return res
      .status(423)
      .json({ detail: 'Account locked. Try again in 15 minutes.' })
  }

  const { data: authData, error: signInError } = await supabaseAuth.auth.signInWithPassword({
    email,
    password,
  })

  if (signInError) {
    const { error: incrementError } = await supabase.rpc(
      'increment_failed_attempts',
      { p_email: email }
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

  if (jwtPayload.jti && expiresAt) {
    const { error: sessionError } = await supabase.from('user_sessions').insert({
      user_id: authUser.id,
      jwt_jti: jwtPayload.jti,
      ip_address: getClientIp(req),
      user_agent: req.get('user-agent'),
      expires_at: expiresAt,
    })
    if (sessionError) throw sessionError
  } else {
    console.warn('Skipping custom user_sessions insert: missing jwt_jti or expires_at')
  }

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

  const invitation = await validateInvitationToken(token)
  if (!invitation) {
    return res.status(400).json({ detail: 'Invalid or expired invitation token' })
  }

  const {
    data: authUser,
    error: createUserError,
    statusCode,
  } = await createAuthUserWithProfile({
    email: invitation.email,
    password,
    fullName,
    companyId: invitation.company_id,
    role: invitation.role,
  })

  if (createUserError) {
    return res.status(statusCode).json({ detail: createUserError.message })
  }

  const userId = authUser.id
  let accepted = false
  try {
    accepted = await acceptInvitationToken(token, userId)
  } catch (err) {
    await supabase.from('users').delete().eq('id', userId)
    await supabaseAdmin.auth.admin.deleteUser(userId)
    throw err
  }

  if (!accepted) {
    await supabase.from('users').delete().eq('id', userId)
    await supabaseAdmin.auth.admin.deleteUser(userId)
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

  const invitation = await validateInvitationToken(token)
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
  if (req.user.jti) {
    const { error } = await supabase
      .from('user_sessions')
      .update({ is_active: false })
      .eq('jwt_jti', req.user.jti)
    if (error) throw error
  }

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
