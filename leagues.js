/* QBB — the league registry.
 *
 * THIS IS THE ONLY FILE THAT NAMES A LEAGUE. Nothing in espn.js or app.js should ever
 * mention the NFL or the NHL by name; they read what they need from here. Adding a league
 * means adding an entry below and nothing else.
 *
 * Everything in here was verified against live ESPN responses on 2026-12-01/02. The
 * standings group ids are real and were read off each league's own standings tree, but the
 * app does NOT depend on them: filter chips are built at runtime from that tree (see
 * espn.js), so an id changing upstream costs a label, not a crash. `collegeGroups.own` is
 * the one place ids are used, to pick which conferences get their own chip.
 */

/* ---------- tier scheme ----------
 * Settled with Zane 2026-12-02. A tier is how many scoring units separate the teams.
 *
 *   rule 'one-score' : Tier 1 is "within one unit" and already includes a tie.
 *   rule 'tie'       : Tier 1 is a level game; Tier 2 is a one-unit lead.
 *   rule 'strokes'   : golf. Tier 1 is "within `unit` strokes" of the lead and every tier
 *                      above is another `unit`. Settled with Zane 2026-12-03 at two strokes:
 *                      on the last hole one stroke is very possible, two unlikely but
 *                      plausible, three effectively impossible -- and a two-stroke swing that
 *                      DOES land makes a playoff, which is Tier 1 anyway. Measured over every
 *                      hole of 68 completed 2026 PGA and LPGA events this sits in Tier 1 82%
 *                      of the time, which is accepted deliberately: a tournament is ONE card,
 *                      not a sport full of them, so it crowds nothing out. Do not "fix" it;
 *                      see upset-alert/notes/QBB-golf-design.md.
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
    collegeGroups: null,                 // 8 divisions is a sane number of chips: show them all
    // CBS and Fox carry DIFFERENT games in different markets in the Sunday afternoon
    // windows, so "on CBS" does not mean you can watch it. See markRegional() in app.js.
    splitMarket: /^(CBS|FOX|Fox)\b/,
  },
  ncaaf: {
    label: 'College Football', short: 'NCAAF', sport: 'football', slug: 'college-football',
    // 90 is FBS and FCS in ONE request (verified: 80 gave 53 games on 2026-11-28, 81 gave 9,
    // and 90 gave 62). FCS is filtered off by default — see collegeGroups.extra.
    groups: 90,
    calendar: 'week',
    clock: 'down', regPeriods: 4, periodSeconds: 900, periodNames: ['1st', '2nd', '3rd', '4th'],
    breakAfter: 2, breakLabel: 'Half',
    newGameSeconds: 720,
    broadcastMinutes: 210,
    tier: { rule: 'one-score', unit: 8, bands: 6, bottomSlot: 6 },
    unitName: 'score', unitDiv: 8, demoBase: 20,
    hasRankings: true, pricing: 'spread',
    standingsParam: 'group=80',
    // EXACTLY the scheme the college football app already uses - same chips, same labels,
    // same defaults. Do not "improve" these; they were settled there first.
    collegeGroups: {
      own: ['8', '5', '4', '1', '18'],   // SEC, Big Ten, Big 12, ACC, Independents
      rest: { id: 'g5', label: 'G5',
              title: 'Group of 5: American, CUSA, MAC, Mountain West, Pac-12, Sun Belt' },
      // A second standings tree, fetched once and cached, so FCS teams are recognised rather
      // than falling through to Div 2.
      extra: [{ id: 'fcs', label: 'FCS', param: 'group=81' }],
      unknown: { id: 'd2', label: 'Div 2', title: 'Everything below Division I' },
      // Power 4 and ranked games to begin with; G5, Independents, FCS and Div 2 are opt-in.
      defaultOn: ['8', '5', '4', '1'],
    },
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
    collegeGroups: null,                 // 6 divisions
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
    // 32 conferences is far too many chips. These five get their own and the rest roll into
    // Mid-Major. Basketball conference ids - they do NOT match football's (8 is the Big 12
    // here and the SEC there).
    // EXACTLY the scheme the NCAAM app already uses, plus the Div 2 chip Zane asked for.
    collegeGroups: {
      own: ['23', '7', '8', '2', '4'],   // SEC, Big Ten, Big 12, ACC, Big East
      rest: { id: 'mid', label: 'Mid', title: 'Every other Division I conference' },
      // The D1 feed carries non-D1 opponents (8 of them on 2026-12-02: Haskell, Piedmont,
      // Penn State Scranton...). They are in no D1 standings tree, so they land here.
      unknown: { id: 'd2', label: 'Div 2', title: 'Everything below Division I' },
      defaultOn: ['23', '7', '8', '2', '4'],   // majors + ranked; Mid and Div 2 are opt-in
    },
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
    collegeGroups: {
      own: ['23', '7', '8', '2', '4'],
      rest: { id: 'mid', label: 'Mid', title: 'Every other Division I conference' },
      unknown: { id: 'd2', label: 'Div 2', title: 'Everything below Division I' },
      defaultOn: ['23', '7', '8', '2', '4'],
    },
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
    collegeGroups: null,                 // 2 conferences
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
    collegeGroups: null,                 // 4 divisions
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
    collegeGroups: null,                 // 6 divisions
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
    collegeGroups: null,                 // 2 conferences
  },
  epl: {
    label: 'Premier League', short: 'EPL', sport: 'soccer', slug: 'eng.1', groups: null,
    calendar: 'day',
    clock: 'up', regMinutes: 90, periodNames: ['1st', '2nd'],
    broadcastMinutes: 115,
    tier: { rule: 'tie', unit: 1, bands: 6, bottomSlot: 6 },
    unitName: 'goal', unitDiv: 1, demoBase: 1,
    hasRankings: false, pricing: 'moneyline',
    collegeGroups: null,                 // one flat table: the chips are hidden for this league
  },
  ucl: {
    label: 'Champions League', short: 'UCL', sport: 'soccer', slug: 'uefa.champions', groups: null,
    calendar: 'day',
    clock: 'up', regMinutes: 90, periodNames: ['1st', '2nd'],
    broadcastMinutes: 115,
    tier: { rule: 'tie', unit: 1, bands: 6, bottomSlot: 6 },
    unitName: 'goal', unitDiv: 1, demoBase: 1,
    hasRankings: false, pricing: 'moneyline',
    collegeGroups: null,
  },
};

// Dropdown order. Also the order leagues stack in on a combined board.
/* ---------- golf ----------
 * Golf is not head to head, so these entries carry `format: 'leaderboard'`, which is the one
 * flag the rest of the app branches on. A golf "game" is a whole tournament: one card, with
 * the top of the leaderboard on it, plus any favourite players who are not in that top.
 *
 * `margin` is first place against second and nothing else, by decision -- people care who
 * wins the thing, not who comes fifth.
 *
 * `broadcastMinutes` is one DAY's telecast, not the tournament, because the combined sort
 * asks how much is left to watch right now. Round coverage runs about five and a half hours.
 */
const GOLF = {
  sport: 'golf', format: 'leaderboard', groups: null, collegeGroups: null,
  calendar: 'event', clock: 'holes', rounds: 4, holes: 18,
  broadcastMinutes: 330,
  tier: { rule: 'strokes', unit: 2, bands: 6, bottomSlot: 6 },
  unitName: 'stroke', unitDiv: 1, demoBase: 0,
  hasRankings: false, pricing: 'none',
};
LEAGUES.pga  = { ...GOLF, label: 'PGA Tour', short: 'PGA', slug: 'pga' };
LEAGUES.lpga = { ...GOLF, label: 'LPGA', short: 'LPGA', slug: 'lpga' };
// ESPN still calls the DP World Tour "eur". Korn Ferry is 'ntw'; 'web.com' is a dead slug
// that 400s, in case anyone is tempted by the old name.
LEAGUES.dpwt = { ...GOLF, label: 'DP World Tour', short: 'DP World', slug: 'eur' };

const LEAGUE_ORDER = ['nfl', 'ncaaf', 'nba', 'ncaam', 'ncaaw', 'wnba', 'nhl', 'mlb', 'mls', 'epl', 'ucl',
                      'pga', 'lpga', 'dpwt'];

for (const key of LEAGUE_ORDER) LEAGUES[key].key = key;

// Roughly when each league has games, so Settings can say so and the default selection can
// prefer a league that is actually playing. Month numbers are 1-based and inclusive; a span
// that wraps the new year is written high-to-low.
const SEASONS = {
  nfl: [9, 2], ncaaf: [8, 1], nba: [10, 6], ncaam: [11, 4], ncaaw: [11, 4],
  wnba: [5, 10], nhl: [10, 6], mlb: [3, 10], mls: [2, 12], epl: [8, 5], ucl: [9, 6],
  pga: [1, 11], lpga: [1, 11], dpwt: [1, 12],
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

/* ---------- sports ----------
 * The legend and the combined board group by SPORT rather than by league: every league of a
 * sport shares a tier rule, so listing eleven leagues was eleven ways of saying five things.
 */
const SPORTS = {
  football:   { label: 'Football',   icon: '🏈' },
  basketball: { label: 'Basketball', icon: '🏀' },
  hockey:     { label: 'Hockey',     icon: '🏒' },
  baseball:   { label: 'Baseball',   icon: '⚾' },
  soccer:     { label: 'Soccer',     icon: '⚽' },
  golf:       { label: 'Golf',       icon: '⛳' },
};
const sportOf = key => SPORTS[(LEAGUES[key] || {}).sport] || { label: '', icon: '' };

/* ---------- television ----------
 * What the user can own. A game is "televised for you" when at least one of the networks
 * ESPN lists for it falls in a package you have checked.
 *
 * These buckets come from a survey of every network string ESPN returned across all eleven
 * leagues (2,500+ games, 193 distinct strings, 2026-12-03). They are necessarily approximate:
 * ESPN's strings are free text, regional sports networks alone account for dozens of them,
 * and new ones appear. A string that matches nothing lands in `other`, so an unrecognised
 * network can never silently hide a game you could actually watch.
 *
 * `on` is what a new user starts with: ordinary television, so switching the filter on does
 * something sensible before you have told it anything about yourself.
 */
const TV_PACKAGES = [
  { key: 'broadcast', label: 'Broadcast TV',        sub: 'ABC, CBS, NBC, Fox, CW',               on: true },
  { key: 'cable',     label: 'Cable sports',        sub: 'ESPN, ESPN2, FS1, TNT, USA, CBSSN',    on: true },
  { key: 'confnet',   label: 'Conference networks', sub: 'Big Ten Network, SEC Network, ACCN',   on: true },
  { key: 'rsn',       label: 'Regional sports',     sub: 'NESN, SNY, MASN, Marquee, MSG',        on: true },
  { key: 'espnplus',  label: 'ESPN+',               sub: 'also SECN+, ACCNX, B1G+, MW+',         on: false },
  { key: 'peacock',   label: 'Peacock',             sub: 'Premier League, some NFL and WNBA',    on: false },
  { key: 'paramount', label: 'Paramount+',          sub: 'Champions League, some NFL',           on: false },
  { key: 'prime',     label: 'Prime Video',         sub: 'Thursday night NFL, some NBA and NHL', on: false },
  { key: 'appletv',   label: 'Apple TV',            sub: 'essentially every MLS match',          on: false },
  { key: 'netflix',   label: 'Netflix',             sub: 'occasional NFL',                       on: false },
  { key: 'max',       label: 'HBO Max',             sub: 'some NHL and NBA',                     on: false },
  { key: 'disney',    label: 'Disney+',             sub: 'simulcasts of ESPN games',             on: false },
  { key: 'sunday',    label: 'NFL Sunday Ticket',   sub: 'out-of-market Sunday NFL',             on: false },
  { key: 'leaguepass',label: 'League passes',       sub: 'NBA League Pass, MLB.TV, NHL, WNBA',   on: false },
  { key: 'teamapp',   label: 'Team apps & direct',  sub: 'Twins.TV, Bucks App, Victory+',        on: false },
  { key: 'other',     label: 'Other streaming',     sub: 'FloSports, YouTube, DAZN, BallerTV',   on: false },
];
const TV_DEFAULT = TV_PACKAGES.filter(p => p.on).map(p => p.key);
