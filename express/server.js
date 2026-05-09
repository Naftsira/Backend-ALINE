require('dotenv').config()
require('express-async-errors')

const cors = require('cors')
const express = require('express')
const http = require('http')
const jwt = require('jsonwebtoken')
const { Server } = require('socket.io')

const authRouter = require('./src/routes/auth')
const documentsRouter = require('./src/routes/documents')
const reportsRouter = require('./src/routes/reports')
const scansRouter = require('./src/routes/scans')
const sessionsRouter = require('./src/routes/sessions')
const usersRouter = require('./src/routes/users')
const setupSockets = require('./src/sockets')


const app = express()
const server = http.createServer(app)
const allowedOrigins = (process.env.ALLOWED_ORIGINS || '')
  .split(',')
  .map((origin) => origin.trim())
  .filter(Boolean)

const io = new Server(server, {
  cors: {
    origin: allowedOrigins,
    credentials: true,
  },
})
app.set('io', io)

io.use((socket, next) => {
  const authToken = socket.handshake.auth?.token
  const headerToken = socket.handshake.headers.authorization?.startsWith('Bearer ')
    ? socket.handshake.headers.authorization.split(' ')[1]
    : null
  const token = authToken || headerToken

  if (!token) {
    return next(new Error('No token provided'))
  }

  try {
    const payload = jwt.verify(token, process.env.JWT_SECRET, {
      audience: 'authenticated',
    })

    socket.user = {
      id: payload.sub,
      email: payload.email,
      role: payload.user_metadata?.role,
      company_id: payload.user_metadata?.company_id,
      jti: payload.jti,
    }

    return next()
  } catch (err) {
    return next(new Error('Invalid or expired token'))
  }
})

app.use(cors({
  origin: allowedOrigins,
  credentials: true,
}))
app.use(express.json())
app.use(express.urlencoded({ extended: true }))

app.use('/api', authRouter)
app.use('/api/documents', documentsRouter)
app.use('/api/reports', reportsRouter)
app.use('/api', scansRouter)
app.use('/api/sessions', sessionsRouter)
app.use('/api/users', usersRouter)
app.use('/internal', scansRouter.internalRouter)

app.get('/health', (req, res) => {
  res.json({ status: 'ok' })
})

app.get('/api/health', (req, res) => {
  res.json({ status: 'ok' })
})

setupSockets(io)

app.use((err, req, res, next) => {
  console.error(err)
  res.status(500).json({ detail: err.message })
})

const port = process.env.PORT_EXPRESS || 3001

server.listen(port, () => {
  console.log(`ALINE Express started on port ${port}`)
})

module.exports = { app, server, io }
