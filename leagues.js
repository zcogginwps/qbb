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
  /* Team match play — the Presidents Cup, Solheim Cup and Ryder Cup — arrives as an ordinary
   * two-team game, so it rides the same tier rule with match POINTS in place of strokes.
   * Two points is the right unit either way: these run to 14.5 of 28 or 15.5 of 30, so a
   * two-point gap is nothing and a six-point one is close to decided. There are about two of
   * these a year, which is why the unit is shared rather than calibrated separately. */
  matchUnitName: 'point',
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
 * What the user can own. A game is "televised for you" when at least one of the networks ESPN
 * lists for it falls in a SERVICE you have checked.
 *
 * ONE SERVICE = ONE THING YOU CAN SUBSCRIBE TO. That is the rule, and it is why the list is
 * long: ESPN and ESPN2 sit in different cable tiers, you have one regional network and not the
 * other fourteen, and a club's own app is bought from that club alone. Groups exist only to
 * keep the list scrollable — ticking a group ticks everything under it, and a half-check means
 * some. Zane's call, 2026-12-07: customisable as far as a real TV package is customisable.
 *
 * Built from 1,020 games across all fifteen feeds and ten sample days (200 distinct network
 * strings, surveyed 2026-12-07). Every one of those strings routes to a service below;
 * `otherstream` is the catch-all and is ON by default, so a network nobody has seen before can
 * never silently hide a game.
 *
 * Deliberately absent:
 *   Disney+        — 2 games in 1,020, both of them also on ESPN. A simulcast, never the only
 *                    way to watch anything, so the checkbox could only ever mislead.
 *   Sunday Ticket  — ESPN never emits it: zero sightings. Out-of-market NFL is handled by the
 *                    "regional" tag on the card instead.
 */
const TV_GROUPS = [
  { key: 'broadcast', label: 'Broadcast TV', sub: 'Free over the air', on: true, services: [
    { key: 'abc', label: 'ABC' }, { key: 'cbs', label: 'CBS' }, { key: 'nbc', label: 'NBC' },
    { key: 'fox', label: 'Fox' }, { key: 'cw', label: 'The CW' },
    { key: 'spanish', label: 'Spanish language', sub: 'Telemundo, Universo, Univision' },
    { key: 'localtv', label: 'Local stations', sub: 'call-sign and numbered channels' },
  ]},
  { key: 'cable', label: 'Cable sports', sub: 'Channel by channel — tiers differ', on: true, services: [
    { key: 'espn', label: 'ESPN' }, { key: 'espn2', label: 'ESPN2' },
    { key: 'espnu', label: 'ESPNU' }, { key: 'espnews', label: 'ESPNEWS' },
    { key: 'fs1', label: 'FS1' }, { key: 'fs2', label: 'FS2' },
    { key: 'tnt', label: 'TNT' }, { key: 'tbs', label: 'TBS' }, { key: 'trutv', label: 'truTV' },
    { key: 'usa', label: 'USA Network' }, { key: 'cbssn', label: 'CBS Sports Network' },
    { key: 'nbcsn', label: 'NBC Sports Network' }, { key: 'cnbc', label: 'CNBC' },
    { key: 'golfch', label: 'Golf Channel' },
  ]},
  { key: 'leaguech', label: 'League channels', sub: 'League-owned, but cable channels', on: true, services: [
    { key: 'nflnet', label: 'NFL Network' }, { key: 'mlbnet', label: 'MLB Network' },
    { key: 'nhlnet', label: 'NHL Network' }, { key: 'nbatv', label: 'NBA TV' },
  ]},
  { key: 'confnet', label: 'Conference networks', sub: 'Carriage varies a lot by provider', on: true, services: [
    { key: 'btn', label: 'Big Ten Network' }, { key: 'secn', label: 'SEC Network' },
    { key: 'accn', label: 'ACC Network' }, { key: 'pac12', label: 'Pac-12 Network' },
    { key: 'confother', label: 'Smaller conference channels', sub: 'NEC, Patriot League, MEAC, SWAC, Summit' },
  ]},
  { key: 'rsn', label: 'Regional sports', sub: 'You get the one for your area', on: true, services: [
    { key: 'bally', label: 'FanDuel Sports Network' },
    { key: 'nbcregional', label: 'NBC Sports regional', sub: 'Bay Area, California, Boston, Philadelphia' },
    { key: 'sny', label: 'SNY' }, { key: 'snla', label: 'SportsNet LA' },
    { key: 'sportsnet', label: 'Sportsnet', sub: 'Canada' },
    { key: 'nesn', label: 'NESN' }, { key: 'msg', label: 'MSG / MSGSN' },
    { key: 'yes', label: 'YES Network' }, { key: 'masn', label: 'MASN' },
    { key: 'marquee', label: 'Marquee Sports Network' },
    { key: 'chsn', label: 'Chicago Sports Network' },
    { key: 'monumental', label: 'Monumental Sports' },
    { key: 'altitude', label: 'Altitude Sports' },
    { key: 'spacecity', label: 'Space City Home Network' },
    { key: 'spectrum', label: 'Spectrum SportsNet' },
    { key: 'scripps', label: 'Scripps Sports' },
    { key: 'midco', label: 'Midco Sports' },
    { key: 'root', label: 'Root Sports' },
    { key: 'rangerssn', label: 'Rangers Sports Network' },
    { key: 'rsnother', label: 'Other regional', sub: 'anything else local to one club' },
  ]},
  { key: 'streaming', label: 'Streaming services', sub: 'Each bought on its own', on: false, services: [
    { key: 'espnplus', label: 'ESPN+', sub: 'also SECN+, ACCNX, B1G+, MW+' },
    { key: 'espnunlimited', label: 'ESPN Unlimited', sub: 'ESPN\u2019s own streaming tier' },
    { key: 'peacock', label: 'Peacock' },
    { key: 'paramount', label: 'Paramount+' },
    { key: 'prime', label: 'Prime Video' },
    { key: 'primelocal', label: 'Prime Video regional', sub: 'the local add-on, bought separately' },
    { key: 'appletvbase', label: 'Apple TV' },
    { key: 'mlspass', label: 'MLS Season Pass', sub: 'an Apple TV add-on' },
    { key: 'netflix', label: 'Netflix' },
    { key: 'max', label: 'HBO Max' },
  ]},
  { key: 'leaguepass', label: 'League passes', sub: 'Out-of-market, each bought separately', on: false, services: [
    { key: 'mlbtv', label: 'MLB.TV' },
    { key: 'nbapass', label: 'NBA League Pass' },
    { key: 'wnbapass', label: 'WNBA League Pass' },
    { key: 'nhlpass', label: 'NHL Power Play' },
    { key: 'nflplus', label: 'NFL+' },
  ]},
  { key: 'mlbteam', label: 'MLB team services', sub: 'Sold by the club, one at a time', on: false, services: [
    { key: 't_angels', label: 'Angels.TV' }, { key: 't_braves', label: 'BravesVision' },
    { key: 't_brewers', label: 'Brewers.TV' }, { key: 't_cardinals', label: 'Cardinals.TV' },
    { key: 't_dbacks', label: 'DBACKS.TV' }, { key: 't_guardians', label: 'CLEGuardians.TV' },
    { key: 't_mariners', label: 'Mariners.TV' }, { key: 't_marlins', label: 'Marlins.TV' },
    { key: 't_nationals', label: 'Nationals.TV' }, { key: 't_padres', label: 'Padres.TV' },
    { key: 't_rays', label: 'Rays.TV' }, { key: 't_reds', label: 'Reds.TV' },
    { key: 't_rockies', label: 'Rockies.TV' }, { key: 't_royals', label: 'Royals.TV' },
    { key: 't_tigers', label: 'Tigers.TV' }, { key: 't_twins', label: 'Twins.TV' },
    { key: 'mlbteamother', label: 'Another MLB club\u2019s service' },
  ]},
  { key: 'nbateam', label: 'NBA & WNBA team services', sub: 'Sold by the club', on: false, services: [
    { key: 't_blazers', label: 'BlazerVision' }, { key: 't_bucks', label: 'Bucks App' },
    { key: 't_clippers', label: 'ClipperVision' }, { key: 't_jazz', label: 'Jazz+' },
    { key: 't_mavs', label: 'MavsTV' }, { key: 't_pelicans', label: 'Pelicans.com' },
    { key: 't_suns', label: 'Suns Live' }, { key: 't_thunder', label: 'Thunder App' },
    { key: 't_liberty', label: 'Liberty Live', sub: 'WNBA' },
    { key: 't_mercury', label: 'Merc+', sub: 'WNBA' },
    { key: 'nbateamother', label: 'Another NBA or WNBA club\u2019s service' },
  ]},
  { key: 'nhlteam', label: 'NHL team services', sub: 'Sold by the club', on: false, services: [
    { key: 't_blues', label: 'Blues App' },
    { key: 't_mammoth', label: 'Mammoth+' },
    { key: 't_victory', label: 'Victory+', sub: 'Stars, Wild, Predators and others' },
    { key: 'nhlteamother', label: 'Another NHL club\u2019s service' },
  ]},
  { key: 'college', label: 'College streaming', sub: 'Mostly free or a few dollars a season', on: false, services: [
    { key: 'flosports', label: 'FloSports' },
    { key: 'confdigital', label: 'Conference digital networks', sub: 'PSAC, MIAA, SIAC, CCIW, RMAC and the rest' },
    { key: 'schoolsite', label: 'A school\u2019s own stream', sub: 'team .com sites, Hudl, BoxCast' },
    { key: 'youtube', label: 'YouTube' },
  ]},
  { key: 'other', label: 'Everything else', sub: 'And the catch-all', on: false, services: [
    { key: 'dazn', label: 'DAZN' },
    { key: 'foreign', label: 'Foreign broadcasters', sub: 'TSN, TVA, TV Azteca' },
    { key: 'otherstream', label: 'Anything unrecognised', sub: 'so a new network cannot silently hide a game' },
  ]},
];

// A group with no sub-services is its own single service, keyed the same, so everything
// downstream can work in services only and never special-case the simple ones.
for (const g of TV_GROUPS) if (!g.services.length) g.services = [{ key: g.key, label: g.label }];
for (const g of TV_GROUPS) for (const sv of g.services) sv.group = g.key;

/* A service defaults to its group's `on`, with one deliberate exception: the catch-all is
 * always on. Without that, an unrecognised network string would silently hide a game the user
 * can watch the moment the TV filter is switched on \u2014 exactly the failure the catch-all
 * exists to prevent. */
for (const g of TV_GROUPS) for (const sv of g.services) {
  if (sv.on === undefined) sv.on = sv.key === 'otherstream' ? true : g.on;
}

const TV_SERVICES = TV_GROUPS.flatMap(g => g.services);
const TV_SERVICE = Object.fromEntries(TV_SERVICES.map(sv => [sv.key, sv]));
const TV_DEFAULT = TV_SERVICES.filter(sv => sv.on).map(sv => sv.key);

/* Settings saved by an older build, migrated ONCE and written back — see TV_SETTINGS_V in
 * app.js. It has to be once, because the old keys and the new ones overlap: `espn` used to
 * mean the whole ESPN family and now means the channel, so expanding it on every load would
 * keep handing back ESPN2 and ESPNU to someone who had deliberately unticked them. */
const TV_SETTINGS_V = 2;        // bump when the service keys change shape again
const TV_SPLIT = {
  espn: ['espn', 'espn2', 'espnu', 'espnews'],
  fs: ['fs1', 'fs2'],
  turner: ['tnt', 'tbs', 'trutv'],
  sportsnet: ['sny', 'snla', 'sportsnet', 'root'],
  appletv: ['appletvbase', 'mlspass'],
  teamapp: ['mlbteam', 'nbateam', 'nhlteam'],
  mlbteamsvc: ['mlbteam'],
  nbateamsvc: ['nbateam'],
  nhlteamsvc: ['nhlteam'],
  wnbateam: ['nbateam'],
  disney: [],          // dropped: a simulcast of ESPN, never the only way to watch anything
  sunday: [],          // dropped: ESPN never emits it
};
function tvMigrate(saved) {
  const out = new Set();
  const add = (k, top) => {
    // A key that was split is expanded only at the top level of a migration, never when it
    // arrives as one of the pieces.
    if (top && TV_SPLIT[k]) { for (const piece of TV_SPLIT[k]) add(piece, false); return; }
    if (TV_SERVICE[k]) { out.add(k); return; }
    const g = TV_GROUPS.find(x => x.key === k);
    if (g) for (const sv of g.services) out.add(sv.key);
  };
  for (const k of saved || []) add(k, true);
  return [...out];
}
