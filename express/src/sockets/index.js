function setupSockets(io) {
  io.on('connection', (socket) => {
    if (socket.user?.company_id) {
      socket.join(`company:${socket.user.company_id}`)
    }

    console.log(`User connected: ${socket.user?.id}`)
  })
}


module.exports = setupSockets
