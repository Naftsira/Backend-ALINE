const crypto = require('crypto')
const jwt = require('jsonwebtoken')


let jwksCache = null
let jwksCacheExpiresAt = 0


function getJwtSecret() {
  return process.env.SUPABASE_JWT_SECRET || process.env.JWT_SECRET
}


function getSupabaseJwksUrl() {
  if (!process.env.SUPABASE_URL) {
    throw new Error('Missing required env SUPABASE_URL')
  }

  return `${process.env.SUPABASE_URL.replace(/\/$/, '')}/auth/v1/.well-known/jwks.json`
}


async function getJwks() {
  const now = Date.now()
  if (jwksCache && jwksCacheExpiresAt > now) {
    return jwksCache
  }

  const response = await fetch(getSupabaseJwksUrl())
  if (!response.ok) {
    throw new Error(`Failed to fetch Supabase JWKS: ${response.status}`)
  }

  jwksCache = await response.json()
  jwksCacheExpiresAt = now + 10 * 60 * 1000

  return jwksCache
}


async function getPublicKey(kid) {
  const jwks = await getJwks()
  const jwk = jwks.keys?.find((key) => key.kid === kid)

  if (!jwk) {
    jwksCache = null
    const refreshedJwks = await getJwks()
    const refreshedJwk = refreshedJwks.keys?.find((key) => key.kid === kid)
    if (!refreshedJwk) {
      throw new Error('Supabase JWKS key not found')
    }

    return crypto.createPublicKey({ key: refreshedJwk, format: 'jwk' })
  }

  return crypto.createPublicKey({ key: jwk, format: 'jwk' })
}


async function verifySupabaseJwt(token) {
  const decoded = jwt.decode(token, { complete: true })
  if (!decoded?.header?.alg) {
    throw new Error('Invalid token header')
  }

  const algorithm = decoded.header.alg

  if (algorithm.startsWith('HS')) {
    const jwtSecret = getJwtSecret()
    if (!jwtSecret) {
      throw new Error('Missing JWT secret configuration')
    }

    return jwt.verify(token, jwtSecret, {
      algorithms: [algorithm],
      audience: 'authenticated',
    })
  }

  if (algorithm.startsWith('RS') || algorithm.startsWith('ES')) {
    const publicKey = await getPublicKey(decoded.header.kid)
    return jwt.verify(token, publicKey, {
      algorithms: [algorithm],
      audience: 'authenticated',
    })
  }

  throw new Error(`Unsupported JWT algorithm: ${algorithm}`)
}


module.exports = {
  verifySupabaseJwt,
}
