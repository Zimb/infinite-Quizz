require('dotenv').config();
const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');
const { generateQuestions, generateThemes } = require('./openrouter');

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: '*' }
});

app.use(express.static(path.join(__dirname, 'public')));
// Serve three.js from node_modules so the browser gets the correct MIME type
app.use('/three', express.static(path.join(__dirname, 'node_modules', 'three', 'build')));
app.use(express.json());

// ─── State ────────────────────────────────────────────────────────────────────

const rooms = {}; // roomCode -> Room

function createRoom(code, hostId) {
  return {
    code,
    hostId,
    players: {},       // socketId -> Player
    state: 'lobby',    // lobby | themes_loading | wheel | loading | quiz | results
    theme: null,
    themes: [],        // AI-generated wheel themes for current round
    questions: [],
    currentQuestion: 0,
    answers: {},       // socketId -> answerIndex
    scores: {},        // socketId -> level reached
    roundStartTime: null,
  };
}

function createPlayer(socketId, name) {
  return {
    id: socketId,
    name,
    level: 0,
    alive: true,
    score: 0,
  };
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function generateCode() {
  return Math.random().toString(36).substring(2, 7).toUpperCase();
}

function getRoomOf(socketId) {
  for (const code in rooms) {
    if (rooms[code].players[socketId]) return rooms[code];
  }
  return null;
}

function broadcastPlayers(room) {
  io.to(room.code).emit('players_update', Object.values(room.players));
}

function broadcastState(room) {
  io.to(room.code).emit('room_state', sanitizeRoom(room));
}

function sanitizeRoom(room) {
  return {
    code: room.code,
    state: room.state,
    theme: room.theme,
    totalQuestions: room.questions.length,
    currentQuestion: room.currentQuestion,
    players: Object.values(room.players),
    hostId: room.hostId,
  };
}

// ─── Question flow ────────────────────────────────────────────────────────────

async function startQuiz(room) {
  room.state = 'loading';
  broadcastState(room);
  io.to(room.code).emit('loading_questions', { theme: room.theme });

  try {
    room.questions = await generateQuestions(room.theme);
    room.currentQuestion = 0;
    room.answers = {};
    // Reset alive status
    for (const id in room.players) {
      room.players[id].alive = true;
      room.players[id].level = 0;
    }
    room.state = 'quiz';
    broadcastState(room);
    sendQuestion(room);
  } catch (err) {
    console.error('Question generation error:', err);
    io.to(room.code).emit('error_msg', 'Erreur lors de la génération des questions. Vérifie ta clé API OpenRouter.');
    room.state = 'lobby';
    broadcastState(room);
  }
}

function sendQuestion(room) {
  const q = room.questions[room.currentQuestion];
  if (!q) {
    endRound(room);
    return;
  }
  room.answers = {};
  room.roundStartTime = Date.now();

  io.to(room.code).emit('new_question', {
    index: room.currentQuestion,
    total: room.questions.length,
    question: q.question,
    choices: q.choices,
    difficulty: q.difficulty,
    timeLimit: getTimeLimit(q.difficulty),
  });

  const timeLimit = getTimeLimit(q.difficulty);
  room._questionTimer = setTimeout(() => {
    resolveQuestion(room);
  }, (timeLimit + 1) * 1000);
}

function getTimeLimit(difficulty) {
  if (difficulty <= 3) return 20;
  if (difficulty <= 6) return 15;
  return 10;
}

function resolveQuestion(room) {
  clearTimeout(room._questionTimer);
  const q = room.questions[room.currentQuestion];
  const correctIndex = q.correct;

  // Determine who answered correctly
  const results = {};
  let aliveCount = 0;

  for (const id in room.players) {
    const player = room.players[id];
    if (!player.alive) {
      results[id] = { correct: false, eliminated: false };
      continue;
    }
    const answer = room.answers[id];
    const isCorrect = answer !== undefined && answer === correctIndex;

    if (isCorrect) {
      player.level = room.currentQuestion + 1;
      results[id] = { correct: true, eliminated: false };
      aliveCount++;
    } else {
      player.alive = false;
      results[id] = { correct: false, eliminated: true };
    }
  }

  io.to(room.code).emit('question_result', {
    correctIndex,
    results,
    explanation: q.explanation || '',
  });

  broadcastPlayers(room);

  // Check if game over: all players eliminated
  const alivePlayers = Object.values(room.players).filter(p => p.alive);

  setTimeout(() => {
    if (alivePlayers.length === 0 || room.currentQuestion >= room.questions.length - 1) {
      // If last question, all alive players win that level
      if (room.currentQuestion >= room.questions.length - 1) {
        for (const id in room.players) {
          if (room.players[id].alive) {
            room.players[id].level = room.questions.length;
          }
        }
      }
      endRound(room);
    } else {
      room.currentQuestion++;
      sendQuestion(room);
    }
  }, 4000);
}

function endRound(room) {
  room.state = 'results';
  const players = Object.values(room.players).sort((a, b) => b.level - a.level);

  io.to(room.code).emit('game_over', {
    players,
    winner: players[0] || null,
  });

  broadcastState(room);

  // Auto-reset to lobby after 15s
  setTimeout(() => {
    if (rooms[room.code]) {
      room.state = 'lobby';
      room.theme = null;
      room.themes = [];
      room.questions = [];
      room.currentQuestion = 0;
      for (const id in room.players) {
        room.players[id].level = 0;
        room.players[id].alive = true;
        room.players[id].score = 0;
      }
      broadcastState(room);
      broadcastPlayers(room);
    }
  }, 15000);
}

// ─── Socket events ────────────────────────────────────────────────────────────

io.on('connection', (socket) => {
  console.log(`[+] Connected: ${socket.id}`);

  // Create room
  socket.on('create_room', ({ name }) => {
    const code = generateCode();
    rooms[code] = createRoom(code, socket.id);
    rooms[code].players[socket.id] = createPlayer(socket.id, name);
    socket.join(code);
    socket.emit('room_joined', { code, isHost: true });
    broadcastState(rooms[code]);
    broadcastPlayers(rooms[code]);
  });

  // Join room
  socket.on('join_room', ({ code, name }) => {
    const room = rooms[code.toUpperCase()];
    if (!room) {
      socket.emit('error_msg', 'Salle introuvable.');
      return;
    }
    if (room.state !== 'lobby') {
      socket.emit('error_msg', 'La partie est déjà en cours.');
      return;
    }
    room.players[socket.id] = createPlayer(socket.id, name);
    socket.join(room.code);
    socket.emit('room_joined', { code: room.code, isHost: false });
    broadcastState(room);
    broadcastPlayers(room);
  });

  // Host requests theme generation (before showing the wheel)
  socket.on('request_themes', async () => {
    const room = getRoomOf(socket.id);
    if (!room || room.hostId !== socket.id) return;
    if (room.state !== 'lobby' && room.state !== 'results') return;

    room.state = 'themes_loading';
    broadcastState(room);
    io.to(room.code).emit('themes_loading');

    try {
      const themes = await generateThemes();
      room.themes = themes;
      room.state = 'wheel';
      broadcastState(room);
      io.to(room.code).emit('themes_ready', { themes });
    } catch (err) {
      console.error('Theme generation error:', err);
      io.to(room.code).emit('error_msg', 'Erreur lors de la génération des thèmes. Vérifie ta clé API OpenRouter.');
      room.state = 'lobby';
      broadcastState(room);
    }
  });

  // Host spins the wheel and picks a theme
  socket.on('theme_selected', ({ theme }) => {
    const room = getRoomOf(socket.id);
    if (!room || room.hostId !== socket.id) return;
    if (room.state !== 'wheel') return;

    room.theme = theme;
    broadcastState(room);
    io.to(room.code).emit('wheel_result', { theme });
  });

  // Host starts the quiz
  socket.on('start_quiz', () => {
    const room = getRoomOf(socket.id);
    if (!room || room.hostId !== socket.id) return;
    if (!room.theme) {
      socket.emit('error_msg', 'Choisis un thème d\'abord !');
      return;
    }
    startQuiz(room);
  });

  // Player submits an answer
  socket.on('submit_answer', ({ answerIndex }) => {
    const room = getRoomOf(socket.id);
    if (!room || room.state !== 'quiz') return;
    const player = room.players[socket.id];
    if (!player || !player.alive) return;
    if (room.answers[socket.id] !== undefined) return; // already answered

    room.answers[socket.id] = answerIndex;
    socket.emit('answer_received', { answerIndex });

    // Check if all alive players answered
    const alivePlayers = Object.values(room.players).filter(p => p.alive);
    const answered = alivePlayers.filter(p => room.answers[p.id] !== undefined);
    if (answered.length === alivePlayers.length) {
      resolveQuestion(room);
    }
  });

  // Disconnect
  socket.on('disconnect', () => {
    console.log(`[-] Disconnected: ${socket.id}`);
    const room = getRoomOf(socket.id);
    if (!room) return;

    delete room.players[socket.id];
    broadcastPlayers(room);

    // If host left, assign new host or destroy room
    if (room.hostId === socket.id) {
      const remaining = Object.keys(room.players);
      if (remaining.length === 0) {
        clearTimeout(room._questionTimer);
        delete rooms[room.code];
      } else {
        room.hostId = remaining[0];
        broadcastState(room);
      }
    }
  });
});

// ─── Start ────────────────────────────────────────────────────────────────────

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`\n🚀 Infinite Quizz running at http://localhost:${PORT}\n`);
});
