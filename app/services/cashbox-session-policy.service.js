'use strict';

const timeZone = 'America/La_Paz';

const localDay = value => {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
};

const sessionDay = session => localDay(session?.date_apertura);
const todayInBolivia = () => localDay(new Date());
const localDayBounds = (day = todayInBolivia()) => {
  if (!day) return null;
  const [year, month, date] = day.split('-').map(Number);
  // Bolivia uses UTC-04:00; constructing UTC instants avoids relying on the
  // server's local timezone when comparing Caja opening/closing days.
  const start = new Date(Date.UTC(year, month - 1, date, 4));
  return { start, end: new Date(start.getTime() + 24 * 60 * 60 * 1000) };
};
const isSessionOverdue = session => {
  const openedOn = sessionDay(session);
  return Boolean(openedOn && openedOn < todayInBolivia());
};

const overdueSessionError = session => Object.assign(
  new Error(`Tu sesión de Caja quedó abierta desde el ${sessionDay(session)}. Ciérrala antes de registrar nuevos movimientos.`),
  {
    statusCode: 422,
    code: 'CASHBOX_SESSION_OVERDUE',
    sessionId: session?.id,
    openedAt: session?.date_apertura,
  },
);

const assertSessionCurrent = session => {
  if (isSessionOverdue(session)) throw overdueSessionError(session);
  return session;
};

module.exports = {
  localDay,
  sessionDay,
  todayInBolivia,
  localDayBounds,
  isSessionOverdue,
  overdueSessionError,
  assertSessionCurrent,
};
