import { HOUR } from './metrics.js';
import { dateStart, dayOf } from './series.js';

// A region's day starts at its hour on its Taipei date. The Chinese region's
// day is a night, from 08:00 to 08:00 Taipei time (the owner, 2026-12-02
// 23:12: 中文區半夜跟早上直播的人本來就比較少; 12-03 00:22 approved). Its busiest
// hours, 21:00 to 00:00, fall in one day instead of two: from 2026-11-15 to
// 12-02, 100 runs of two hot hours in a row were cut at midnight and 22 at
// 08:00, the hour with the fewest hot games.
export const DAY_START_HOURS = Object.freeze({ global: 0, zh: 8 });

export const dayStartOf = (date, region = 'global') => dateStart(date) + (DAY_START_HOURS[region] ?? 0) * HOUR;
/** The date of the region's day that `at` falls in. */
export const regionDayOf = (at, region = 'global') => dayOf(at - (DAY_START_HOURS[region] ?? 0) * HOUR);
