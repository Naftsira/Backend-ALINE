function requireRole(...roles) {
  return (req, res, next) => {
    if (!roles.includes(req.user?.role)) {
      return res.status(403).json({
        detail: `Forbidden. Required role: ${roles.join(' or ')}`,
      })
    }

    return next()
  }
}


module.exports = { requireRole }
