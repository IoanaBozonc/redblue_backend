const MAX_PLAYER_NAME_LENGTH = 24;
const GAME_CODE_PATTERN = /^[A-Z0-9]{9}$/;

function validatePlayerName(rawName, label = 'Player name') {
  if (typeof rawName !== 'string' || !rawName.trim()) {
    return { valid: false, message: `${label} is required.` };
  }

  const cleaned = rawName.trim();

  if (cleaned.length > MAX_PLAYER_NAME_LENGTH) {
    return {
      valid: false,
      message: `${label} must be at most ${MAX_PLAYER_NAME_LENGTH} characters.`,
    };
  }

  return { valid: true, value: cleaned };
}

function validateGameCode(rawCode) {
  if (typeof rawCode !== 'string' || !rawCode.trim()) {
    return { valid: false, message: 'Game code is required.' };
  }

  const normalized = rawCode.trim().toUpperCase();

  if (!GAME_CODE_PATTERN.test(normalized)) {
    return {
      valid: false,
      message: 'Game code must be exactly 9 letters or numbers.',
    };
  }

  return { valid: true, value: normalized };
}

module.exports = {
  MAX_PLAYER_NAME_LENGTH,
  GAME_CODE_PATTERN,
  validatePlayerName,
  validateGameCode,
};