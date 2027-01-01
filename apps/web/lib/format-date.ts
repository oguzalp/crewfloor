// One English date and time format for the whole app. The month is a word, so
// day and month cannot be mixed up. The browser's time zone is kept.
const LOCALE = 'en-GB';

const DATE: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short', year: 'numeric' };
const TIME: Intl.DateTimeFormatOptions = {
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
};

type When = Date | string | number;

const toDate = (when: When) => (when instanceof Date ? when : new Date(when));

/** For example `29 Dec 2026`. */
export const formatDate = (when: When) => toDate(when).toLocaleDateString(LOCALE, DATE);

/** For example `14:05:09`. */
export const formatTime = (when: When) => toDate(when).toLocaleTimeString(LOCALE, TIME);

/** For example `29 Dec 2026, 14:05:09`. */
export const formatDateTime = (when: When) =>
  toDate(when).toLocaleString(LOCALE, { ...DATE, ...TIME });
