/* QBB — the league registry.
 *
 * THIS IS THE ONLY FILE THAT NAMES A LEAGUE. Nothing in espn.js or app.js should ever
 * mention the NFL or the NHL by name; they read what they need from here. Adding a league
 * means adding an entry below and nothing else.
 *
 * Everything in here was verified against live ESPN responses on 2026-12-01/02. The
 * standings group ids are real and were read off each league's own standings tree, but the
 * app does NOT depend on them: filter chips are built at runtime from that tree (see
 * espn.js), so an id changing upstream costs a label, not a crash. `majors` is the one
 * place ids are used, to pick which conferences get their own chip.
 */

/* ---------- tier scheme ----------
 * Settled with Zane 2026-12-02. A tier is how many scoring units separate the teams.
 *
 *   rule 'one-score' : Tier 1 is "within one unit" and already includes a tie.
 *   rule 'tie'       : Tier 1 is a level game; Tier 2 is a one-unit lead.
 *   rule 'reach'     : basketball only, and deliberately different — the margin divided by
 *                      what is still in reach, so the tier moves with the clock as well as
 *                      the score. Do not replace this with point ranges; that was proposed
 *                      and rejected.
 *
 * `bands` is how many real steps a sport has; `bottomSlot` is which tier number the deepest
 * one occupies. Setting bottomSlot above bands leaves a deliberate gap so a blowout drops
 * about as far on the board whatever the sport: basketball has 4 bands with its deepest in
 * Tier 5 (no Tier 4). The full matrix lives in upset-alert/notes/QBB-tiers.xlsx.
 */

/* ---------- reach constants (basketball) ----------
 * NCAAM's are the calibrated originals, measured on 3,226 completed D1 games from January
 * to March 2026 and 499 full score timelines. Tier 1 holds 64.7% of its live board.
 *
 * The other three leagues are DERIVED, NOT CALIBRATED, and are flagged as an open item in
 * the handoff. They scale NCAAM's constants by the ratio of measured final-margin standard
 * deviation (NCAAM 13.46; NBA 16.07, NCAAW 17.10, WNBA 13.81), with the per-minute term
 * also divided by regulation length so a 48-minute game tapers on the same schedule as a
 * 40-minute one. Note this is NOT the same as scaling by points scored: the NBA scores 50%
 * more than NCAAM but its margins are only ~19% wider, so a points-total scaling would make
 * NBA Tier 1 far too wide.
 */
function reachFor(sd, regMinutes, expectedTotal) {
  const cap = 0.743 * sd;
  return {
    cap,
    floor: 0.446 * sd,
    base: 0.186 * sd,
    perMin: (4.46 * sd) / regMinutes,
    always: Math.round(0.371 * sd),
    div: expectedTotal / (2 * cap),
    cuts: [1.0, 2.0, 3.2],
    slack: 0.10,
  };
}

const LEAGUES = {
  // ---------------- football ----------------
  nfl: {
    label: 'NFL', short: 'NFL', sport: 'football', slug: 'nfl', groups: null,
    calendar: 'week',
    clock: 'down', regPeriods: 4, periodSeconds: 900, periodNames: ['1st', '2nd', '3rd', '4th'],
    breakAfter: 2, breakLabel: 'Half',
    newGameSeconds: 720,          // held at the bottom of Live for the first 3:00
    broadcastMinutes: 185,        // real minutes a broadcast runs, for the cross-sport sort
    tier: { rule: 'one-score', unit: 8, bands: 6, bottomSlot: 6 },
    unitName: 'score', unitDiv: 8, demoBase: 20,
    hasRankings: false, pricing: 'spread',
    majors: null,                 // 8 divisions is a sane number of chips: show them all
  },
  ncaaf: {
    label: 'College Football', short: 'NCAAF', sport: 'football', slug: 'college-football',
    groups: 80,                   // FBS
    calendar: 'week',
    clock: 'down', regPeriods: 4, periodSeconds: 900, periodNames: ['1st', '2nd', '3rd', '4th'],
    breakAfter: 2, breakLabel: 'Half',
    newGameSeconds: 720,
    broadcastMinutes: 210,
    tier: { rule: 'one-score', unit: 8, bands: 6, bottomSlot: 6 },
    unitName: 'score', unitDiv: 8, demoBase: 20,
    hasRankings: true, pricing: 'spread',
    standingsParam: 'group=80',
    majors: null,                 // 12 FBS conferences fits two rows
  },

  // ---------------- basketball ----------------
  nba: {
    label: 'NBA', short: 'NBA', sport: 'basketball', slug: 'nba', groups: null,
    calendar: 'day',
    clock: 'down', regPeriods: 4, periodSeconds: 720, periodNames: ['1st', '2nd', '3rd', '4th'],
    breakAfter: 2, breakLabel: 'Half',
    newGameSeconds: 600,
    broadcastMinutes: 140,
    tier: { rule: 'reach', bands: 4, bottomSlot: 5 },
    reach: reachFor(16.07, 48, 228),
    unitName: 'poss', unitDiv: 3, demoBase: 95,
    hasRankings: false, pricing: 'spread',
    majors: null,                 // 6 divisions
  },
  ncaam: {
    label: "Men's College Basketball", short: 'NCAAM',
    sport: 'basketball', slug: 'mens-college-basketball', groups: 50,
    calendar: 'day',
    clock: 'down', regPeriods: 2, periodSeconds: 1200, periodNames: ['1st', '2nd'],
    breakAfter: 1, breakLabel: 'Half',
    newGameSeconds: 1080,
    broadcastMinutes: 122,        // measured: 122 real minutes for 40 of play
    tier: { rule: 'reach', bands: 4, bottomSlot: 5 },
    reach: reachFor(13.46, 40, 148),   // the calibrated originals: cap 10, floor 6, 1.5/min
    unitName: 'poss', unitDiv: 3, demoBase: 62,
    hasRankings: true, pricing: 'spread',
    standingsParam: 'group=50',
    // 32 conferences is far too many chips. These five get their own; the rest roll into
    // "Other", so no D1 game is ever unfilterable. Basketball conference ids - they do NOT
    // match football's (8 is the Big 12 here and the SEC there).
    majors: ['23', '7', '8', '2', '4'],
  },
  ncaaw: {
    label: "Women's College Basketball", short: 'NCAAW',
    sport: 'basketball', slug: 'womens-college-basketball', groups: 50,
    calendar: 'day',
    clock: 'down', regPeriods: 4, periodSeconds: 600, periodNames: ['1st', '2nd', '3rd', '4th'],
    breakAfter: 2, breakLabel: 'Half',
    newGameSeconds: 480,
    broadcastMinutes: 120,
    tier: { rule: 'reach', bands: 4, bottomSlot: 5 },
    reach: reachFor(17.10, 40, 130),
    unitName: 'poss', unitDiv: 3, demoBase: 55,
    hasRankings: true, pricing: 'none',   // only ~13% of games are priced
    standingsParam: 'group=50',
    // Verified: the women's conference ids are identical to the men's.
    majors: ['23', '7', '8', '2', '4'],
  },
  wnba: {
    label: 'WNBA', short: 'WNBA', sport: 'basketball', slug: 'wnba', groups: null,
    calendar: 'day',
    clock: 'down', regPeriods: 4, periodSeconds: 600, periodNames: ['1st', '2nd', '3rd', '4th'],
    breakAfter: 2, breakLabel: 'Half',
    newGameSeconds: 480,
    broadcastMinutes: 120,
    tier: { rule: 'reach', bands: 4, bottomSlot: 5 },
    reach: reachFor(13.81, 40, 172),
    unitName: 'poss', unitDiv: 3, demoBase: 70,
    hasRankings: false, pricing: 'spread',
    majors: null,                 // 2 conferences
  },

  // ---------------- hockey ----------------
  nhl: {
    label: 'NHL', short: 'NHL', sport: 'hockey', slug: 'nhl', groups: null,
    calendar: 'day',
    clock: 'down', regPeriods: 3, periodSeconds: 1200, periodNames: ['1st', '2nd', '3rd'],
    breakAfter: 0, breakLabel: 'Int',   // no single long break; intermissions after 1 and 2
    newGameSeconds: 1080,
    broadcastMinutes: 150,
    tier: { rule: 'tie', unit: 1, bands: 6, bottomSlot: 6 },
    unitName: 'goal', unitDiv: 1, demoBase: 2,
    hasRankings: false,
    // `spread` here is a FIXED +/-1.5 puck line, not a real point spread, so it is never
    // shown or sorted on. The moneyline is what carries who is favoured - see espn.js.
    pricing: 'moneyline',
    majors: null,                 // 4 divisions
  },

  // ---------------- baseball ----------------
  mlb: {
    label: 'MLB', short: 'MLB', sport: 'baseball', slug: 'mlb', groups: null,
    calendar: 'day',
    clock: 'innings', regPeriods: 9, outsPerInning: 3,
    broadcastMinutes: 170,
    // Two runs per tier, identical to lacrosse. One run per tier bottomed out far too fast:
    // 47% of college baseball finals landed in the deepest tier.
    tier: { rule: 'one-score', unit: 2, bands: 6, bottomSlot: 6 },
    unitName: 'run', unitDiv: 1, demoBase: 3,
    hasRankings: false, pricing: 'moneyline',   // `spread` is a fixed +/-1.5 run line
    majors: null,                 // 6 divisions
  },

  // ---------------- soccer ----------------
  mls: {
    label: 'MLS', short: 'MLS', sport: 'soccer', slug: 'usa.1', groups: null,
    calendar: 'day',
    clock: 'up', regMinutes: 90, periodNames: ['1st', '2nd'],
    broadcastMinutes: 115,
    tier: { rule: 'tie', unit: 1, bands: 6, bottomSlot: 6 },
    unitName: 'goal', unitDiv: 1, demoBase: 1,
    hasRankings: false, pricing: 'moneyline',   // `spread` is a coarse goal line
    majors: null,                 // 2 conferences
  },
  epl: {
    label: 'Premier League', short: 'EPL', sport: 'soccer', slug: 'eng.1', groups: null,
    calendar: 'day',
    clock: 'up', regMinutes: 90, periodNames: ['1st', '2nd'],
    broadcastMinutes: 115,
    tier: { rule: 'tie', unit: 1, bands: 6, bottomSlot: 6 },
    unitName: 'goal', unitDiv: 1, demoBase: 1,
    hasRankings: false, pricing: 'moneyline',
    majors: null,                 // one flat table: the chips are hidden for this league
  },
  ucl: {
    label: 'Champions League', short: 'UCL', sport: 'soccer', slug: 'uefa.champions', groups: null,
    calendar: 'day',
    clock: 'up', regMinutes: 90, periodNames: ['1st', '2nd'],
    broadcastMinutes: 115,
    tier: { rule: 'tie', unit: 1, bands: 6, bottomSlot: 6 },
    unitName: 'goal', unitDiv: 1, demoBase: 1,
    hasRankings: false, pricing: 'moneyline',
    majors: null,
  },
};

// Dropdown order. Also the order leagues stack in on a combined board.
const LEAGUE_ORDER = ['nfl', 'ncaaf', 'nba', 'ncaam', 'ncaaw', 'wnba', 'nhl', 'mlb', 'mls', 'epl', 'ucl'];

for (const key of LEAGUE_ORDER) LEAGUES[key].key = key;

// Roughly when each league has games, so Settings can say so and the default selection can
// prefer a league that is actually playing. Month numbers are 1-based and inclusive; a span
// that wraps the new year is written high-to-low.
const SEASONS = {
  nfl: [9, 2], ncaaf: [8, 1], nba: [10, 6], ncaam: [11, 4], ncaaw: [11, 4],
  wnba: [5, 10], nhl: [10, 6], mlb: [3, 10], mls: [2, 12], epl: [8, 5], ucl: [9, 6],
};
function inSeason(key, month) {
  const s = SEASONS[key];
  if (!s) return true;
  const [a, b] = s;
  return a <= b ? month >= a && month <= b : month >= a || month <= b;
}

/* Short chip labels. ESPN's standings names are long ("Southeastern Conference"), so an
 * explicit table handles the ones everybody abbreviates and a generic rule catches the
 * rest. Falls back to the full name, which is never wrong, only wide. */
const GROUP_SHORT = {
  'Atlantic Coast Conference': 'ACC',
  'Southeastern Conference': 'SEC',
  'Big Ten Conference': 'Big Ten',
  'Big 12 Conference': 'Big 12',
  'Big East Conference': 'Big East',
  'American Conference': 'American',
  'Conference USA': 'CUSA',
  'Mid-American Conference': 'MAC',
  'Mountain West Conference': 'Mt West',
  'Pac-12 Conference': 'Pac-12',
  'FBS Independents': 'Indep',
  'Sun Belt Conference': 'Sun Belt',
  'Coastal Athletic Association': 'CAA',
  'Atlantic 10 Conference': 'A-10',
  'Eastern Conference': 'East',
  'Western Conference': 'West',
};
function shortGroupName(name) {
  if (!name) return '';
  if (GROUP_SHORT[name]) return GROUP_SHORT[name];
  return String(name)
    .replace(/^American League /, 'AL ')
    .replace(/^National League /, 'NL ')
    .replace(/ (Conference|Division|League)$/, '')
    .replace(/^\d{4}-\d{2} /, '');
}
