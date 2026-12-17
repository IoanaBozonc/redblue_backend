const TOTAL_ROUNDS = 10;
const DOUBLE_POINTS_START_ROUND = 9;
const VALID_CHOICES = ['RED', 'BLUE'];

const SCORE_MATRIX = {
  RED: {
    RED: { player1Score: 3, player2Score: 3 },
    BLUE: { player1Score: -6, player2Score: 6 },
  },
  BLUE: {
    RED: { player1Score: 6, player2Score: -6 },
    BLUE: { player1Score: -3, player2Score: -3 },
  },
};

// Verifica daca alegerea trimisa este RED sau BLUE
function isValidChoice(choice) {
  return typeof choice === 'string' && VALID_CHOICES.includes(choice.toUpperCase());
}

// Rundele 9 si 10 au punctaj dublu (x2), restul x1
function getRoundMultiplier(roundNumber) {
  return roundNumber >= DOUBLE_POINTS_START_ROUND ? 2 : 1;
}

// Calculeaza punctele obtinute de ambii jucatori intr-o runda
function calculateRoundScores(player1Choice, player2Choice, roundNumber = 1) {
  if (!isValidChoice(player1Choice) || !isValidChoice(player2Choice)) {
    throw new Error('Invalid choice. Expected RED or BLUE.');
  }

  const p1 = player1Choice.toUpperCase();
  const p2 = player2Choice.toUpperCase();
  const baseScores = SCORE_MATRIX[p1][p2];
  const multiplier = getRoundMultiplier(roundNumber);

  return {
    player1Score: baseScores.player1Score * multiplier,
    player2Score: baseScores.player2Score * multiplier,
    multiplier,
  };
}

// Scor > 0 => win, scor <= 0 => lose
function getPlayerResult(finalScore) {
  return finalScore > 0 ? 'win' : 'lose';
}

// Returneaza rezultatul final pentru ambii jucatori
function getMatchResults(player1Score, player2Score) {
  return {
    player1Result: getPlayerResult(player1Score),
    player2Result: getPlayerResult(player2Score),
  };
}

module.exports = {
  TOTAL_ROUNDS,
  DOUBLE_POINTS_START_ROUND,
  VALID_CHOICES,
  isValidChoice,
  getRoundMultiplier,
  calculateRoundScores,
  getPlayerResult,
  getMatchResults,
};