const { buildAuthenticatedUser } = require('../services/authenticatedUser')
const { verifySupabaseJwt } = require('../services/jwtVerifier')


async function requireAuth(req, res, next) {
  const authHeader = req.headers.authorization
  const token = authHeader?.startsWith('Bearer ') ? authHeader.split(' ')[1] : null

  if (!token) {
    return res.status(401).json({ detail: 'No token provided' })
  }

  try {
    const payload = await verifySupabaseJwt(token)
    req.user = await buildAuthenticatedUser(payload)

    return next()
  } catch (err) {
    console.warn('Authentication failed', { message: err.message })
    return res.status(401).json({ detail: 'Invalid or expired token' })
  }
}


module.exports = { requireAuth }
