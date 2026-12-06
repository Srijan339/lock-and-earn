const { getLocalHourAndWeekday, resolveTimeZone } = require('./analytics');

function startOfDay(dateLike) {
  const date = new Date(dateLike);
  date.setUTCHours(0, 0, 0, 0);
  return date;
}

function dayDiff(a, b) {
  const ms = startOfDay(a).getTime() - startOfDay(b).getTime();
  return Math.round(ms / 86400000);
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function calculateDisciplineDelta({ durationMinutes, recallWordCount, completed, distractionCount = 0, sessionStartedAt, timeZone = 'UTC' }) {
  const durationWeight = durationMinutes * 0.9;
  const recallWeight = Math.min(recallWordCount, 250) * 0.08;
  const completionWeight = completed ? 18 : -12;
  const distractionPenalty = distractionCount * 4;
  const consistencyBonus = isMorningSession(sessionStartedAt, timeZone) ? 4 : 0;

  return Math.round(durationWeight + recallWeight + completionWeight + consistencyBonus - distractionPenalty);
}

function calculateXpAward({ durationMinutes, recallWordCount, completed }) {
  const base = durationMinutes;
  const recallBonus = Math.min(20, Math.floor(recallWordCount / 10));
  const completionBonus = completed ? 30 : 0;
  return base + recallBonus + completionBonus;
}

function calculateLevel(xp) {
  return Math.max(1, Math.floor(Math.sqrt(Math.max(0, xp) / 120)) + 1);
}

function calculateStreakUpdate({ currentStreak, bestStreak, lastActivityDate, activityDate }) {
  if (!lastActivityDate) {
    return { currentStreak: 1, bestStreak: Math.max(bestStreak, 1), recovered: false };
  }

  const diff = dayDiff(activityDate, lastActivityDate);

  if (diff === 0) {
    return { currentStreak, bestStreak, recovered: false };
  }

  if (diff === 1) {
    const next = currentStreak + 1;
    return { currentStreak: next, bestStreak: Math.max(bestStreak, next), recovered: false };
  }

  const decayed = clamp(Math.ceil(currentStreak * 0.35), 1, currentStreak);
  return {
    currentStreak: decayed,
    bestStreak,
    recovered: true
  };
}

function isMorningSession(dateLike, timeZone = 'UTC') {
  const tz = resolveTimeZone(timeZone);
  const { hour } = getLocalHourAndWeekday(dateLike || Date.now(), tz);
  return hour >= 5 && hour <= 10;
}

module.exports = {
  calculateDisciplineDelta,
  calculateLevel,
  calculateStreakUpdate,
  calculateXpAward,
  isMorningSession
};
