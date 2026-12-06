const WEEKDAY_MAP = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6
};

function normalizeDate(value) {
  if (value instanceof Date) {
    return value;
  }
  return new Date(value);
}

function isValidTimeZone(tz) {
  if (typeof tz !== 'string' || !tz.trim()) {
    return false;
  }
  try {
    Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

function resolveTimeZone(tz) {
  return isValidTimeZone(tz) ? tz : 'UTC';
}

function formatDateInTimeZone(dateLike, timeZone = 'UTC') {
  const date = normalizeDate(dateLike);
  const tz = resolveTimeZone(timeZone);
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).formatToParts(date);

  const year = parts.find((p) => p.type === 'year')?.value;
  const month = parts.find((p) => p.type === 'month')?.value;
  const day = parts.find((p) => p.type === 'day')?.value;
  return `${year}-${month}-${day}`;
}

function getLocalHourAndWeekday(dateLike, timeZone = 'UTC') {
  const date = normalizeDate(dateLike);
  const tz = resolveTimeZone(timeZone);
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    weekday: 'short',
    hour: '2-digit',
    hourCycle: 'h23'
  }).formatToParts(date);

  const weekdayStr = parts.find((p) => p.type === 'weekday')?.value || 'Sun';
  const hourStr = parts.find((p) => p.type === 'hour')?.value || '0';
  return {
    weekday: WEEKDAY_MAP[weekdayStr] ?? 0,
    hour: Number(hourStr) % 24
  };
}

function groupByDay(sessions, timeZone = 'UTC') {
  const map = new Map();

  for (const session of sessions) {
    const day = formatDateInTimeZone(session.startTime, timeZone);
    const current = map.get(day) || {
      date: day,
      totalMinutes: 0,
      attemptedMinutes: 0,
      completedSessions: 0,
      totalSessions: 0
    };

    const mins = Number(session.durationMinutes || 0);
    current.attemptedMinutes += mins;
    current.totalSessions += 1;
    if (session.completed) {
      current.totalMinutes += mins;
      current.completedSessions += 1;
    }

    map.set(day, current);
  }

  return Array.from(map.values()).sort((a, b) => a.date.localeCompare(b.date));
}

function buildHeatmap(sessions, timeZone = 'UTC') {
  const buckets = new Map();

  for (const session of sessions.filter((entry) => entry.completed)) {
    const { weekday, hour } = getLocalHourAndWeekday(session.startTime, timeZone);
    const key = `${weekday}-${hour}`;
    buckets.set(key, (buckets.get(key) || 0) + Number(session.durationMinutes || 0));
  }

  return Array.from(buckets.entries()).map(([key, minutes]) => {
    const [weekday, hour] = key.split('-').map(Number);
    return { weekday, hour, minutes };
  });
}

function detectBestFocusTime(sessions, timeZone = 'UTC') {
  const byHour = new Map();

  for (const session of sessions.filter((entry) => entry.completed)) {
    const { hour } = getLocalHourAndWeekday(session.startTime, timeZone);
    const current = byHour.get(hour) || { hour, sessions: 0, minutes: 0 };
    current.sessions += 1;
    current.minutes += Number(session.durationMinutes || 0);
    byHour.set(hour, current);
  }

  const best = Array.from(byHour.values()).sort((a, b) => {
    if (b.minutes !== a.minutes) return b.minutes - a.minutes;
    return b.sessions - a.sessions;
  })[0];

  return best || null;
}

function buildAnalyticsSnapshot({ sessions, disciplineHistory, timeZone = 'UTC' }) {
  const tz = resolveTimeZone(timeZone);
  const completedList = sessions.filter((session) => Boolean(session.completed));
  const focusDays = groupByDay(sessions, tz);
  const totalMinutes = completedList.reduce((sum, session) => sum + Number(session.durationMinutes || 0), 0);
  const attemptedMinutes = sessions.reduce((sum, session) => sum + Number(session.durationMinutes || 0), 0);
  const completedSessions = completedList.length;

  return {
    totalMinutes,
    attemptedMinutes,
    totalSessions: sessions.length,
    completedSessions,
    completionRate: sessions.length ? Number((completedSessions / sessions.length).toFixed(2)) : 0,
    timeZone: tz,
    focusDays,
    bestFocusWindow: detectBestFocusTime(sessions, tz),
    heatmap: buildHeatmap(sessions, tz),
    disciplineHistory: disciplineHistory.slice(-30)
  };
}

module.exports = {
  buildAnalyticsSnapshot,
  formatDateInTimeZone,
  getLocalHourAndWeekday,
  isValidTimeZone,
  resolveTimeZone
};
