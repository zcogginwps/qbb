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

/* ---------- rankings ----------
 * ESPN's scoreboard carries one "curated" rank per team — AP until the CFP committee starts,
 * then CFP — with no say in the matter. The rankings endpoints carry every poll, so the user
 * picks. Ids are ESPN's and are stable.
 *
 * `polls` is what the user can choose between and what the Top 25 chip filters on.
 * `levelPolls` are applied automatically to teams that are not in the top division, so an
 * FCS or Division II team shows its own ranking tagged with its level ("D2 #5") instead of
 * looking like it is fifth in the country. Carried over from the college football app, where
 * this was already settled.
 *
 * Deliberately NOT offered here, both of which the single-sport app has: the JP Poll, and the
 * SP+/FPI/SRS/Elo computer ratings. Every one of those is published by a weekly script on
 * Zane's Mac (polls/pate.json, polls/ratings.json), and this app has to keep working for
 * months with nobody touching it. Everything below comes straight from ESPN.
 *
 * Verified 2026-12-05: college football has AP, Coaches and CFP plus the three level polls.
 * Men's and women's college basketball have AP and Coaches ONLY — there is no Division II
 * basketball poll on ESPN, so a D2 basketball team shows no rank at all, which is correct
 * rather than missing.
 */
const POLLS = { '1': 'AP Top 25', '2': 'Coaches', '21': 'CFP', '22': 'CFP Seeds' };
const LEVEL_POLLS = { '20': 'FCS', '11': 'D2', '12': 'D3' };

/* Every poll here is fetched straight from ESPN by the device, so they are current whenever
 * the app is opened and depend on nothing else running anywhere.
 *
 * The SP+, FPI, SRS and Elo computer ratings are deliberately NOT offered, and neither is the
 * JP Poll. All five need CollegeFootballData or a scrape, so they cannot be fetched from a
 * phone; the college football app gets them from a scheduled task that publishes a JSON file.
 * That was tried here and removed on 2026-12-05 after checking what the task actually does:
 * its last success was 2026-11-24, the three runs after it were skipped or stopped, and the
 * published ratings were twelve days stale. A ranking that silently freezes is worse than one
 * that is not offered. This app has to keep working untouched for months, so it only shows
 * what it can fetch for itself. Do not add them back without fixing that task first.
 */

/* ---------- alerts and watches ----------
 * Ported from the college football app, which is the reference implementation: two flashing
 * alerts, four live edges, four final edges, plus delayed and new-game. Football's numbers
 * below are that app's constants unchanged — if one of them differs, it is a bug, not a
 * design decision.
 *
 * Everything "close" is TIER 1 rather than a fixed margin, settled with Zane 2026-12-05. In
 * football Tier 1 is "within 8", which is exactly the constant that was already there, so
 * football does not move; hockey and soccer Tier 1 is a tie; basketball gets the reach curve,
 * so "close" there already accounts for the clock.
 *
 * Timing is a FRACTION of the game remaining, which every sport already computes, rounded to
 * the numbers Zane asked for rather than a literal 10%:
 *   late     — the Late Close Game window.   football 6:00, NBA 5:00, college 4:00, soccer 80'
 *   lastPart — how late an Upset ALERT is.   football Q4, hockey 3rd, soccer 70', baseball 8th
 *   opening  — the watches start after this. football Q1, hockey 1st, soccer 20', baseball 2nd
 *
 * A sport with no real point spread (hockey, baseball, soccer: the line is a fixed +/-1.5 or
 * +/-0.5 and says nothing) uses the moneyline-implied probability instead.
 */
const ALERTS = {
  football: {
    late: 6 / 60, lastPart: 0.25, opening: 0.75,
    upsetSpread: 7, closeLine: 7, favTierUnit: 8, bigFavBy: 17,
    comebackShrink: 16, trailed: 17, blowoutMargin: 24, blowoutOverLine: 21,
  },
  basketball: {
    late: 4 / 40, lastPart: 0.25, opening: 0.75,
    upsetSpread: 7, closeLine: 7, favTierUnit: 6, bigFavBy: 18,
    comebackShrinkTiers: 2, trailedTiers: 3, blowoutMargin: 18, blowoutOverLine: 15,
  },
  hockey: {
    late: 6 / 60, lastPart: 1 / 3, opening: 2 / 3,
    upsetProb: 0.70, closeLineProb: 0.60, bigFavProb: 0.80,
    comebackShrink: 2, trailed: 3, blowoutMargin: 3, blowoutOverLine: 3,
  },
  baseball: {
    late: 1 / 9, lastPart: 2 / 9, opening: 7 / 9,
    upsetProb: 0.70, closeLineProb: 0.60, bigFavProb: 0.80,
    comebackShrink: 4, trailed: 5, blowoutMargin: 6, blowoutOverLine: 5,
  },
  soccer: {
    late: 10 / 90, lastPart: 20 / 90, opening: 70 / 90,
    upsetProb: 0.70, closeLineProb: 0.60, bigFavProb: 0.80,
    comebackShrink: 2, trailed: 3, blowoutMargin: 3, blowoutOverLine: 3,
  },
  golf: {
    late: 2 / 18, lastPart: 0, opening: 1,
    // No line on a tournament, so no upset, no blowout watch and no close call. Comeback
    // WATCH is off too: a leaderboard is not head to head and it churns all weekend, so a
    // comeback there is just normal play. Comeback WIN survives, final round only.
    noLine: true, trailed: 5, blowoutMargin: 6,
  },
};
// Only the Late Close Game window differs inside a sport, because regulation lengths do.
const ALERT_LATE = { nba: 5 / 48 };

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
    polls: ['1', '2', '21', '22'], levelPolls: ['20', '11', '12'],
    standingsParam: 'group=80',
    // EXACTLY the scheme the college football app already uses - same chips, same labels,
    // same defaults. Do not "improve" these; they were settled there first.
    collegeGroups: {
      own: ['8', '5', '4', '1', '18'],   // SEC, Big Ten, Big 12, ACC, Independents
      rest: { id: 'g5', label: 'G5',
              title: 'Group of 5: American, CUSA, MAC, Mountain West, Pac-12, Sun Belt' },
      /* `param` is an extra STANDINGS tree, fetched once and cached, so those teams are
       * recognised rather than falling through to Div 2. `feed` is an extra SCOREBOARD
       * request, fetched only while that chip is on.
       *
       * FCS needs only the tree: groups=90 already returns FBS and FCS games together.
       * Division II needs BOTH. Its games live on groups=35 and appear in no other feed, so
       * without that request a Division II game does not exist in this app at all — the chip
       * was there from the start and the games never were. Caught 2026-12-05, when a D2
       * playoff game that was definitely being played could not be found anywhere. */
      extra: [
        { id: 'fcs', label: 'FCS', param: 'group=81' },
        { id: 'd2', label: 'Div 2', param: 'group=35', feed: '35',
          title: 'Division II and everything below it' },
      ],
      // Anything in none of those trees — NAIA, Division III — joins Div 2. One chip for
      // "below Division I" is what was asked for.
      unknown: { id: 'd2', label: 'Div 2', title: 'Division II and everything below it' },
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
    polls: ['1', '2'], levelPolls: [],   // ESPN publishes no D2/D3 basketball poll
    standingsParam: 'group=50',
    // 32 conferences is far too many chips. These five get their own and the rest roll into
    // Mid-Major. Basketball conference ids - they do NOT match football's (8 is the Big 12
    // here and the SEC there).
    // EXACTLY the scheme the NCAAM app already uses, plus the Div 2 chip Zane asked for.
    collegeGroups: {
      own: ['23', '7', '8', '2', '4'],   // SEC, Big Ten, Big 12, ACC, Big East
      rest: { id: 'mid', label: 'Mid', title: 'Every other Division I conference' },
      /* Sub-Division-I basketball has its own scoreboard feed on groups=51. Unlike football
       * there is no usable standings tree for it — that endpoint returns an empty one — so
       * this chip's roster is seeded from the teams that actually turn up in the games.
       * Fetched only while the chip is on. */
      extra: [{ id: 'd2', label: 'Div 2', feed: '51',
                title: 'Division II and everything below it' }],
      // The D1 feed also carries non-D1 opponents directly. They are in no D1 standings
      // tree, so they land in the same chip.
      unknown: { id: 'd2', label: 'Div 2', title: 'Division II and everything below it' },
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
    polls: ['1', '2'], levelPolls: [],   // ESPN publishes no D2/D3 basketball poll
    standingsParam: 'group=50',
    // Verified: the women's conference ids are identical to the men's.
    collegeGroups: {
      own: ['23', '7', '8', '2', '4'],
      rest: { id: 'mid', label: 'Mid', title: 'Every other Division I conference' },
      /* Sub-Division-I basketball has its own scoreboard feed on groups=51. Unlike football
       * there is no usable standings tree for it — that endpoint returns an empty one — so
       * this chip's roster is seeded from the teams that actually turn up in the games.
       * Fetched only while the chip is on. */
      extra: [{ id: 'd2', label: 'Div 2', feed: '51',
                title: 'Division II and everything below it' }],
      // The D1 feed also carries non-D1 opponents directly. They are in no D1 standings
      // tree, so they land in the same chip.
      unknown: { id: 'd2', label: 'Div 2', title: 'Division II and everything below it' },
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
for (const key of LEAGUE_ORDER) {
  const base = ALERTS[LEAGUES[key].sport];
  if (base) LEAGUES[key].alerts = { ...base, ...(ALERT_LATE[key] ? { late: ALERT_LATE[key] } : {}) };
}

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
 * ESPN lists for it falls in a SERVICE you have checked.
 *
 * Two levels, because one was wrong. A single "League passes" checkbox claimed you had all
 * of them: tick it because you buy MLB.TV and the board starts showing you NHL games you
 * cannot watch. Same for regional sports networks, where you have exactly one, and for cable
 * tiers. So each group now expands into the individual services, and the group checkbox is
 * a convenience that ticks all of them at once.
 *
 * Buckets come from a survey of every network string ESPN returns across all fourteen
 * leagues (193 distinct strings on 2026-12-03, re-run across five sample days 2026-12-05).
 * They are necessarily approximate: the strings are free text and new ones appear. Anything
 * unmatched lands in `otherstream`, so an unrecognised network can never silently hide a
 * game you could actually watch.
 *
 * `on` is what a new user starts with: ordinary television.
 *
 * NFL Sunday Ticket is deliberately absent. ESPN never emits it — zero sightings in 650
 * network strings — so the checkbox filtered nothing and only implied the app knew something
 * about out-of-market access that it does not. Regional NFL availability is handled by the
 * "regional" tag on the card instead.
 *
 * NBA TV, MLB Network and NHL Network sit under Cable, not League passes. They are cable
 * channels that happen to be league-owned; lumping them in with the out-of-market passes
 * meant ticking MLB.TV also claimed you had MLB Network.
 */
const TV_GROUPS = [
  { key: 'broadcast', label: 'Broadcast TV', sub: 'Free over the air', on: true, services: [
    { key: 'abc', label: 'ABC' }, { key: 'cbs', label: 'CBS' }, { key: 'nbc', label: 'NBC' },
    { key: 'fox', label: 'Fox' }, { key: 'cw', label: 'The CW' },
    { key: 'spanish', label: 'Spanish language', sub: 'Telemundo, Universo, Univision, Fox Deportes' },
    { key: 'localtv', label: 'Local stations', sub: 'call-sign channels like KJZZ-TV' },
  ]},
  { key: 'cable', label: 'Cable sports', sub: 'What your TV package carries', on: true, services: [
    { key: 'espn', label: 'ESPN family', sub: 'ESPN, ESPN2, ESPNU, ESPNEWS' },
    { key: 'fs', label: 'FS1 / FS2' },
    { key: 'turner', label: 'TNT / TBS / truTV' },
    { key: 'usa', label: 'USA Network' },
    { key: 'cbssn', label: 'CBS Sports Network' },
    { key: 'nbcsn', label: 'NBC Sports Network' },
    { key: 'golfch', label: 'Golf Channel' },
    { key: 'nflnet', label: 'NFL Network' },
    { key: 'mlbnet', label: 'MLB Network' },
    { key: 'nhlnet', label: 'NHL Network' },
    { key: 'nbatv', label: 'NBA TV' },
  ]},
  { key: 'confnet', label: 'Conference networks', sub: 'Carriage varies a lot by provider', on: true, services: [
    { key: 'btn', label: 'Big Ten Network' },
    { key: 'secn', label: 'SEC Network' },
    { key: 'accn', label: 'ACC Network' },
    { key: 'pac12', label: 'Pac-12 Network' },
    { key: 'confother', label: 'Smaller conference feeds', sub: 'MEAC, Summit League, Patriot League, NEC' },
  ]},
  { key: 'rsn', label: 'Regional sports', sub: 'You get the one for your area', on: true, services: [
    { key: 'bally', label: 'FanDuel Sports / Bally' },
    { key: 'nbcregional', label: 'NBC Sports regional', sub: 'Bay Area, Philadelphia, Boston, California' },
    { key: 'sportsnet', label: 'SportsNet', sub: 'including SNY, SNLA, Root Sports' },
    { key: 'nesn', label: 'NESN' },
    { key: 'msg', label: 'MSG / MSGSN' },
    { key: 'yes', label: 'YES Network' },
    { key: 'masn', label: 'MASN' },
    { key: 'marquee', label: 'Marquee Sports' },
    { key: 'chsn', label: 'Chicago Sports Network' },
    { key: 'monumental', label: 'Monumental / MNMT' },
    { key: 'altitude', label: 'Altitude' },
    { key: 'spacecity', label: 'Space City Home Network' },
    { key: 'spectrum', label: 'Spectrum SportsNet' },
    { key: 'scripps', label: 'Scripps Sports' },
    { key: 'midco', label: 'Midco Sports' },
    { key: 'rsnother', label: 'Other regional', sub: 'anything else local' },
  ]},
  { key: 'espnplus', label: 'ESPN+', sub: 'also SECN+, ACCNX, B1G+, MW+', on: false, services: [] },
  { key: 'peacock', label: 'Peacock', sub: 'Premier League, some NFL and WNBA', on: false, services: [] },
  { key: 'paramount', label: 'Paramount+', sub: 'Champions League, some NFL', on: false, services: [] },
  { key: 'prime', label: 'Prime Video', sub: 'Thursday night NFL, some NBA and NHL', on: false, services: [] },
  { key: 'appletv', label: 'Apple TV', sub: 'and the MLS Season Pass add-on', on: false, services: [
    { key: 'appletvbase', label: 'Apple TV' },
    { key: 'mlspass', label: 'MLS Season Pass', sub: 'a separate add-on' },
  ]},
  { key: 'netflix', label: 'Netflix', sub: 'occasional NFL', on: false, services: [] },
  { key: 'max', label: 'HBO Max', sub: 'some NHL and NBA', on: false, services: [] },
  { key: 'disney', label: 'Disney+', sub: 'simulcasts of ESPN games', on: false, services: [] },
  { key: 'leaguepass', label: 'League passes', sub: 'Each one is bought separately', on: false, services: [
    { key: 'mlbtv', label: 'MLB.TV' },
    { key: 'nbapass', label: 'NBA League Pass' },
    { key: 'nhlpass', label: 'NHL Power Play' },
    { key: 'wnbapass', label: 'WNBA League Pass' },
    { key: 'nflplus', label: 'NFL+' },
  ]},
  { key: 'teamapp', label: 'Team apps & direct', sub: 'A club selling straight to you', on: false, services: [
    { key: 'mlbteam', label: 'MLB team services', sub: 'Twins.TV, Padres.TV, Reds.TV and the rest' },
    { key: 'nbateam', label: 'NBA team services', sub: 'MavsTV, Jazz+, Thunder App' },
    { key: 'nhlteam', label: 'NHL team services', sub: 'Victory+, Mammoth+' },
    { key: 'wnbateam', label: 'WNBA team services', sub: 'Liberty Live, Merc+' },
  ]},
  { key: 'other', label: 'Other streaming', sub: 'Everything else, and the catch-all', on: false, services: [
    { key: 'youtube', label: 'YouTube' },
    { key: 'flosports', label: 'FloSports' },
    { key: 'dazn', label: 'DAZN' },
    { key: 'otherstream', label: 'Anything unrecognised', sub: 'so a new network cannot silently hide a game' },
  ]},
];

// A group with no sub-services is its own single service, keyed the same, so everything
// downstream can work in services only and never special-case the simple ones.
for (const g of TV_GROUPS) if (!g.services.length) g.services = [{ key: g.key, label: g.label }];
for (const g of TV_GROUPS) for (const sv of g.services) sv.group = g.key;

/* A service defaults to its group's `on`, with one deliberate exception: the catch-all is
 * always on. Without that, an unrecognised network string would silently hide a game the
 * user can watch the moment the TV filter is switched on — which is exactly the failure the
 * catch-all exists to prevent, and which the previous version got wrong by putting it inside
 * a group that was off by default. */
for (const g of TV_GROUPS) for (const sv of g.services) {
  if (sv.on === undefined) sv.on = sv.key === 'otherstream' ? true : g.on;
}

const TV_SERVICES = TV_GROUPS.flatMap(g => g.services);
const TV_SERVICE = Object.fromEntries(TV_SERVICES.map(sv => [sv.key, sv]));
const TV_DEFAULT = TV_SERVICES.filter(sv => sv.on).map(sv => sv.key);
// Old saved settings stored GROUP keys. Expand any that survive into their services.
function tvMigrate(saved) {
  const out = new Set();
  for (const k of saved || []) {
    if (TV_SERVICE[k]) { out.add(k); continue; }
    const g = TV_GROUPS.find(x => x.key === k);
    if (g) for (const sv of g.services) out.add(sv.key);
  }
  return [...out];
}
