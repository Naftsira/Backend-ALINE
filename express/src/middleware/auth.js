const jwt = require('jsonwebtoken')


function requireAuth(req, res, next) {
  const authHeader = req.headers.authorization
  const token = authHeader?.startsWith('Bearer ') ? authHeader.split(' ')[1] : null

  if (!token) {
    return res.status(401).json({ detail: 'No token provided' })
  }

  try {
    const payload = jwt.verify(token, process.env.JWT_SECRET, {
      audience: 'authenticated',
    })

    req.user = {
      id: payload.sub,
      email: payload.email,
      role: payload.user_metadata?.role,
      company_id: payload.user_metadata?.company_id,
      jti: payload.jti,
    }

    return next()
  } catch (err) {
    return res.status(401).json({ detail: 'Invalid or expired token' })
  }
}


module.exports = { requireAuth }
