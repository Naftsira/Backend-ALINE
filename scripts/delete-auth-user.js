const path = require('path')
const Module = require('module')


const expressNodeModules = path.resolve(__dirname, '../express/node_modules')
Module.globalPaths.push(expressNodeModules)
module.paths.push(expressNodeModules)

require('dotenv').config({
  path: path.resolve(__dirname, '../.env')
})

const supabaseAdmin = require('../express/src/services/supabaseAdmin')


const dependencyChecks = [
  { table: 'user_sessions', column: 'user_id' },
  { table: 'audit_logs', column: 'user_id' },
  { table: 'documents', column: 'uploaded_by' },
  { table: 'verification_sessions', column: 'created_by' },
  { table: 'scan_results', column: 'inspector_id' },
  { table: 'scan_results', column: 'supervisor_id' },
  { table: 'reports', column: 'generated_by' },
  { table: 'user_invitations', column: 'invited_by' },
]


async function countDependencies(userId) {
  const results = []

  for (const check of dependencyChecks) {
    const { count, error } = await supabaseAdmin
      .from(check.table)
      .select('id', { count: 'exact', head: true })
      .eq(check.column, userId)

    if (!error && count) {
      results.push({ ...check, count })
    }
  }

  return results
}


async function deactivateUser(userId) {
  const { error } = await supabaseAdmin
    .from('users')
    .update({ is_active: false })
    .eq('id', userId)

  if (error) throw error

  console.log('Public user deactivated:', userId)
}


async function main() {
  const userId = process.argv[2]
  const shouldDeactivate = process.argv.includes('--deactivate')

  if (!userId) {
    console.error('Usage: node scripts/delete-auth-user.js <user-id> [--deactivate]')
    process.exit(1)
  }

  if (shouldDeactivate) {
    await deactivateUser(userId)
    return
  }

  const dependencies = await countDependencies(userId)
  const blockingDependencies = dependencies.filter((dependency) => (
    dependency.table !== 'user_sessions'
  ))

  if (blockingDependencies.length > 0) {
    console.error('Hard delete is unsafe: user still has dependent records.')
    console.table(blockingDependencies)
    console.error('Use --deactivate instead, or manually resolve dependent records first.')
    process.exit(1)
  }

  const { error: sessionsError } = await supabaseAdmin
    .from('user_sessions')
    .delete()
    .eq('user_id', userId)

  if (sessionsError) {
    console.error('Delete user_sessions failed:', sessionsError)
    process.exit(1)
  }

  const { error: publicUserError } = await supabaseAdmin
    .from('users')
    .delete()
    .eq('id', userId)

  if (publicUserError) {
    console.error('Delete public.users failed:', publicUserError)
    console.error('This usually means other tables still reference this user. Try --deactivate.')
    process.exit(1)
  }

  const { error: authError } = await supabaseAdmin.auth.admin.deleteUser(userId)

  if (authError) {
    console.error('Delete auth user failed:', authError)
    console.error('public.users was already deleted. Check direct FK references to auth.users.')
    process.exit(1)
  }

  console.log('Public user deleted:', userId)
  console.log('Auth user deleted:', userId)
}

main()
