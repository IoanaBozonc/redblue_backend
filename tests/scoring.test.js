const test = require('node:test');
const assert = require('node:assert/strict');
const {
  TOTAL_ROUNDS,
  isValidChoice,
  calculateRoundScores,
  getMatchResults,
} = require('../utils/scoring');

test('jocul are exact 10 runde', () => {
  assert.equal(TOTAL_ROUNDS, 10);
});

test('isValidChoice valideaza corect RED / BLUE si respinge valori invalide', () => {
  assert.equal(isValidChoice('RED'), true);
  assert.equal(isValidChoice('BLUE'), true);
  assert.equal(isValidChoice('GREEN'), false);
  assert.equal(isValidChoice(''), false);
  assert.equal(isValidChoice(null), false);
});

test('matricea de scor pentru rundele normale (1-8, multiplicator 1x)', () => {
  const rr = calculateRoundScores('RED', 'RED', 1);
  assert.equal(rr.player1Score, 3);
  assert.equal(rr.player2Score, 3);
  assert.equal(rr.multiplier, 1);

  const rb = calculateRoundScores('RED', 'BLUE', 4);
  assert.equal(rb.player1Score, -6);
  assert.equal(rb.player2Score, 6);
  assert.equal(rb.multiplier, 1);

  const br = calculateRoundScores('BLUE', 'RED', 7);
  assert.equal(br.player1Score, 6);
  assert.equal(br.player2Score, -6);
  assert.equal(br.multiplier, 1);

  const bb = calculateRoundScores('BLUE', 'BLUE', 8);
  assert.equal(bb.player1Score, -3);
  assert.equal(bb.player2Score, -3);
  assert.equal(bb.multiplier, 1);
});

test('punctele se dubleaza in rundele 9 si 10 (multiplicator 2x)', () => {
  const r9 = calculateRoundScores('RED', 'RED', 9);
  assert.equal(r9.player1Score, 6);
  assert.equal(r9.player2Score, 6);
  assert.equal(r9.multiplier, 2);

  const r9Mixed = calculateRoundScores('RED', 'BLUE', 9);
  assert.equal(r9Mixed.player1Score, -12);
  assert.equal(r9Mixed.player2Score, 12);
  assert.equal(r9Mixed.multiplier, 2);

  const r10Mixed = calculateRoundScores('BLUE', 'RED', 10);
  assert.equal(r10Mixed.player1Score, 12);
  assert.equal(r10Mixed.player2Score, -12);
  assert.equal(r10Mixed.multiplier, 2);

  const r10Blue = calculateRoundScores('BLUE', 'BLUE', 10);
  assert.equal(r10Blue.player1Score, -6);
  assert.equal(r10Blue.player2Score, -6);
  assert.equal(r10Blue.multiplier, 2);
});

test('conditia de castig (>0 win, <=0 lose, inclusiv amandoi win sau amandoi lose)', () => {
  const bothWin = getMatchResults(6, 6);
  assert.equal(bothWin.player1Result, 'win');
  assert.equal(bothWin.player2Result, 'win');

  const bothLose = getMatchResults(0, -12);
  assert.equal(bothLose.player1Result, 'lose');
  assert.equal(bothLose.player2Result, 'lose');

  const p1Wins = getMatchResults(9, -3);
  assert.equal(p1Wins.player1Result, 'win');
  assert.equal(p1Wins.player2Result, 'lose');

  const p2Wins = getMatchResults(0, 3);
  assert.equal(p2Wins.player1Result, 'lose');
  assert.equal(p2Wins.player2Result, 'win');
});