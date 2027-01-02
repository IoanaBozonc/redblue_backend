const dns = require('dns');
dns.setServers(['8.8.8.8', '1.1.1.1']);

require('dotenv').config();
const http = require('http');
const express = require('express');
const mongoose = require('mongoose');
const cors = require('cors');
const { Server } = require('socket.io');
const Game = require('./models/Game');
const {
  TOTAL_ROUNDS,
  isValidChoice,
  calculateRoundScores,
  getMatchResults,
} = require('./utils/scoring');
const {
  validatePlayerName,
  validateGameCode,
} = require('./utils/validation');

const ALLOWED_ORIGIN = process.env.CLIENT_URL || '*';

const app = express();
app.use(cors({ origin: ALLOWED_ORIGIN }));
app.use(express.json());

// Server HTTP comun pentru Express + Socket.IO
const server = http.createServer(app);
const io = new Server(server, {
  cors: {
    origin: ALLOWED_ORIGIN,
    methods: ['GET', 'POST'],
  },
});

const PORT = process.env.PORT || 5000;

// Valabilitatea codului de intrare: 10 minute
const CODE_EXPIRATION_MS = 10 * 60 * 1000;

// Coada per joc pentru a evita suprascrierea daca ambii jucatori actioneaza simultan
const gameLocks = new Map();
// Pastreaza temporar guid-ul rematch-ului ca sa nu se creeze 2 camere daca ambii apasa odata
const rematchCache = new Map();

function withGameLock(guid, task) {
  const previous = gameLocks.get(guid) || Promise.resolve();
  const next = previous.then(task, task);
  gameLocks.set(
    guid,
    next.finally(() => {
      if (gameLocks.get(guid) === next) {
        gameLocks.delete(guid);
      }
    })
  );
  return next;
}

// Pregateste starea jocului pentru clienti fara a dezvalui alegerea secreta din runda curenta
function serializeGame(game) {
  const choices = game.currentRoundChoices || { player1: null, player2: null };

  return {
    guid: game.guid,
    code: game.code,
    player1Name: game.player1Name,
    player1Score: game.player1Score,
    player2Name: game.player2Name,
    player2Score: game.player2Score,
    currentRound: game.currentRound,
    totalRounds: TOTAL_ROUNDS,
    rounds: Array.isArray(game.rounds) ? game.rounds : [],
    player1HasChosen: Boolean(choices.player1),
    player2HasChosen: Boolean(choices.player2),
    player1Result: game.player1Result || null,
    player2Result: game.player2Result || null,
    status: game.status,
    expiresAt: game.expiresAt,
    createdAt: game.createdAt,
    updatedAt: game.updatedAt,
  };
}

// Marcheaza automat ca 'expired' jocurile in asteptare carora le-a expirat timpul
async function expireOldWaitingGames() {
  const now = new Date();
  const fallbackCutoff = new Date(now.getTime() - CODE_EXPIRATION_MS);

  await Game.updateMany(
    {
      status: 'waiting',
      $or: [
        { expiresAt: { $lte: now } },
        { expiresAt: { $exists: false }, createdAt: { $lte: fallbackCutoff } },
      ],
    },
    {
      $set: { status: 'expired' },
    }
  );
}

// Genereaza un cod random de exact 9 caractere
function generateNineCharCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let result = '';
  for (let i = 0; i < 9; i++) {
    result += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return result;
}

// Verifica sa nu existe alt joc activ cu acelasi cod
async function generateUniqueActiveCode() {
  await expireOldWaitingGames();

  let code;
  let exists = true;

  while (exists) {
    code = generateNineCharCode();
    const activeGame = await Game.findOne({
      code,
      status: { $in: ['waiting', 'ongoing'] },
    });
    exists = Boolean(activeGame);
  }

  return code;
}

// ==================== SOCKET.IO (REAL-TIME GAMEPLAY) ====================
io.on('connection', (socket) => {
  console.log(`Socket connected: ${socket.id}`);

  // 1. Conectare in camera jocului
  socket.on('join_game', async ({ guid, playerRole } = {}) => {
    try {
      if (!guid) {
        socket.emit('game_error', { message: 'Game GUID is required.' });
        return;
      }

      const game = await Game.findOne({ guid });
      if (!game) {
        socket.emit('game_error', { message: 'Game not found.' });
        return;
      }

      socket.join(guid);

      const choices = game.currentRoundChoices || { player1: null, player2: null };
      const myCurrentChoice =
        playerRole === 'player1'
          ? choices.player1
          : playerRole === 'player2'
          ? choices.player2
          : null;

      socket.emit('game_state', {
        game: serializeGame(game),
        myCurrentChoice,
      });
    } catch (err) {
      socket.emit('game_error', { message: 'Failed to join game room.' });
    }
  });

  // 2. Trimiterea alegerii RED / BLUE intr-o runda
  socket.on('submit_choice', async ({ guid, playerRole, choice } = {}) => {
    if (!guid || !['player1', 'player2'].includes(playerRole) || !isValidChoice(choice)) {
      socket.emit('game_error', { message: 'Invalid game choice payload.' });
      return;
    }

    await withGameLock(guid, async () => {
      try {
        const game = await Game.findOne({ guid });

        if (!game) {
          socket.emit('game_error', { message: 'Game not found.' });
          return;
        }

        if (game.status !== 'ongoing') {
          socket.emit('game_error', { message: 'This game is not currently active.' });
          return;
        }

        if (!game.currentRoundChoices) {
          game.currentRoundChoices = { player1: null, player2: null };
        }
        if (!Array.isArray(game.rounds)) {
          game.rounds = [];
        }

        if (game.currentRoundChoices[playerRole]) {
          socket.emit('game_error', { message: 'You already locked in your choice for this round.' });
          return;
        }

        const normalizedChoice = choice.toUpperCase();
        game.currentRoundChoices[playerRole] = normalizedChoice;

        const p1Choice = game.currentRoundChoices.player1;
        const p2Choice = game.currentRoundChoices.player2;

        // Daca a ales doar un jucator, salvam si anuntam ca asteptam adversarul
        if (!p1Choice || !p2Choice) {
          await game.save();

          socket.emit('choice_confirmed', {
            roundNumber: game.currentRound,
            choice: normalizedChoice,
          });

          io.to(guid).emit('game_state', {
            game: serializeGame(game),
          });
          return;
        }

        // Ambii jucatori au ales -> calculam scorul rundei
        const completedRoundNumber = game.currentRound;
        const roundScores = calculateRoundScores(p1Choice, p2Choice, completedRoundNumber);

        const roundRecord = {
          roundNumber: completedRoundNumber,
          player1Choice: p1Choice,
          player2Choice: p2Choice,
          player1Score: roundScores.player1Score,
          player2Score: roundScores.player2Score,
          multiplier: roundScores.multiplier,
          completedAt: new Date(),
        };

        game.rounds.push(roundRecord);
        game.player1Score += roundScores.player1Score;
        game.player2Score += roundScores.player2Score;
        game.currentRoundChoices = { player1: null, player2: null };

        const isFinalRound = completedRoundNumber >= TOTAL_ROUNDS;

        if (isFinalRound) {
          const results = getMatchResults(game.player1Score, game.player2Score);
          game.status = 'finished';
          game.player1Result = results.player1Result;
          game.player2Result = results.player2Result;
        } else {
          game.currentRound = completedRoundNumber + 1;
        }

        await game.save();

        const serialized = serializeGame(game);

        // Trimitem rezultatul rundei la amandoi
        io.to(guid).emit('round_result', {
          round: roundRecord,
          game: serialized,
        });

        // Daca s-a terminat runda 10, anuntam finalul; altfel anuntam runda urmatoare
        if (isFinalRound) {
          io.to(guid).emit('game_finished', {
            game: serialized,
          });
        } else {
          io.to(guid).emit('round_started', {
            roundNumber: game.currentRound,
            game: serialized,
          });
        }
      } catch (err) {
        console.error('Error in submit_choice:', err.message);
        socket.emit('game_error', { message: 'Could not process your choice.' });
      }
    });
  });

  // 3. Rematch instant intre aceiasi 2 jucatori (creeaza un meci nou si ii muta pe amandoi)
  socket.on('request_rematch', async ({ guid } = {}) => {
    if (!guid) {
      socket.emit('game_error', { message: 'Game GUID is required for rematch.' });
      return;
    }

    await withGameLock(guid, async () => {
      try {
        const oldGame = await Game.findOne({ guid });
        if (!oldGame) {
          socket.emit('game_error', { message: 'Original game not found.' });
          return;
        }

        if (oldGame.status !== 'finished') {
          socket.emit('game_error', { message: 'Rematch is only available after the match ends.' });
          return;
        }

        if (!oldGame.player1Name || !oldGame.player2Name) {
          socket.emit('game_error', { message: 'Both players are required for a rematch.' });
          return;
        }

        // Daca un rematch a fost creat deja pentru acest meci, refolosim camera noua
        if (rematchCache.has(guid)) {
          io.to(guid).emit('rematch_created', { newGuid: rematchCache.get(guid) });
          return;
        }

        const code = await generateUniqueActiveCode();
        const newGame = await Game.create({
          code,
          player1Name: oldGame.player1Name,
          player2Name: oldGame.player2Name,
          status: 'ongoing',
          currentRound: 1,
          player1Score: 0,
          player2Score: 0,
          currentRoundChoices: { player1: null, player2: null },
          rounds: [],
          expiresAt: null,
        });

        rematchCache.set(guid, newGame.guid);
        setTimeout(() => rematchCache.delete(guid), 60 * 1000);

        io.to(guid).emit('rematch_created', {
          newGuid: newGame.guid,
          game: serializeGame(newGame),
        });
      } catch (err) {
        console.error('Error in request_rematch:', err.message);
        socket.emit('game_error', { message: 'Could not start a rematch.' });
      }
    });
  });

  socket.on('disconnect', () => {
    console.log(`Socket disconnected: ${socket.id}`);
  });
});

// ==================== REST API ROUTES ====================
app.get('/', (req, res) => {
  res.json({ message: 'RedBlue server is running!' });
});

// Endpoint de health-check pentru statusul serverului si conexiunea la MongoDB
app.get('/api/health', (req, res) => {
  const dbStates = {
    0: 'disconnected',
    1: 'connected',
    2: 'connecting',
    3: 'disconnecting',
  };

  const dbStatus = dbStates[mongoose.connection.readyState] || 'unknown';
  const isHealthy = dbStatus === 'connected';

  res.status(isHealthy ? 200 : 503).json({
    status: isHealthy ? 'ok' : 'degraded',
    database: dbStatus,
    uptimeSeconds: Math.floor(process.uptime()),
    timestamp: new Date().toISOString(),
  });
});

// 1. Creare joc nou
app.post('/api/games', async (req, res) => {
  try {
    const nameCheck = validatePlayerName(req.body?.player1Name, 'Player 1 name');
    if (!nameCheck.valid) {
      return res.status(400).json({ message: nameCheck.message });
    }

    const code = await generateUniqueActiveCode();
    const expiresAt = new Date(Date.now() + CODE_EXPIRATION_MS);

    const newGame = await Game.create({
      code,
      player1Name: nameCheck.value,
      status: 'waiting',
      currentRound: 1,
      player1Score: 0,
      player2Score: 0,
      currentRoundChoices: { player1: null, player2: null },
      rounds: [],
      expiresAt,
    });

    return res.status(201).json(serializeGame(newGame));
  } catch (err) {
    return res.status(500).json({ message: 'Error creating the game.', error: err.message });
  }
});

// 2. Intrare intr-un joc existent
app.post('/api/games/join', async (req, res) => {
  try {
    const codeCheck = validateGameCode(req.body?.code);
    if (!codeCheck.valid) {
      return res.status(400).json({ success: false, message: codeCheck.message });
    }

    const nameCheck = validatePlayerName(req.body?.player2Name, 'Player 2 name');
    if (!nameCheck.valid) {
      return res.status(400).json({ success: false, message: nameCheck.message });
    }

    await expireOldWaitingGames();

    const normalizedCode = codeCheck.value;

    const game = await Game.findOne({
      code: normalizedCode,
      status: { $in: ['waiting', 'ongoing'] },
    });

    if (!game) {
      const expiredGame = await Game.findOne({
        code: normalizedCode,
        status: 'expired',
      }).sort({ createdAt: -1 });

      if (expiredGame) {
        return res.status(410).json({
          success: false,
          message: 'This game code has expired (10 minutes passed). Please generate a new code.',
        });
      }

      return res.status(404).json({ success: false, message: 'Active game not found or already finished.' });
    }

    if (game.status === 'waiting' && game.expiresAt && game.expiresAt <= new Date()) {
      game.status = 'expired';
      await game.save();
      return res.status(410).json({
        success: false,
        message: 'This game code has expired (10 minutes passed). Please generate a new code.',
      });
    }

    if (game.player2Name) {
      return res.status(409).json({ success: false, message: 'This game already has two players.' });
    }

    game.player2Name = nameCheck.value;
    game.status = 'ongoing';
    game.expiresAt = null;
    await game.save();

    const serialized = serializeGame(game);

    // Anunta instant Player 1 (care asteapta in camera) ca meciul a inceput
    io.to(game.guid).emit('game_started', { game: serialized });
    io.to(game.guid).emit('round_started', {
      roundNumber: game.currentRound,
      game: serialized,
    });

    return res.status(200).json({ success: true, game: serialized });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Error joining the game.', error: err.message });
  }
});

// 3. Lista de jocuri (cu paginare si filtrare dupa status sau cod)
app.get('/api/games', async (req, res) => {
  try {
    await expireOldWaitingGames();

    const page = Math.max(parseInt(req.query.page, 10) || 1, 1);
    const pageSize = Math.max(parseInt(req.query.pageSize, 10) || 10, 1);
    const { status, code } = req.query;

    const filter = {};
    if (status) {
      filter.status = status;
    }
    if (code) {
      filter.code = code.trim().toUpperCase();
    }

    const totalGames = await Game.countDocuments(filter);
    const games = await Game.find(filter)
      .sort({ createdAt: -1 })
      .skip((page - 1) * pageSize)
      .limit(pageSize);

    return res.status(200).json({
      page,
      pageSize,
      totalGames,
      totalPages: Math.ceil(totalGames / pageSize),
      games: games.map(serializeGame),
    });
  } catch (err) {
    return res.status(500).json({ message: 'Error fetching the games list.', error: err.message });
  }
});

// 4. Detalii pentru un singur joc (dupa GUID)
app.get('/api/games/:guid', async (req, res) => {
  try {
    const game = await Game.findOne({ guid: req.params.guid });

    if (!game) {
      return res.status(404).json({ message: 'Game not found.' });
    }

    if (game.status === 'waiting') {
      const expirationDate = game.expiresAt
        ? new Date(game.expiresAt)
        : new Date(new Date(game.createdAt).getTime() + CODE_EXPIRATION_MS);

      if (expirationDate <= new Date()) {
        game.status = 'expired';
        await game.save();
      }
    }

    return res.status(200).json(serializeGame(game));
  } catch (err) {
    return res.status(500).json({ message: 'Error fetching game details.', error: err.message });
  }
});

mongoose
  .connect(process.env.MONGO_URI)
  .then(() => {
    console.log('Connected to MongoDB');
    expireOldWaitingGames().catch((err) =>
      console.error('Error expiring old games:', err.message)
    );
    setInterval(() => {
      expireOldWaitingGames().catch((err) =>
        console.error('Error expiring old games:', err.message)
      );
    }, 60 * 1000);

    server.listen(PORT, () => {
      console.log(`Server running with Socket.IO on http://localhost:${PORT}`);
    });
  })
  .catch((err) => {
    console.error('MongoDB connection error:', err.message);
  });