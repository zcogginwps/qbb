/* QBB — Quad Box Buddy. One scoreboard across every televised league, re-sorted by how
 * worth watching each game is.
 *
 * v1 scope, settled with Zane: TIERS AND ORDERING ONLY. There is deliberately no alert or
 * watch colour layer yet — those need per-sport calibration and the soccer/hockey
 * discriminator is still unsolved, so shipping them now would mean rules that never fire.
 *
 * Nothing in this file names a league: everything league-specific comes from LEAGUES
 * (leagues.js) and every ESPN url and field name lives in ESPN (espn.js).
 */

const APP_VERSION = '25';
const VERSION_URL = 'version.json';
const LIVE_POLL_MS = 15000;
const IDLE_POLL_MS = 60000;
const REORDER_MS = 1500;
const DEMO = new URLSearchParams(location.search).has('demo');
const DEMO_SHUFFLE = new URLSearchParams(location.search).get('demo') === 'shuffle';
// ?demo=alerts stages one card per indicator, through the real flag and render path, so the
// whole set can be seen on a day when nothing qualifies.
const DEMO_ALERTS = new URLSearchParams(location.search).get('demo') === 'alerts';

/* ---------- storage ----------
 * GitHub Pages serves every QBB app from the same origin, so localStorage is shared with the
 * football and NCAAM apps (which use `ua_` and `qbbm_`). This one uses `qbb_`, and anything
 * league-scoped is namespaced AGAIN per league, or switching leagues would read the wrong
 * league's filters and favourites.
 */
const store = {
  get(key, fallback) {
    try { const v = localStorage.getItem(`qbb_${key}`); return v ? JSON.parse(v) : fallback; }
    catch { return fallback; }
  },
  set(key, value) {
    try { localStorage.setItem(`qbb_${key}`, JSON.stringify(value)); } catch { /* private mode */ }
  },
};
const lkey = (lg, k) => `${lg}.${k}`;           // per-league namespace
const lget = (lg, k, fb) => store.get(lkey(lg, k), fb);
const lset = (lg, k, v) => store.set(lkey(lg, k), v);

/* ---------- selection state ----------
 * The saved league list follows the DEFAULT forward, but only while it is still the default.
 *
 * Changing LEAGUE_DEFAULT alone would have changed nothing for anybody already running the
 * app, since their list is saved; and overwriting a saved list outright would throw away a
 * choice somebody actually made. So a saved list that matches the previous default exactly —
 * which means it was never touched — is replaced, and one that differs by even a single
 * league is left alone. Versioned, so it happens once.
 */
function migrateLeagues(saved) {
  if (saved === null) return LEAGUE_DEFAULT;
  if (store.get('leagues_v', 1) >= LEAGUE_SETTINGS_V) return saved;
  store.set('leagues_v', LEAGUE_SETTINGS_V);
  const same = saved.length === LEAGUE_WAS_DEFAULT.length
    && LEAGUE_WAS_DEFAULT.every(k => saved.includes(k));
  if (!same) return saved;                       // the user chose this; leave it
  store.set('enabled', LEAGUE_DEFAULT);
  return LEAGUE_DEFAULT;
}
let enabled = new Set(migrateLeagues(store.get('enabled', null)).filter(k => LEAGUES[k]));
if (!enabled.size) enabled = new Set(LEAGUE_DEFAULT);
let combine = store.get('combine', false);
let single = store.get('single', null);
// `multi` holds league keys, and may also hold the pseudo-entry FAVES: checking that in
// combined mode adds your favourite teams' games from EVERY enabled league on top of whatever
// whole leagues you picked. That is how you get "my NBA teams, but not the rest of the NBA,
// alongside all of the NHL".
const FAVES = 'favorites';
let multi = new Set(store.get('multi', []).filter(k => LEAGUES[k] || k === FAVES));

// First open with nothing stored: prefer a league that is actually playing today.
if (!single || (single !== FAVES && !LEAGUES[single])) {
  const month = new Date().getMonth() + 1;
  single = LEAGUE_ORDER.find(k => enabled.has(k) && inSeason(k, month)) || LEAGUE_ORDER[0];
}
if (!enabled.has(single) && single !== FAVES) single = [...enabled][0];

const favoritesView = () => !combine && single === FAVES;
const enabledLeagues = () => LEAGUE_ORDER.filter(k => enabled.has(k));
// Whole leagues on the board. Not the same as what gets fetched: a league can be fetched
// only to pull your favourites out of it.
const pickedLeagues = () => enabledLeagues().filter(k => multi.has(k));
const favesOn = () => (combine && multi.has(FAVES)) || favoritesView();
// Only leagues you actually have a favourite in are worth fetching for favourites, which
// keeps "Favorites + NHL" at two or three requests rather than all eleven.
const leaguesWithFaves = () =>
  enabledLeagues().filter(k => (favTeams[k] || []).length || favGames[k].size);

// What to request. May legitimately be empty — favourites with nothing favourited yet.
function activeLeagues() {
  const on = enabledLeagues();
  if (combine) {
    if (!multi.size) return on;
    const set = new Set(pickedLeagues());
    if (multi.has(FAVES)) for (const k of leaguesWithFaves()) set.add(k);
    return on.filter(k => set.has(k));
  }
  if (favoritesView()) return leaguesWithFaves();
  return on.includes(single) ? [single] : on.slice(0, 1);
}

// Whether a game belongs on the board at all.
function gameVisible(g) {
  if (!passesTv(g)) return false;
  if (favoritesView()) return hasFavorite(g);
  if (combine) {
    // A favourite always shows when Favorites is checked, even if that league's own
    // conference chips would have filtered it out — the point is to never miss your team.
    if (multi.has(FAVES) && hasFavorite(g)) return true;
    if (!multi.size) return passesFilters(g);
    return multi.has(g.league) && passesFilters(g);
  }
  return passesFilters(g);
}
function saveSelection() {
  store.set('enabled', [...enabled]);
  // Any save is the user's own choice, so the list stops following the default from here.
  store.set('leagues_v', LEAGUE_SETTINGS_V);
  store.set('combine', combine);
  store.set('single', single);
  store.set('multi', [...multi]);
}

/* ---------- favourites (per league) ---------- */
// Two sources: games starred directly, and favourite teams (every game they play is starred
// automatically). Un-starring a game that is only starred through its team records an
// exclusion, so the team stays favourited but that one game does not.
const favGames = {}, favExcluded = {}, favTeams = {};
for (const lg of LEAGUE_ORDER) {
  favGames[lg] = new Set(lget(lg, 'favs', []));
  favExcluded[lg] = new Set(lget(lg, 'favx', []));
  favTeams[lg] = lget(lg, 'favteams', []);
}
const favTeamIds = lg => new Set((favTeams[lg] || []).map(t => t.id));
function isTeamFavorite(g) {
  // Deliberately NOT true for golf. Following a player should put their row on the card, not
  // pin the whole tournament to the top of the board -- you can follow four golfers in one
  // field and that says nothing about whether the tournament is worth watching. Starring the
  // tournament itself is still available, as the star in its corner.
  if (isBoard(g)) return false;
  const ids = favTeamIds(g.league);
  return ids.has(g.home.id) || ids.has(g.away.id);
}
const favPlayersIn = g => (g.players || []).filter(p => favTeamIds(g.league).has(p.id));

// Whether this card has anything of yours on it at all — a starred tournament OR a player you
// follow. Drives what the Favorites view shows and what the TV filter lets through, neither of
// which should miss your golfer; ordering uses isFavoriteGame and so stays untouched.
function hasFavorite(g) {
  return isFavoriteGame(g) || (isBoard(g) && favPlayersIn(g).length > 0);
}

/* The pool the favourite-player picker chooses from.
 *
 * There is no ranked list to use. ESPN's golf standings endpoint returns `children: []` for
 * every season tried, so there is no FedExCup or Race to CME Globe to read, and the athletes
 * endpoint is 4,400 names in no useful order. A fixed cutoff would be arbitrary anyway:
 * 632 players teed it up on the PGA Tour in 2026, and amateurs play real fields and
 * occasionally contend, so "pros only" would drop the player you actually want.
 *
 * So the pool builds itself out of the fields the app has already loaded. It is always the
 * people playing this week, it grows across the season, and it costs no extra request.
 */
const PLAYER_CAP = 500;
const playerPool = {};
for (const lg of LEAGUE_ORDER) {
  if (LEAGUES[lg].format === 'leaderboard') playerPool[lg] = lget(lg, 'players', []);
}
function rememberPlayers(list) {
  const touched = new Set();
  for (const g of list) {
    if (!isBoard(g) || !(g.players || []).length) continue;
    const pool = playerPool[g.league] || [];
    const byId = new Map(pool.map(p => [p.id, p]));
    for (const p of g.players) {
      if (!p.id || !p.full) continue;
      byId.set(p.id, { id: p.id, name: p.name, full: p.full, flag: p.flag || '' });
    }
    // Most recently seen first, so the current field is at the top of the picker.
    const fresh = g.players.map(p => p.id);
    const rest = [...byId.keys()].filter(id => !fresh.includes(id));
    playerPool[g.league] = [...fresh, ...rest].slice(0, PLAYER_CAP).map(id => byId.get(id));
    touched.add(g.league);
  }
  for (const lg of touched) lset(lg, 'players', playerPool[lg]);
}
function isFavoriteGame(g) {
  return !favExcluded[g.league].has(g.id) && (favGames[g.league].has(g.id) || isTeamFavorite(g));
}
function toggleFavorite(id) {
  const g = games.find(x => x.id === id);
  if (!g) return;
  const lg = g.league;
  if (isFavoriteGame(g)) {
    favGames[lg].delete(id);
    if (isTeamFavorite(g)) favExcluded[lg].add(id);
  } else {
    favExcluded[lg].delete(id);
    if (!isTeamFavorite(g)) favGames[lg].add(id);
  }
  lset(lg, 'favs', [...favGames[lg]]);
  lset(lg, 'favx', [...favExcluded[lg]]);
  render();
}

/* ---------- odds cache ----------
 * The scoreboard drops `odds` the moment a game starts, but the per-game endpoint keeps it
 * through the final. Remember every line seen, keyed by game id, and backfill the rest so
 * someone opening the app mid-game still sees who was favoured.
 */
const oddsCache = store.get('odds', {});
const oddsAttempts = new Map();
const ODDS_RETRY_MS = 10 * 60 * 1000;

/* ---------- television ----------
 * "Only include televised games" hides anything that is not on a service you have. The
 * package list and what a new user starts with are in leagues.js; mapping ESPN's free-text
 * network names onto those packages is in espn.js.
 *
 * Games with no network listed at all are hidden when the filter is on — Zane's call. ESPN
 * lists none on roughly 4-10% of college games, so this is not nothing.
 */
const tvOpen = new Set();          // which TV groups are expanded in Settings
let tvOnly = store.get('tv_only', false);
/* Stored as SERVICE keys. Settings written by an older build are migrated ONCE and written
 * back, which matters because the old key names and the new ones overlap: `espn` used to mean
 * the whole ESPN family and now means the single channel. Migrating on every load would keep
 * re-adding ESPN2 and ESPNU to somebody who had deliberately turned them off. */
let tvPkgs = new Set((() => {
  const saved = store.get('tv_pkgs', null);
  if (saved === null) return TV_DEFAULT;
  const from = store.get('tv_v', 1);
  if (from >= TV_SETTINGS_V) return saved.filter(k => TV_SERVICE[k]);
  const migrated = tvMigrate(saved, from);
  store.set('tv_pkgs', migrated);
  store.set('tv_v', TV_SETTINGS_V);
  return migrated;
})());
let tvFavOverride = store.get('tv_fav_override', true);
function saveTv() {
  store.set('tv_only', tvOnly);
  store.set('tv_pkgs', [...tvPkgs]);
  store.set('tv_v', TV_SETTINGS_V);
  store.set('tv_fav_override', tvFavOverride);
}
function passesTv(g) {
  if (!tvOnly) return true;
  if (tvFavOverride && hasFavorite(g)) return true;
  const nets = g.networks || [];
  if (!nets.length) return false;
  return nets.some(nm => tvPkgs.has(ESPN.networkPackage(nm)));
}

/* ---------- regional availability ----------
 * "On CBS" does not mean you can watch it. CBS and Fox carry DIFFERENT games in different
 * markets in the Sunday afternoon windows, and ESPN cannot say which one you get: every NFL
 * game comes back with market.type "National" — 58 of 58 across weeks 10-13 of 2026,
 * including plainly regional 1:00 kickoffs. The field is not broken, it is just useless here,
 * because "CBS" is one network name covering a dozen simultaneous games. MLB and the NBA do
 * get real Home / Away / National tags, since their regional feeds have distinct names, so
 * this is an NFL-only problem and the TV filter already handles the rest.
 *
 * So the board flags rather than predicts. Actually resolving it needs the weekly
 * market-by-market distribution maps at 506sports.com, which are colour-coded PNGs: a
 * scheduled weekly scrape plus pixel sampling against a market-to-coordinate table. That was
 * considered and rejected — the app's whole premise is that it keeps working untouched for
 * months, and a scraper nobody is watching is a scraper that is quietly wrong.
 *
 * The window's game count is cheap and honest, so it goes in the tooltip: one of two is a
 * very different proposition from one of five.
 */
function etParts(d) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York',
    weekday: 'short', month: '2-digit', day: '2-digit', hour: 'numeric', hour12: false,
  }).formatToParts(d);
  const get = t => (parts.find(x => x.type === t) || {}).value || '';
  return { day: get('weekday'), hour: Number(get('hour')) % 24, key: get('month') + get('day') };
}

// Sets g.regional to the number of games that network carries in the same window, or 0 when
// the game goes to every market. Counting is safe here because the slate arrives whole: a
// week-based fetch returns the entire week, and a date-based one the entire day.
function markRegional(list) {
  const counts = new Map();
  for (const g of list) {
    g.regional = 0;
    g.rgnKey = '';
    const re = (LEAGUES[g.league] || {}).splitMarket;
    if (!re) continue;
    const et = etParts(g.date);
    // Only the Sunday afternoon windows split. A 1:00 kickoff is hour 13; the late window is
    // 4:05 and 4:25, both hour 16. Thanksgiving, Christmas, Saturday, the morning games from
    // Europe and every night game are single-game windows that go to every market.
    if (et.day !== 'Sun' || (et.hour !== 13 && et.hour !== 16)) continue;
    for (const nm of g.networks || []) {
      if (!re.test(nm)) continue;
      g.rgnKey = `${g.league}|${et.key}|${et.hour}|${nm.replace(/^Fox/, 'FOX')}`;
      counts.set(g.rgnKey, (counts.get(g.rgnKey) || 0) + 1);
    }
  }
  for (const g of list) if (g.rgnKey) g.regional = counts.get(g.rgnKey) || 0;
}

// The network whose split put the flag on this game, for the tooltip.
function regionalNet(g) {
  return (g.rgnKey || '').split('|')[3] || 'this network';
}

// The count goes in the text, not just the tooltip: a title attribute never opens on a
// phone, and one of two versus one of five is the whole point of showing this at all.
function regionalLabel(g) {
  return g.regional > 1 ? `regional 1/${g.regional}` : 'regional';
}

function regionalTitle(g) {
  const net = regionalNet(g);
  return g.regional > 1
    ? `${net} carries ${g.regional} games in this window and shows a different one in each `
      + `market, so this may not be the one your affiliate airs. The feed cannot tell us which.`
    : `${net}'s only game in this window, so most markets get it \u2014 but a market whose own `
      + `team is playing at the same time may be shown that game instead.`;
}

/* Teams that arrive in a feed but sit in no standings tree. Sub-Division-I basketball is
 * the case that forces this: its games are on groups=51 but the matching standings endpoint
 * returns nothing, so the chip would filter correctly while the Favorite Teams picker stayed
 * empty — you could see your team on the board and have no way to star it.
 *
 * Their rows come from the games themselves and are cached with the rest of the group, so
 * the picker keeps them once the season moves on.
 */
/* Which bucket holds the teams no standings tree accounts for. Three cases, all the same
 * idea — something that only ever appears in a game is still something the user must be able
 * to favourite:
 *
 *  - a college league with a sub-division chip (the D2 bucket), where the tree covers
 *    Division I and the feed also carries everyone below it;
 *  - a league whose tree is EMPTY — college lacrosse and college soccer — where applyGroups
 *    made a single bucket named after the league and nothing at all is accounted for;
 *  - tennis, which has no tree either and whose buckets are the DRAWS. A player belongs to
 *    the draw their match is in, so this one is per game rather than per league.
 */
function seedBucket(g) {
  const lg = g.league;
  const groups = groupsByLeague[lg] || [];
  if (g.draw) return groups.find(x => x.id === g.draw) || null;
  const cg = (LEAGUES[lg] || {}).collegeGroups;
  if (cg && cg.unknown) return groups.find(x => x.id === cg.unknown.id) || null;
  return groups.length === 1 && groups[0].seeded ? groups[0] : null;
}
function rememberTeams(list) {
  for (const g of list) {
    if (isBoard(g)) continue;
    const map = teamGroup[g.league];
    if (!map) continue;
    const bucket = seedBucket(g);
    if (!bucket) continue;
    for (const t of [g.home, g.away]) {
      if (!t.id || map.has(t.id)) continue;         // already placed by a real tree
      bucket.teams.push({ id: t.id, name: t.name, full: t.full, abbr: t.abbr,
                          logo: t.logo, conf: bucket.name });
      // Kept in step as we go, or the team is in the picker but filters as unplaced.
      map.set(t.id, bucket.id);
    }
  }
}

/* ---------- rankings ----------
 * ESPN's scoreboard hands over one "curated" rank with no say in which poll it is: AP early
 * in the football season, then the CFP committee once it starts. The rankings endpoints have
 * every poll, so the user picks per league and the Top 25 chip follows that choice.
 *
 * Teams below the top division get their own poll applied automatically and tagged with the
 * level, so a Division II side reads "D2 #5" rather than "#5", which would claim it is fifth
 * in the country. Football has those polls; basketball has none, verified — so a D2
 * basketball team simply shows no rank, which is right rather than missing.
 */
const RANKINGS_TTL_MS = 30 * 60 * 1000;
const rankings = {};        // lg -> { at, polls: { pollId: { teamId: rank } } }
const selectedPoll = {};
const rankingsLoading = new Set();
for (const lg of LEAGUE_ORDER) {
  if (!LEAGUES[lg].hasRankings) continue;
  rankings[lg] = lget(lg, 'ranks', { at: 0, polls: {} });
  // A poll id saved by an older build may no longer be offered — the SP+/FPI/SRS/Elo
  // ratings were briefly on this list. Fall back rather than showing a blank choice.
  const want = lget(lg, 'poll', null);
  const offered = LEAGUES[lg].polls || ['1'];
  selectedPoll[lg] = offered.includes(want) ? want : offered[0];
  if (selectedPoll[lg] !== want) lset(lg, 'poll', selectedPoll[lg]);
}

function pollsLoaded(lg) { return Object.keys((rankings[lg] || {}).polls || {}).length > 0; }

async function loadRankings(lg, force) {
  const L = LEAGUES[lg];
  if (!L.hasRankings || rankingsLoading.has(lg)) return;
  const R = rankings[lg] || { at: 0, polls: {} };
  if (!force && Date.now() - R.at < RANKINGS_TTL_MS && pollsLoaded(lg)) return;
  rankingsLoading.add(lg);
  try {
    const allowed = [...(L.polls || []), ...(L.levelPolls || [])];
    const polls = await ESPN.fetchRankings(L, allowed);
    if (Object.keys(polls).length) {
      rankings[lg] = { at: Date.now(), polls };
      lset(lg, 'ranks', rankings[lg]);
      render();
    }
  } catch { /* cards fall back to ESPN's curated rank */ }
  finally { rankingsLoading.delete(lg); }
}

// The rank to show for a team, and the level tag that goes with it. Null when unranked.
function rankInfo(lg, t) {
  const L = LEAGUES[lg];
  if (!t) return null;
  /* Tennis has no poll and no standings tree, but every match carries the players' SEEDS in
   * the same field a curated rank arrives in. Showing those needs no fetching at all, which
   * is why it is its own flag rather than `hasRankings` — that one would have the rankings
   * endpoints polled forever for a league that publishes nothing. */
  if (L.seeds) return t.curated ? { rank: t.curated, level: '' } : null;
  if (!L.hasRankings) return null;
  const polls = (rankings[lg] || {}).polls || {};
  if (!Object.keys(polls).length) {
    // Nothing loaded yet: ESPN's own curated rank is better than a blank card.
    return t.curated ? { rank: t.curated, level: '' } : null;
  }
  /* The fallback is POLL-level, never per team. Falling back per team meant that with the
   * CFP selected, a team the committee had not ranked quietly picked up its AP number — so
   * Boise State and Liberty showed as ranked under a poll that does not rank them. If the
   * chosen poll is loaded, its answer is the answer, including "not ranked". */
  const sel = selectedPoll[lg] || (L.polls || [])[0];
  const poll = polls[sel] || polls[(L.polls || [])[0]];
  const main = poll ? poll[t.id] : null;
  if (main) return { rank: main, level: '' };
  // Only look at the level polls for teams that are NOT in the top division — otherwise an
  // unranked Power 4 team would pick up an FCS ranking that happens to share an id space.
  const cg = L.collegeGroups || {};
  const gid = groupIdFor(lg, t.id);
  const below = gid && (gid === 'fcs' || (cg.unknown && gid === cg.unknown.id));
  if (!below) return null;
  for (const id of L.levelPolls || []) {
    const r = (polls[id] || {})[t.id];
    if (r) return { rank: r, level: LEVEL_POLLS[id] || '' };
  }
  return null;
}
/* The Top 25 chip means the actual Top 25, so a level rank does not count: an FCS team at
 * #10 in the FCS coaches poll is not a top-25 team and its game should not come through on
 * that chip. The level polls are display only — the tag under the number — which is how the
 * college football app has always had it. */
const isTopRanked = (lg, t) => { const r = rankInfo(lg, t); return !!r && !r.level; };

/* ---------- conference / division groups ----------
 * Built at runtime from each league's standings tree, because pro teams carry no
 * conferenceId at all. Cached for a week. A league whose groups have not loaded yet simply
 * shows every game, so the board is never empty while this is in flight.
 */
const GROUPS_TTL_MS = 7 * 24 * 3600 * 1000;
const groupsByLeague = {};     // lg -> [{id, name, short, teams}]
const teamGroup = {};          // lg -> Map(teamId -> group id)
const groupsLoading = new Set();

// `raw` is the league's own standings tree; `extraRaw` maps an extra group id (FCS) to its
// own tree, fetched separately because ESPN keeps the divisions in different places.
function applyGroups(lg, raw, extraRaw) {
  const L = LEAGUES[lg];
  const cg = L.collegeGroups;
  let groups;
  if (cg) {
    /* Too many conferences for one chip each. The named ones get their own; the remainder
     * rolls into a bucket with an honest name (Group of 5, Mid-Major) rather than "Other".
     *
     * `own` names them by standings id and `ownNames` by name, and the leagues added in the
     * multi-sport pass use the second. Their trees are PRUNED to whatever is in season — the
     * college softball tree was down to two conferences in December — so the ids of the rest
     * cannot be read outside the season at all, and a guessed id silently drops a chip.
     * Names are stable, and are what the chip displays anyway. */
    const byName = n => raw.find(g => g.name === n);
    const own = cg.ownNames ? cg.ownNames.map(byName).filter(Boolean)
                            : cg.own.map(id => raw.find(g => g.id === id)).filter(Boolean);
    const ownIds = own.map(g => g.id);
    const rest = raw.filter(g => !ownIds.includes(g.id));
    groups = own.map(g => ({ ...g, own: true }));
    if (rest.length) {
      // Each team keeps its real conference name, so the picker can still say a team is in
      // the Mountain West even though the chip reads "Group of 5".
      groups.push({
        id: cg.rest.id, name: cg.rest.label, title: cg.rest.title,
        teams: rest.flatMap(g => g.teams.map(t => ({ ...t, conf: g.name }))),
      });
    }
    for (const ex of cg.extra || []) {
      const tree = (extraRaw || {})[ex.id] || [];
      if (!tree.length) continue;
      groups.push({
        id: ex.id, name: ex.label,
        teams: tree.flatMap(g => g.teams.map(t => ({ ...t, conf: g.name }))),
      });
    }
    // A bucket with no roster: anything in the feed that is in none of the trees above.
    // In college basketball that is the D2/D3/NAIA opponents the D1 feed carries.
    // ...unless an `extra` already created a group with that id, which Div 2 now does for
    // football. Two chips both reading "Div 2" would be absurd; the stragglers just join it.
    if (cg.unknown && !groups.some(g => g.id === cg.unknown.id)) {
      groups.push({ id: cg.unknown.id, name: cg.unknown.label, title: cg.unknown.title, teams: [] });
    }
  } else {
    groups = raw;
  }
  /* A league whose standings tree comes back EMPTY — college lacrosse and college soccer do,
   * at every level and param tried — gets one bucket named after itself. That keeps it off the
   * filter chips, since one group is nothing to filter by, while still giving the Favorite
   * Teams picker somewhere to put the teams rememberTeams() finds in the games. Without it
   * those leagues could not be favourited at all. */
  if (!groups.length && !L.format) groups = [{ id: 'all', name: L.label, teams: [], seeded: true }];
  groups = groups.map(g => ({
    ...g,
    short: shortGroupName(g.name),
    teams: g.teams.map(t => ({ ...t, conf: t.conf || g.name })),
  }));
  groupsByLeague[lg] = groups;
  const map = new Map();
  for (const g of groups) for (const t of g.teams) map.set(t.id, g.id);
  teamGroup[lg] = map;
  seedDefaultFilters(lg);
}

// The group a team belongs to. A college team in none of the trees is non-D1 rather than
// unfilterable, which is what gives those games a chip of their own.
function groupIdFor(lg, teamId) {
  const map = teamGroup[lg];
  if (!map) return null;
  const hit = map.get(teamId);
  if (hit) return hit;
  const cg = LEAGUES[lg].collegeGroups;
  return cg && cg.unknown ? cg.unknown.id : null;
}

// College leagues start narrow and let the user opt in: football on the Power 4, basketball
// on the five majors, both plus ranked and starred games. That is what the two single-sport
// apps already do, and it is deliberate - a full college slate is 70+ games. The 'all'
// sentinel cannot express it, so the first time groups load for an untouched league the
// sentinel is replaced by the league's declared starting set.
function seedDefaultFilters(lg) {
  const L = LEAGUES[lg];
  // Tennis: the draws it starts on, which for both tours is singles only.
  if (L.draws) {
    const f = filtersFor(lg);
    if (!f.has('all')) return;
    f.delete('all');
    for (const id of L.drawsOn || []) f.add(id);
    lset(lg, 'filters_v2', [...f]);
    return;
  }
  const cg = L.collegeGroups;
  if (!cg || !cg.defaultOn) return;
  const f = filtersFor(lg);
  if (!f.has('all')) return;                 // the user has already chosen; leave it alone
  f.delete('all');
  // 'own' means "whichever conferences the registry named", resolved against the live tree —
  // the only thing a league that names them by NAME rather than by id can say here.
  const start = cg.defaultOn === 'own'
    ? (groupsByLeague[lg] || []).filter(g => g.own).map(g => g.id)
    : cg.defaultOn;
  for (const id of start) f.add(id);
  f.add('fav');
  if (LEAGUES[lg].hasRankings) f.add('top25');
  lset(lg, 'filters_v2', [...f]);
}

// Whether the user has narrowed this league themselves. Seeding a default-off group (FCS)
// must not make the summary claim they filtered something.
// Is this chip switched on? 'all' means every chip, which is how a fresh league starts.
function chipOn(lg, id) {
  const f = filtersFor(lg);
  return f.has('all') || f.has(id);
}
const userFiltered = lg => !!lget(lg, 'filters_touched', false);
function markFiltered(lg) { lset(lg, 'filters_touched', true); }

async function loadGroups(lg) {
  // Golf has no conferences and its standings endpoint returns an empty tree anyway, so
  // without this every refresh fires a pointless request per golf league.
  if (LEAGUES[lg].format === 'leaderboard') return;
  if (groupsByLeague[lg] || groupsLoading.has(lg)) return;
  /* Tennis filters by DRAW rather than by conference, and the draws are declared in the
   * registry, so there is nothing to fetch — its standings endpoint returns nothing anyway.
   * The buckets start empty and the Favorite Players list fills from the matches. */
  const draws = LEAGUES[lg].draws;
  if (draws) {
    groupsByLeague[lg] = draws.map(d => ({ id: d.id, name: d.label, short: d.label, teams: [] }));
    teamGroup[lg] = new Map();
    seedDefaultFilters(lg);
    renderFilters();
    return;
  }
  const cached = lget(lg, 'groups', null);
  // A cache written before this league gained an extra tree (FCS) has no `extra`, and would
  // otherwise keep that chip missing for a week. Treat it as stale.
  const wantsExtra = (((LEAGUES[lg].collegeGroups || {}).extra) || []).some(e => e.param);
  const usable = cached && cached.raw && (!wantsExtra || cached.extra);
  if (usable && Date.now() - cached.at < GROUPS_TTL_MS) {
    applyGroups(lg, cached.raw, cached.extra);
    renderFilters();
    return;
  }
  groupsLoading.add(lg);
  try {
    const L = LEAGUES[lg];
    // Only extras that name their own tree. An extra WITHOUT a `param` (sub-D1 basketball,
    // which has no usable standings endpoint) must be skipped here: standingsUrl falls back
    // to the league's own param, so asking for it returned the whole of Division I and
    // loaded it into the Div 2 bucket — every D1 team then filtered as Div 2.
    const extras = ((L.collegeGroups && L.collegeGroups.extra) || []).filter(e => e.param);
    const [raw, ...extraTrees] = await Promise.all([
      ESPN.fetchGroups(L),
      ...extras.map(e => ESPN.fetchGroups(L, e.param).catch(() => [])),
    ]);
    const extra = {};
    extras.forEach((e, i) => { extra[e.id] = extraTrees[i] || []; });
    lset(lg, 'groups', { at: Date.now(), raw, extra });
    applyGroups(lg, raw, extra);
    renderFilters();
    render();
  } catch { /* leave the league unfiltered rather than empty */ }
  finally { groupsLoading.delete(lg); }
}

// A league with one group (a flat table like the Premier League) has nothing to filter by.
const hasGroups = lg => (groupsByLeague[lg] || []).length > 1;

const filterState = {};  // lg -> Set of group ids, plus 'fav' and 'top25'
function filtersFor(lg) {
  if (!filterState[lg]) {
    const saved = lget(lg, 'filters_v2', null);
    filterState[lg] = new Set(saved || []);
    if (!saved) filterState[lg].add('all');   // 'all' means "nothing excluded yet"
  }
  return filterState[lg];
}
function passesFilters(g) {
  const lg = g.league;
  // Golf has no conferences to filter by, and a tournament has no home/away to look up.
  if (isBoard(g)) return true;
  const f = filtersFor(lg);
  if (f.has('all')) return true;
  if (f.has('fav') && isFavoriteGame(g)) return true;
  if (f.has('top25') && (isTopRanked(lg, g.home) || isTopRanked(lg, g.away))) return true;
  // A tennis match belongs to a DRAW, which it carries itself — there are no teams to look up
  // in a tree, and tennis has no tree.
  if (g.draw) return f.has(g.draw);
  if (!hasGroups(lg)) return true;
  if (!teamGroup[lg]) return true;
  return f.has(groupIdFor(lg, g.home.id)) || f.has(groupIdFor(lg, g.away.id));
}
function toggleFilter(lg, key) {
  const f = filtersFor(lg);
  if (f.has('all')) {
    // Leaving "everything" for the first time: start from every chip on, then drop this one.
    f.delete('all');
    for (const g of groupsByLeague[lg] || []) f.add(g.id);
    f.add('fav');
    if (LEAGUES[lg].hasRankings) f.add('top25');
  }
  if (f.has(key)) f.delete(key); else f.add(key);
  if (![...f].some(k => k !== 'fav' && k !== 'top25')) f.add('all');  // never an empty board
  lset(lg, 'filters_v2', [...f]);
  markFiltered(lg);
  renderFilters();
  // Most chips only hide games we already hold, so a re-render is enough. A chip with its
  // own FEED is different: its games were never fetched, so without this they do not appear
  // until the next poll comes round a minute later — which reads as the chip being broken.
  if (feedChip(lg, key)) refresh(); else render();
}

// Does this chip control a division that is fetched separately?
function feedChip(lg, key) {
  return (((LEAGUES[lg].collegeGroups || {}).extra) || []).some(ex => ex.feed && ex.id === key);
}
function resetFilters(lg) {
  filterState[lg] = new Set(['all']);
  lset(lg, 'filters_v2', ['all']);
  lset(lg, 'filters_touched', false);
  seedDefaultFilters(lg);
  renderFilters();
  render();
}

/* ---------- game math ----------
 * Each sport reports time differently, so everything below funnels into two shared numbers:
 * `fractionLeft` (how much of the game is still to play, 0..1) and `tierOf`.
 */
// Golf is a leaderboard, not a matchup, so the few places that reach into home/away have to
// ask first. This is the only flag the rest of the app branches on.
const isBoard = g => g.format === 'leaderboard';
// Team match play: a golf event that is a head-to-head game, not a leaderboard.
const isMatch = g => g.format === 'match';
/* Volleyball and tennis: head-to-head, but "first to N sets" rather than a clock. The score
 * on the card is SETS and the points or games of the set being played live in `lines`, which
 * is what both the tier rule and the within-tier ordering read. */
const isSets = g => L_OF(g).clock === 'sets' || L_OF(g).clock === 'tennis';
// A tennis match, which is the one league shape that comes out of a tournament event.
const isDraw = g => g.format === 'match-set';

// First place against second, and nothing else — people care who wins the thing, not who
// comes fifth. A tie for the lead is a margin of zero, which is correct: nothing separates
// them, and it happens on about a quarter of all final-round holes.
function leadMargin(g) {
  const ps = g.players || [];
  if (ps.length < 2) return 0;
  const sorted = ps.map(p => p.score).filter(v => typeof v === 'number').sort((a, b) => a - b);
  return sorted.length < 2 ? 0 : sorted[1] - sorted[0];
}

function diff(g) {
  if (isBoard(g)) return leadMargin(g);
  return Math.abs(g.home.score - g.away.score);
}
function isLive(g) { return g.state === 'in'; }
const L_OF = g => LEAGUES[g.league];

function isBreak(g) {
  const L = L_OF(g);
  if (g.state !== 'in') return false;
  if (/HALFTIME/.test(g.statusName)) return true;
  if (L.clock === 'down' && L.breakAfter) return g.period === L.breakAfter && g.clock === 0;
  return false;
}
function isEndOfPeriod(g) { return g.state === 'in' && /END_PERIOD|END_OF/.test(g.statusName); }

// Minutes of soccer played. ESPN's displayClock reads like "67'" or "90'+8'", so the leading
// number is the minute; the stoppage-time addition is deliberately ignored.
function soccerMinute(g) {
  const m = /(\d+)/.exec(g.displayClock || '');
  if (m) return Number(m[1]);
  return g.period >= 2 ? 45 : 0;
}

// Outs already recorded. The only way a clockless sport can say how much is left.
function outsDone(g) {
  const L = L_OF(g);
  const b = g.bases || {};
  const inning = Math.max(1, g.period || 1);
  const halves = (inning - 1) * 2 + (b.topHalf === false ? 1 : 0);
  return halves * L.outsPerInning + (typeof b.outs === 'number' ? b.outs : 0);
}

/* ---- "first to N sets": volleyball and tennis ----
 * The score on a sets card IS the set count — ESPN puts sets won in `score` for volleyball,
 * and for tennis we count them off the per-set winner flags — so `diff` already gives the set
 * lead. What the tier rule and the within-tier ordering also want is the set being PLAYED,
 * which is the entry in `lines` just past the sets already decided.
 */
function setsToWin(g) {
  const L = L_OF(g);
  return L.setsToWin || Math.ceil((g.bestOf || 3) / 2);
}
// Points (volleyball) or games (tennis) in the set being played. Null between sets.
function currentSet(g) {
  const i = g.home.score + g.away.score;
  const h = ((g.lines || {}).home || [])[i], a = ((g.lines || {}).away || [])[i];
  if (h == null && a == null) return null;
  return { home: h || 0, away: a || 0, index: i };
}
// How far through the set being played we are, 0..1. Tennis is six games; volleyball is 25,
// or 15 in a deciding fifth. Both ignore that a set can run past its target.
function setFraction(g) {
  const L = L_OF(g), cur = currentSet(g);
  if (!cur) return 0;
  const target = L.clock === 'tennis' ? 6
    : (cur.index === (L.regPeriods - 1) ? L.lastSetPoints : L.setPoints);
  return Math.min(1, Math.max(cur.home, cur.away) / target);
}
/* Is the side that leads on SETS also running away with the set being played? That is the one
 * thing that pushes a sets match a band deeper. If the TRAILING side is the one running away
 * with the current set nothing happens, which is right: that is a comeback, not a rout. */
function runawaySet(g) {
  const t = L_OF(g).tier;
  if (!t.runaway) return false;
  const cur = currentSet(g);
  if (!cur) return false;
  const lead = g.home.score > g.away.score ? cur.home - cur.away : cur.away - cur.home;
  return lead >= t.runaway;
}

function fractionLeft(g) {
  const L = L_OF(g);
  if (g.state === 'post') return 0;
  if (g.state !== 'in') return 1;
  // Golf: how much of TODAY'S round is left, since broadcastMinutes is one day's coverage.
  // The last group on the course decides when the telecast ends, which is what `holesLeft`
  // already measures.
  /* Golf: how much of TODAY'S round is left, since broadcastMinutes is one day's coverage.
   * Where the tour sends no holes — the DP World Tour never does, the LPGA mostly does not —
   * there is no in-round progress to read, so fall back to the event's own date window, the
   * same signal team match play uses. Without this those tournaments reported zero holes left
   * and sorted as though they were about to finish, for four days. */
  if (isBoard(g)) {
    if (g.holesKnown) return Math.max(0, Math.min(1, g.holesLeft / (L.holes || 18)));
    return windowFractionLeft(g);
  }
  /* Team match play carries no progress at all — no linescores, no session, period is always
   * 1 — so the only honest signal is where we are in the event's own window. It runs three or
   * four days, which puts the Sunday singles near the end and sorts them up the board. */
  if (isMatch(g)) return windowFractionLeft(g);
  /* Sets sports measure what is left as the MINIMUM the match can still run: the sets the
   * leader still needs, less how far the current set has got, over the whole minimum length.
   * So 2-1 up in the fourth set reads as nearly over even though a fifth set may follow —
   * exactly the convention baseball already uses, where the bottom of the ninth is nearly
   * over whether or not extra innings are coming. */
  if (isSets(g)) {
    const need = setsToWin(g);
    const ahead = Math.max(g.home.score, g.away.score);
    const decided = g.home.score + g.away.score;
    const total = decided + (need - ahead);
    if (total <= 0) return 0;
    return Math.max(0, Math.min(1, ((need - ahead) - setFraction(g)) / total));
  }
  if (L.clock === 'up') return Math.max(0, (L.regMinutes - soccerMinute(g)) / L.regMinutes);
  if (L.clock === 'innings') {
    const total = L.regPeriods * 2 * L.outsPerInning;
    return Math.max(0, (total - outsDone(g)) / total);
  }
  const reg = L.regPeriods * L.periodSeconds;
  if (g.period > L.regPeriods) return 0;              // overtime: regulation is spent
  if (g.period <= 0) return 1;
  const secs = isBreak(g) ? (L.regPeriods - g.period) * L.periodSeconds
                          : (L.regPeriods - g.period) * L.periodSeconds + g.clock;
  return Math.max(0, Math.min(1, secs / reg));
}

/* The cross-sport ordering key: HOW FAR THROUGH the game is, as a fraction, so the same point
 * in two different sports sorts the same. Half time is half time whether it is the NFL or
 * college basketball; an NFL game starting the fourth quarter and a college basketball game
 * with ten minutes left are both three quarters done and sit together.
 *
 * Changed from estimated real minutes remaining on 2026-12-05 at Zane's call. That key read
 * "how long until this is over in wall-clock terms", which sounds equivalent but is not: an
 * NFL broadcast runs 185 minutes against college basketball's 122, so an NFL game always had
 * more minutes left than a basketball game at the same stage and always sorted behind it.
 *
 * This carries the whole ordering inside a tier, because Zane chose pure equal footing: there
 * is no per-league prominence weight, by decision. Do not add one.
 */
// How far through a multi-day event we are, by its own start and end. The only progress
// signal available for team match play and for tours that send no hole detail.
function windowFractionLeft(g) {
  const w = g.window;
  if (!w || !(w.end > w.start)) return 0.5;
  return Math.max(0, Math.min(1, (w.end - Date.now()) / (w.end - w.start)));
}

function throughFraction(g) {
  if (g.state !== 'in') return 1;
  return 1 - fractionLeft(g);
}

// No longer part of the ordering, but still the honest answer to "how long is left to watch",
// which the hint line and the legend both want.
function realMinutesLeft(g) {
  if (g.state !== 'in') return 0;
  return fractionLeft(g) * L_OF(g).broadcastMinutes;
}

// Minutes still on the clock, for basketball's reach curve. In overtime this reads the
// overtime clock rather than 0, or reach would collapse to a single possession.
function minutesLeftForReach(g) {
  const L = L_OF(g);
  if (g.state !== 'in') return 0;
  if (g.period > L.regPeriods) return g.clock / 60;
  return fractionLeft(g) * L.regPeriods * L.periodSeconds / 60;
}

function reachOf(g) {
  const L = L_OF(g), R = L.reach;
  const total = g.home.score + g.away.score;
  return Math.max(Math.min(
    Math.max(total / R.div, R.floor),
    R.cap,
    R.perMin * minutesLeftForReach(g) + R.base), 1);
}

/* The tier a game sits in. Basketball's is sticky — it only moves once the game clears the
 * next line by `slack`, so one basket either side of a boundary cannot make a card jump back
 * and forth. In-memory only: after a reload a game starts from its true tier, which is where
 * the hysteresis would have settled anyway.
 */
const bandState = new Map();
function reachTier(g) {
  const L = L_OF(g), R = L.reach, t = L.tier;
  const slot = band => (band < t.bands ? band : t.bottomSlot);
  if (diff(g) <= R.always) { bandState.set(g.id, 1); return 1; }
  const a = Math.max(diff(g), 0.5) / reachOf(g);
  let raw = R.cuts.length + 1;
  for (let i = 0; i < R.cuts.length; i++) if (a <= R.cuts[i]) { raw = i + 1; break; }
  const prev = bandState.get(g.id);
  if (prev === undefined) { bandState.set(g.id, raw); return slot(raw); }
  let band = prev;
  if (raw < prev) {
    if (a <= R.cuts[raw - 1] * (1 - R.slack)) band = raw;
  } else if (raw > prev) {
    const line = prev <= R.cuts.length ? R.cuts[prev - 1] : Infinity;
    if (a >= line * (1 + R.slack)) band = raw;
  }
  bandState.set(g.id, band);
  return slot(band);
}

function tierOf(g) {
  const L = L_OF(g), t = L.tier;
  if (t.rule === 'reach') return reachTier(g);
  const m = diff(g);
  // 'strokes': Tier 1 is within `unit` of the lead, and every tier above is another `unit`.
  // Unlike 'one-score' this counts from zero rather than rounding up, so 0-2 is Tier 1,
  // 3-4 Tier 2, 5-6 Tier 3 and so on.
  /* 'sets'   : volleyball. The band is the set lead plus one — level is Tier 1, one set up is
   *            Tier 2, two sets up is Tier 3 — and two sets up goes one deeper still when the
   *            leader is also running away with the set being played.
   * 'tennis'  : the same idea, except a one-set lead splits on the set being played, and how
   *            far it splits depends on the match length. One set down in a best of three
   *            with the next set going away too is as good as over; in a best of five it is
   *            not, so that case sits a band higher.
   */
  if (t.rule === 'sets') {
    let band = Math.min(m + 1, t.bands);
    if (band === t.bands - 1 && runawaySet(g)) band = t.bands;
    return band < t.bands ? band : t.bottomSlot;
  }
  if (t.rule === 'tennis') {
    const band = m === 0 ? 1
      : m >= 2 ? t.bands
      : !runawaySet(g) ? 2
      : (g.bestOf === 3 ? t.bands : 3);
    return band < t.bands ? band : t.bottomSlot;
  }
  const band = t.rule === 'tie' ? Math.min(m + 1, t.bands)
    : t.rule === 'strokes' ? Math.min(t.bands, m <= t.unit ? 1 : 2 + Math.floor((m - t.unit - 1) / t.unit))
    : Math.min(Math.max(1, Math.ceil(m / t.unit)), t.bands);
  return band < t.bands ? band : t.bottomSlot;
}

// What goes on the card: the margin in that sport's own words, not the tier number.
function tierLabel(g) {
  const L = L_OF(g), m = diff(g);
  if (m === 0) return isBoard(g) ? 'Tied lead' : 'Tied';
  const n = Math.ceil(m / (L.unitDiv || 1));
  // Match play counts points, not strokes, even though it shares golf's tier rule.
  const unit = isMatch(g) && L.matchUnitName ? L.matchUnitName : L.unitName;
  // "poss" is already plural-ish; without this it reads "4 posss".
  const plural = n === 1 || /s$/.test(unit) ? '' : 's';
  return `${n} ${unit}${plural}`;
}

// How one-sided the matchup looked beforehand, 0 (coin flip) to 1 (lock. Used to sort
// Upcoming. Derived from the moneyline, which exists in every league, rather than the point
// spread, which is only a real number in football and basketball.
function pregameEdge(g) {
  if (isBoard(g)) return 0.5;          // no line on a tournament; sorts between the extremes
  const p = g.fav && g.fav.prob;
  if (p) return Math.abs(p.home - p.away);
  if (g.fav && typeof g.fav.points === 'number') return Math.min(1, g.fav.points / 28);
  return 1;
}

function isDelayed(g) {
  return g.state !== 'post' && /DELAY|SUSPEND|HALT|POSTPONE|CANCEL/.test(g.statusName);
}
// ESPN flags games "in progress" before they actually start, so without this a 0-0 game
// rockets to the top of the board as a tie.
function isNewGame(g) {
  const L = L_OF(g);
  if (!isLive(g)) return false;
  if (isBoard(g)) return false;         // a tournament is never "just tipped off"
  if (L.clock === 'down') return g.period <= 1 && g.clock >= (L.newGameSeconds || 0);
  if (L.clock === 'up') return soccerMinute(g) <= 3;
  if (L.clock === 'innings') return (g.period || 1) <= 1 && outsDone(g) < 3;
  if (isSets(g)) {
    const cur = currentSet(g);
    const early = L.clock === 'tennis' ? 1 : 4;
    return (g.home.score + g.away.score) === 0 && (!cur || Math.max(cur.home, cur.away) <= early);
  }
  return false;
}
// Around a period break ESPN flips the clock between 0:00 and the full period length and the
// period number can lag or lead, which scrambles the time-left maths. Games in that state
// keep whatever spot they already had.
function isClockUnstable(g) {
  const L = L_OF(g);
  if (isBoard(g)) return false;
  if (L.clock !== 'down' || !isLive(g)) return false;
  if (g.period < 1 || g.period > L.regPeriods || isBreak(g)) return false;
  return g.clock === 0 || g.clock === L.periodSeconds;
}

function winner(g) {
  if (isBoard(g)) return null;
  return g.state === 'post' && g.home.score !== g.away.score
    ? (g.home.score > g.away.score ? g.home : g.away) : null;
}
function bestRanks(g) {
  if (isBoard(g)) return [99, 99];
  const r = t => { const i = rankInfo(g.league, t); return i && !i.level ? i.rank : 99; };
  return [r(g.home), r(g.away)].sort((a, b) => a - b);
}

/* Inside a tier, two sets matches are separated by the set being PLAYED, because that is
 * where the tension actually is: 2-2 at 13-13 in the fifth is not 2-2 at 2-9. Zero in every
 * other sport, so it never changes an ordering that already worked. */
function innerMargin(g) {
  if (!isSets(g)) return 0;
  const cur = currentSet(g);
  return cur ? Math.abs(cur.home - cur.away) : 0;
}

function compareGames(a, b) {
  const bucket = g => (g.state === 'in' ? 0 : g.state === 'pre' ? 1 : 2);
  const ba = bucket(a), bb = bucket(b);
  if (ba !== bb) return ba - bb;
  const fav = isFavoriteGame(b) - isFavoriteGame(a);
  if (ba === 0) {
    // Live: starred first, then tier, then FURTHEST THROUGH the game, then margin.
    // a.tier is set once per render, not here: the comparator runs many times per sort.
    return fav || a.tier - b.tier
      || throughFraction(b) - throughFraction(a) || diff(a) - diff(b)
      || innerMargin(a) - innerMargin(b);
  }
  if (ba === 1) {
    // Upcoming: kickoff, then the tightest matchup, then the best-ranked one.
    const [a1, a2] = bestRanks(a), [b1, b2] = bestRanks(b);
    return fav || a.date - b.date || pregameEdge(a) - pregameEdge(b) || a1 - b1 || a2 - b2;
  }
  return fav || b.date - a.date;   // Final: most recent first
}

/* ---------- alerts and watches ----------
 * Ported from the college football app. Two flashing alerts, four live edges, four final
 * edges, plus delayed and new-game. Football's numbers are that app's constants unchanged.
 *
 * Everything "close" is TIER 1 rather than a fixed margin, so each sport gets its own notion
 * of close for free: within 8 in football, a tie in hockey and soccer, and in basketball
 * whatever the reach curve says given the clock.
 */
const A_OF = g => L_OF(g).alerts || {};
const through = g => 1 - fractionLeft(g);

// Timing windows, as a share of the game. `late` is the Late Close Game window, `lastPart`
// how late an upset ALERT is, `opening` the point after which the watches arm.
const isLateWindow = g => isLive(g) && fractionLeft(g) <= (A_OF(g).late ?? 0);
const isLastPart   = g => isLive(g) && fractionLeft(g) <= (A_OF(g).lastPart ?? 0);
const pastOpening  = g => isLive(g) && fractionLeft(g) <= (A_OF(g).opening ?? 1);

// Who the market liked, and by how much. Football and basketball have a real point spread;
// everywhere else the line is a fixed puck/run/goal line and means nothing, so the
// moneyline-implied probability stands in.
function favSide(g) {
  const f = g.fav;
  if (!f) return null;
  if (f.favId) return f.favId === g.home.id ? g.home : g.away;
  if (f.prob) return f.prob.home >= f.prob.away ? g.home : g.away;
  return null;
}
function favStrongEnough(g, spreadKey, probKey) {
  const a = A_OF(g), f = g.fav;
  if (!f || a.noLine) return false;
  if (a[spreadKey] != null) return typeof f.points === 'number' && f.points > a[spreadKey];
  if (a[probKey] != null) return !!f.prob && Math.max(f.prob.home, f.prob.away) >= a[probKey];
  return false;
}
// The line said toss-up. Inverted sense, so the test is "nobody was strongly favoured".
function lineWasClose(g) {
  const a = A_OF(g), f = g.fav;
  if (!f || a.noLine) return false;
  if (a.closeLine != null) return typeof f.points === 'number' && f.points <= a.closeLine;
  if (a.closeLineProb != null) return !!f.prob && Math.max(f.prob.home, f.prob.away) < a.closeLineProb;
  return false;
}
const favLosing = g => {
  const fav = favSide(g);
  if (!fav) return false;
  const dog = fav === g.home ? g.away : g.home;
  return fav.score < dog.score;
};

/* The biggest lead either side has held. Rebuilt from the per-period line scores on every
 * refresh, so it survives a cold start rather than only counting what happened while the app
 * was open — the same trick the college football app uses. */
const peakLeads = store.get('peaks', {});
function notePeak(g, teamId, lead) {
  const cur = peakLeads[g.id];
  if (!cur || lead > cur.lead) peakLeads[g.id] = { teamId, lead, at: Date.now() };
}
function trackPeakLeads(list) {
  for (const g of list) {
    if (isBoard(g) || g.state === 'pre') continue;
    const hl = (g.lines || {}).home || [], al = (g.lines || {}).away || [];
    let h = 0, a = 0;
    /* In a sets sport `lines` holds the POINTS of each set, not a running score, so summing
     * them would record a peak lead of twenty-odd points in a sport whose score tops out at
     * three. The running figure that means anything is sets won, counted over the sets
     * already DECIDED — the set in progress has no winner yet. */
    if (isSets(g)) {
      const decided = g.home.score + g.away.score;
      for (let i = 0; i < Math.min(decided, hl.length, al.length); i++) {
        if (hl[i] > al[i]) h++; else if (al[i] > hl[i]) a++;
        if (h !== a) notePeak(g, h > a ? g.home.id : g.away.id, Math.abs(h - a));
      }
    } else for (let i = 0; i < Math.min(hl.length, al.length); i++) {
      h += hl[i]; a += al[i];
      if (h !== a) notePeak(g, h > a ? g.home.id : g.away.id, Math.abs(h - a));
    }
    if (g.home.score !== g.away.score) {
      notePeak(g, g.home.score > g.away.score ? g.home.id : g.away.id, diff(g));
    }
    if (!peakLeads[g.id]) peakLeads[g.id] = { teamId: null, lead: 0, at: Date.now() };
  }
  const cutoff = Date.now() - 7 * 24 * 3600 * 1000;
  for (const id of Object.keys(peakLeads)) if ((peakLeads[id].at || 0) < cutoff) delete peakLeads[id];
  for (const id of Object.keys(comebackState)) if ((comebackState[id].at || 0) < cutoff) delete comebackState[id];
  store.set('peaks', peakLeads);
}
/* What tier a given margin WOULD be. Used where a comeback is measured in tiers rather than
 * points, and for the final-game tests, which ask about a margin other than the current one.
 * Deliberately not reachTier(): that one carries hysteresis keyed to the live game, which is
 * right for the board and wrong for "what would 20 points have been". The cuts live on
 * L.reach, not L.tier. */
function tierOfMargin(g, m) {
  const L = L_OF(g), t = L.tier;
  if (t.rule === 'reach') {
    const R = L.reach;
    if (m <= R.always) return 1;
    const a = Math.max(m, 0.5) / (reachOf(g) || R.cap);
    let raw = R.cuts.length + 1;
    for (let i = 0; i < R.cuts.length; i++) if (a <= R.cuts[i]) { raw = i + 1; break; }
    return raw < t.bands ? raw : t.bottomSlot;
  }
  // The two sets rules ask about a HYPOTHETICAL margin, so the live-set refinement that
  // tierOf applies has nothing to read and is deliberately left out here.
  const band = (t.rule === 'tie' || t.rule === 'sets') ? Math.min(m + 1, t.bands)
    : t.rule === 'tennis' ? (m === 0 ? 1 : m >= 2 ? t.bands : 2)
    : t.rule === 'strokes' ? Math.min(t.bands, m <= t.unit ? 1 : 2 + Math.floor((m - t.unit - 1) / t.unit))
    : Math.min(Math.max(1, Math.ceil(m / t.unit)), t.bands);
  return band < t.bands ? band : t.bottomSlot;
}

/* ---- the twelve ---- */

// FLASHING. Tier 1 inside the late window.
const isLateClose = g => isLateWindow(g) && tierOf(g) === 1;
// FLASHING. The favourite is losing, late.
const isUpsetAlert = g => isLastPart(g) && favStrongEnough(g, 'upsetSpread', 'upsetProb') && favLosing(g);

// EDGE. Same test, any time after the opening passage.
const isUpsetWatch = g => pastOpening(g) && favStrongEnough(g, 'upsetSpread', 'upsetProb') && favLosing(g);
// EDGE. Tier 1 between two ranked teams. Needs a poll, so football and basketball only.
const isRankedClose = g =>
  pastOpening(g) && tierOf(g) === 1 && L_OF(g).hasRankings
  && isTopRanked(g.league, g.home) && isTopRanked(g.league, g.away);
// EDGE. Someone is up a lot and the line said it would be tight.
const isBlowoutWatch = g => isLive(g) && !A_OF(g).noLine && lineWasClose(g) && tierOf(g) >= 3;

/* EDGE. A big lead given back. Any time, at Zane's call — the shrink itself is the signal,
 * not when it happens. Off for golf entirely: a leaderboard is not head to head and it
 * churns all weekend, so a "comeback" there is just normal play. */
function comebackQualifies(g) {
  const a = A_OF(g);
  if (!isLive(g) || isBoard(g) || a.noLine) return false;
  if (tierOf(g) > 2) return false;                       // must be back to Tier 2 or better
  const peak = peakLeads[g.id];
  if (!peak || !peak.teamId) return false;
  const leadNow = peak.teamId === g.home.id ? g.home.score - g.away.score
                                            : g.away.score - g.home.score;
  if (a.comebackShrinkTiers != null) {
    return tierOfMargin(g, peak.lead) - tierOfMargin(g, Math.max(0, leadNow)) >= a.comebackShrinkTiers;
  }
  return peak.lead - leadNow >= a.comebackShrink;
}
// Switches off if the comeback stalls: the closest tier reached is tracked, and the moment
// the tier climbs back the watch drops. It re-arms only if the game later gets closer than
// the last run ever was.
const comebackState = store.get('cb', {});
function isComebackWatch(g) {
  const st = comebackState[g.id] || { on: false, minTier: Infinity, at: Date.now() };
  const t = tierOf(g);
  if (!comebackQualifies(g)) st.on = false;
  else if (st.on) {
    if (t < st.minTier) st.minTier = t;
    else if (t > st.minTier) st.on = false;
  } else if (t < st.minTier) { st.on = true; st.minTier = t; }
  st.at = Date.now();
  comebackState[g.id] = st;
  return st.on;
}

/* ---- finals ---- */
const finalWinner = g => (g.state === 'post' && !isBoard(g) && g.home.score !== g.away.score)
  ? (g.home.score > g.away.score ? g.home : g.away) : null;

/* A finished tournament's winner, and how far back they were going into the final round.
 * Golf has no opponent, so the final indicators that need one — upset and close call — stay
 * off; these two do not need one and were simply never wired up. */
function boardWinner(g) {
  if (!isBoard(g) || g.state !== 'post') return null;
  const ps = (g.players || []).filter(p => typeof p.score === 'number' && !p.note);
  if (ps.length < 2) return null;
  const best = Math.min(...ps.map(p => p.score));
  const winners = ps.filter(p => p.score === best);
  return winners.length === 1 ? winners[0] : null;   // a tie is a playoff, not a win
}
// How many strokes the winner was behind with a round to play. Needs four rounds of data.
function boardComebackFrom(g) {
  const w = boardWinner(g);
  if (!w) return null;
  const after3 = p => {
    const r = (p.rounds || []).slice(0, 3);
    return r.length === 3 && r.every(x => typeof x === 'number') ? r.reduce((a, b) => a + b, 0) : null;
  };
  const mine = after3(w);
  if (mine === null) return null;
  const all = (g.players || []).map(after3).filter(x => x !== null);
  if (!all.length) return null;
  return mine - Math.min(...all);
}
const isUpsetWin = g => {
  const w = finalWinner(g), fav = favSide(g);
  return !!w && !!fav && favStrongEnough(g, 'upsetSpread', 'upsetProb') && w !== fav;
};
function isComebackWin(g) {
  const a = A_OF(g);
  /* Golf measures this over the FINAL ROUND, not the whole tournament: a leaderboard churns
   * for four days, so "trailed at some point" would catch almost every winner. Trailing by
   * five with a round to play is 2.4% of 2026 events — rare enough to mean something. */
  if (isBoard(g)) {
    const back = boardComebackFrom(g);
    return back !== null && back >= (a.trailed ?? Infinity);
  }
  const w = finalWinner(g), peak = peakLeads[g.id];
  if (!w || !peak || !peak.teamId || peak.teamId === w.id) return false;
  if (a.trailedTiers != null) return tierOfMargin(g, peak.lead) >= a.trailedTiers;
  return peak.lead >= (a.trailed ?? Infinity);
}
// A big favourite survived by a single tier.
function isCloseCall(g) {
  const a = A_OF(g), w = finalWinner(g), fav = favSide(g), f = g.fav;
  if (!w || !fav || w !== fav || a.noLine || !f) return false;
  const big = a.bigFavBy != null ? (typeof f.points === 'number' && f.points >= a.bigFavBy)
            : (!!f.prob && Math.max(f.prob.home, f.prob.away) >= a.bigFavProb);
  return big && tierOfMargin(g, diff(g)) === 1;
}
/* Two halves, because the point is the SURPRISE and not the margin. Without the margin test
 * a big underdog winning by one point "beats the number" by its whole spread and reads as a
 * blowout; without the line test every mismatch qualifies.
 *
 * How the second half is measured depends on whether the sport HAS a spread. Football and
 * basketball do, so the margin is compared against it. Hockey, baseball and soccer do not —
 * their line is a fixed +/-1.5 or +/-0.5 and carries no information — so using it would be
 * arithmetic on a meaningless number. Those ask instead that the market called it close. */
function isBlowoutWin(g) {
  const a = A_OF(g), f = g.fav;
  /* Golf is the one sport where the margin alone is the whole story, because there is no
   * expected margin to beat — nobody is favoured to win a 150-man field by N strokes. And it
   * is rare on its own terms: the median winning margin in 2026 was 2 strokes and only 4.8%
   * of events were won by six or more, which is the same sort of rarity the other sports'
   * two-part test produces. */
  if (isBoard(g)) {
    const w = boardWinner(g);
    return !!w && a.blowoutMargin != null && diff(g) >= a.blowoutMargin;
  }
  const w = finalWinner(g);
  if (!w || a.blowoutMargin == null) return false;
  if (diff(g) < a.blowoutMargin) return false;
  /* Sets sports have no line, but a sweep on its own is nowhere near rare enough to mean
   * anything: 45% of NCAA women's volleyball matches are 3-0. So every set the winner took
   * has to have been a rout as well, which brings it to 5.9% — the same sort of rarity golf's
   * six-stroke win has. A set the winner LOST fails outright, so this also quietly requires
   * the sweep rather than testing for it separately. */
  if (a.blowoutSetBy != null) {
    const win = w === g.home ? (g.lines.home || []) : (g.lines.away || []);
    const lose = w === g.home ? (g.lines.away || []) : (g.lines.home || []);
    if (!win.length || win.length !== lose.length) return false;
    return win.every((v, i) => v - lose[i] >= a.blowoutSetBy);
  }
  /* `blowoutNoLine` is the same situation one sport down: a league ESPN does not price, in a
   * sport that otherwise has a line to beat. There is no market half of the test to apply, so
   * the margin is the whole of it — which is why each of those leagues carries its own
   * calibrated threshold in ALERT_OVERRIDE rather than the sport's. */
  if (a.noLine || a.blowoutNoLine) return true;
  if (a.blowoutOverLine != null && a.closeLine != null) { // a real point spread
    if (!f || typeof f.points !== 'number') return false;
    const fav = favSide(g);
    const projected = fav ? (w === fav ? f.points : -f.points) : 0;
    return diff(g) - projected >= a.blowoutOverLine;
  }
  return lineWasClose(g);
}

const WATCH_ORDER = ['upsetWatch', 'rankedClose', 'comeback', 'blowout'];
const FINAL_ORDER = ['upsetWin', 'comebackWin', 'closeCall', 'blowoutWin'];

function flagsFor(g) {
  const delayed = isDelayed(g);
  if (isBoard(g)) {
    // Golf: no line, so no upset, no blowout watch, no close call, no comeback watch.
    /* No line on a tournament, so no upset, no blowout WATCH and no close call. Comeback
     * watch is off too: a leaderboard churns all weekend, so a comeback in progress is just
     * normal play. The two finals below need no opponent and do apply — they were hardcoded
     * false here and so never fired at all, which made them dead code until 2026-12-07. */
    return { delayed, newGame: false,
      upset: false, close: !delayed && isLateClose(g),
      upsetWatch: false, rankedClose: false, comeback: false, blowout: false,
      upsetWin: false, closeCall: false,
      comebackWin: isComebackWin(g), blowoutWin: isBlowoutWin(g) };
  }
  return {
    delayed, newGame: !delayed && isNewGame(g),
    upset: !delayed && isUpsetAlert(g), close: !delayed && isLateClose(g),
    upsetWatch: !delayed && isUpsetWatch(g), rankedClose: !delayed && isRankedClose(g),
    comeback: !delayed && isComebackWatch(g), blowout: !delayed && isBlowoutWatch(g),
    upsetWin: isUpsetWin(g), comebackWin: isComebackWin(g),
    closeCall: isCloseCall(g), blowoutWin: isBlowoutWin(g),
  };
}

/* ---------- elements ---------- */
const byId = id => document.getElementById(id);
const els = {
  lists: { in: byId('list-live'), pre: byId('list-pre'), post: byId('list-post') },
  groups: { in: byId('group-live'), pre: byId('group-pre'), post: byId('group-post') },
  empty: byId('empty'), error: byId('error'), updated: byId('updated'), hint: byId('hint'),
  filters: byId('filters'), combinedFilters: byId('combined-filters'),
  confExpander: byId('conf-expander'), confGroups: byId('conf-groups'), confSummary: byId('conf-summary'),
  pickerDay: byId('picker-day'), pickerWeek: byId('picker-week'),
  dateSelect: byId('date-select'), datePrev: byId('date-prev'), dateNext: byId('date-next'),
  weekSelect: byId('week-select'),
  leagueBtn: byId('league-btn'), leagueLabel: byId('league-btn-label'), leagueMenu: byId('league-menu'),
  settingsBtn: byId('settings-btn'), refreshBtn: byId('refresh-btn'),
  panel: byId('panel'), panelBack: byId('panel-back'), panelClose: byId('panel-close'),
  panelTitle: byId('panel-title'), panelBody: byId('panel-body'), panelFoot: byId('panel-foot'),
};

function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"]/g,
    ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));
}

/* ---------- calendar ---------- */
let selectedDate = (() => {
  const d = new URLSearchParams(location.search).get('date');
  return d && /^\d{8}$/.test(d) ? d : null;
})();
let servedDate = null;
let calendarDates = [];
const weekSel = {};      // lg -> { week, seasontype }
const weekBlocks = {};   // lg -> calendar blocks from the feed

function localDateKey(d = new Date()) {
  return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
}
function shiftDate(key, days) {
  const d = new Date(`${key.slice(0, 4)}-${key.slice(4, 6)}-${key.slice(6, 8)}T12:00:00`);
  d.setDate(d.getDate() + days);
  return localDateKey(d);
}
function fmtDateKey(key) {
  const d = new Date(`${key.slice(0, 4)}-${key.slice(4, 6)}-${key.slice(6, 8)}T12:00:00`);
  const pretty = d.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' });
  return key === localDateKey() ? `Today · ${pretty}` : pretty;
}

// A combined board always uses a date, because the leagues on it do not share a calendar.
// A single week-based league uses its own week picker.
function usingWeeks() {
  const act = activeLeagues();
  return !combine && !favoritesView() && act.length === 1 && LEAGUES[act[0]].calendar === 'week';
}

function renderPickers() {
  const weeks = usingWeeks();
  els.pickerWeek.hidden = !weeks;
  els.pickerDay.hidden = weeks;
  if (weeks) renderWeekSelect(); else renderDateSelect();
}

function renderDateSelect() {
  const active = selectedDate || servedDate || localDateKey();
  els.datePrev.disabled = els.dateNext.disabled = false;
  const keys = [...new Set([...calendarDates, active, localDateKey()].filter(Boolean))].sort();
  els.dateSelect.innerHTML = keys.map(k =>
    `<option value="${k}"${k === active ? ' selected' : ''}>${esc(fmtDateKey(k))}</option>`).join('');
}

function renderWeekSelect() {
  const lg = activeLeagues()[0];
  const blocks = weekBlocks[lg] || [];
  if (!blocks.length) { els.weekSelect.innerHTML = '<option>Loading…</option>'; return; }
  const sel = weekSel[lg] || {};
  // Postseason entries are named rounds ("Wild Card", "Super Bowl"), never numbers, so the
  // label always comes from the feed rather than being formatted from the number.
  els.weekSelect.innerHTML = blocks.map(b => {
    const opts = b.weeks.map(w => {
      const value = `${b.seasontype}:${w.value}`;
      const on = sel.seasontype === b.seasontype && sel.week === w.value;
      return `<option value="${value}"${on ? ' selected' : ''}>${esc(w.label)}</option>`;
    }).join('');
    return `<optgroup label="${esc(b.label)}">${opts}</optgroup>`;
  }).join('');
}

/* ---------- fetching ---------- */
let games = [];
let lastFetched = null;
let pollTimer = null;
let inflight = false;
let refetchWanted = false;

async function checkForNewBuild() {
  try {
    const res = await fetch(`${VERSION_URL}?t=${Date.now()}`, { cache: 'no-store' });
    if (!res.ok) return;
    const { v } = await res.json();
    if (!v || v === APP_VERSION) return;
    if (sessionStorage.getItem('qbb_reloaded_for') === v) return;   // one attempt per build
    sessionStorage.setItem('qbb_reloaded_for', v);
    // Deliberately NOT location.reload(): the iOS home-screen app answers that from its
    // cached index.html, which still points at the old script.
    const url = new URL(location.href);
    url.searchParams.set('v', v);
    location.replace(url);
  } catch { /* offline */ }
}

async function fetchLeague(lg) {
  const L = LEAGUES[lg];
  const opt = {};
  if (usingWeeks() && activeLeagues()[0] === lg) {
    const sel = weekSel[lg];
    if (sel) { opt.week = sel.week; opt.seasontype = sel.seasontype; }
  } else {
    opt.date = selectedDate || localDateKey();
  }
  const data = await ESPN.fetchJson(ESPN.scoreboardUrl(L, opt));
  // Divisions that live on their own feed. Only fetched while their chip is on, so the
  // common case costs nothing — but without this their games are simply absent from the app.
  const extraFeeds = ((L.collegeGroups || {}).extra || []).filter(ex => ex.feed && chipOn(lg, ex.id));
  const extraEvents = (await Promise.all(extraFeeds.map(async ex => {
    try {
      const d = await ESPN.fetchJson(ESPN.scoreboardUrl(L, { ...opt, group: ex.feed }));
      return d.events || [];
    } catch { return []; }          // a missing division must not break the main board
  }))).flat();
  const cal = ESPN.parseCalendar(L, data);
  if (L.calendar === 'week') {
    weekBlocks[lg] = cal.blocks;
    if (!weekSel[lg] && cal.week) weekSel[lg] = { week: cal.week, seasontype: cal.seasontype };
  } else if (cal.dates) {
    for (const d of cal.dates) if (!calendarDates.includes(d)) calendarDates.push(d);
    calendarDates.sort();
    /* eventsDate is null for every pro league, and even where present it can name the NEXT
     * day with games — which is exactly the bug it caused: switching in or out of combined
     * mode picked up a league whose feed said "20261206" while the device said the 5th, the
     * picker jumped to tomorrow, and choosing today bounced straight back here.
     *
     * So it is only ever accepted as a hint about the PAST: ESPN still serving last night's
     * slate in the small hours is useful, ESPN pointing at the next day with games is not
     * today and must never win. */
    if (cal.served && !servedDate && cal.served <= localDateKey()) servedDate = cal.served;
  }
  const seen = new Set();
  // Every league but tennis gives one game per event. A tennis event is a whole tournament,
  // so parseEvent hands back an array there and this flattens whatever shape arrives.
  const out = [...(data.events || []), ...extraEvents]
    .filter(ev => !seen.has(String(ev.id)) && seen.add(String(ev.id)))
    .flatMap(ev => {
      const r = ESPN.parseEvent(L, ev, oddsCache);
      return !r ? [] : Array.isArray(r) ? r : [r];
    });
  /* `dates=` filters by EVENT, and a tennis event is the whole fortnight — asking for the
   * first Tuesday of the US Open came back with every match of the tournament, final
   * included, 190 of them across fifteen days. Every other league gets one game per event so
   * the question never arises. The matches carry their own dates, so the day is applied here
   * instead. */
  if (L.format === 'draws') {
    const want = opt.date || localDateKey();
    return out.filter(g => localDateKey(g.date) === want);
  }
  return out;
}

async function refresh() {
  if (inflight) { refetchWanted = true; return; }
  inflight = true;
  els.refreshBtn.classList.add('spin');
  checkForNewBuild();
  const wanted = JSON.stringify([combine, single, [...multi], selectedDate]);
  try {
    const leagues = activeLeagues();
    for (const lg of leagues) { loadGroups(lg); loadRankings(lg); }
    const results = await Promise.allSettled(leagues.map(fetchLeague));
    if (JSON.stringify([combine, single, [...multi], selectedDate]) !== wanted) return;
    const failed = [];
    let out = [];
    results.forEach((r, i) => {
      if (r.status === 'fulfilled') out = out.concat(r.value);
      else failed.push(LEAGUES[leagues[i]].short);
    });
    games = DEMO ? applyDemo(out) : out;
    markRegional(games);
    rememberPlayers(games);
    rememberTeams(games);
    rememberPossession(games);
    trackPeakLeads(games);
    store.set('odds', oddsCache);
    lastFetched = new Date();
    byId('demo-badge').hidden = !DEMO;
    if (failed.length && !out.length) throw new Error(`no response for ${failed.join(', ')}`);
    els.error.hidden = !failed.length;
    if (failed.length) els.error.textContent = `Could not load ${failed.join(', ')}.`;
    renderPickers();
    render();
    backfillOdds(games);
  } catch (err) {
    els.error.textContent = `Could not load scores: ${err.message}`;
    els.error.hidden = false;
  } finally {
    inflight = false;
    els.refreshBtn.classList.remove('spin');
    updateStamp();
    schedule();
    if (refetchWanted) { refetchWanted = false; refresh(); }
  }
}

async function backfillOdds(list) {
  const now = Date.now();
  /* A league ESPN does not price at all — every league added in the multi-sport pass, and
   * women's college basketball before them — has no line to backfill, so asking costs a
   * request per game per ten minutes and can only ever 404. */
  const missing = list.filter(g => !g.fav && g.state !== 'pre'
    && LEAGUES[g.league].pricing !== 'none'
    && now - (oddsAttempts.get(g.id) || 0) > ODDS_RETRY_MS);
  if (!missing.length) return;
  for (const g of missing) oddsAttempts.set(g.id, now);
  let found = false;
  const CHUNK = 6;
  for (let i = 0; i < missing.length; i += CHUNK) {
    await Promise.allSettled(missing.slice(i, i + CHUNK).map(async g => {
      const L = LEAGUES[g.league];
      const res = await fetch(ESPN.oddsUrl(L, g.id, g.compId), { cache: 'no-store' });
      if (!res.ok) throw new Error(res.status);
      const item = ESPN.pickOddsItem((await res.json()).items);
      const fav = ESPN.parseOdds(L, item, g.home, g.away);
      if (fav) { oddsCache[g.id] = fav; g.fav = fav; found = true; }
    }));
  }
  if (found) { store.set('odds', oddsCache); render(); }
}

function schedule() {
  clearTimeout(pollTimer);
  pollTimer = setTimeout(refresh, games.some(isLive) ? LIVE_POLL_MS : IDLE_POLL_MS);
}
function updateStamp() {
  if (!lastFetched) return;
  const secs = Math.round((Date.now() - lastFetched) / 1000);
  els.updated.textContent = secs < 5 ? 'Updated just now' : `Updated ${secs}s ago`;
}
setInterval(updateStamp, 1000);

/* ---------- rendering ---------- */
const cardEls = new Map();
let prevLiveOrder = new Map();
let hasRendered = false;
let suppressNextSlide = false;

const STAR_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2.8l2.9 6 6.6.9-4.8 4.6 1.2 6.5L12 17.7l-5.9 3.1 1.2-6.5L2.5 9.7l6.6-.9z"/></svg>';

function fmtTipoff(d) {
  const onBoardDay = localDateKey(d) === (selectedDate || servedDate || localDateKey());
  return {
    time: d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }),
    day: onBoardDay ? '' : d.toLocaleDateString([], { weekday: 'short', month: 'numeric', day: 'numeric' }),
  };
}

function ordinal(n) {
  const s = ['th', 'st', 'nd', 'rd'], v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
}

function periodLabel(g) {
  const L = L_OF(g);
  // Match play has no clock and no period; the useful thing is which day of it we are on.
  if (isMatch(g)) {
    const w = g.window;
    if (!w || !(w.end > w.start)) return 'Live';
    // Ceiling, not round: the window runs 3.2 days for a three-day event and the closing
    // session falls in day 4 by the clock, which was reading as "Live" instead of "Day 3".
    const of = Math.max(1, Math.ceil((w.end - w.start) / 86400000));
    const day = Math.floor((Date.now() - w.start) / 86400000) + 1;
    return `Day ${Math.min(of, Math.max(1, day))}`;
  }
  if (isSets(g)) {
    const cur = currentSet(g);
    return `Set ${cur ? cur.index + 1 : g.home.score + g.away.score + 1}`;
  }
  if (L.clock === 'up') return isBreak(g) ? 'HT' : `${soccerMinute(g)}'`;
  if (L.clock === 'innings') {
    const half = (g.bases || {}).topHalf === false ? 'Bot' : 'Top';
    return `${half} ${ordinal(g.period || 1)}`;
  }
  if (isBreak(g)) return L.breakLabel || 'Half';
  if (g.period > L.regPeriods) {
    const n = g.period - L.regPeriods;
    return n === 1 ? 'OT' : `${n}OT`;
  }
  if (isEndOfPeriod(g)) return `End ${L.periodNames[g.period - 1] || g.period}`;
  return L.periodNames[g.period - 1] || `${g.period}`;
}

function statusHtml(g) {
  const L = L_OF(g);
  if (g.state === 'pre') {
    const { time, day } = fmtTipoff(g.date);
    const off = /DELAY|POSTPONE|CANCEL/.test(g.statusName)
      ? `<span class="clock">${esc(g.statusDetail)}</span>` : '';
    return `<span class="q">${esc(time)}</span>${day ? `<span class="day">${esc(day)}</span>` : ''}${off}`;
  }
  if (g.state === 'post') {
    let extra = '';
    if (L.clock === 'down' && g.period > L.regPeriods) {
      const n = g.period - L.regPeriods;
      extra = n === 1 ? '/OT' : `/${n}OT`;
    } else if (L.clock === 'innings' && g.period > L.regPeriods) {
      extra = `/${g.period}`;
    }
    return `<span class="q">Final${extra}</span>`;
  }
  if (isDelayed(g)) {
    return `<span class="q">Delayed</span><span class="clock">${esc(g.statusDetail)}</span>`;
  }
  const label = periodLabel(g);
  if (isMatch(g)) return `<span class="q">${esc(label)}</span><span class="clock">${esc(g.name || '')}</span>`;
  // A sets sport has no clock, so the live score of the set being played goes in its place,
  // in the same away-then-home order as the two rows above it.
  if (isSets(g)) {
    const cur = currentSet(g);
    return `<span class="q">${esc(label)}</span>${cur ? `<span class="clock">${cur.away}-${cur.home}</span>` : ''}`;
  }
  const showClock = L.clock === 'down' && !/Half|Int|End/.test(label)
    && !(g.period > L.regPeriods && g.clock === 0);
  return `<span class="q">${esc(label)}</span>${showClock ? `<span class="clock">${esc(g.displayClock)}</span>` : ''}`;
}

/* The little dot next to whoever is on offence, shown whenever the sport has a notion of it.
 * Football says so directly (situation.possession is a team id); baseball does not need to,
 * because the half-inning decides it — top is the away side batting. Basketball and hockey
 * carry no possession in the feed at all (their `situation` holds only `lastPlay`), so they
 * get nothing rather than a guess.
 *
 * Football's field comes and goes: the same live game had `possession` on one request and
 * not on the next a few minutes later, with the rest of `situation` unchanged. So the last
 * known value is held per game and only replaced, never cleared — otherwise the dot blinks
 * out between plays. Dropped when the game ends.
 */
const possMemo = new Map();
function rememberPossession(list) {
  for (const g of list) {
    if (isBoard(g)) continue;
    if (g.state === 'post') { possMemo.delete(g.id); continue; }
    if (g.poss) possMemo.set(g.id, g.poss);
    else if (possMemo.has(g.id)) g.poss = possMemo.get(g.id);
  }
}

function onOffense(g, t) {
  if (!isLive(g) || isBoard(g)) return false;
  const L = L_OF(g);
  if (L.clock === 'innings') {
    const b = g.bases;
    if (!b || typeof b.topHalf !== 'boolean') return false;
    return b.topHalf ? t === g.away : t === g.home;
  }
  return !!g.poss && g.poss === String(t.id);
}

function teamHtml(t, g, opponent) {
  const loser = g.state === 'post' && t.score < opponent.score;
  // Exactly the college football app's markup: the rank reads normally, with the level as a
  // small grey tag UNDERNEATH it. Not "FCS #10" inline — that was wrong and is not what the
  // other app does.
  const ri = rankInfo(g.league, t);
  const rank = ri
    ? `<span class="rank${ri.level ? ' lvl' : ''}">#${ri.rank}${ri.level ? `<small>${esc(ri.level)}</small>` : ''}</span>`
    : '<span class="rank"></span>';
  return `<div class="team${loser ? ' loser' : ''}">
    <span class="poss${onOffense(g, t) ? ' on' : ''}" aria-hidden="true"></span>
    <img src="${esc(t.logo)}" alt="" loading="lazy">
    ${rank}
    <span class="name" title="${esc(t.full)}">${esc(t.name)}</span>
    <span class="rec">${esc(t.record)}</span>
    <span class="score">${t.score}</span>
  </div>`;
}

// What the odds say, in whatever form that league actually has. Football and basketball get
// the point spread; everywhere else the spread is a fixed puck/run/goal line and meaningless,
// so the moneyline-implied favourite is shown as a percentage instead.
function oddsText(g) {
  const L = L_OF(g), f = g.fav;
  if (!f) return L.pricing === 'none' ? '' : 'No line';
  if (L.pricing === 'spread' && typeof f.points === 'number') {
    if (!f.points) return 'PK';
    const fav = f.favId === g.home.id ? g.home : g.away;
    return `${fav.abbr} -${f.points}`;
  }
  if (f.prob) {
    const pct = Math.round(Math.max(f.prob.home, f.prob.away) * 100);
    const fav = f.prob.home >= f.prob.away ? g.home : g.away;
    return `${fav.abbr} ${pct}%`;
  }
  return '';
}

// Some games list half a dozen regional feeds; the card shows the first two and the full
// list stays in the title attribute.
function shortTv(g) {
  const nets = g.networks || [];
  if (!nets.length) return g.tv || 'TV TBD';
  if (nets.length <= 2) return nets.join('/');
  return `${nets.slice(0, 2).join('/')} +${nets.length - 2}`;
}

function basesText(g) {
  const b = g.bases;
  if (!b || typeof b.outs !== 'number') return '';
  const on = [b.onFirst && '1st', b.onSecond && '2nd', b.onThird && '3rd'].filter(Boolean);
  const runners = on.length ? on.join('/') : 'Empty';
  return `${runners} · ${b.outs} out${b.outs === 1 ? '' : 's'}`;
}

/* ---------- golf cards ----------
 * A tournament is one card carrying the top of the leaderboard. Three rows on a combined
 * board, ten when golf has the board to itself, and in BOTH cases any favourite player who
 * did not make that cut is appended with their real position — so the card grows when you
 * follow a lot of golfers, which Zane's call: if that happens to you, you like golf.
 */
const expanded = new Set();          // tournament ids showing the full field

function parText(v) {
  if (typeof v !== 'number') return '--';
  return v === 0 ? 'E' : v > 0 ? `+${v}` : `${v}`;
}

// Position with ties marked, computed from the scores rather than trusted from `order`,
// which is a plain sequence and does not mark them.
function posText(g, p) {
  const all = (g.players || []).map(x => x.score).filter(v => typeof v === 'number');
  if (typeof p.score !== 'number') return '--';
  const better = all.filter(v => v < p.score).length;
  const tied = all.filter(v => v === p.score).length;
  return `${tied > 1 ? 'T' : ''}${better + 1}`;
}

function thruText(g, p) {
  if (p.note) return p.note;                        // MC, WD, DQ
  if (g.state === 'post') return '';
  // A tour that sends only round totals knows nothing about holes. Say nothing rather than
  // inventing a number — this column used to read "18" for everyone, all tournament.
  if (!g.holesKnown) return '';
  if (!p.round || p.thru === 0) return '--';
  return p.thru >= (L_OF(g).holes || 18) ? 'F' : `${p.thru}`;
}

/* The rows this card shows: the top N, extended through anyone TIED with the last of them,
 * then any favourites below that.
 *
 * Extending through the tie is the point. Cutting at exactly three would show Burns at T3 and
 * drop Scheffler on the same score, which reads as Scheffler being worse than he is. But the
 * extension stops at that score — three players at 1, T2, T2 is a full card, and third place
 * on a different score does not get pulled in behind them.
 */
function boardRows(g, limit) {
  const ps = g.players || [];
  let top;
  if (ps.length <= limit) {
    top = ps.slice();
  } else {
    const cut = ps[limit - 1].score;
    top = typeof cut === 'number' ? ps.filter(p => typeof p.score === 'number' && p.score <= cut)
                                  : ps.slice(0, limit);
  }
  const shown = new Set(top.map(p => p.id));
  const extra = favPlayersIn(g).filter(p => !shown.has(p.id));
  return [...top.map(p => ({ p, fav: false })), ...extra.map(p => ({ p, fav: true }))];
}

// Position, flag, name, total to par, thru. Strokes back is deliberately NOT shown: it is
// the total minus the leader's total, so it would be a second way of saying the same thing
// in a row that has to stay one line on a phone.
function playerRow(g, p, isFav, starred) {
  return `<div class="plr${isFav ? ' extra' : ''}${starred ? ' star-on' : ''}">
    <span class="ppos">${esc(posText(g, p))}</span>
    ${p.flag ? `<img class="pflag" src="${esc(p.flag)}" alt="" loading="lazy">` : '<span class="pflag"></span>'}
    <span class="pname" title="${esc(p.full)}">${esc(p.name || p.full)}</span>
    <span class="pscore${typeof p.score === 'number' && p.score < 0 ? ' under' : ''}">${esc(parText(p.score))}</span>
    <span class="pthru">${esc(thruText(g, p))}</span>
    <button class="pstar${starred ? ' on' : ''}" data-player="${esc(p.id)}" data-lg="${esc(g.league)}"
      aria-pressed="${starred}" aria-label="${starred ? 'Unfollow' : 'Follow'} ${esc(p.full)}">${STAR_SVG}</button>
  </div>`;
}

function golfStatusHtml(g) {
  if (g.state === 'post') return '<span class="q">Final</span>';
  if (g.state === 'in') {
    return g.holesKnown
      ? `<span class="q">R${g.round}</span><span class="clock">thru ${g.thru}</span>`
      : `<span class="q">R${g.round}</span>`;
  }
  /* Without hole detail there is no way to tell a finished round from one being played: the
   * feed reads "Round 1 - Play Complete" for as long as round 2 is going on. So say what is
   * actually known — these are the standings after round 1 — rather than asserting that
   * nothing is happening. */
  if (!g.holesKnown && g.round) {
    // The card already carries the tournament name; no second line needed.
    return `<span class="q">After R${g.round}</span>`;
  }
  // A tournament that has started but has no round being played. It is NOT upcoming -- it is
  // three days underway -- so say so plainly, because the section heading above it says
  // Upcoming and cannot know the difference. It stays out of Live on purpose: nothing is on,
  // and the board's job is telling you what to turn on.
  if (g.round && g.thru) {
    return `<span class="q">Between rounds</span><span class="day">R${g.round} done \u00b7 R${g.round + 1} next</span>`;
  }
  const { time, day } = fmtTipoff(g.date);
  return `<span class="q">${esc(time)}</span>${day ? `<span class="day">${esc(day)}</span>` : ''}`;
}

function golfCardHtml(g, fav, showLeague, flags) {
  const L = L_OF(g);
  const open = expanded.has(g.id);
  const limit = open ? (g.players || []).length : (showLeague ? 3 : 10);
  const rows = boardRows(g, limit);
  const ids = favTeamIds(g.league);
  const hidden = (g.players || []).length - limit;
  return `${badgesHtml(flags || {})}
    <button class="star${fav ? ' on' : ''}" aria-label="${fav ? 'Remove from favorites' : 'Add to favorites'}" aria-pressed="${fav}">${STAR_SVG}</button>
    <div class="tourn">
      <span class="tname" title="${esc(g.fullName)}">${esc(g.name)}</span>
    </div>
    <div class="status">${golfStatusHtml(g)}</div>
    <div class="board">${rows.map(r => playerRow(g, r.p, r.fav, ids.has(r.p.id))).join('')}</div>
    ${hidden > 0 || open ? `<button class="expand" data-expand="${esc(g.id)}">${
        open ? 'Show less' : `Full leaderboard (${(g.players || []).length})`}</button>` : ''}
    <div class="meta">
      ${showLeague ? `<span class="league"><i class="sporticon">${sportOf(g.league).icon}</i>${esc(L.short)}</span>` : ''}
      ${isLive(g) ? `<span class="tier">${esc(tierLabel(g))}</span>` : ''}
      <span class="tv" title="${esc(g.tv)}">${esc(shortTv(g))}</span>
    </div>`;
}

const BADGES = [
  ['delayed', 'badge delayed', 'Delayed'],
  ['upset', 'badge upset', 'Upset alert'],
  ['close', 'badge close', 'Late close game'],
  ['upsetWatch', 'badge watch w-upsetWatch', 'Upset watch'],
  ['rankedClose', 'badge watch w-rankedClose', 'Ranked close game'],
  ['comeback', 'badge watch w-comeback', 'Comeback watch'],
  ['blowout', 'badge watch w-blowout', 'Blowout watch'],
  ['upsetWin', 'badge watch w-upsetWin', 'Upset'],
  ['comebackWin', 'badge watch w-comebackWin', 'Comeback win'],
  ['closeCall', 'badge watch w-closeCall', 'Close call'],
  ['blowoutWin', 'badge watch w-blowoutWin', 'Blowout win'],
  ['newGame', 'badge new', 'New game'],
];
function badgesHtml(flags) {
  const out = [];
  for (const [key, cls, label] of BADGES) {
    if (!flags[key]) continue;
    // Two near-identical things said twice is noise: the alert already implies the watch.
    if (key === 'upsetWatch' && flags.upset) continue;
    if (key === 'rankedClose' && flags.close) continue;
    out.push(`<span class="${cls}">${label}</span>`);
  }
  return out.length ? `<div class="badges">${out.join('')}</div>` : '';
}

/* The extra line a flashing close game grows. Football shows the down, distance and where
 * the ball is; baseball shows the outs and a diamond with the runners on it, which is the
 * same information in the shape people already read it in. */
function sitLineHtml(g) {
  const L = L_OF(g);
  if (L.clock === 'down') {
    const s = g.situation;
    if (!s) return '';
    if (s.scored) return `<div class="sitline"><span class="scored">${esc(s.scored)}</span></div>`;
    return `<div class="sitline">
      ${s.downDistance ? `<span class="dd">${esc(s.downDistance)}</span>` : ''}
      ${s.ball ? `<span class="spot${s.redZone ? ' rz' : ''}"${s.redZone ? ' title="Red zone"' : ''}>${esc(s.ball)}</span>` : ''}
    </div>`;
  }
  if (L.clock === 'innings') {
    const b = g.bases;
    if (!b || typeof b.outs !== 'number') return '';
    const on = n => b[n] ? ' on' : '';
    return `<div class="sitline">
      <span class="diamond" aria-hidden="true">
        <i class="b2${on('onSecond')}"></i><i class="b3${on('onThird')}"></i><i class="b1${on('onFirst')}"></i>
      </span>
      <span class="dd">${b.outs} out${b.outs === 1 ? '' : 's'}</span>
    </div>`;
  }
  return '';
}

function cardHtml(g, fav, showLeague, flags) {
  if (isBoard(g)) return golfCardHtml(g, fav, showLeague, flags);
  const L = L_OF(g);
  return `${badgesHtml(flags)}
    <button class="star${fav ? ' on' : ''}" aria-label="${fav ? 'Remove from favorites' : 'Add to favorites'}" aria-pressed="${fav}">${STAR_SVG}</button>
    <div class="teams">
      ${teamHtml(g.away, g, g.home)}
      ${teamHtml(g.home, g, g.away)}
    </div>
    <div class="status">${statusHtml(g)}</div>
    ${flags.close ? sitLineHtml(g) : ''}
    <div class="meta">
      ${showLeague ? `<span class="league"><i class="sporticon">${sportOf(g.league).icon}</i>${esc(L.short)}</span>` : ''}
      ${oddsText(g) ? `<span class="odds">${esc(oddsText(g))}</span>` : ''}
      ${isLive(g) ? `<span class="tier">${esc(tierLabel(g))}</span>` : ''}
      ${isLive(g) && basesText(g) ? `<span class="bases">${esc(basesText(g))}</span>` : ''}
      ${g.note ? `<span class="note">${esc(g.note)}</span>` : ''}
      <span class="tv" title="${esc(g.tv)}">${esc(shortTv(g))}</span>
      ${g.regional ? `<span class="rgn" title="${esc(regionalTitle(g))}">${esc(regionalLabel(g))}</span>` : ''}
    </div>`;
}

function orderLive(live) {
  // A starred game that is genuinely being played always sorts normally, so neither the
  // new-game hold nor the clock-unstable freeze can push a favourite off the top. Only a
  // delay, where play has actually stopped, moves one down.
  const held = g => !isFavoriteGame(g);
  const delayed = live.filter(isDelayed).sort((a, b) => a.date - b.date);
  const fresh = live.filter(g => !isDelayed(g) && held(g) && isNewGame(g)).sort((a, b) => a.date - b.date);
  const frozen = live.filter(g => !isDelayed(g) && held(g) && !isNewGame(g)
    && isClockUnstable(g) && prevLiveOrder.has(g.id));
  const rest = live.filter(g => !delayed.includes(g) && !fresh.includes(g) && !frozen.includes(g))
    .sort(compareGames);
  for (const g of frozen.sort((a, b) => prevLiveOrder.get(a.id) - prevLiveOrder.get(b.id))) {
    rest.splice(Math.min(prevLiveOrder.get(g.id), rest.length), 0, g);
  }
  return rest.concat(fresh, delayed);
}

function render() {
  for (const g of games) g.tier = isLive(g) ? tierOf(g) : 0;

  const visible = games.filter(gameVisible);
  // Tag cards with their league whenever the board actually mixes more than one.
  const showLeague = new Set(visible.map(g => g.league)).size > 1;

  const perBucket = { in: [], pre: [], post: [] };
  for (const g of visible) (perBucket[g.state] || perBucket.pre).push(g);
  perBucket.in = orderLive(perBucket.in);
  perBucket.pre.sort(compareGames);
  perBucket.post.sort(compareGames);
  prevLiveOrder = new Map(perBucket.in.map((g, i) => [g.id, i]));

  const animate = hasRendered && !suppressNextSlide && !document.hidden;
  const before = new Map();
  if (animate) for (const [id, entry] of cardEls) before.set(id, entry.el.getBoundingClientRect());
  suppressNextSlide = false;

  const seen = new Set();
  for (const state of ['in', 'pre', 'post']) {
    const list = els.lists[state];
    for (const g of perBucket[state]) {
      const fav = isFavoriteGame(g);
      const flags = flagsFor(g);
      const html = cardHtml(g, fav, showLeague, flags);
      let entry = cardEls.get(g.id);
      if (!entry) {
        const el = document.createElement('article');
        el.dataset.id = g.id;
        entry = { el, html: '' };
        cardEls.set(g.id, entry);
      }
      if (entry.html !== html) { entry.el.innerHTML = html; entry.html = html; }
      /* One alert flashes its own colour; both alternate between the two. Flashing beats
       * every edge; among edges the first in WATCH_ORDER (or FINAL_ORDER once final) wins
       * the border. Badges still show everything that applies. */
      const active = ['upset', 'close'].filter(k => flags[k]);
      const flash = active.length ? ` flash f-${active.join('-')}` : '';
      const edge = flash ? '' : ((g.state === 'post' ? FINAL_ORDER : WATCH_ORDER).find(k => flags[k]) || '');
      const cls = [`card`, g.state === 'in' ? 'live' : g.state];
      if (flash) cls.push('flash', `f-${active.join('-')}`);
      else if (edge) cls.push('watch', `w-${edge}`);
      if (flags.delayed) cls.push('delayed');
      else if (flags.newGame) cls.push('newgame');
      if (entry.el.classList.contains('moving')) cls.push('moving');
      entry.el.className = cls.join(' ');
      list.appendChild(entry.el);   // appendChild moves an existing node, so this reorders too
      seen.add(g.id);
    }
    els.groups[state].hidden = perBucket[state].length === 0;
  }
  for (const [id, entry] of cardEls) {
    if (!seen.has(id)) { entry.el.remove(); cardEls.delete(id); }
  }
  for (const id of bandState.keys()) if (!seen.has(id)) bandState.delete(id);

  els.empty.hidden = visible.length > 0;
  els.empty.textContent = favoritesView() || (combine && multi.has(FAVES) && !pickedLeagues().length)
    ? 'No games today for your favorite teams.'
    : 'No games match these filters.';
  hasRendered = true;
  renderHint();
  if (animate) slideMovedCards(before);
}

// Cards that changed position glide to their new spot, so a reorder is something you can
// watch rather than a jump cut.
function slideMovedCards(before) {
  for (const [id, entry] of cardEls) {
    const was = before.get(id);
    if (!was) continue;
    const now = entry.el.getBoundingClientRect();
    const dx = was.left - now.left, dy = was.top - now.top;
    if (Math.abs(dx) < 2 && Math.abs(dy) < 2) continue;
    const el = entry.el;
    el.style.transition = 'none';
    el.style.transform = `translate(${dx}px, ${dy}px)`;
    el.classList.add('moving');
    requestAnimationFrame(() => requestAnimationFrame(() => {
      el.style.transition = `transform ${REORDER_MS}ms cubic-bezier(.25, .8, .25, 1)`;
      el.style.transform = '';
    }));
    clearTimeout(el._moveTimer);
    el._moveTimer = setTimeout(() => {
      el.style.transition = ''; el.style.transform = ''; el.classList.remove('moving');
    }, REORDER_MS + 50);
  }
}

function chipHtml(lg, key, label, on, extra = '', title = '') {
  return `<button class="chip ${extra}${on ? ' on' : ''}" data-lg="${esc(lg)}" data-key="${esc(key)}"${
    title ? ` title="${esc(title)}"` : ''}>${esc(label)}</button>`;
}

function chipsFor(lg) {
  const L = LEAGUES[lg];
  const f = filtersFor(lg);
  const all = f.has('all');
  const out = [chipHtml(lg, 'fav', '★ Fav', all || f.has('fav'), 'fav')];
  if (L.hasRankings) out.push(chipHtml(lg, 'top25', 'Top 25', all || f.has('top25')));
  for (const g of groupsByLeague[lg] || []) {
    out.push(chipHtml(lg, g.id, g.short, all || f.has(g.id), '', g.title || g.name));
  }
  out.push(chipHtml(lg, 'all', 'All', all, 'all'));
  return out.join('');
}

function renderFilters() {
  const act = activeLeagues();
  if (combine || favoritesView()) {
    els.filters.innerHTML = '';
    els.filters.hidden = true;
    // Conference chips belong to whole leagues only. A league that is on the board purely to
    // supply favourites has nothing to filter, so it gets no section.
    const leagues = favoritesView() ? [] : pickedLeagues().filter(hasGroups);
    els.combinedFilters.hidden = favoritesView() || !leagues.length;
    if (!els.combinedFilters.hidden) {
      // Rebuilding the list throws away where the user had scrolled to, which is very
      // noticeable with eleven leagues open — every chip tap would jump them back to the top.
      const scroll = els.confGroups.scrollTop;
      els.confGroups.innerHTML = leagues.map(lg =>
        `<div class="conf-league"><h3>${esc(LEAGUES[lg].label)}</h3>
           <div class="filters">${chipsFor(lg)}</div></div>`).join('');
      els.confGroups.scrollTop = scroll;
      const narrowed = leagues.filter(userFiltered).length;
      els.confSummary.textContent = narrowed
        ? `Conferences · ${narrowed} league${narrowed === 1 ? '' : 's'} filtered`
        : 'Conferences · all';
    }
    return;
  }
  els.combinedFilters.hidden = true;
  const lg = act[0];
  const show = lg && (hasGroups(lg) || LEAGUES[lg].hasRankings);
  els.filters.hidden = !show;
  els.filters.innerHTML = show ? chipsFor(lg) : '';
}

function renderHint() {
  const live = games.filter(g => isLive(g) && gameVisible(g)).length;
  const livePart = live ? ` · ${live} live` : '';
  if (favoritesView()) { els.hint.textContent = `Favorites${livePart}`; return; }
  if (combine) {
    const n = pickedLeagues().length;
    const parts = [];
    if (multi.has(FAVES)) parts.push('Favorites');
    if (n) parts.push(`${n} league${n === 1 ? '' : 's'}`);
    els.hint.textContent = (parts.join(' + ') || 'All leagues') + livePart;
    return;
  }
  els.hint.textContent = live ? `${live} live` : '';
}

function renderLeagueLabel() {
  if (favoritesView()) { els.leagueLabel.textContent = '★ Favorites'; return; }
  if (combine) {
    const picked = pickedLeagues();
    const all = picked.length === enabledLeagues().length;
    const leagues = all ? 'All leagues' : picked.map(k => LEAGUES[k].short).join(', ');
    if (!multi.size) { els.leagueLabel.textContent = 'All leagues'; return; }
    els.leagueLabel.textContent = multi.has(FAVES)
      ? (picked.length ? `★ + ${leagues}` : '★ Favorites')
      : leagues;
    return;
  }
  const act = activeLeagues();
  els.leagueLabel.textContent = LEAGUES[act[0]] ? LEAGUES[act[0]].short : '—';
}

/* ---------- league dropdown ---------- */
function renderLeagueMenu() {
  const on = LEAGUE_ORDER.filter(k => enabled.has(k));
  const rows = [];
  rows.push(`<button class="combine" data-act="combine">
      <span class="box${combine ? ' on' : ''}">${combine ? '✓' : ''}</span>
      <span class="grow">Combine Selected Leagues<span class="sub">${combine
        ? 'Pick as many as you like' : 'One league at a time'}</span></span>
    </button>`);
  if (combine) {
    // Favorites is selectable alongside whole leagues, so you can take just your teams out
    // of one sport and still have another sport in full.
    const picked = multi.has(FAVES);
    rows.push(`<button data-league="${FAVES}">
        <span class="box${picked ? ' on' : ''}">${picked ? '✓' : ''}</span>
        <span class="grow">★ Favorites<span class="sub">Your teams from every league</span></span>
      </button>`);
  } else {
    rows.push(`<button data-league="${FAVES}">
        <span class="check">${single === FAVES ? '✓' : ''}</span>
        <span class="grow">★ Favorites<span class="sub">Your teams, every league</span></span>
      </button>`);
  }
  for (const k of on) {
    const L = LEAGUES[k];
    if (combine) {
      const picked = multi.has(k);
      rows.push(`<button data-league="${k}">
          <span class="box${picked ? ' on' : ''}">${picked ? '✓' : ''}</span>
          <span class="grow">${esc(L.label)}</span>
        </button>`);
    } else {
      rows.push(`<button data-league="${k}">
          <span class="check">${single === k ? '✓' : ''}</span>
          <span class="grow">${esc(L.label)}</span>
        </button>`);
    }
  }
  if (on.length < LEAGUE_ORDER.length) {
    rows.push(`<div class="title">${LEAGUE_ORDER.length - on.length} more in Settings</div>`);
  }
  els.leagueMenu.innerHTML = rows.join('');
}

function openLeagueMenu() {
  renderLeagueMenu();
  const top = document.querySelector('.top').getBoundingClientRect();
  const r = els.leagueBtn.getBoundingClientRect();
  els.leagueMenu.hidden = false;
  els.leagueMenu.style.top = `${r.bottom - top.top + 6}px`;
  els.leagueMenu.style.left = `${Math.max(0, r.left - top.left)}px`;
  const overflow = els.leagueMenu.getBoundingClientRect().right - (top.right - 4);
  if (overflow > 0) els.leagueMenu.style.left = `${Math.max(0, r.left - top.left - overflow)}px`;
  els.leagueBtn.setAttribute('aria-expanded', 'true');
}
function closeLeagueMenu() {
  els.leagueMenu.hidden = true;
  els.leagueBtn.setAttribute('aria-expanded', 'false');
}

function onSelectionChanged() {
  saveSelection();
  // Belongs to whichever leagues were loaded; a new selection has to earn its own.
  servedDate = null;
  renderLeagueLabel();
  renderPickers();
  renderFilters();
  renderLegend();
  games = [];
  for (const [, entry] of cardEls) entry.el.remove();
  cardEls.clear();
  bandState.clear();
  hasRendered = false;
  els.updated.textContent = 'Loading…';
  refresh();
}

els.leagueBtn.addEventListener('click', () => {
  if (els.leagueMenu.hidden) openLeagueMenu(); else closeLeagueMenu();
});
els.leagueMenu.addEventListener('click', e => {
  const btn = e.target.closest('button');
  if (!btn) return;
  if (btn.dataset.act === 'combine') {
    combine = !combine;
    if (combine && !multi.size) {
      // Turning it on with nothing picked: carry over wherever the user already was, so the
      // board does not change under them in the same tap.
      if (single === FAVES) multi.add(FAVES);
      else if (single) multi.add(single);
      else for (const k of enabledLeagues()) multi.add(k);
    }
    renderLeagueMenu();
    onSelectionChanged();
    return;
  }
  const lg = btn.dataset.league;
  if (!lg) return;
  if (combine) {
    if (multi.has(lg)) multi.delete(lg); else multi.add(lg);
    if (!multi.size) multi.add(lg);        // never an empty board
    renderLeagueMenu();
  } else {
    single = lg;
    closeLeagueMenu();
  }
  onSelectionChanged();
});
document.addEventListener('pointerdown', e => {
  if (!els.leagueMenu.hidden && !e.target.closest('#league-menu') && !e.target.closest('#league-btn')) {
    closeLeagueMenu();
  }
});
document.addEventListener('keydown', e => {
  if (e.key === 'Escape') { closeLeagueMenu(); if (!els.panel.hidden) closePanel(); }
});

/* ---------- filter chips ---------- */
function onChipClick(e) {
  const chip = e.target.closest('.chip');
  if (!chip) return;
  const { lg, key } = chip.dataset;
  if (key === 'all') resetFilters(lg); else toggleFilter(lg, key);
}
els.filters.addEventListener('click', onChipClick);
els.confGroups.addEventListener('click', onChipClick);
els.confExpander.addEventListener('click', () => {
  const open = els.confGroups.hidden;
  els.confGroups.hidden = !open;
  els.confExpander.setAttribute('aria-expanded', String(open));
});

/* ---------- settings panel ---------- */
let panelView = 'home';
let panelLeague = null;
let panelGroup = null;
let panelQuery = '';
let panelTeams = [];

function openPanel() {
  showPanelView('home');
  els.panel.hidden = false;
  document.body.classList.add('panel-open');
}
function closePanel() {
  els.panel.hidden = true;
  document.body.classList.remove('panel-open');
}

const PANEL_TITLES = {
  home: 'Settings', leagues: 'Leagues', tv: 'TV & Streaming', favlist: 'Favorites',
  polls: 'Rankings',
  favleagues: 'Add a Favorite', favgroups: 'Pick a Conference', favteams: 'Pick a Team',
  favplayers: 'Pick a Player',
};
function showPanelView(view, arg) {
  panelView = view;
  if (view === 'favgroups') panelLeague = arg || panelLeague;
  if (view === 'favteams') panelGroup = arg || panelGroup;
  els.panelBack.hidden = view === 'home';
  if (view === 'favplayers') panelLeague = arg || panelLeague;
  els.panelTitle.textContent = view === 'favgroups' ? LEAGUES[panelLeague].short
    : view === 'favplayers' ? LEAGUES[panelLeague].short
    : view === 'favteams' ? (panelGroup ? panelGroup.short : 'Teams')
    : PANEL_TITLES[view];
  els.panelFoot.innerHTML = view === 'favlist'
    ? '<button class="btn-primary" data-act="addteam">Add a Favorite</button>' : '';
  els.panelBody.scrollTop = 0;
  if (view === 'home') renderPanelHome();
  else if (view === 'leagues') renderPanelLeagues();
  else if (view === 'tv') renderPanelTv();
  else if (view === 'polls') renderPanelPolls();
  else if (view === 'favlist') renderFavList();
  else if (view === 'favleagues') renderFavLeagues();
  else if (view === 'favgroups') renderFavGroups();
  else if (view === 'favplayers') renderFavPlayers();
  else renderFavTeams();
}
function panelBack() {
  if (panelView === 'favteams') showPanelView('favgroups');
  else if (panelView === 'favplayers') showPanelView('favleagues');
  else if (panelView === 'favgroups') showPanelView('favleagues');
  else if (panelView === 'favleagues') showPanelView('favlist');
  else showPanelView('home');
}

function renderPanelHome() {
  const onCount = LEAGUE_ORDER.filter(k => enabled.has(k)).length;
  const teamCount = LEAGUE_ORDER.reduce((n, k) => n + (favTeams[k] || []).length, 0);
  els.panelBody.innerHTML = `<div class="cat-list">
      <button class="cat-btn" data-view="leagues">
        <span>Leagues<span class="sub">Which leagues appear in the app</span></span>
        <span><span class="count">${onCount} on</span><span class="chev">›</span></span>
      </button>
      <button class="cat-btn" data-view="tv">
        <span>TV &amp; Streaming<span class="sub">Only show games you can actually watch</span></span>
        <span><span class="count">${tvOnly ? `${tvPkgs.size} on` : 'Off'}</span><span class="chev">\u203a</span></span>
      </button>
      <button class="cat-btn" data-view="polls">
        <span>Rankings<span class="sub">Which poll the ranks and the Top 25 chip use</span></span>
        <span><span class="count">${esc(pollSummary())}</span><span class="chev">\u203a</span></span>
      </button>
      <button class="cat-btn" data-view="favlist">
        <span>Favorites<span class="sub">Teams and players, starred automatically</span></span>
        <span><span class="count">${teamCount ? `${teamCount} ★` : ''}</span><span class="chev">›</span></span>
      </button>
    </div>
    <p class="panel-note" style="margin-top:16px">Scores and odds from ESPN. Build ${APP_VERSION}.</p>`;
}

const rankedLeagues = () => LEAGUE_ORDER.filter(k => enabled.has(k) && LEAGUES[k].hasRankings);
function pollSummary() {
  const ls = rankedLeagues();
  if (!ls.length) return '';
  const names = new Set(ls.map(lg => POLLS[selectedPoll[lg]] || ''));
  return names.size === 1 ? [...names][0] : `${ls.length} leagues`;
}

/* One choice per league, because they are genuinely different polls: college football has
 * AP, Coaches and the CFP committee, basketball only AP and Coaches. Radio rather than
 * checkbox — a rank is one number, and showing two polls at once on a card would be worse
 * than picking. */
function renderPanelPolls() {
  const ls = rankedLeagues();
  if (!ls.length) {
    els.panelBody.innerHTML = '<p class="panel-empty">No leagues with rankings are turned on.</p>';
    return;
  }
  // A league the user has not looked at yet has never had its polls fetched, so the rows
  // would all read "not published right now". Pull them in behind the panel.
  for (const lg of ls) {
    if (!pollsLoaded(lg)) loadRankings(lg).then(() => { if (panelView === 'polls') renderPanelPolls(); });
  }
  els.panelBody.innerHTML = `<p class="panel-note">Ranks on the cards, and what the Top 25 chip
      filters on. Teams below the top division show their own level's poll instead, tagged
      with the level \u2014 ESPN publishes those for football only.</p>` +
    ls.map(lg => {
      const L = LEAGUES[lg];
      const sel = selectedPoll[lg];
      const have = (rankings[lg] || {}).polls || {};
      const row = id => {
        const on = id === sel, loaded = !!have[id];
        return `<li data-poll="${esc(id)}" data-polllg="${esc(lg)}">
          <span class="radio${on ? ' on' : ''}"></span>
          <span class="grow"><span class="t-name">${esc(POLLS[id] || id)}</span>
            <span class="t-sub">${loaded ? `${Object.keys(have[id]).length} teams ranked` : 'not published right now'}</span></span>
        </li>`;
      };
      return `<h3 class="panel-head-sm">${esc(L.label)}</h3>
        <ul class="toggle-list">${(L.polls || []).map(row).join('')}</ul>`;
    }).join('');
}

/* Thirty-nine leagues is too many to scan as one list, so they are grouped under the sport
 * they belong to — the same grouping the legend and the combined board already use, and the
 * order LEAGUE_ORDER is written in, so this needs no second list to maintain. */
function renderPanelLeagues() {
  const month = new Date().getMonth() + 1;
  const row = k => {
    const L = LEAGUES[k], on = enabled.has(k);
    return `<li data-league="${k}">
      <span class="box${on ? ' on' : ''}">${on ? '✓' : ''}</span>
      <span class="grow"><span class="t-name">${esc(L.label)}</span>
        <span class="t-sub">${esc(L.short)}${inSeason(k, month) ? ' · in season' : ' · out of season'}</span></span>
    </li>`;
  };
  const bySport = new Map();
  for (const k of LEAGUE_ORDER) {
    const sp = LEAGUES[k].sport;
    if (!bySport.has(sp)) bySport.set(sp, []);
    bySport.get(sp).push(k);
  }
  const blocks = [...bySport.entries()].map(([sp, keys]) => {
    const S = SPORTS[sp] || { label: sp, icon: '' };
    const n = keys.filter(k => enabled.has(k)).length;
    return `<div class="title"><i class="sporticon">${S.icon}</i>${esc(S.label)}
        <span class="t-sub">${n} of ${keys.length} on</span></div>
      <ul class="toggle-list">${keys.map(row).join('')}</ul>`;
  }).join('');
  els.panelBody.innerHTML = `<p class="panel-note">Unchecked leagues disappear from the app entirely, including from the league dropdown.</p>${blocks}`;
}

function renderPanelTv() {
  // A group is checked when every service under it is, and half-checked when only some are.
  // Tapping the group row sets all of them, which is what the single checkbox used to do;
  // the chevron opens the list so you can say you have MLB.TV but not NHL Power Play.
  const groupRow = g => {
    const on = g.services.filter(sv => tvPkgs.has(sv.key)).length;
    const all = on === g.services.length, some = on > 0 && !all;
    const simple = g.services.length === 1 && g.services[0].key === g.key;
    const open = tvOpen.has(g.key);
    return `<li class="tv-group" data-tvgroup="${esc(g.key)}">
      <span class="box${all ? ' on' : some ? ' part' : ''}" data-tvall="${esc(g.key)}">${all ? '\u2713' : some ? '\u2013' : ''}</span>
      <span class="grow" data-tvall="${esc(g.key)}">
        <span class="t-name">${esc(g.label)}</span>
        <span class="t-sub">${esc(g.sub || '')}${simple ? '' : ` \u00b7 ${on} of ${g.services.length}`}</span>
      </span>
      ${simple ? '' : `<button class="tv-exp${open ? ' open' : ''}" data-tvexp="${esc(g.key)}"
         aria-expanded="${open}" aria-label="${open ? 'Hide' : 'Show'} ${esc(g.label)} services">\u203a</button>`}
    </li>` + (simple || !open ? '' : `<li class="tv-subs"><ul>${g.services.map(sv => {
      const sOn = tvPkgs.has(sv.key);
      return `<li data-tvsvc="${esc(sv.key)}">
        <span class="box${sOn ? ' on' : ''}">${sOn ? '\u2713' : ''}</span>
        <span class="grow"><span class="t-name">${esc(sv.label)}</span>
          <span class="t-sub">${esc(sv.sub || '')}</span></span>
      </li>`;
    }).join('')}</ul></li>`);
  };
  els.panelBody.innerHTML = `
    <ul class="toggle-list lead">
      <li data-act="tv-only">
        <span class="box${tvOnly ? ' on' : ''}">${tvOnly ? '\u2713' : ''}</span>
        <span class="grow"><span class="t-name">Only include televised games</span>
          <span class="t-sub">Hide anything that is not on a service below</span></span>
      </li>
      <li data-act="tv-fav"${tvOnly ? '' : ' class="dim"'}>
        <span class="box${tvFavOverride ? ' on' : ''}">${tvFavOverride ? '\u2713' : ''}</span>
        <span class="grow"><span class="t-name">Override for favorite teams</span>
          <span class="t-sub">Show your teams even when they are not on</span></span>
      </li>
    </ul>
    <p class="panel-note">Check what you actually have. Open a heading to say which ones \u2014
      having MLB.TV does not mean you have NHL Power Play, and you only get one regional
      network.</p>
    <ul class="toggle-list tv-list">${TV_GROUPS.map(groupRow).join('')}</ul>`;
}

function renderFavList() {
  const rows = [];
  for (const lg of LEAGUE_ORDER) {
    const list = [...(favTeams[lg] || [])].sort((a, b) => a.name.localeCompare(b.name));
    if (!list.length) continue;
    rows.push(`<h3>${esc(LEAGUES[lg].label)}</h3>` + list.map(t => teamRow(lg, t, true)).join(''));
  }
  els.panelBody.innerHTML = rows.length
    ? `<p class="panel-note">Their games are starred automatically and jump to the top while live.</p>
       <ul class="team-list">${rows.join('')}</ul>`
    : `<p class="panel-empty">No favorite teams yet.<br>Games your favorite teams play are starred automatically and jump to the top while live.</p>`;
}

function teamRow(lg, t, starred) {
  return `<li data-team="${esc(t.id)}" data-lg="${esc(lg)}">
    <img src="${esc(t.logo)}" alt="" loading="lazy">
    <div class="grow"><span class="t-name">${esc(t.full || t.name)}</span><span class="t-conf">${esc(t.conf || '')}</span></div>
    <button class="star inline${starred ? ' on' : ''}" aria-pressed="${starred}" aria-label="${starred ? 'Remove favorite' : 'Add favorite'}">${STAR_SVG}</button>
  </li>`;
}

function renderFavLeagues() {
  els.panelBody.innerHTML = `<div class="cat-list">${LEAGUE_ORDER.filter(k => enabled.has(k)).map(k => {
    const n = (favTeams[k] || []).length;
    return `<button class="cat-btn" data-favleague="${k}">
      <span>${esc(LEAGUES[k].label)}</span>
      <span>${n ? `<span class="count">${n} ★</span>` : ''}<span class="chev">›</span></span>
    </button>`;
  }).join('')}</div>`;
}

async function renderFavGroups() {
  const lg = panelLeague;
  els.panelBody.innerHTML = '<p class="panel-empty">Loading teams…</p>';
  await loadGroups(lg);
  if (panelView !== 'favgroups' || panelLeague !== lg) return;
  const groups = groupsByLeague[lg] || [];
  if (!groups.length) {
    els.panelBody.innerHTML = `<p class="panel-empty">Could not load teams for this league.
      <br><button class="btn-primary" style="max-width:200px;margin-top:14px" data-act="retry-groups">Try again</button></p>`;
    return;
  }
  const ids = favTeamIds(lg);
  els.panelBody.innerHTML = `<div class="cat-list">${groups.map(g => {
    const n = g.teams.filter(t => ids.has(t.id)).length;
    return `<button class="cat-btn" data-favgroup="${esc(g.id)}">
      <span>${esc(g.name)}<span class="sub">${g.teams.length} teams</span></span>
      <span>${n ? `<span class="count">${n} ★</span>` : ''}<span class="chev">›</span></span>
    </button>`;
  }).join('')}</div>`;
}

// The standings tree already carried every team's name, abbreviation and logo, so the picker
// needs no second request.
function teamsInGroup(lg, groupId) {
  const group = (groupsByLeague[lg] || []).find(g => g.id === groupId);
  return group ? [...group.teams].sort((a, b) => a.name.localeCompare(b.name)) : [];
}

async function renderFavTeams() {
  const lg = panelLeague, group = panelGroup;
  els.panelBody.innerHTML = `<input class="search" id="team-search" type="search" placeholder="Search teams" value="${esc(panelQuery)}" autocomplete="off">
    <p class="panel-empty">Loading teams…</p>`;
  let teams;
  try {
    await loadGroups(lg);
    teams = teamsInGroup(lg, group.id);
    if (!teams.length) throw new Error('no teams in this group');
  } catch (err) {
    // These are flaky public endpoints and a dropped request is common, so never leave the
    // user at a dead end — offer the retry rather than making them back out and come in again.
    els.panelBody.querySelector('.panel-empty').innerHTML =
      `Could not load teams: ${esc(err.message)}<br><button class="btn-primary" style="max-width:200px;margin-top:14px" data-act="retry-teams">Try again</button>`;
    return;
  }
  if (panelView !== 'favteams' || panelGroup !== group) return;
  panelTeams = teams;
  const ids = favTeamIds(lg);
  const q = panelQuery.trim().toLowerCase();
  const shown = q ? teams.filter(t => `${t.full} ${t.abbr}`.toLowerCase().includes(q)) : teams;
  const slot = els.panelBody.querySelector('.panel-empty');
  slot.outerHTML = shown.length
    ? `<ul class="team-list">${shown.map(t => teamRow(lg, t, ids.has(t.id))).join('')}</ul>`
    : '<p class="panel-empty">No teams match.</p>';
  const search = byId('team-search');
  search.addEventListener('input', () => { panelQuery = search.value; renderFavTeams(); });
  if (q) { search.focus(); search.setSelectionRange(search.value.length, search.value.length); }
}

/* Golf's picker is one flat searchable list instead of league -> conference -> team, because
 * golf has no conferences and the pool is a few hundred names. The current field sits at the
 * top, since the moment you want to star someone is usually right after watching them. */
function renderFavPlayers() {
  const lg = panelLeague;
  const pool = playerPool[lg] || [];
  const ids = favTeamIds(lg);
  // Anyone already starred stays listed even if they have dropped out of the pool.
  const extra = (favTeams[lg] || []).filter(t => !pool.some(p => p.id === t.id))
    .map(t => ({ id: t.id, name: t.name, full: t.full, flag: t.logo }));
  const all = [...pool, ...extra];
  const q = panelQuery.trim().toLowerCase();
  const shown = q ? all.filter(p => (p.full || '').toLowerCase().includes(q)) : all;
  panelTeams = all.map(p => ({ id: p.id, name: p.name, full: p.full, abbr: p.name, logo: p.flag, conf: LEAGUES[lg].short }));
  els.panelBody.innerHTML =
    `<input class="search" id="team-search" type="search" placeholder="Search players" value="${esc(panelQuery)}" autocomplete="off">`
    + (all.length
      ? (shown.length
          ? `<p class="panel-note">Everyone the app has seen in a field this season. The players in this week's tournament are at the top.</p>
             <ul class="team-list">${shown.map(p => teamRow(lg, { id: p.id, name: p.name, full: p.full, logo: p.flag, conf: '' }, ids.has(p.id))).join('')}</ul>`
          : '<p class="panel-empty">No players match.</p>')
      : `<p class="panel-empty">No players loaded yet.<br>Open this league on the board once and the field will appear here.</p>`);
  const search = byId('team-search');
  if (search) {
    search.addEventListener('input', () => { panelQuery = search.value; renderFavPlayers(); });
    if (q) { search.focus(); search.setSelectionRange(search.value.length, search.value.length); }
  }
}

function toggleFavTeam(lg, id) {
  const list = favTeams[lg] || [];
  if (list.some(t => t.id === id)) {
    favTeams[lg] = list.filter(t => t.id !== id);
  } else {
    // panelTeams is only filled by the Settings picker, so a star tapped on a card has to
    // find the player in the loaded field or in the accumulated pool.
    const pool = (playerPool[lg] || []).find(x => x.id === id);
    const t = panelTeams.find(x => x.id === id) || list.find(x => x.id === id)
      || (pool && { id: pool.id, name: pool.name, full: pool.full, abbr: pool.name, logo: pool.flag, conf: '' });
    if (!t) return;
    favTeams[lg] = [...list, { id: t.id, name: t.name, full: t.full, abbr: t.abbr, logo: t.logo, conf: t.conf || '' }];
  }
  lset(lg, 'favteams', favTeams[lg]);
  render();
}

els.settingsBtn.addEventListener('click', openPanel);
els.panelClose.addEventListener('click', closePanel);
els.panelBack.addEventListener('click', panelBack);
els.panel.addEventListener('click', e => {
  const viewBtn = e.target.closest('[data-view]');
  if (viewBtn) { showPanelView(viewBtn.dataset.view); return; }
  if (e.target.closest('[data-act="addteam"]')) { panelQuery = ''; showPanelView('favleagues'); return; }
  if (e.target.closest('[data-act="retry-teams"]')) { renderFavTeams(); return; }
  if (e.target.closest('[data-act="retry-groups"]')) { delete groupsByLeague[panelLeague]; renderFavGroups(); return; }
  const favLeague = e.target.closest('[data-favleague]');
  if (favLeague) {
    const lg = favLeague.dataset.favleague;
    panelQuery = '';
    showPanelView(LEAGUES[lg].format === 'leaderboard' ? 'favplayers' : 'favgroups', lg);
    return;
  }
  const favGroup = e.target.closest('[data-favgroup]');
  if (favGroup) {
    const g = (groupsByLeague[panelLeague] || []).find(x => x.id === favGroup.dataset.favgroup);
    panelQuery = '';
    showPanelView('favteams', g);
    return;
  }
  if (e.target.closest('[data-act="tv-only"]')) {
    tvOnly = !tvOnly; saveTv(); renderPanelTv(); render(); return;
  }
  if (e.target.closest('[data-act="tv-fav"]')) {
    tvFavOverride = !tvFavOverride; saveTv(); renderPanelTv(); render(); return;
  }
  const exp = e.target.closest('[data-tvexp]');
  if (exp) {
    const k = exp.dataset.tvexp;
    if (tvOpen.has(k)) tvOpen.delete(k); else tvOpen.add(k);
    renderPanelTv(); return;
  }
  const all = e.target.closest('[data-tvall]');
  if (all) {
    const g = TV_GROUPS.find(x => x.key === all.dataset.tvall);
    // Partially on counts as on, so one tap clears it rather than filling the rest in.
    const anyOn = g.services.some(sv => tvPkgs.has(sv.key));
    for (const sv of g.services) { if (anyOn) tvPkgs.delete(sv.key); else tvPkgs.add(sv.key); }
    saveTv(); renderPanelTv(); render(); return;
  }
  const svcRow = e.target.closest('li[data-tvsvc]');
  if (svcRow) {
    const k = svcRow.dataset.tvsvc;
    if (tvPkgs.has(k)) tvPkgs.delete(k); else tvPkgs.add(k);
    saveTv(); renderPanelTv(); render(); return;
  }
  const pollRow = e.target.closest('li[data-poll]');
  if (pollRow) {
    const lg = pollRow.dataset.polllg;
    selectedPoll[lg] = pollRow.dataset.poll;
    lset(lg, 'poll', selectedPoll[lg]);
    renderPanelPolls(); render(); return;
  }
  const leagueRow = e.target.closest('.toggle-list li[data-league]');
  if (leagueRow) {
    const k = leagueRow.dataset.league;
    if (enabled.has(k)) enabled.delete(k); else enabled.add(k);
    if (!enabled.size) enabled.add(k);                       // never zero leagues
    if (!enabled.has(single) && single !== FAVES) single = [...enabled][0];
    for (const m of [...multi]) if (!enabled.has(m)) multi.delete(m);
    renderPanelLeagues();
    onSelectionChanged();
    return;
  }
  const star = e.target.closest('.star.inline');
  if (star) {
    const li = star.closest('li');
    toggleFavTeam(li.dataset.lg, li.dataset.team);
    if (panelView === 'favlist') renderFavList();
    else {
      const on = favTeamIds(li.dataset.lg).has(li.dataset.team);
      star.classList.toggle('on', on);
      star.setAttribute('aria-pressed', String(on));
    }
  }
});

/* ---------- legend ----------
 * Built from the registry itself, so the plain-English description of a tier can never drift
 * away from what the code does. Worth more with eleven leagues, not less.
 */
function renderLegend() {
  // Grouped by sport: every league of a sport shares a tier rule, so listing all eleven was
  // eleven ways of saying five things. The text is generated from the registry, so the
  // plain-English description can never drift from what the code does.
  const act = activeLeagues();
  const bySport = new Map();
  for (const lg of act) {
    const sp = LEAGUES[lg].sport;
    if (!bySport.has(sp)) bySport.set(sp, []);
    bySport.get(sp).push(lg);
  }
  const rows = [...bySport.entries()].map(([sp, lgs]) => {
    const L = LEAGUES[lgs[0]], t = L.tier, S = SPORTS[sp] || { label: sp, icon: '' };
    let rule;
    if (t.rule === 'reach') {
      rule = `the margin against what is still in reach \u2014 within one reach, twice that, then
              beyond. Reach runs from about ${L.reach.floor.toFixed(0)} points up to
              ${L.reach.cap.toFixed(0)}, tapering at the end to roughly
              ${L.reach.perMin.toFixed(1)} per minute left`;
    } else if (t.rule === 'strokes') {
      rule = `how many strokes separate the leader from second place \u2014 Tier 1 is within
              ${t.unit}, and every tier after that is another ${t.unit}. Only first against
              second counts: what matters is who wins the tournament. Team match play \u2014 the
              Presidents Cup, Solheim Cup and Ryder Cup \u2014 is an ordinary head-to-head game
              on the same scale, counting match points instead of strokes`;
    } else if (t.rule === 'tie') {
      rule = `Tier 1 is a level game, Tier 2 a one-${L.unitName} lead, Tier 3 two, and so on`;
    } else if (t.rule === 'sets') {
      rule = `Tier 1 is level on sets, Tier 2 a one-set lead and Tier 3 two — and two sets up
              drops a tier further still when the leader is running away with the set being
              played as well`;
    } else if (t.rule === 'tennis') {
      rule = `Tier 1 is level on sets. A one-set lead is Tier 2 while the set being played is
              within ${t.runaway - 1} games and drops when it is not — further in a best of
              three, where one set is half the match, than in a best of five. Two sets down is
              the bottom`;
    } else {
      /* Leagues of one sport normally share a unit, which is why this groups by sport at all.
       * Lacrosse is the exception: its college margins are half again as wide as the PLL's, so
       * the units really are different and saying "within 2" for all three would be wrong. */
      const units = lgs.map(k => [LEAGUES[k].short, LEAGUES[k].tier.unit]);
      rule = new Set(units.map(u => u[1])).size === 1
        ? `Tier 1 is within ${t.unit} (one ${L.unitName}), Tier 2 is ${t.unit + 1}\u2013${t.unit * 2},
           and so on`
        : `Tier 1 is one band of ${L.unitName}s and every tier after that is another of the same
           width. How wide differs by league, because the margins do \u2014
           ${units.map(([sh, u]) => `${sh} ${u}`).join(', ')}`;
    }
    const gap = t.bottomSlot > t.bands
      ? ` Its deepest tier sits at ${t.bottomSlot} rather than ${t.bands}, so a blowout drops as
         far here as in a six-tier sport.`
      : '';
    const leagues = lgs.map(k => LEAGUES[k].short).join(', ');
    return `<span><b>${S.icon} ${esc(S.label)}</b> \u2014 ${rule}.${gap}
      <small>${esc(leagues)}</small></span>`;
  });
  // Only worth explaining when a league that actually splits by market is on the board.
  const split = act.some(lg => LEAGUES[lg].splitMarket);
  const regional = !split ? '' : `<h3>Regional games</h3>
     <span>CBS and Fox carry <b>different games in different markets</b> in the Sunday
       afternoon windows, and the scores feed cannot say which one you get \u2014 every NFL game
       arrives tagged national, because one network name is covering a dozen simultaneous
       games. Those are marked <b>regional</b>: the network is right, but the game may not be
       the one your affiliate shows, and <b>1/4</b> means that network has four games in the
       window and your market gets one of them.</span>
     <span>Everything else is the same everywhere \u2014 night games, Thanksgiving, Christmas and
       anything on cable or streaming are single-game windows. So is every other league here:
       regional feeds elsewhere have names of their own, which the TV filter reads.</span>`;

  byId('legend').innerHTML =
    `<h3>How the board is sorted</h3>
     <span>Live games first, tightest tier at the top. Inside a tier, the game that is
       <b>furthest through</b> comes first, measured as a share of the whole game \u2014 so half
       time is half time whatever the sport, and an NFL game starting the fourth quarter sits
       beside a college basketball game with ten minutes left.</span>
     <span>Starred games always sort first. Games that have just started are held at the bottom
       of Live for a few minutes, because ESPN flags them in progress before they begin.</span>
     <h3>Tiers by sport</h3>${rows.join('')}${regional}
     <p class="fine">Every sport is on the same tier scale, with no weighting for how big the
       league is \u2014 the most interesting game wins whatever sport it is in. Scores and odds from
       ESPN. Build ${APP_VERSION}.</p>`;
}

/* The pulse is one `pulse` class toggling on <body>, not a per-card CSS animation. Giving
 * each card its own animation with a negative delay drifted them apart, because moving a
 * card in the DOM restarts its animation while it keeps the old offset — that is what put
 * one flashing card exactly out of phase with the rest. */
const FLASH_MS = 2000;
setInterval(() => document.body.classList.toggle('pulse'), FLASH_MS / 2);

/* ---------- demo mode (?demo) ----------
 * Fakes a mid-evening slate so the ordering can be seen on a day with no games. Real teams,
 * only states change. Build this early: almost all UI testing goes through it.
 */
/* One card per indicator, built out of whatever games the board has. Everything goes through
 * flagsFor() and the normal renderer — nothing is faked downstream — so if a card here looks
 * right, the real thing is right. */
function applyAlertDemo(list) {
  const pool = list.filter(g => !isBoard(g) && LEAGUES[g.league].clock === 'down');
  if (pool.length < 6) return list;
  const out = pool.slice(0, 13).map(g => ({ ...g, home: { ...g.home }, away: { ...g.away } }));
  const live = (g, period, clock) => {
    g.state = 'in'; g.statusName = 'STATUS_IN_PROGRESS'; g.statusDetail = '';
    g.period = period; g.clock = clock;
    g.displayClock = `${Math.floor(clock / 60)}:${String(clock % 60).padStart(2, '0')}`;
  };
  const score = (g, away, home) => { g.away.score = away; g.home.score = home; };
  const line = (g, favHome, pts) => { g.fav = { favId: favHome ? g.home.id : g.away.id, points: pts, prob: null, details: 'demo' }; };
  const sit = g => { g.situation = { downDistance: '3rd & 4', ball: 'OPP 22', redZone: true }; g.poss = g.away.id; };
  const peak = (g, teamHome, lead) => { peakLeads[g.id] = { teamId: teamHome ? g.home.id : g.away.id, lead, at: Date.now() }; delete comebackState[g.id]; };

  // 1 flashing blue: Tier 1, late.          2 flashing red: big favourite losing, Q4.
  live(out[0], 4, 95);  score(out[0], 24, 21); line(out[0], true, 3);  sit(out[0]);
  live(out[1], 4, 420); score(out[1], 28, 21); line(out[1], true, 14);
  // 3 BOTH, so the card alternates between the two colours.
  live(out[2], 4, 60);  score(out[2], 27, 24); line(out[2], true, 17); sit(out[2]);
  // 4 upset watch (same as the alert, earlier).   5 blowout watch (close line, up 3 scores).
  live(out[3], 2, 300); score(out[3], 21, 14); line(out[3], true, 14);
  live(out[4], 3, 500); score(out[4], 10, 35); line(out[4], true, 3);
  // 6 comeback watch: was 24 down, now within a score.
  live(out[5], 3, 400); score(out[5], 28, 24); line(out[5], true, 3); peak(out[5], true, 24);
  // 7 ranked close game needs two ranked teams; only fires if this pair happens to be ranked.
  if (out[6]) { live(out[6], 2, 600); score(out[6], 17, 14); line(out[6], true, 2); }
  // 8-11 the finals.
  if (out[7]) { out[7].state = 'post'; score(out[7], 31, 28); line(out[7], true, 14); }            // upset
  if (out[8]) { out[8].state = 'post'; score(out[8], 35, 31); line(out[8], true, 3); peak(out[8], false, 21); } // comeback win
  if (out[9]) { out[9].state = 'post'; score(out[9], 24, 28); line(out[9], true, 21); }            // close call
  if (out[10]) { out[10].state = 'post'; score(out[10], 7, 52); line(out[10], true, 10); }         // blowout win
  // 12 delayed, 13 new game.
  if (out[11]) { live(out[11], 2, 500); score(out[11], 14, 14); out[11].statusName = 'STATUS_DELAYED'; out[11].statusDetail = 'Lightning'; }
  if (out[12]) { live(out[12], 1, 880); score(out[12], 0, 0); }
  return out;
}

function applyDemo(list) {
  if (DEMO_ALERTS) return applyAlertDemo(list);
  const out = list.map(g => isBoard(g)
    ? { ...g, players: g.players.map(p => ({ ...p })) }
    : { ...g, home: { ...g.home }, away: { ...g.away } });
  const byLeague = {};
  for (const g of out) (byLeague[g.league] = byLeague[g.league] || []).push(g);

  for (const [lg, all] of Object.entries(byLeague)) {
    const L = LEAGUES[lg];
    // Golf: put the tournament into a live round partway through the back nine, so the card
    // and the tier can be seen on a day with no golf on.
    if (L.format === 'leaderboard') {
      all.forEach((g, i) => {
        g.state = 'in';
        g.statusName = 'STATUS_IN_PROGRESS';
        g.round = 4;
        g.thru = [12, 15, 9][i % 3];
        g.holesLeft = (L.holes || 18) - g.thru;
        g.players.forEach((p, k) => { p.round = 4; p.thru = Math.min(18, g.thru + (k % 4)); });
      });
      continue;
    }
    const pre = all.filter(g => g.state === 'pre');
    // Margins chosen to land in a spread of tiers for whatever scheme this league uses.
    const unit = L.tier.rule === 'reach' ? 3 : (L.tier.unit || 1);
    const margins = [0, unit, unit * 2, unit * 4, 1, unit * 3, 0, unit];
    pre.slice(0, 8).forEach((g, i) => {
      const m = margins[i % margins.length];
      const base = L.demoBase || 10;
      g.state = 'in';
      g.statusName = 'STATUS_IN_PROGRESS';
      g.statusDetail = '';
      if (L.clock === 'down') {
        g.period = i % 2 ? L.regPeriods : Math.max(1, L.regPeriods - 1);
        g.clock = [95, 38, 540, 300, 620, 15, 420, 180][i % 8];
        g.displayClock = `${Math.floor(g.clock / 60)}:${String(g.clock % 60).padStart(2, '0')}`;
      } else if (L.clock === 'up') {
        g.period = 2;
        g.displayClock = `${[88, 76, 62, 55, 90, 70, 81, 67][i % 8]}'`;
      } else {
        g.period = [9, 8, 7, 6, 9, 5, 8, 7][i % 8];
        g.bases = { outs: i % 3, onFirst: i % 2 === 0, onSecond: i % 3 === 0, onThird: false, topHalf: i % 2 === 0 };
      }
      g.home.score = base + m;
      g.away.score = base;
      if (L.clock === 'down') {
        const spots = [['1st & 10', 'OWN 32', false], ['3rd & 2', 'OPP 18', true],
                       ['2nd & Goal', 'OPP 4', true], ['4th & 1', 'OWN 45', false]];
        const sp = spots[i % spots.length];
        g.situation = { downDistance: sp[0], ball: sp[1], redZone: sp[2] };
        g.poss = i % 2 ? g.home.id : g.away.id;
      }
      // A lead given back, so the comeback watch has something to find.
      if (i % 3 === 0) peakLeads[g.id] = { teamId: g.home.id, lead: m + (L.tier.unit || 1) * 3, at: Date.now() };
      if (i === 4) { g.statusName = 'STATUS_DELAYED'; }
      if (i === 6 && L.clock === 'down') { g.period = 1; g.clock = L.periodSeconds - 30;
        g.displayClock = `${Math.floor(g.clock / 60)}:${String(g.clock % 60).padStart(2, '0')}`; }
    });
    pre.slice(8, 12).forEach((g, i) => {
      g.state = 'post';
      g.statusName = 'STATUS_FINAL';
      g.period = L.regPeriods;
      const base = L.demoBase || 10;
      g.home.score = base + (i % 2 ? 0 : unit * 2);
      g.away.score = base + (i % 2 ? unit : 0);
    });
    // Give unpriced games a stable fake line so the odds line is exercised on any date.
    for (const g of all) {
      if (g.fav || L.pricing === 'none') continue;
      const n = Number(String(g.id).slice(-3)) || 0;
      g.fav = L.pricing === 'spread'
        ? { favId: n % 2 ? g.home.id : g.away.id, points: 1.5 + (n % 13), prob: null, details: 'demo' }
        : { favId: n % 2 ? g.home.id : g.away.id, points: null, details: 'demo',
            prob: { home: 0.4 + (n % 20) / 100, away: 0.6 - (n % 20) / 100, draw: 0 } };
    }
  }
  return out;
}

if (DEMO_SHUFFLE) {
  setInterval(() => {
    const live = games.filter(g => isLive(g) && !isNewGame(g));
    if (live.length < 2) return;
    const g = live[Math.floor(Math.random() * live.length)];
    const L = L_OF(g);
    const team = Math.random() < 0.5 ? g.home : g.away;
    team.score += L.clock === 'down' ? (L.tier.rule === 'reach' ? 2 : 7) : 1;
    if (L.clock === 'down' && g.clock > 120) {
      g.clock -= 90;
      g.displayClock = `${Math.floor(g.clock / 60)}:${String(g.clock % 60).padStart(2, '0')}`;
    }
    render();
  }, 6000);
}

/* ---------- pull to refresh ----------
 * The home-screen app has no browser chrome, so a downward drag from the very top opens a
 * strip UNDER the header (title, pickers and chips stay put) showing an arrow; past the
 * threshold it flips, and letting go refreshes.
 */
{
  const el = byId('ptr'), icon = el.querySelector('.ptr-icon');
  const THRESHOLD = 60, MAX = 100;
  let startY = null, pulling = false, dist = 0;
  const reset = () => {
    el.classList.add('settle'); el.classList.remove('show', 'armed', 'loading');
    el.style.height = ''; icon.textContent = '↓'; dist = 0;
    setTimeout(() => el.classList.remove('settle'), 300);
  };
  document.addEventListener('touchstart', e => {
    pulling = window.scrollY <= 0 && e.touches.length === 1 && els.panel.hidden
      && !el.classList.contains('loading');
    startY = pulling ? e.touches[0].clientY : null; dist = 0;
  }, { passive: true });
  document.addEventListener('touchmove', e => {
    if (!pulling) return;
    const dy = e.touches[0].clientY - startY;
    if (dy <= 0 || window.scrollY > 0) {
      dist = 0; el.classList.remove('show', 'armed'); el.style.height = ''; return;
    }
    dist = Math.min(dy * 0.55, MAX);
    el.classList.add('show');
    el.classList.toggle('armed', dist >= THRESHOLD);
    el.style.height = `${dist}px`;
  }, { passive: true });
  const release = () => {
    if (!pulling) return;
    pulling = false;
    if (dist < THRESHOLD) { reset(); return; }
    el.classList.remove('armed'); el.classList.add('loading'); icon.textContent = '↻';
    el.classList.add('settle'); el.style.height = '52px';
    Promise.resolve(refresh()).finally(() => setTimeout(reset, 350));
  };
  document.addEventListener('touchend', release);
  document.addEventListener('touchcancel', release);
}

/* ---------- wiring ---------- */
els.refreshBtn.addEventListener('click', refresh);
byId('board').addEventListener('click', e => {
  const exp = e.target.closest('[data-expand]');
  if (exp) {
    const id = exp.dataset.expand;
    if (expanded.has(id)) expanded.delete(id); else expanded.add(id);
    suppressNextSlide = true;        // the card changes height; do not animate that as a move
    render();
    return;
  }
  // Before the card star, which is a different thing: this follows a player, the other stars
  // the whole tournament.
  const pstar = e.target.closest('[data-player]');
  if (pstar) { toggleFavTeam(pstar.dataset.lg, pstar.dataset.player); return; }
  const star = e.target.closest('.star');
  if (star) toggleFavorite(star.closest('.card').dataset.id);
});
function goToDate(key) {
  if (!key) return;
  /* Always record the choice, including today. It used to store null for today and let the
   * default (`selectedDate || servedDate || localDateKey()`) work it out again — which meant
   * that with a servedDate of tomorrow, choosing today was a no-op and the picker was stuck.
   * The URL still drops the parameter for today; that is cosmetic and does not feed state. */
  selectedDate = key;
  const url = new URL(location.href);
  if (key !== localDateKey()) url.searchParams.set('date', key); else url.searchParams.delete('date');
  history.replaceState(null, '', url);
  onSelectionChanged();
}
els.dateSelect.addEventListener('change', () => goToDate(els.dateSelect.value));
els.datePrev.addEventListener('click', () => goToDate(shiftDate(selectedDate || localDateKey(), -1)));
els.dateNext.addEventListener('click', () => goToDate(shiftDate(selectedDate || localDateKey(), 1)));
els.weekSelect.addEventListener('change', () => {
  const [st, wk] = els.weekSelect.value.split(':').map(Number);
  weekSel[activeLeagues()[0]] = { seasontype: st, week: wk };
  onSelectionChanged();
});
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) { suppressNextSlide = true; refresh(); }
});

renderLeagueLabel();
renderPickers();
renderFilters();
renderLegend();
{ // drop the cache-busting ?v= once the matching build is running
  const url = new URL(location.href);
  if (url.searchParams.get('v') === APP_VERSION) {
    url.searchParams.delete('v');
    history.replaceState(null, '', url);
  }
}
refresh();
