const supabase = require('./supabase')


async function buildAuthenticatedUser(payload) {
  const metadata = payload.user_metadata || {}
  const user = {
    id: payload.sub,
    email: payload.email,
    role: metadata.role || payload.role,
    company_id: metadata.company_id || payload.company_id,
    jti: payload.jti,
  }

  if (user.id) {
    const { data, error } = await supabase
      .from('users')
      .select('email, role, company_id')
      .eq('id', user.id)
      .maybeSingle()

    if (error) throw error

    if (data) {
      user.email = user.email || data.email
      user.role = data.role
      user.company_id = data.company_id
    }
  }

  if (!user.company_id) {
    throw new Error('Authenticated user profile missing company_id')
  }

  if (!user.role) {
    throw new Error('Authenticated user profile missing role')
  }

  return user
}


module.exports = { buildAuthenticatedUser }
