/* ═══════════════════════════════════════════════════════
   INFINITE QUIZZ — CLIENT
═══════════════════════════════════════════════════════ */

const socket = io();

// ─── State ────────────────────────────────────────────────────────────────────
let myName = '';
let isHost = false;
let myRoomCode = '';
let currentPlayers = [];
let isEliminated = false;
let timerInterval = null;
let countdownInterval = null;
let wheelSpinning = false;
let wheelSelectedTheme = null;
let hasSpun = false;

// ─── Themes — generated dynamically by AI each round ─────────────────────────
// Runtime themes filled from server event; label strings only (no emoji prefix)
let THEMES = []; // [{ label: string, color: string }]

// ─── DOM helpers ──────────────────────────────────────────────────────────────
const $ = id => document.getElementById(id);

function showScreen(id) {
  document.querySelectorAll('.screen').forEach(s => s.classList.remove('active'));
  $(id).classList.add('active');
}

function toast(msg, isError = false) {
  const c = $('toast-container');
  const div = document.createElement('div');
  div.className = 'toast' + (isError ? ' error' : '');
  div.textContent = msg;
  c.appendChild(div);
  setTimeout(() => div.remove(), 4200);
}

function avatarLetter(name) {
  return (name || '?').charAt(0).toUpperCase();
}

// ─── HOME SCREEN ──────────────────────────────────────────────────────────────
$('btn-create').addEventListener('click', () => {
  const name = $('home-name').value.trim();
  if (!name) { toast('Entre ton pseudo d\'abord !', true); return; }
  myName = name;
  socket.emit('create_room', { name });
});

$('btn-join').addEventListener('click', () => {
  const name = $('home-name').value.trim();
  const code = $('home-code').value.trim().toUpperCase();
  if (!name) { toast('Entre ton pseudo !', true); return; }
  if (!code) { toast('Entre un code de salle !', true); return; }
  myName = name;
  socket.emit('join_room', { name, code });
});

$('home-code').addEventListener('keyup', e => {
  if (e.key === 'Enter') $('btn-join').click();
});
$('home-name').addEventListener('keyup', e => {
  if (e.key === 'Enter') $('btn-create').click();
});

// ─── LOBBY SCREEN ─────────────────────────────────────────────────────────────
$('btn-copy-code').addEventListener('click', () => {
  navigator.clipboard.writeText(myRoomCode).then(() => toast('Code copié ! 📋'));
});

$('btn-spin-wheel').addEventListener('click', () => {
  // Ask the server to generate themes first
  socket.emit('request_themes');
});

// ─── CAROUSEL 3D SCREEN ───────────────────────────────────────────────────────
let carouselReady = false;

function initCarousel() {
  if (carouselReady) return;
  const mount = $('three-mount');
  if (!mount) return;
  Carousel3D.init(mount);
  carouselReady = true;
}

function buildWheel() {
  if (THEMES.length === 0) return;
  initCarousel();
  Carousel3D.setThemes(THEMES.map(t => t.label));
}

$('btn-spin-canvas').addEventListener('click', () => {
  if (wheelSpinning || hasSpun) return;
  wheelSpinning = true;
  $('btn-spin-canvas').disabled = true;

  Carousel3D.spin((theme, idx) => {
    wheelSpinning = false;
    hasSpun = true;
    wheelSelectedTheme = theme;

    $('wheel-result-msg').textContent = `🎯 Thème choisi : ${theme}`;
    $('wheel-result-msg').classList.remove('hidden');
    $('wheel-host-actions').classList.add('hidden');
    $('wheel-start-actions').classList.remove('hidden');

    socket.emit('theme_selected', { theme });
  });
});


$('btn-start-quiz').addEventListener('click', () => {
  socket.emit('start_quiz');
});

// ─── QUIZ SCREEN ──────────────────────────────────────────────────────────────
function renderSidebar(players) {
  const el = $('quiz-players-sidebar');
  el.innerHTML = '<p style="color:var(--text2);font-size:0.8rem;margin-bottom:8px;text-transform:uppercase;letter-spacing:1px;">Joueurs</p>';
  players.forEach(p => {
    const div = document.createElement('div');
    div.className = 'sidebar-player' + (!p.alive ? ' eliminated' : '');
    div.id = 'sp-' + p.id;
    div.innerHTML = `
      <div class="avatar" style="font-size:1rem;width:32px;height:32px;">${avatarLetter(p.name)}</div>
      <span class="sp-name">${p.name}</span>
      <span class="sp-level">Niv.${p.level}</span>
    `;
    el.appendChild(div);
  });
}

function startTimer(seconds) {
  clearInterval(timerInterval);
  const el = $('quiz-timer');
  let remaining = seconds;
  el.textContent = remaining;
  el.classList.remove('urgent');

  timerInterval = setInterval(() => {
    remaining--;
    el.textContent = remaining;
    if (remaining <= 5) el.classList.add('urgent');
    if (remaining <= 0) {
      clearInterval(timerInterval);
    }
  }, 1000);
}

// ─── RESULTS SCREEN ───────────────────────────────────────────────────────────
function startResultsCountdown() {
  clearInterval(countdownInterval);
  let t = 15;
  $('countdown').textContent = t;
  countdownInterval = setInterval(() => {
    t--;
    if ($('countdown')) $('countdown').textContent = t;
    if (t <= 0) clearInterval(countdownInterval);
  }, 1000);
}

// ─── SOCKET EVENTS ────────────────────────────────────────────────────────────

socket.on('room_joined', ({ code, isHost: h }) => {
  myRoomCode = code;
  isHost = h;
  hasSpun = false;
  wheelSpinning = false;
  wheelSelectedTheme = null;
  THEMES = [];
  $('lobby-code').textContent = code;
  if (isHost) {
    $('lobby-host-actions').classList.remove('hidden');
    $('lobby-waiting').classList.add('hidden');
  } else {
    $('lobby-host-actions').classList.add('hidden');
    $('lobby-waiting').classList.remove('hidden');
  }
  showScreen('screen-lobby');
});

socket.on('players_update', (players) => {
  currentPlayers = players;
  // Lobby
  const list = $('players-list');
  list.innerHTML = '';
  players.forEach(p => {
    const card = document.createElement('div');
    card.className = 'player-card';
    card.innerHTML = `
      <div class="avatar">${avatarLetter(p.name)}</div>
      <div class="pname">${p.name}</div>
      ${p.id === socket.id ? '<div class="host-tag">⭐ Toi</div>' : ''}
    `;
    list.appendChild(card);
  });
  // Quiz sidebar
  renderSidebar(players);
});

socket.on('room_state', (state) => {
  // Update host tracking
  isHost = state.hostId === socket.id;

  if (state.state === 'lobby') {
    hasSpun = false;
    wheelSpinning = false;
    THEMES = [];
    if (isHost) {
      $('lobby-host-actions').classList.remove('hidden');
      $('lobby-waiting').classList.add('hidden');
    } else {
      $('lobby-host-actions').classList.add('hidden');
      $('lobby-waiting').classList.remove('hidden');
    }
    showScreen('screen-lobby');
  }

  if (state.state === 'themes_loading') {
    // Show the loading screen while server fetches themes
    $('loading-theme-msg').textContent = "🎡 L'IA génère les thèmes de la roue…";
    $('loading-theme').textContent = '';
    showScreen('screen-loading');
  }
});

// Server is generating themes — show a dedicated loading screen
socket.on('themes_loading', () => {
  $('loading-theme-msg').textContent = "🎡 L'IA génère les thèmes de la roue…";
  $('loading-theme').textContent = '';
  showScreen('screen-loading');
});

// Themes are ready — populate the 3D carousel and show it
socket.on('themes_ready', ({ themes }) => {
  THEMES = themes.map(label => ({ label }));

  hasSpun = false;
  wheelSpinning = false;
  wheelSelectedTheme = null;

  showScreen('screen-wheel');
  buildWheel(); // init Three.js carousel with the new themes

  $('wheel-result-msg').classList.add('hidden');
  $('wheel-start-actions').classList.add('hidden');
  const lbl = $('carousel-center-label');
  if (lbl) lbl.classList.remove('visible');

  if (isHost) {
    $('wheel-host-actions').classList.remove('hidden');
    $('wheel-waiting-msg').classList.add('hidden');
    $('btn-spin-canvas').disabled = false;
  } else {
    $('wheel-host-actions').classList.add('hidden');
    $('wheel-waiting-msg').classList.remove('hidden');
    $('wheel-waiting-msg').innerHTML = '<p>⏳ L\'hôte tourne la roue…</p>';
  }
});

socket.on('wheel_result', ({ theme }) => {
  // Wheel is already displayed — just show the result banner
  $('wheel-host-actions').classList.add('hidden');
  $('wheel-waiting-msg').classList.add('hidden');
  $('wheel-result-msg').textContent = `🎯 Thème choisi : ${theme}`;
  $('wheel-result-msg').classList.remove('hidden');

  if (isHost) {
    $('wheel-start-actions').classList.remove('hidden');
  } else {
    $('wheel-waiting-msg').classList.remove('hidden');
    $('wheel-waiting-msg').innerHTML = "<p>⏳ L'hôte va lancer le quiz…</p>";
  }
});

socket.on('loading_questions', ({ theme }) => {
  isEliminated = false;
  $('loading-theme-msg').textContent = "L'IA prépare votre quiz sur :";
  $('loading-theme').textContent = theme;
  showScreen('screen-loading');
});

socket.on('new_question', ({ index, total, question, choices, difficulty, timeLimit }) => {
  showScreen('screen-quiz');
  clearInterval(timerInterval);
  isEliminated = false;

  // Header
  $('quiz-level-badge').textContent = `Niveau ${index + 1}`;
  $('quiz-q-counter').textContent = `${index + 1} / ${total}`;
  $('quiz-progress-bar').style.width = `${((index) / total) * 100}%`;

  // Question
  $('question-difficulty').textContent = `⚡ Difficulté ${difficulty}`;
  $('question-text').textContent = question;

  // Choices
  const grid = $('choices-grid');
  grid.innerHTML = '';
  choices.forEach((choice, i) => {
    const btn = document.createElement('button');
    btn.className = 'choice-btn';
    btn.textContent = `${String.fromCharCode(65 + i)}. ${choice}`;
    btn.addEventListener('click', () => {
      if (btn.disabled) return;
      // Disable all
      grid.querySelectorAll('.choice-btn').forEach(b => b.disabled = true);
      btn.classList.add('selected');
      socket.emit('submit_answer', { answerIndex: i });
    });
    grid.appendChild(btn);
  });

  // Hide feedback and overlay
  $('answer-feedback').classList.add('hidden');
  $('answer-feedback').className = 'answer-feedback hidden';
  $('eliminated-overlay').classList.add('hidden');

  // Show correct sidebar
  renderSidebar(currentPlayers);

  startTimer(timeLimit);
});

socket.on('answer_received', () => {
  // Visual confirmation
  toast('✅ Réponse enregistrée !');
});

socket.on('question_result', ({ correctIndex, results, explanation }) => {
  clearInterval(timerInterval);

  const btns = $('choices-grid').querySelectorAll('.choice-btn');
  btns.forEach((btn, i) => {
    btn.disabled = true;
    if (i === correctIndex) btn.classList.add('correct');
  });

  const myResult = results[socket.id];
  const feedback = $('answer-feedback');
  feedback.classList.remove('hidden', 'correct-fb', 'wrong-fb');

  if (myResult) {
    if (myResult.correct) {
      $('feedback-text').textContent = '✅ Bonne réponse !';
      feedback.classList.add('correct-fb');
    } else if (myResult.eliminated) {
      $('feedback-text').textContent = '❌ Mauvaise réponse — tu es éliminé !';
      feedback.classList.add('wrong-fb');
    } else {
      $('feedback-text').textContent = '⏱️ Temps écoulé !';
      feedback.classList.add('wrong-fb');
    }
  }
  $('feedback-explanation').textContent = explanation || '';

  // Mark eliminated players in sidebar
  if (myResult && myResult.eliminated) {
    isEliminated = true;
    const myPlayer = currentPlayers.find(p => p.id === socket.id);
    if (myPlayer) {
      $('elim-level').textContent = `niveau ${myPlayer.level}`;
    }
    setTimeout(() => {
      $('eliminated-overlay').classList.remove('hidden');
    }, 1000);
  }
});

socket.on('game_over', ({ players, winner }) => {
  clearInterval(timerInterval);
  showScreen('screen-results');

  $('results-title').textContent = '🏆 Résultats';

  const winnerBanner = $('winner-banner');
  if (winner) {
    winnerBanner.classList.remove('hidden');
    if (winner.id === socket.id) {
      winnerBanner.textContent = `🥇 Tu as gagné, ${winner.name} ! Niveau max atteint : ${winner.level}`;
    } else {
      winnerBanner.textContent = `🥇 ${winner.name} a gagné ! Niveau ${winner.level} atteint !`;
    }
  }

  const lb = $('leaderboard');
  lb.innerHTML = '';
  const medals = ['🥇', '🥈', '🥉'];
  players.forEach((p, i) => {
    const row = document.createElement('div');
    row.className = 'lb-row';
    row.innerHTML = `
      <span class="lb-rank">${medals[i] || (i + 1)}</span>
      <span class="lb-name">${p.name}${p.id === socket.id ? ' <span style="color:var(--accent3)">(toi)</span>' : ''}</span>
      <span class="lb-level">⭐ Niveau ${p.level}</span>
    `;
    lb.appendChild(row);
  });

  startResultsCountdown();
});

socket.on('error_msg', (msg) => {
  toast(msg, true);
});
