function joinSessionRoom(socket, sessionId) {
  socket.join(sessionId)
}


function leaveSessionRoom(socket, sessionId) {
  socket.leave(sessionId)
}


module.exports = {
  joinSessionRoom,
  leaveSessionRoom,
}
