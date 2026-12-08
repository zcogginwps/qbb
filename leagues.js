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
/* `div` is the one constant that is anchored rather than scaled, and it has to be.
 *
 * It sets how fast reach GROWS early — reach is total/div until it hits the cap — which is
 * what gives the curve its hump: tight at the tip-off, widest through the middle, then
 * tapering as the clock takes over. The NCAAM app's value is 7, chosen so reach reaches the
 * cap once about 70 points are on the board, which is 47.3% of an expected 148. Deriving it
 * as expectedTotal / (2 * cap) — reach caps exactly at halfway — looked equivalent and gave
 * 7.40 instead, which made QBB a little tighter than the original through the eleventh to
 * nineteenth minute (at minute 16 the Tier 1 limit was 7 points rather than 8). Small, but it
 * is a drift from an app that was calibrated on 499 real game timelines, and the rule here is
 * to port that one verbatim. Caught 2026-12-07.
 */
const CAP_AT_FRACTION = 70 / 148;      // NCAAM's 7, expressed so the other leagues can share it
function reachFor(sd, regMinutes, expectedTotal) {
  const cap = 0.743 * sd;
  return {
    cap,
    floor: 0.446 * sd,
    base: 0.186 * sd,
    perMin: (4.46 * sd) / regMinutes,
    always: Math.round(0.371 * sd),
    div: (CAP_AT_FRACTION * expectedTotal) / cap,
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
  /* Lacrosse scores like a low-scoring basketball game: 12-13 goals a side, four quarters.
   * ESPN carries NO betting line for lacrosse at any level (checked across the 2026 college
   * and PLL seasons: zero priced games), so every indicator that needs one is off. */
  lacrosse: {
    late: 4 / 60, lastPart: 0.25, opening: 0.75,
    noLine: true, comebackShrink: 4, trailed: 5, blowoutMargin: 9,
  },
  /* Volleyball and tennis are both "first to N sets", so their windows are expressed in the
   * same way: `late` lands around the middle of a set that could end the match, `lastPart` at
   * the start of one, `opening` after the first set.
   *
   * Neither has a line anywhere on ESPN, so the upset and close-call indicators are off. The
   * two that survive are measured in SETS, which is what makes them rare enough to mean
   * something: in 4,561 NCAA women's volleyball matches a side that lost the first two sets
   * went on to win 3.3% of the time, and a sweep in which every set was won by seven or more
   * was 5.9%. A bare sweep would have been 45%, which is why `blowoutSetBy` exists. */
  volleyball: {
    late: 1 / 8, lastPart: 0.25, opening: 0.75,
    noLine: true, comebackShrink: 1, trailed: 2,
    blowoutMargin: 3, blowoutSetBy: 7,
  },
  tennis: {
    late: 1 / 8, lastPart: 0.25, opening: 0.75,
    noLine: true, comebackShrink: 1, trailed: 2,
    /* Straight sets AND every set won by four games or more, so 6-2 6-1 counts and 6-4 7-5
     * does not. Measured over 1,881 completed ATP and WTA matches from four 2026 Grand Slam
     * days: four games fires on 5.5% of them, which is the same rarity volleyball's 5.9% and
     * golf's 4.8% have. Five games was tried first and gave 1.2%, and three gave 16.5%.
     *
     * Comeback wins are rarer here than in volleyball, 0.9% against 3.3%, and that is correct
     * rather than mistuned: outside the men's draw at a major, tennis is best of three, where
     * being two sets down means the match is already lost. */
    blowoutMargin: 2, blowoutSetBy: 4,
  },
  golf: {
    late: 2 / 18, lastPart: 0, opening: 1,
    // No line on a tournament, so no upset, no blowout watch and no close call. Comeback
    // WATCH is off too: a leaderboard is not head to head and it churns all weekend, so a
    // comeback there is just normal play. Comeback WIN survives, final round only.
    noLine: true, trailed: 5, blowoutMargin: 6,
  },
};
/* Per-league overrides of a sport's alert constants. There are two reasons one exists.
 *
 * The first is regulation length: the NBA plays 48 minutes and college basketball 40, so the
 * same "last five minutes" is a different fraction of the game.
 *
 * The second is margins, and it is why most of these are here. Blowout Win is a two-part test
 * — a wide margin AND the market having called it close — but ESPN prices none of the leagues
 * added in the multi-sport pass, so there is no market half to test. Those leagues fall back
 * to the margin alone, exactly as golf does, and a bare margin has to be calibrated or the
 * badge stops meaning anything: women's college lacrosse at the sport's nine goals fired on
 * 34.5% of games. Every threshold below is the 95th percentile of that league's own final
 * margins over a WHOLE season, rounded, so Blowout Win lands in the same few-percent band it
 * has in golf (4.8%), volleyball (5.9%) and tennis (5.5%).
 *
 * A whole season, because part of one lies. The first pass measured the G League and both
 * college hockey leagues over their opening weeks and women's college basketball over three
 * November weeks, and every one of those numbers came out too high: non-conference play is
 * far more lopsided than conference play, by 21.8 points against 13.8 in the women's game. If
 * you re-measure one of these, sample the season end to end.
 *
 * Women's college basketball is in the same position — ESPN prices only about one game in
 * eight, so its blowout test had never fired either — and Zane turned it on, 2026-12-07.
 *
 * Its number was measured twice, which matters. A three-week November sample put the 95th
 * percentile at 57 points, and that is an artefact of WHEN it was taken: non-conference play
 * averages a 21.8-point margin against conference play's 13.8. Over the whole 2026 season,
 * n=5,141, the 95th percentile is 46 and 57 would have fired on 2.2%. Forty-five is 5.4%.
 * Expect it to be commoner than that in November and rarer in March, which is the league and
 * not the threshold.
 */
const ALERT_OVERRIDE = {
  nba:    { late: 5 / 48 },
  // measured n=43,  mean 9.7,  p95 19 -> 21, which is three scores
  ufl:    { blowoutNoLine: true, blowoutMargin: 21 },
  gleague:{ blowoutNoLine: true, blowoutMargin: 30 },  // n=784,  p95 30 -> 5.7%
  /* Hockey is the one place the band cannot be hit, because goals are integers: the step from
   * four to five is the step from 13.5% to 1.5%. Five is the rarer side on purpose — a badge
   * that over-fires is worse than one that under-fires — and it keeps all three hockey
   * leagues on one number. PWHL n=133, men's college n=1,149, women's college n=814. */
  pwhl:   { blowoutNoLine: true, blowoutMargin: 5 },
  ncaamh: { blowoutNoLine: true, blowoutMargin: 5 },   // p95 5 -> 7.8%
  ncaawh: { blowoutNoLine: true, blowoutMargin: 7 },   // p95 6, but seven is 4.8%
  cbase:  { blowoutNoLine: true, blowoutMargin: 13 },  // n=1884, p95 13
  csoft:  { blowoutNoLine: true, blowoutMargin: 11 },  // n=1293, p95 11
  ncaams: { blowoutNoLine: true, blowoutMargin: 4 },   // n=692, p95 4
  ncaaws: { blowoutNoLine: true, blowoutMargin: 5 },   // n=984, p95 5
  // n=5,141 over the whole 2026 season, p95 46 -> 45, which fires on 5.4%
  ncaaw:  { blowoutNoLine: true, blowoutMargin: 45 },
  // lacrosse already carries noLine at the sport level; only the width differs by league
  ncaaml: { blowoutMargin: 15 },   // n=289, p95 15 (nine fired on 21.5%)
  ncaawl: { blowoutMargin: 17 },   // n=594, p95 17 (nine fired on 34.5%)
  pll:    { blowoutMargin: 11 },   // n=14,  p95 11
};

/* One soccer league, from a label, a short label, an ESPN slug and optionally 'none' where
 * ESPN carries no line. Everything else about a soccer league is the same everywhere, so it
 * is written once here rather than twelve times below. */
function soccerLeagues(table) {
  const out = {};
  for (const [key, [label, short, slug, pricing]] of Object.entries(table)) {
    out[key] = {
      label, short, sport: 'soccer', slug, groups: null,
      calendar: 'day',
      clock: 'up', regMinutes: 90, periodNames: ['1st', '2nd'],
      broadcastMinutes: 115,
      tier: { rule: 'tie', unit: 1, bands: 6, bottomSlot: 6 },
      unitName: 'goal', unitDiv: 1, demoBase: 1,
      hasRankings: false,
      // `spread` is a coarse +/-0.5 goal line and carries no information, so the favourite
      // always comes from the moneyline. 'none' means ESPN prices the league not at all.
      pricing: pricing || 'moneyline',
      collegeGroups: null,
    };
  }
  return out;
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

  /* The spring league. Day-based rather than week-based on purpose: the UFL feed carries no
   * usable week calendar, and a league that plays Saturday and Sunday reads fine on a date
   * picker. ESPN prices none of its games. */
  ufl: {
    label: 'UFL', short: 'UFL', sport: 'football', slug: 'ufl', groups: null,
    calendar: 'day',
    clock: 'down', regPeriods: 4, periodSeconds: 900, periodNames: ['1st', '2nd', '3rd', '4th'],
    breakAfter: 2, breakLabel: 'Half',
    newGameSeconds: 720,
    broadcastMinutes: 180,
    tier: { rule: 'one-score', unit: 8, bands: 6, bottomSlot: 6 },
    unitName: 'score', unitDiv: 8, demoBase: 20,
    hasRankings: false, pricing: 'none',
    collegeGroups: null,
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

  /* The NBA's development league: 4 x 12 like the NBA, and the one new league whose reach
   * curve rests on a real measurement — final-margin sd 13.70 over 133 games, median total
   * 234, taken in the multi-sport design pass. That is almost exactly NCAAM's 13.46, so its
   * tiers behave like college basketball's rather than the NBA's. */
  gleague: {
    label: 'G League', short: 'G League', sport: 'basketball', slug: 'nba-development',
    groups: null,
    calendar: 'day',
    clock: 'down', regPeriods: 4, periodSeconds: 720, periodNames: ['1st', '2nd', '3rd', '4th'],
    breakAfter: 2, breakLabel: 'Half',
    newGameSeconds: 600,
    broadcastMinutes: 140,
    tier: { rule: 'reach', bands: 4, bottomSlot: 5 },
    reach: reachFor(13.70, 48, 234),
    unitName: 'poss', unitDiv: 3, demoBase: 95,
    hasRankings: false, pricing: 'none',
    collegeGroups: null,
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

  /* The three other hockey leagues share the NHL's tier rule unchanged — a tie is Tier 1 and
   * every goal is another tier — because the rule has no constant to calibrate. None of them
   * is priced anywhere on ESPN. College hockey is three 20-minute periods like the NHL.
   *
   * Conference chips come from each league's own standings tree at runtime, so men's college
   * hockey gets its seven conferences and the women's league, which ESPN keeps as one flat
   * table of 45 teams, correctly gets none. */
  pwhl: {
    label: 'PWHL', short: 'PWHL', sport: 'hockey', slug: 'pwhl', groups: null,
    calendar: 'day',
    clock: 'down', regPeriods: 3, periodSeconds: 1200, periodNames: ['1st', '2nd', '3rd'],
    breakAfter: 0, breakLabel: 'Int',
    newGameSeconds: 1080,
    broadcastMinutes: 150,
    tier: { rule: 'tie', unit: 1, bands: 6, bottomSlot: 6 },
    unitName: 'goal', unitDiv: 1, demoBase: 2,
    hasRankings: false, pricing: 'none',
    collegeGroups: null,
  },
  ncaamh: {
    label: "Men's College Hockey", short: 'NCAA M Hockey',
    sport: 'hockey', slug: 'mens-college-hockey', groups: null,
    calendar: 'day',
    clock: 'down', regPeriods: 3, periodSeconds: 1200, periodNames: ['1st', '2nd', '3rd'],
    breakAfter: 0, breakLabel: 'Int',
    newGameSeconds: 1080,
    broadcastMinutes: 150,
    tier: { rule: 'tie', unit: 1, bands: 6, bottomSlot: 6 },
    unitName: 'goal', unitDiv: 1, demoBase: 2,
    hasRankings: false, pricing: 'none',
    collegeGroups: null,
  },
  ncaawh: {
    label: "Women's College Hockey", short: 'NCAA W Hockey',
    sport: 'hockey', slug: 'womens-college-hockey', groups: null,
    calendar: 'day',
    clock: 'down', regPeriods: 3, periodSeconds: 1200, periodNames: ['1st', '2nd', '3rd'],
    breakAfter: 0, breakLabel: 'Int',
    newGameSeconds: 1080,
    broadcastMinutes: 150,
    tier: { rule: 'tie', unit: 1, bands: 6, bottomSlot: 6 },
    unitName: 'goal', unitDiv: 1, demoBase: 2,
    hasRankings: false, pricing: 'none',
    collegeGroups: null,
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

  /* College baseball and softball share MLB's two-run tier rule. Softball plays SEVEN
   * innings, not nine, which is the only structural difference and the only reason these are
   * two entries rather than one.
   *
   * `collegeGroups` here names conferences by NAME rather than by standings id, which is new.
   * Those two trees are pruned to the conferences currently in play — in December they were
   * down to four and two — so the ids of the rest cannot be read at all outside the season,
   * and guessing them would silently drop a chip. Names are stable, are what the chips
   * already display, and are resolved against the tree at runtime exactly as ids are.
   * `standingsParam` is deliberately absent: these feeds reject `group=50` by answering with
   * a SINGLE conference, which is how the ids came to be misread in the first place. */
  cbase: {
    label: 'College Baseball', short: 'NCAA BSB', sport: 'baseball', slug: 'college-baseball',
    groups: null,
    calendar: 'day',
    clock: 'innings', regPeriods: 9, outsPerInning: 3,
    broadcastMinutes: 180,
    tier: { rule: 'one-score', unit: 2, bands: 6, bottomSlot: 6 },
    unitName: 'run', unitDiv: 1, demoBase: 3,
    hasRankings: false, pricing: 'none',
    collegeGroups: {
      ownNames: ['Southeastern Conference', 'Big 10 Conference', 'Big 12 Conference',
                 'Atlantic Coast Conference'],
      rest: { id: 'mid', label: 'Mid', title: 'Every other Division I conference' },
      defaultOn: 'own',
    },
  },
  csoft: {
    label: 'College Softball', short: 'NCAA SB', sport: 'baseball', slug: 'college-softball',
    groups: null,
    calendar: 'day',
    clock: 'innings', regPeriods: 7, outsPerInning: 3,
    broadcastMinutes: 150,
    tier: { rule: 'one-score', unit: 2, bands: 6, bottomSlot: 6 },
    unitName: 'run', unitDiv: 1, demoBase: 3,
    hasRankings: false, pricing: 'none',
    collegeGroups: {
      ownNames: ['Southeastern Conference', 'Big 10 Conference', 'Big 12 Conference',
                 'Atlantic Coast Conference'],
      rest: { id: 'mid', label: 'Mid', title: 'Every other Division I conference' },
      defaultOn: 'own',
    },
  },

  // ---------------- soccer ----------------
  /* Twelve soccer leagues with identical rules, so the rules are written once. Every one is
   * two 45-minute halves scored in goals, a tie is Tier 1 and each goal is another tier, and
   * `spread` is a coarse +/-0.5 goal line that says nothing — so the favourite comes from the
   * moneyline. The only thing that differs between them is the slug, the label, and whether
   * ESPN prices the league at all.
   *
   * MLS, the Premier League and the Champions League were spelled out individually before
   * this and resolve to exactly the same objects they did then.
   *
   * The college leagues carry no line and no standings tree — ESPN answers that endpoint with
   * an empty tree for both — so they get no conference chips, and their Favorite Teams list
   * is built from the teams that turn up in the games instead.
   */
  ...soccerLeagues({
    mls:        ['MLS',                  'MLS',       'usa.1'],
    nwsl:       ['NWSL',                 'NWSL',      'usa.nwsl'],
    epl:        ['Premier League',       'EPL',       'eng.1'],
    laliga:     ['La Liga',              'La Liga',   'esp.1'],
    seriea:     ['Serie A',              'Serie A',   'ita.1'],
    bundesliga: ['Bundesliga',           'Bundes',    'ger.1'],
    ligue1:     ['Ligue 1',              'Ligue 1',   'fra.1'],
    ucl:        ['Champions League',     'UCL',       'uefa.champions'],
    uel:        ['Europa League',        'UEL',       'uefa.europa'],
    uecl:       ['Conference League',    'UECL',      'uefa.europa.conf'],
    ncaams:     ["Men's College Soccer", 'NCAA M Soc', 'usa.ncaa.m.1', 'none'],
    ncaaws:     ["Women's College Soccer", 'NCAA W Soc', 'usa.ncaa.w.1', 'none'],
  }),

  // ---------------- lacrosse ----------------
  /* Four quarters scored in goals, which makes it baseball's rule with a wider unit. The
   * design doc pencilled in two goals per tier by analogy to baseball; that was wrong, and it
   * was measured instead. Final-margin sd over the 2026 season: men's college 4.42 (n=569),
   * women's college 5.03 (n=1,156), the PLL 3.32 (n=43). MLB's is 3.00 at a unit of two, so
   * holding unit/sd constant gives three goals for the college leagues and two for the PLL,
   * whose margins really are tighter. Quarters are 15 minutes in college and 12 in the PLL.
   *
   * ESPN answers the lacrosse standings endpoint with an empty tree at every level and param
   * tried, so the college leagues get no conference chips and seed their Favorite Teams list
   * from the games. The PLL's tree is real: two four-team conferences.
   */
  pll: {
    label: 'Premier Lacrosse League', short: 'PLL', sport: 'lacrosse', slug: 'pll', groups: null,
    calendar: 'day',
    clock: 'down', regPeriods: 4, periodSeconds: 720, periodNames: ['1st', '2nd', '3rd', '4th'],
    breakAfter: 2, breakLabel: 'Half',
    newGameSeconds: 600,
    broadcastMinutes: 150,
    tier: { rule: 'one-score', unit: 2, bands: 6, bottomSlot: 6 },
    unitName: 'goal', unitDiv: 1, demoBase: 10,
    hasRankings: false, pricing: 'none',
    collegeGroups: null,
  },
  ncaaml: {
    label: "Men's College Lacrosse", short: 'NCAA M Lax',
    sport: 'lacrosse', slug: 'mens-college-lacrosse', groups: null,
    calendar: 'day',
    clock: 'down', regPeriods: 4, periodSeconds: 900, periodNames: ['1st', '2nd', '3rd', '4th'],
    breakAfter: 2, breakLabel: 'Half',
    newGameSeconds: 720,
    broadcastMinutes: 150,
    tier: { rule: 'one-score', unit: 3, bands: 6, bottomSlot: 6 },
    unitName: 'goal', unitDiv: 1, demoBase: 10,
    hasRankings: false, pricing: 'none',
    collegeGroups: null,
  },
  ncaawl: {
    label: "Women's College Lacrosse", short: 'NCAA W Lax',
    sport: 'lacrosse', slug: 'womens-college-lacrosse', groups: null,
    calendar: 'day',
    clock: 'down', regPeriods: 4, periodSeconds: 900, periodNames: ['1st', '2nd', '3rd', '4th'],
    breakAfter: 2, breakLabel: 'Half',
    newGameSeconds: 720,
    broadcastMinutes: 150,
    tier: { rule: 'one-score', unit: 3, bands: 6, bottomSlot: 6 },
    unitName: 'goal', unitDiv: 1, demoBase: 10,
    hasRankings: false, pricing: 'none',
    collegeGroups: null,
  },

  // ---------------- volleyball ----------------
  /* First to three sets, sets to 25 and a fifth to 15. ESPN puts SETS WON in `score` and the
   * points of each set in `linescores`, so both halves of the tier rule come out of one
   * request. See the 'sets' rule in app.js: the band is the set lead, bumped a step when the
   * leader is also running away with the set being played.
   *
   * Four bands with the deepest in Tier 5, the same shape basketball uses, so a volleyball
   * match never pushes a one-score football game down the board.
   *
   * The women's league has 32 Division I conferences, which is far too many chips, so the
   * five majors get their own and the rest roll into Mid — by NAME rather than by id, since
   * the volleyball ids are not the basketball ones. The men's league has nine conferences in
   * all and gets a chip each.
   */
  ncaawv: {
    label: "Women's College Volleyball", short: 'NCAA W VB',
    sport: 'volleyball', slug: 'womens-college-volleyball', groups: null,
    calendar: 'day',
    clock: 'sets', setsToWin: 3, setPoints: 25, lastSetPoints: 15, regPeriods: 5,
    broadcastMinutes: 120,
    tier: { rule: 'sets', bands: 4, bottomSlot: 5, runaway: 7 },
    unitName: 'set', unitDiv: 1, demoBase: 1,
    hasRankings: false, pricing: 'none',
    collegeGroups: {
      ownNames: ['Atlantic Coast Conference', 'Big Ten Conference', 'Southeastern Conference',
                 'Big 12 Conference', 'Big East Conference'],
      rest: { id: 'mid', label: 'Mid', title: 'Every other Division I conference' },
      defaultOn: 'own',
    },
  },
  ncaamv: {
    label: "Men's College Volleyball", short: 'NCAA M VB',
    sport: 'volleyball', slug: 'mens-college-volleyball', groups: null,
    calendar: 'day',
    clock: 'sets', setsToWin: 3, setPoints: 25, lastSetPoints: 15, regPeriods: 5,
    broadcastMinutes: 120,
    tier: { rule: 'sets', bands: 4, bottomSlot: 5, runaway: 7 },
    unitName: 'set', unitDiv: 1, demoBase: 1,
    hasRankings: false, pricing: 'none',
    collegeGroups: null,              // nine conferences in all: a chip each is reasonable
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
// Korn Ferry is 'ntw'. PGA Tour Champions is 'champions-tour'. Both return a current season
// and full hole detail, and both ride the leaderboard engine with nothing changed.
LEAGUES.kft  = { ...GOLF, label: 'Korn Ferry Tour', short: 'Korn Ferry', slug: 'ntw' };
LEAGUES.pgac = { ...GOLF, label: 'PGA Tour Champions', short: 'Champions', slug: 'champions-tour' };

/* ---------- tennis ----------
 * The third data shape in the app, after head-to-head and leaderboard. ESPN returns a
 * TOURNAMENT whose `groupings` are the draws (men's singles, women's doubles, mixed) and
 * whose competitions are individual matches. Each match is an ordinary two-sided contest, so
 * `format: 'draws'` means only "expand this event into its matches" — after that a tennis
 * match is a normal card.
 *
 * Three things ESPN does NOT give you, all verified 2026-12-07:
 *
 *  - There is no `score` on a competitor. Sets won have to be counted from the linescores,
 *    where each set carries a `winner` flag and a `tiebreak` point count.
 *  - `format.regulation.periods` reads 5 on every match in every draw, qualifying and
 *    doubles included, so it cannot say whether a match is best of three or five. The event's
 *    `major` flag plus the draw plus the round is what actually decides that.
 *  - There is no standings tree: that endpoint returns nothing, so there are no rankings and
 *    no player list to build a picker from. Seeds arrive per match as `curatedRank`.
 *
 * The SAME tournament object is served by both tour feeds, so at a Grand Slam the ATP feed
 * carries the women's draws and the WTA feed carries the men's. Each tour therefore claims
 * only its own draws, or every major would show every match twice. Mixed doubles is claimed
 * by the WTA, arbitrarily but once.
 *
 * Qualifying rounds are dropped everywhere. They are not televised and a Grand Slam qualifying
 * day is several hundred matches.
 */
const TENNIS = {
  sport: 'tennis', format: 'draws', groups: null, collegeGroups: null,
  calendar: 'day',
  clock: 'tennis',
  broadcastMinutes: 150,
  // Same shape as volleyball and basketball: four bands, deepest in Tier 5.
  tier: { rule: 'tennis', bands: 4, bottomSlot: 5, runaway: 3 },
  unitName: 'set', unitDiv: 1, demoBase: 0,
  // No poll anywhere, but every match carries both players' SEEDS, which the card shows in
  // the slot a rank would use. `hasRankings` would have the rankings endpoints polled for a
  // league that publishes nothing, so this is a flag of its own.
  hasRankings: false, seeds: true, pricing: 'none',
};
LEAGUES.atp = { ...TENNIS, label: 'ATP Tour', short: 'ATP', slug: 'atp',
  draws: [{ id: 'mens-singles', label: 'Singles' }, { id: 'mens-doubles', label: 'Doubles' }],
  drawsOn: ['mens-singles'] };
LEAGUES.wta = { ...TENNIS, label: 'WTA Tour', short: 'WTA', slug: 'wta',
  draws: [{ id: 'womens-singles', label: 'Singles' }, { id: 'womens-doubles', label: 'Doubles' },
          { id: 'mixed-doubles', label: 'Mixed' }],
  drawsOn: ['womens-singles'] };


/* Dropdown order, and the order leagues stack in on a combined board: by sport, in the order
 * the sports are listed below, with the biggest league of each sport first. */
const LEAGUE_ORDER = [
  'nfl', 'ncaaf', 'ufl',
  'nba', 'ncaam', 'ncaaw', 'wnba', 'gleague',
  'nhl', 'pwhl', 'ncaamh', 'ncaawh',
  'mlb', 'cbase', 'csoft',
  'mls', 'nwsl', 'epl', 'laliga', 'seriea', 'bundesliga', 'ligue1', 'ucl', 'uel', 'uecl',
  'ncaams', 'ncaaws',
  'pll', 'ncaaml', 'ncaawl',
  'ncaawv', 'ncaamv',
  'atp', 'wta',
  'pga', 'lpga', 'dpwt', 'kft', 'pgac',
];

/* What a FRESH install starts with. Everything else is off until the user ticks it in
 * Settings, because the combined board gives every checked league equal footing — turning on
 * thirty-nine leagues at once would bury the NFL under college volleyball.
 *
 * HOCKEY AND SOCCER ARE OFF BY DEFAULT, Zane's call 2026-12-07, and it is the ordering that
 * decides it rather than taste. A tie is the smallest margin either sport has, so every level
 * game is Tier 1 and nothing separates them: measured, 55-69% of soccer and 42.6% of hockey
 * sit in the top tier against 17-27% for every sport with a continuous margin. On a combined
 * board that is a wall of cards in front of everything else. Somebody who wants them turns
 * them on and accepts that, which is a choice the app should not make for a new user.
 *
 * This is not a fix for the flood — see the README's open items — it is the default not
 * walking into it. */
const LEAGUE_DEFAULT = ['nfl', 'ncaaf', 'nba', 'ncaam', 'ncaaw', 'wnba', 'mlb',
                        'pga', 'lpga', 'dpwt'];

/* The default as it stood before 2026-12-07, which is what an install that has never been
 * touched still has saved. See LEAGUE_SETTINGS_V in app.js: a saved list that matches this
 * EXACTLY was never chosen by anybody, so it follows the default forward. A list that differs
 * by even one league is the user's own and is left alone. */
const LEAGUE_WAS_DEFAULT = ['nfl', 'ncaaf', 'nba', 'ncaam', 'ncaaw', 'wnba', 'nhl', 'mlb',
                            'mls', 'epl', 'ucl', 'pga', 'lpga', 'dpwt'];
const LEAGUE_SETTINGS_V = 2;

for (const key of LEAGUE_ORDER) LEAGUES[key].key = key;
for (const key of LEAGUE_ORDER) {
  const base = ALERTS[LEAGUES[key].sport];
  if (base) LEAGUES[key].alerts = { ...base, ...(ALERT_OVERRIDE[key] || {}) };
}

// Roughly when each league has games, so Settings can say so and the default selection can
// prefer a league that is actually playing. Month numbers are 1-based and inclusive; a span
// that wraps the new year is written high-to-low.
const SEASONS = {
  nfl: [9, 2], ncaaf: [8, 1], ufl: [3, 6],
  nba: [10, 6], ncaam: [11, 4], ncaaw: [11, 4], wnba: [5, 10], gleague: [11, 4],
  nhl: [10, 6], pwhl: [11, 5], ncaamh: [10, 4], ncaawh: [9, 3],
  mlb: [3, 10], cbase: [2, 6], csoft: [2, 6],
  mls: [2, 12], nwsl: [3, 11], epl: [8, 5], laliga: [8, 5], seriea: [8, 5],
  bundesliga: [8, 5], ligue1: [8, 5], ucl: [9, 6], uel: [9, 5], uecl: [9, 5],
  ncaams: [8, 12], ncaaws: [8, 12],
  pll: [5, 9], ncaaml: [2, 5], ncaawl: [2, 5],
  ncaawv: [8, 12], ncaamv: [1, 5],
  atp: [1, 11], wta: [1, 11],
  pga: [1, 11], lpga: [1, 11], dpwt: [1, 12], kft: [1, 10], pgac: [1, 11],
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
  'Big 10 Conference': 'Big Ten',
  'Hockey East': 'Hockey East',
  'National Collegiate Hockey Conference': 'NCHC',
  'Central Collegiate Hockey Association': 'CCHA',
  'East Coast Athletic Conference': 'ECAC',
  'Atlantic Hockey America': 'AHA',
  'Mountain Pacific Sports Federation': 'MPSF',
  'Midwestern Intercollegiate Volleyball Association': 'MIVA',
  'Eastern Intercollegiate Volleyball Association': 'EIVA',
  'Southern Intercollegiate Athletic Conference': 'SIAC',
  'Conference Carolinas': 'Carolinas',
  'East Coast Conferencce': 'ECC',
  'The Ivy League': 'Ivy',
  'The Summit League': 'Summit',
  'Metro Conference': 'Metro',
  'United Athletic Conference': 'UAC',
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
  lacrosse:   { label: 'Lacrosse',   icon: '🥍' },
  volleyball: { label: 'Volleyball', icon: '🏐' },
  tennis:     { label: 'Tennis',     icon: '🎾' },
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
    { key: 'ion', label: 'ION' },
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
    { key: 'bein', label: 'beIN Sports' },
  ]},
  { key: 'leaguech', label: 'League channels', sub: 'League-owned, but cable channels', on: true, services: [
    { key: 'nflnet', label: 'NFL Network' }, { key: 'mlbnet', label: 'MLB Network' },
    { key: 'nhlnet', label: 'NHL Network' }, { key: 'nbatv', label: 'NBA TV' },
    { key: 'nbaapp', label: 'NBA App', sub: 'free, and how most G League games are carried' },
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
    { key: 'roku', label: 'The Roku Channel' },
    { key: 'fandango', label: 'Fandango at Home' },
  ]},
  { key: 'leaguepass', label: 'League passes', sub: 'Out-of-market, each bought separately', on: false, services: [
    { key: 'mlbtv', label: 'MLB.TV' },
    { key: 'nbapass', label: 'NBA League Pass' },
    { key: 'wnbapass', label: 'WNBA League Pass' },
    { key: 'nhlpass', label: 'NHL Power Play' },
    { key: 'nflplus', label: 'NFL+' },
    { key: 'nwslplus', label: 'NWSL+' },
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
const TV_SETTINGS_V = 3;        // bump when the service keys change shape again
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
/* Services added AFTER a settings version, keyed by the version that introduced them. A
 * saved list written before then cannot mention them, so each is ticked only where the user
 * had left its group exactly as it shipped. Someone who has Broadcast TV untouched gets ION;
 * someone who had unticked a cable channel does not silently gain beIN Sports, and nobody
 * gains a paid service out of a group they never turned on. */
const TV_ADDED = {
  3: ['ion', 'bein', 'nbaapp', 'roku', 'fandango', 'nwslplus'],
};

/* `from` is the version the saved list was written at, and it matters. The v1 -> v2 step
 * EXPANDS keys through TV_SPLIT, because `espn` used to mean the whole family; running that
 * step again on a v2 list would hand ESPN2 and ESPNU back to somebody who had deliberately
 * turned them off, which is the whole reason this is versioned rather than run every load. */
function tvMigrate(saved, from) {
  const out = new Set();
  const add = (k, top) => {
    // A key that was split is expanded only at the top level of a migration, never when it
    // arrives as one of the pieces.
    if (top && from < 2 && TV_SPLIT[k]) { for (const piece of TV_SPLIT[k]) add(piece, false); return; }
    if (TV_SERVICE[k]) { out.add(k); return; }
    const g = TV_GROUPS.find(x => x.key === k);
    if (g) for (const sv of g.services) out.add(sv.key);
  };
  for (const k of saved || []) add(k, true);
  for (let v = Math.max(2, from) + 1; v <= TV_SETTINGS_V; v++) {
    for (const key of TV_ADDED[v] || []) {
      const sv = TV_SERVICE[key];
      if (!sv) continue;
      const siblings = TV_SERVICES.filter(x => x.group === sv.group && x.key !== key && x.on);
      if (siblings.length && siblings.every(x => out.has(x.key))) out.add(key);
    }
  }
  return [...out];
}
