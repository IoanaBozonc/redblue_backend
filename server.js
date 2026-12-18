const dns = require('dns');
dns.setServers(['8.8.8.8', '1.1.1.1']);

require('dotenv').config();
const express = require('express');
const mongoose = require('mongoose');
const cors = require('cors');
const Game = require('./models/Game');

const app = express();
app.use(cors());
app.use(express.json());

const PORT = process.env.PORT || 5000;

// Valabilitatea codului de intrare: 10 minute (pentru test rapid poti pune temporar 1 * 60 * 1000)
const CODE_EXPIRATION_MS = 10 * 60 * 1000;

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
    const { player1Name } = req.body;

    if (!player1Name || !player1Name.trim()) {
      return res.status(400).json({ message: 'Player 1 name is required.' });
    }

    const code = await generateUniqueActiveCode();
    const expiresAt = new Date(Date.now() + CODE_EXPIRATION_MS);

    const newGame = await Game.create({
      code,
      player1Name: player1Name.trim(),
      status: 'waiting',
      currentRound: 1,
      player1Score: 0,
      player2Score: 0,
      expiresAt,
    });

    return res.status(201).json(newGame);
  } catch (err) {
    return res.status(500).json({ message: 'Error creating the game.', error: err.message });
  }
});

// 2. Intrare intr-un joc existent
app.post('/api/games/join', async (req, res) => {
  try {
    const { code, player2Name } = req.body;

    if (!code || !player2Name || !player2Name.trim()) {
      return res.status(400).json({ success: false, message: 'Game code and player 2 name are required.' });
    }

    await expireOldWaitingGames();

    const normalizedCode = code.trim().toUpperCase();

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

    game.player2Name = player2Name.trim();
    game.status = 'ongoing';
    game.expiresAt = null;
    await game.save();

    return res.status(200).json({ success: true, game });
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
      games,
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

    return res.status(200).json(game);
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

    app.listen(PORT, () => {
      console.log(`Server running on http://localhost:${PORT}`);
    });
  })
  .catch((err) => {
    console.error('MongoDB connection error:', err.message);
  });