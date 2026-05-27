const path = require('path')
const Module = require('module')


const expressNodeModules = path.resolve(__dirname, '../express/node_modules')
Module.globalPaths.push(expressNodeModules)
module.paths.push(expressNodeModules)

require('dotenv').config({ path: path.resolve(__dirname, '../.env') })

const supabaseAdmin = require('../express/src/services/supabaseAdmin')


async function main() {
  const testEmail = `aline-test-${Date.now()}@example.com`
  const testPassword = `Test-${Date.now()}!`
  let authUserId = null

  try {
    const { data: company, error: companyError } = await supabaseAdmin
      .from('companies')
      .select('id')
      .limit(1)
      .maybeSingle()

    if (companyError) throw companyError
    if (!company) {
      throw new Error('No company found. Insert one row into public.companies first.')
    }

    const { data: createdUser, error: createUserError } = await supabaseAdmin
      .auth
      .admin
      .createUser({
        email: testEmail,
        password: testPassword,
        email_confirm: true,
        user_metadata: {
          full_name: 'ALINE Test User',
          company_id: company.id,
          role: 'inspector',
        },
      })

    if (createUserError) throw createUserError

    authUserId = createdUser.user.id

    const { error: profileError } = await supabaseAdmin
      .from('users')
      .upsert(
        {
          id: authUserId,
          company_id: company.id,
          email: testEmail,
          full_name: 'ALINE Test User',
          role: 'inspector',
        },
        { onConflict: 'id' }
      )

    if (profileError) throw profileError

    console.log(`Auth user created: ${authUserId}`)

    if (process.env.CLEANUP_TEST_USER !== 'false') {
      await supabaseAdmin.from('users').delete().eq('id', authUserId)
      await supabaseAdmin.auth.admin.deleteUser(authUserId)
      console.log('Test user cleaned up')
    }
  } catch (err) {
    console.error('Create user test failed')
    console.error(err)

    if (authUserId) {
      await supabaseAdmin.from('users').delete().eq('id', authUserId)
      await supabaseAdmin.auth.admin.deleteUser(authUserId)
    }

    process.exitCode = 1
  }
}


main()
