const supabase = require('./supabase')


async function uploadFile(bucket, path, buffer, mimetype) {
  const { error } = await supabase.storage
    .from(bucket)
    .upload(path, buffer, {
      contentType: mimetype,
      upsert: false,
    })

  if (error) throw error

  return { path }
}


async function getSignedUrl(bucket, path, expiresIn = 3600) {
  const { data, error } = await supabase.storage
    .from(bucket)
    .createSignedUrl(path, expiresIn)

  if (error) throw error

  return data.signedUrl
}


async function deleteFile(bucket, path) {
  const { error } = await supabase.storage.from(bucket).remove([path])

  if (error) throw error
}


module.exports = {
  uploadFile,
  getSignedUrl,
  deleteFile,
}
