const mongoose = require('mongoose');
const crypto = require('crypto');

const roundSchema = new mongoose.Schema(
  {
    roundNumber: {
      type: Number,
      required: true,
      min: 1,
      max: 10,
    },
    player1Choice: {
      type: String,
      enum: ['RED', 'BLUE'],
      required: true,
    },
    player2Choice: {
      type: String,
      enum: ['RED', 'BLUE'],
      required: true,
    },
    player1Score: {
      type: Number,
      required: true,
    },
    player2Score: {
      type: Number,
      required: true,
    },
    multiplier: {
      type: Number,
      default: 1,
    },
    completedAt: {
      type: Date,
      default: Date.now,
    },
  },
  { _id: false }
);

const gameSchema = new mongoose.Schema(
  {
    guid: {
      type: String,
      required: true,
      unique: true,
      default: () => crypto.randomUUID(),
    },
    code: {
      type: String,
      required: true,
      minlength: 9,
      maxlength: 9,
    },
    player1Name: {
      type: String,
      required: true,
      trim: true,
    },
    player1Score: {
      type: Number,
      default: 0,
    },
    player2Name: {
      type: String,
      default: null,
      trim: true,
    },
    player2Score: {
      type: Number,
      default: 0,
    },
    currentRound: {
      type: Number,
      default: 1,
      min: 1,
      max: 10,
    },
    currentRoundChoices: {
      player1: {
        type: String,
        enum: ['RED', 'BLUE', null],
        default: null,
      },
      player2: {
        type: String,
        enum: ['RED', 'BLUE', null],
        default: null,
      },
    },
    rounds: {
      type: [roundSchema],
      default: [],
    },
    player1Result: {
      type: String,
      enum: ['win', 'lose', null],
      default: null,
    },
    player2Result: {
      type: String,
      enum: ['win', 'lose', null],
      default: null,
    },
    status: {
      type: String,
      enum: ['waiting', 'ongoing', 'finished', 'abandoned', 'expired'],
      default: 'waiting',
    },
    expiresAt: {
      type: Date,
      default: () => new Date(Date.now() + 10 * 60 * 1000),
    },
  },
  { timestamps: true }
);

module.exports = mongoose.model('Game', gameSchema);