/* QBB — the ESPN data layer.
 *
 * EVERY ESPN url, query parameter and field name in this app lives in this file. Nothing
 * else reads a raw ESPN response. That seam exists because these endpoints are
 * undocumented and have already changed shape twice on us (odds stripped at kickoff;
 * rankings reduced to the current week), and because a licensed feed has to be droppable in
 * without touching the rules. If you find yourself typing `competitions[0]` anywhere else,
 * put it here instead.
 *
 * No API key. `access-control-allow-origin: *` on every endpoint below, so phones talk to
 * ESPN directly and there is no server.
 *
 * Verified 2026-12-01/02 against live responses for all eleven v1 leagues.
 */

const ESPN = (() => {
  const SITE = 'https://site.api.espn.com/apis/site/v2/sports';
  const CORE = 'https://sports.core.api.espn.com/v2/sports';
  const WEB = 'https://site.web.api.espn.com/apis/v2/sports';

  /* ---------- urls ---------- */

  // `dates=YYYYMMDD` works on EVERY league including the week-based football feeds
  // (verified), which is what lets a combined board show one day across all sports.
  // ESPN filters by UTC day, so a late kickoff can land on the next date. We render in
  // local time and do not fight it.
  function scoreboardUrl(L, opt = {}) {
    let u = `${SITE}/${L.sport}/${L.slug}/scoreboard?limit=400`;
    // One group per request. `groups=90,35` is rejected outright (not JSON, not an error
    // object — the response simply is not parseable), so extra divisions mean extra calls.
    const grp = opt.group || L.groups;
    if (grp) u += `&groups=${grp}`;
    if (opt.week) u += `&seasontype=${opt.seasontype || 2}&week=${opt.week}`;
    else if (opt.date) u += `&dates=${opt.date}`;
    return u;
  }

  // The scoreboard strips `odds` the moment a game starts; this keeps the line through the
  // final. Note the competition id is needed as well as the event id.
  function oddsUrl(L, eventId, compId) {
    return `${CORE}/${L.sport}/leagues/${L.slug}/events/${eventId}/competitions/${compId || eventId}/odds`;
  }

  // level=3 returns conference -> division -> teams. Pro teams carry no `conferenceId` at
  // all, so this tree is the only way to know which division a team is in — and it works
  // uniformly for college too, which means one code path for every league.
  function standingsUrl(L, paramOverride) {
    const p = paramOverride || L.standingsParam;
    return `${WEB}/${L.sport}/${L.slug}/standings?level=3${p ? `&${p}` : ''}`;
  }

  /* ---------- odds ----------
   * `spread` is a REAL point spread only in football and basketball. Hockey returns a fixed
   * +/-1.5 puck line, baseball a +/-1.5 run line and soccer a coarse +/-0.5 goal line, so in
   * those leagues the number is meaningless as a measure of how one-sided a game is. What
   * every league does carry is `moneyLine` on each side (plus `drawOdds` for soccer), so the
   * cross-sport notion of "who is favoured" is the moneyline-implied probability.
   *
   * `homeTeamOdds.favorite` is authoritative. The sign of `spread` is NOT: a real NCAAW game
   * on 2026-12-01 had spread +32.5 with the AWAY team flagged favourite.
   */
  function impliedProb(ml) {
    if (typeof ml !== 'number' || !ml) return null;
    return ml < 0 ? -ml / (-ml + 100) : 100 / (ml + 100);
  }

  function parseOdds(L, o, home, away) {
    if (!o) return null;
    const hOdds = o.homeTeamOdds || {};
    const aOdds = o.awayTeamOdds || {};

    let favId = null;
    if (hOdds.favorite) favId = home.id;
    else if (aOdds.favorite) favId = away.id;

    // Moneyline-implied win probability, de-vigged across every outcome including the draw.
    const ph = impliedProb(hOdds.moneyLine);
    const pa = impliedProb(aOdds.moneyLine);
    const pd = impliedProb((o.drawOdds || {}).moneyLine);
    let prob = null;
    if (ph != null && pa != null) {
      const sum = ph + pa + (pd || 0);
      if (sum > 0) prob = { home: ph / sum, away: pa / sum, draw: pd ? pd / sum : 0 };
      if (!favId && prob) favId = prob.home > prob.away ? home.id : away.id;
    }

    // Only trust the number itself where it is a genuine point spread.
    let points = null;
    if (L.pricing === 'spread' && typeof o.spread === 'number') {
      points = Math.abs(o.spread);
      if (!favId && points) favId = o.spread < 0 ? home.id : away.id;
    }
    if (!favId && points == null && !prob) return null;
    return { favId, points, prob, details: o.details || '' };
  }

  /* Prefer DraftKings. Some NBA games carry a second entry named "DraftKings - Live Odds", so
   * match on the provider id rather than taking items[0].
   *
   * The null filter is load-bearing. The European soccer feeds answer with `odds: [null]` — a
   * one-element array holding nothing — and reading `.provider` off that threw, which took
   * down the whole league's fetch rather than one game's line. Caught 2026-12-07 on La Liga,
   * Serie A, the Bundesliga, Ligue 1 and women's college soccer, all four of which returned
   * no games at all until this. */
  function pickOddsItem(items) {
    const list = (items || []).filter(Boolean);
    return list.find(it => it.provider && String(it.provider.id) === '100') || list[0] || null;
  }

  /* ---------- parsing ---------- */

  function parseTeam(c) {
    const t = c.team || {};
    const rank = c.curatedRank && c.curatedRank.current;
    const rec = (c.records || []).find(r => r.type === 'total') || (c.records || [])[0];
    return {
      id: String(t.id || ''),
      abbr: t.abbreviation || '',
      name: t.shortDisplayName || t.name || t.displayName || '',
      full: t.displayName || '',
      logo: t.logo || ((t.logos || [])[0] || {}).href || '',
      // 99 means unranked. During the NCAA tournament ESPN reuses this to carry the SEED.
      curated: rank && rank <= 25 ? rank : null,
      record: rec ? rec.summary : '',
      score: Number(c.score) || 0,
      // Points/runs/goals per period. Absent entirely for soccer; per-inning for baseball;
      // 2 entries for NCAAM and 4 for every other basketball league.
      lines: (c.linescores || []).map(l => Number(l.value) || 0),
    };
  }

  // Every network ESPN lists for a game, from all three places it hides them. Some entries
  // are themselves a pair ("Peacock/NBCSN", "ESPN Unlmtd/MLB.TV"), so they are split too.
  function parseNetworks(comp) {
    const out = new Set();
    const add = v => String(v || '').split('/').map(s => s.trim()).filter(Boolean).forEach(s => out.add(s));
    add(comp.broadcast);
    for (const b of comp.broadcasts || []) for (const n of b.names || []) add(n);
    for (const g of comp.geoBroadcasts || []) {
      const m = g.media || {};
      if (m.shortName) add(m.shortName);
    }
    return [...out];
  }

  function parseBroadcast(comp) {
    if (comp.broadcast) return comp.broadcast;
    const names = (comp.broadcasts || []).flatMap(b => b.names || []);
    if (names.length) return names.join('/');
    const geo = (comp.geoBroadcasts || []).find(g => g.media && g.media.shortName);
    return geo ? geo.media.shortName : '';
  }

  /* Which SERVICE a network string belongs to. Ordered; first match wins, so the specific
   * cases come before the general ones. That ordering is load-bearing and several of these
   * rules exist only because it was got wrong:
   *
   *   "NBC Sports BA" is the Bay Area regional network, NOT NBC. It was reading as broadcast.
   *   "Fox 8", "Fox 9+", "FOX32" are local affiliates, NOT the Fox network.
   *   "CACC Network" is a Division II conference, NOT the ACC Network.
   *   "WNBA League Pass" was being swallowed by the NBA League Pass rule.
   *   "Hudl.com" and "BSUBulldogs.com" are college streams, not MLB club services.
   *
   * Checked against all 200 distinct strings in a 1,020-game survey (2026-12-07). Anything
   * unmatched falls to 'otherstream', which is on by default.
   */
  const NETWORK_RULES = [
    // --- out-of-market passes. WNBA before NBA, or "WNBA League Pass" matches the NBA rule.
    [/WNBA League|WNBA LP/i,                                      'wnbapass'],
    [/league pass|NBA League/i,                                   'nbapass'],
    [/^MLB\.TV/i,                                                 'mlbtv'],
    [/NHL\.TV|power play/i,                                       'nhlpass'],
    [/^NFL\+|NFL Plus/i,                                          'nflplus'],
    [/^NWSL\+/i,                                                  'nwslplus'],
    // --- league-owned CABLE channels, not the passes above ---
    [/^NBA App|NBAGLeague\.com/i,                                 'nbaapp'],
    [/^NBA TV$/i,                                                 'nbatv'],
    [/^MLB Net/i,                                                 'mlbnet'],
    [/^NHL Net/i,                                                 'nhlnet'],
    [/^NFL Net|^NFL Network/i,                                    'nflnet'],
    // --- clubs selling direct. Before the generic .com / app rules below, and before the
    //     regional networks, since several share a city name with one.
    [/^Angels\.TV/i, 't_angels'], [/BravesVision/i, 't_braves'], [/^Brewers\.TV/i, 't_brewers'],
    [/^Cardinals\.TV/i, 't_cardinals'], [/^DBACKS\.TV/i, 't_dbacks'], [/^CLEGuardians\.TV/i, 't_guardians'],
    [/^Mariners\.TV/i, 't_mariners'], [/^Marlins\.TV/i, 't_marlins'], [/^Nationals\.TV/i, 't_nationals'],
    [/^Padres\.TV/i, 't_padres'], [/^Rays\.TV/i, 't_rays'], [/^Reds\.TV/i, 't_reds'],
    [/^Rockies\.TV/i, 't_rockies'], [/^Royals\.TV/i, 't_royals'], [/^Tigers\.TV/i, 't_tigers'],
    [/^Twins\.TV/i, 't_twins'],
    [/BlazerVision/i, 't_blazers'], [/^Bucks App/i, 't_bucks'], [/ClipperVision/i, 't_clippers'],
    [/^Jazz\+/i, 't_jazz'], [/^MavsTV/i, 't_mavs'], [/^Pelicans\.com/i, 't_pelicans'],
    [/^Suns Live/i, 't_suns'], [/^Thunder App/i, 't_thunder'],
    [/Liberty Live/i, 't_liberty'], [/^Merc\+/i, 't_mercury'],
    [/^Blues App/i, 't_blues'], [/^Mammoth\+/i, 't_mammoth'], [/^Victory\+/i, 't_victory'],
    // --- standalone streamers ---
    [/ESPN ?Unlmtd|ESPN Unlimited/i,                              'espnunlimited'],
    [/ESPN\+|^ESPN3|SECN\+|ACCNX|ACCN Extra|B1G\+|MW\+|ESPNU\+|Big Ten Plus/i, 'espnplus'],
    [/peacock/i,                                                  'peacock'],
    [/paramount/i,                                                'paramount'],
    [/prime video ?\(|prime video-/i,                             'primelocal'],
    [/prime video|^amazon/i,                                      'prime'],
    [/MLS Season Pass/i,                                          'mlspass'],
    [/apple tv/i,                                                 'appletvbase'],
    [/netflix/i,                                                  'netflix'],
    [/^max$|hbo/i,                                                'max'],
    [/^beIN/i,                                                    'bein'],
    [/^Fandango/i,                                                'fandango'],
    [/^Roku/i,                                                    'roku'],
    // --- conference networks. CACC is a Division II conference, so it must lose to the
    //     smaller-conference rule rather than win on the letters "ACC".
    [/^CACC|MEAC Network|Summit League|Patriot League|NEC Front Row|Ivy League|ASUN|Big Sky TV|SWAC|^MWN$|Mountain West Net/i, 'confother'],
    [/^BTN$|B1G Network|Big Ten Network/i,                        'btn'],
    [/SEC Network/i,                                              'secn'],
    [/ACC Network/i,                                              'accn'],
    [/Pac-12 Net/i,                                               'pac12'],
    /* Regional networks come BEFORE the broadcast rules. "NBC Sports BA" is the Bay Area
     * regional network and matching on its leading "NBC" put it on broadcast TV, which told
     * anyone with an antenna they could watch a game they cannot. The bare team codes
     * (CBJNHL, CARNHL, MINNHL) are NHL regional feeds. */
    [/Bally|FanDuel S/i,                                          'bally'],
    [/^NBC Sports (BA|CA|BO|Phil|Bay|Boston|Cali|Chic|Wash)/i,    'nbcregional'],
    [/^SNY$/i,                                                    'sny'],
    [/SportsNet LA|^SNLA/i,                                       'snla'],
    [/^ROOT/i,                                                    'root'],
    [/^Sportsnet/i,                                               'sportsnet'],
    [/NESN/i,                                                     'nesn'],
    [/^MSG/i,                                                     'msg'],
    [/^YES$|DAZN \(YES\)/i,                                       'yes'],
    [/MASN/i,                                                     'masn'],
    [/Marquee/i,                                                  'marquee'],
    [/^CHSN/i,                                                    'chsn'],
    [/MNMT|Monumental/i,                                          'monumental'],
    [/Altitude/i,                                                 'altitude'],
    [/Space City/i,                                               'spacecity'],
    [/Spectrum/i,                                                 'spectrum'],
    [/Scripps/i,                                                  'scripps'],
    [/Midco/i,                                                    'midco'],
    [/^Rangers Sports/i,                                          'rangerssn'],
    [/NHL$|^DSN$|^ABTV$|^ERADM$|^GCSEN$|^BN\+$|Sports ?Net(work)?$|Hornets Sports|Tiger Sports/i, 'rsnother'],
    // --- college streaming. Before the local-affiliate rule, which would eat some of them.
    [/FloSports/i,                                                'flosports'],
    [/Digital Network|Sports Network$|^MIAC|^GLVC|^GAC |^UMAC|Conference TV|^CIAA|Network TV|^NSN$|^NCN$|^MEC TV|^SIAC|^CCIW|^Empire 8|^PAC |^North Coast|Roll Rivers|^Centennial|^Central Dutch|^Rock Athletics|Lakeland University/i, 'confdigital'],
    [/\.com$|^Hudl|BoxCast|Team 1 Sports|BDG Sports|Athletics$|^TCNJ|All-Access|Insider$|^RHStv|MuscoVision/i,  'schoolsite'],
    [/YouTube/i,                                                  'youtube'],
    // --- broadcast: local affiliates first, then the networks themselves. A numbered or
    //     call-sign channel is a local station even when it carries a network's name.
    [/^[KW][A-Z]{2,4}\b|-TV\b|News First$|Family \d|^Vegas \d|^Utah \d|The Spot|^Gray Media$|^MyMi$|^PTB Live$|^Arizona|^FOX\d|^Fox \d|^NBC \d|^CBS \d|^ABC \d|^CW [A-Z]|^TV\d/i, 'localtv'],
    [/^(Telemundo|Universo|Tele|Univision|FOX Deportes|ESPN Deportes)\b/i, 'spanish'],
    [/^ABC\b/i,                                                   'abc'],
    [/^ION\b/i,                                                   'ion'],
    [/^CBSSN|^CBS Sports Net/i,                                   'cbssn'],
    [/^CBS\b/i,                                                   'cbs'],
    [/^NBCSN/i,                                                   'nbcsn'],
    [/^CNBC/i,                                                    'cnbc'],
    [/^NBC\b/i,                                                   'nbc'],
    [/^FS1/i,                                                     'fs1'],
    [/^FS2/i,                                                     'fs2'],
    [/^FOX\b|^Fox\b/,                                             'fox'],
    [/^CW\b|^The CW/i,                                            'cw'],
    // --- the rest of cable ---
    [/^ESPNEWS/i,                                                 'espnews'],
    [/^ESPNU/i,                                                   'espnu'],
    [/^ESPN2/i,                                                   'espn2'],
    [/^ESPN\b/i,                                                  'espn'],
    [/^TNT/i,                                                     'tnt'],
    [/^TBS/i,                                                     'tbs'],
    [/^truTV/i,                                                   'trutv'],
    [/^USA\b/i,                                                   'usa'],
    [/Golf Chnl|Golf Channel/i,                                   'golfch'],
    // --- elsewhere in the world ---
    [/^TSN|^TVA$|TV Azteca/i,                                     'foreign'],
    [/^DAZN/i,                                                    'dazn'],
  ];
  function networkPackage(name) {
    for (const [re, key] of NETWORK_RULES) if (re.test(name)) return key;
    return 'otherstream';
  }

  // Postseason and tournament games carry a headline naming the round.
  function parseNote(comp) {
    const headline = ((comp.notes || [])[0] || {}).headline || '';
    if (!headline) return '';
    if (!/championship|tournament|playoff|bowl|final|round|series|\bNIT\b|phase/i.test(headline)) return '';
    const parts = headline.split(' - ').map(s => s.trim()).filter(Boolean);
    return (parts.length > 1 ? parts.slice(1).join(' · ') : headline).replace(/ Region/g, '');
  }

  /* Football's down, distance and ball spot, for the extra line on a flashing close game.
   * `downDistanceText` is the whole phrase ("1st & 10 at TCU 19") and the spot is shown
   * separately, so the trailing "at ..." comes off when falling back to it. */
  const ORDINALS = { 1: '1st', 2: '2nd', 3: '3rd', 4: '4th' };
  function parseSituation(sit) {
    if (!sit) return null;
    let downDistance = (sit.shortDownDistanceText || sit.downDistanceText || '')
      .replace(/\s+at\s+.*$/i, '');
    if (!downDistance && sit.down >= 1 && sit.down <= 4) {
      const dist = sit.distance === 0 ? 'Goal' : sit.distance;
      downDistance = dist == null ? ORDINALS[sit.down] : `${ORDINALS[sit.down]} & ${dist}`;
    }
    const ball = sit.possessionText || '';
    if (!downDistance && !ball) return null;
    return { downDistance, ball, redZone: !!sit.isRedZone };
  }

  // Baseball carries the only situation we use in v1: outs and the inning half, which is how
  // a clockless sport reports how much of the game is left.
  function parseBaseball(comp, status) {
    const s = comp.situation || {};
    return {
      outs: typeof s.outs === 'number' ? s.outs : null,
      onFirst: !!s.onFirst, onSecond: !!s.onSecond, onThird: !!s.onThird,
      // ESPN does not label the half directly; the status detail reads "Top 7th" / "Bot 7th".
      topHalf: /^top/i.test(status.detail || status.shortDetail || ''),
    };
  }

  /* ---------- golf ----------
   * A tournament is one "game" whose competitors are players, so this returns a different
   * shape: `players` instead of home/away. One scoreboard call carries the ENTIRE field with
   * every hole of every round already played, so the leaderboard needs no second request.
   *
   * Three things ESPN does NOT give you here, all verified 2026-12-03:
   *
   *  - There is no `thru` field anywhere. A round in progress simply has fewer than 18
   *    entries in its hole array, so thru is that array's length. A round not yet started is
   *    present but empty: {"period": 2}.
   *  - `competitors[].statistics` is empty on every golf payload we have seen. Do not use it.
   *  - The standings endpoint returns `children: []` for golf in every season tried, so
   *    there is no FedExCup list to build a player picker from. app.js accumulates players
   *    out of the fields themselves instead.
   *
   * The event status and the COMPETITION status mean different things and both are needed.
   * The event is "in" for all four days; the competition is only "in" while a round is
   * actually being played, and reads "post" with detail "Round 1 - Play Complete" overnight.
   * Live-ness on the board follows the competition, so a tournament between rounds does not
   * sit in Live with nothing happening.
   */
  function toPar(v) {
    const t = String(v == null ? '' : v).trim();
    if (!t) return null;
    if (/^(E|EVEN)$/i.test(t)) return 0;
    const n = Number(t.replace('+', ''));
    return Number.isFinite(n) ? n : null;
  }

  function parsePlayer(c) {
    const a = c.athlete || {};
    const rounds = c.linescores || [];
    /* The last round with any holes in it is the one being played (or the last completed).
     *
     * Not every tour sends holes. Measured across the 2026 season: the PGA Tour does on 53 of
     * 53 events, the LPGA on 4 of 30, the DP World Tour on 0 of 5. And a finished tournament
     * drops the arrays even where they existed. So "no holes" has to mean UNKNOWN rather than
     * eighteen — claiming thru 18 told the board every player had finished while a round was
     * still being played, which is what made the DP World card read "between rounds" for four
     * days straight. */
    let round = 0, thru = 0, holesKnown = false;
    rounds.forEach((r, i) => {
      const n = (r.linescores || []).length;
      if (n) { round = i + 1; thru = n; holesKnown = true; }
      else if (r.displayValue != null && round < i + 1) { round = i + 1; thru = 0; }
    });
    const st = ((c.status || {}).type || {});
    return {
      id: String(c.id || a.id || a.displayName || ''),
      name: a.shortName || a.displayName || '',
      full: a.displayName || '',
      flag: ((a.flag || {}).href) || '',
      score: toPar(c.score),                       // to par for the tournament, null if none
      today: toPar((rounds[round - 1] || {}).displayValue),
      // To par for each round, so a comeback can be measured against the 54-hole standings.
      rounds: rounds.map(r => toPar(r.displayValue)),
      pos: Number(c.order) || 0,
      round, thru, holesKnown,
      // "MC", "WD", "DQ" arrive as a status description when ESPN sets one.
      note: /cut|withdraw|disqualif/i.test(st.description || '')
        ? (st.description || '').slice(0, 2).toUpperCase() : '',
    };
  }

  function parseTournament(L, ev) {
    const comp = (ev.competitions || [])[0];
    if (!comp) return null;
    const players = (comp.competitors || []).map(parsePlayer)
      .filter(p => p.id && p.score !== null)
      .sort((a, b) => (a.pos || 999) - (b.pos || 999) || a.score - b.score);
    const evState = ((ev.status || {}).type || {}).state || 'pre';
    const compType = (comp.status || {}).type || {};
    const state = compType.state === 'in' ? 'in' : evState === 'post' ? 'post' : 'pre';

    // Holes left TODAY, which is what the combined sort needs: the last group on the course
    // decides when coverage ends, so it is the smallest `thru` among players still going.
    // Only meaningful where the tour actually sends holes.
    const holesKnown = players.some(p => p.holesKnown);
    const onCourse = players.filter(p => !p.note && p.round);
    const minThru = holesKnown && onCourse.length ? Math.min(...onCourse.map(p => p.thru)) : 0;

    return {
      id: String(ev.id),
      compId: String(comp.id || ev.id),
      league: L.key,
      format: 'leaderboard',
      date: new Date(ev.date),
      endDate: ev.endDate ? new Date(ev.endDate) : null,
      state,
      statusName: compType.name || '',
      statusDetail: compType.detail || compType.shortDetail || '',
      round: Math.max(1, ...players.map(p => p.round), 1),
      thru: minThru,
      holesKnown,
      holesLeft: state === 'in' && holesKnown ? Math.max(0, (L.holes || 18) - minThru) : 0,
      // The event's own dates, which is the only progress signal a totals-only tour gives.
      window: { start: new Date(comp.startDate || ev.date),
                end: new Date(comp.endDate || ev.endDate || ev.date) },
      name: ev.shortName || ev.name || '',
      fullName: ev.name || '',
      players,
      tv: parseBroadcast(comp),
      networks: parseNetworks(comp),
      note: '',
    };
  }

  /* ---------- tennis ----------
   * A tennis event is a TOURNAMENT whose `groupings` are the draws and whose competitions are
   * individual matches, so one event expands into many games. Each match is an ordinary
   * two-sided contest once it is pulled out, which is why this returns normal game objects
   * with `draw` and `bestOf` added rather than a shape of its own.
   *
   * Four things ESPN does not hand over, all verified 2026-12-07:
   *
   *  - No `score` on a competitor. Sets won are COUNTED from the linescores, each of which
   *    carries a `winner` flag; `tiebreak` holds the tiebreak points, not the set score.
   *  - `format.regulation.periods` is 5 on every match in every draw, qualifying and doubles
   *    included, so it cannot tell best-of-three from best-of-five. The event's `major` flag,
   *    the draw and the round are what decide it.
   *  - Singles carry `athlete`; doubles carry `roster` with two athletes and no `athlete` at
   *    all, which is why names come from either place.
   *  - No standings tree and no rankings, so a seed (`curatedRank`) is the only number a
   *    player carries. Seeds run to 32, not 25.
   *
   * The same tournament object is served by BOTH tour feeds, so each tour takes only the
   * draws it claims in the registry or every major would show every match twice.
   */
  function parseTennisSide(c) {
    const ath = c.athlete || null;
    const roster = c.roster || {};
    const people = ath ? [ath] : (roster.athletes || []);
    const sets = (c.linescores || []).map(l => ({
      games: Number(l.value) || 0,
      tiebreak: typeof l.tiebreak === 'number' ? l.tiebreak : null,
      won: l.winner === true,
    }));
    const seed = (c.curatedRank || {}).current;
    const name = ath ? (ath.shortName || ath.displayName || '')
                     : (roster.shortDisplayName || roster.displayName || '');
    const full = ath ? (ath.displayName || '')
                     : (roster.displayName || roster.shortDisplayName || '');
    return {
      id: String(c.id || ''),
      abbr: name,
      name,
      full,
      logo: ((people[0] || {}).flag || {}).href || '',
      // Seeds sit in the same slot a poll rank would, and run to 32.
      curated: seed && seed <= 32 ? seed : null,
      record: '',
      // Derived, because there is no score field: sets won is how many sets this side took.
      score: sets.filter(x => x.won).length,
      lines: sets.map(x => x.games),
      sets,
    };
  }

  /* Best of five is men's singles in the main draw of a Grand Slam, and nothing else — not
   * qualifying, where even the majors play best of three, and not doubles, whose third set is
   * a match tiebreak. */
  function tennisBestOf(ev, comp, draw) {
    const qual = /qualif/i.test(((comp.round || {}).displayName) || '');
    return ev.major && !qual && draw === 'mens-singles' ? 5 : 3;
  }

  function parseTennis(L, ev) {
    const claimed = (L.draws || []).map(d => d.id);
    const out = [];
    for (const grouping of ev.groupings || []) {
      const draw = ((grouping.grouping || {}).slug) || '';
      if (claimed.length && !claimed.includes(draw)) continue;
      for (const comp of grouping.competitions || []) {
        const round = ((comp.round || {}).displayName) || '';
        // Qualifying is not televised and a Grand Slam qualifying day is hundreds of matches.
        if (/qualif/i.test(round)) continue;
        const cs = comp.competitors || [];
        const homeC = cs.find(c => c.homeAway === 'home') || cs[0];
        const awayC = cs.find(c => c.homeAway === 'away') || cs[1];
        if (!homeC || !awayC) continue;
        const st = comp.status || {};
        const type = st.type || {};
        const home = parseTennisSide(homeC), away = parseTennisSide(awayC);
        if (!home.name || !away.name) continue;
        out.push({
          id: String(comp.id || ''),
          compId: String(comp.id || ''),
          league: L.key,
          format: 'match-set',
          draw,
          bestOf: tennisBestOf(ev, comp, draw),
          date: new Date(comp.startDate || comp.date || ev.date),
          state: type.state || 'pre',
          statusName: type.name || '',
          statusDetail: type.shortDetail || type.detail || '',
          period: st.period || 0,
          clock: 0, displayClock: '',
          home, away, fav: null,
          tv: parseBroadcast(comp),
          networks: parseNetworks(comp),
          name: ev.shortName || ev.name || '',
          fullName: ev.name || '',
          /* The card's note line is the only place a tennis match can say WHICH tournament it
           * belongs to — the status line is spent on the set score — so the tournament and the
           * round share it. */
          note: round ? `${ev.shortName || ev.name || ''} · ${round}` : (ev.shortName || ev.name || ''),
          poss: null,
          lines: { home: home.lines, away: away.lines },
        });
      }
    }
    return out;
  }

  function parseEvent(L, ev, spreadCache) {
    // Tennis: one event is a whole tournament, so this is the one league shape that returns
    // MANY games. The caller flattens whatever comes back.
    if (L.format === 'draws') return parseTennis(L, ev);
    /* Team match play — the Presidents Cup, Solheim Cup and Ryder Cup — is NOT a leaderboard.
     * ESPN returns exactly two competitors of `type: "team"` ("USA" / "INTL" / "EUR") with a
     * match-point score and a country flag for a logo: an ordinary head-to-head game. So it
     * goes down the normal path and gets the normal card, and only the tier label changes.
     *
     * Without this it parsed as a two-player tournament whose players had blank names,
     * because parsePlayer reads competitor.athlete and a team competitor has none. Verified
     * against the 2026 Presidents Cup and Solheim Cup. */
    if (L.format === 'leaderboard') {
      const cs = ((ev.competitions || [])[0] || {}).competitors || [];
      if (!cs.length || cs[0].type !== 'team') return parseTournament(L, ev);
    }
    const comp = (ev.competitions || [])[0];
    if (!comp) return null;
    const competitors = comp.competitors || [];
    const homeC = competitors.find(c => c.homeAway === 'home');
    const awayC = competitors.find(c => c.homeAway === 'away');
    if (!homeC || !awayC) return null;
    const home = parseTeam(homeC);
    const away = parseTeam(awayC);
    const st = comp.status || ev.status || {};
    const type = st.type || {};

    let fav = parseOdds(L, pickOddsItem(comp.odds), home, away);
    if (fav) spreadCache[ev.id] = fav;
    else fav = spreadCache[ev.id] || null;

    const g = {
      id: String(ev.id),
      compId: String(comp.id || ev.id),
      league: L.key,
      date: new Date(ev.date),
      state: type.state || 'pre',                 // pre | in | post
      statusName: type.name || '',
      statusDetail: type.shortDetail || type.detail || '',
      period: st.period || 0,
      clock: Number(st.clock) || 0,
      displayClock: st.displayClock || '',
      home, away, fav,
      tv: parseBroadcast(comp),
      networks: parseNetworks(comp),
      note: parseNote(comp),
      // Who has the ball. Football states it outright as a team id; baseball does not need
      // to, because the half-inning says it. Basketball and hockey carry no possession at
      // all — their `situation` block holds only `lastPlay` — so there is nothing to show.
      poss: (comp.situation || {}).possession ? String(comp.situation.possession) : null,
    };
    if (L.format === 'leaderboard') {
      // A golf league that reached here is a team match-play event.
      g.format = 'match';
      g.name = ev.shortName || ev.name || '';
      g.fullName = ev.name || '';
      g.window = { start: new Date(comp.startDate || ev.date),
                   end: new Date(comp.endDate || ev.endDate || ev.date) };
    }
    if (L.clock === 'down') g.situation = parseSituation(comp.situation);
    // Per-period scores, so the biggest lead a side ever held can be reconstructed from a
    // cold start rather than only from the moment the app happened to be open.
    g.lines = {
      home: (homeC.linescores || []).map(x => Number(x.value) || 0),
      away: (awayC.linescores || []).map(x => Number(x.value) || 0),
    };
    if (L.clock === 'innings') g.bases = parseBaseball(comp, type);
    return g;
  }

  /* ---------- rankings ----------
   * Two sources, because one is not enough. The site endpoint only returns polls published
   * for the CURRENT week, so once AP and the CFP committee fall a week behind the coaches
   * poll they vanish from it completely. The core index lists the latest edition of every
   * poll, each with its own week, and carries the team id inside each $ref so there is no
   * extra request per team. Core wins where both have a poll.
   *
   * Learned the hard way in the single-sport app; do not drop back to one of them.
   */
  function rankingsUrl(L) { return `${SITE}/${L.sport}/${L.slug}/rankings`; }
  function rankingsIndexUrl(L) {
    return `${CORE}/${L.sport}/leagues/${L.slug}/rankings?limit=50`;
  }

  async function pollsFromIndex(L, allowed) {
    const idx = await fetchJson(rankingsIndexUrl(L));
    const refs = (idx.items || []).map(i => String(i.$ref || '')).map(url => ({
      url: url.replace(/^http:/, 'https:'),
      id: (url.match(/\/rankings\/(\d+)/) || [])[1],
      season: Number((url.match(/\/seasons\/(\d+)/) || [])[1]) || 0,
    })).filter(r => r.id && allowed.includes(r.id));
    if (!refs.length) return {};
    // The index keeps stale editions from past seasons; only take the newest present.
    const season = Math.max(...refs.map(r => r.season));
    const out = {};
    await Promise.all(refs.filter(r => r.season === season).map(async r => {
      try {
        const doc = await fetchJson(r.url);
        const ranks = {};
        for (const x of doc.ranks || []) {
          const id = ((x.team && x.team.$ref) || '').match(/\/teams\/(\d+)/);
          if (id && x.current) ranks[id[1]] = x.current;
        }
        if (Object.keys(ranks).length) out[r.id] = ranks;
      } catch { /* one poll failing must not take the rest down */ }
    }));
    return out;
  }

  // `allowed` is every poll id this league cares about, user-pickable and level alike.
  async function fetchRankings(L, allowed) {
    const polls = {};
    try {
      const data = await fetchJson(rankingsUrl(L));
      for (const r of data.rankings || []) {
        const id = String(r.id);
        if (!allowed.includes(id)) continue;
        const ranks = {};
        for (const x of r.ranks || []) if (x.team && x.current) ranks[String(x.team.id)] = x.current;
        if (Object.keys(ranks).length) polls[id] = ranks;
      }
    } catch { /* the index below is the better source anyway */ }
    try { Object.assign(polls, await pollsFromIndex(L, allowed)); } catch { /* site data stands */ }
    return polls;
  }

  /* ---------- standings tree -> filter groups ----------
   * Collects every node that actually holds teams. A conference split into divisions
   * (Sun Belt - East / West) arrives as two such nodes; they are merged back under the
   * parent name so the chip says "Sun Belt" once.
   */
  // The entries carry the whole team object — id, names, abbreviation and logos — so this one
  // request supplies both the filter chips and the Favorite Teams picker.
  //
  // Do NOT be tempted by .../{sport}/{slug}/teams for the picker instead: that endpoint
  // returns Access-Control-Allow-Origin only intermittently (same URL, 200 either way), so a
  // browser gets a CORS failure at random. Caught on hockey/nhl/teams on 2026-12-02.
  function walkStandings(node, out, depth = 0) {
    const entries = (node.standings && node.standings.entries) || [];
    if (entries.length) {
      out.push({
        id: String(node.id || ''),
        name: node.name || '',
        teams: entries.map(e => e.team).filter(Boolean).map(t => ({
          id: String(t.id || ''),
          name: t.shortDisplayName || t.displayName || '',
          full: t.displayName || '',
          abbr: t.abbreviation || '',
          logo: ((t.logos || [])[0] || {}).href || '',
        })).filter(t => t.id),
      });
    }
    for (const child of node.children || []) walkStandings(child, out, depth + 1);
  }

  // A conference split into divisions (Sun Belt - East / West) arrives as two nodes; they are
  // merged back under the parent name so the chip reads "Sun Belt" once.
  function mergeSplitGroups(groups) {
    const byName = new Map();
    for (const g of groups) {
      const base = g.name.includes(' - ') ? g.name.split(' - ')[0].trim() : g.name;
      const existing = byName.get(base);
      if (existing) existing.teams.push(...g.teams);
      else byName.set(base, { id: g.id, name: base, teams: [...g.teams] });
    }
    return [...byName.values()];
  }

  async function fetchGroups(L, paramOverride) {
    const res = await fetch(standingsUrl(L, paramOverride));
    if (!res.ok) throw new Error(`standings ${res.status}`);
    const out = [];
    walkStandings(await res.json(), out);
    const groups = mergeSplitGroups(out).filter(g => g.teams.length);
    groups.sort((a, b) => a.name.localeCompare(b.name));
    return groups;
  }

  async function fetchJson(url) {
    const res = await fetch(url, { cache: 'no-store' });
    if (!res.ok) throw new Error(`ESPN responded ${res.status}`);
    return res.json();
  }

  // leagues[0].calendar: a flat list of dates for day-based leagues, or blocks of labelled
  // weeks for the week-based football feeds. Postseason entries are named rounds
  // ("Wild Card", "Super Bowl"), never numbers, so always label from `label`.
  function parseCalendar(L, data) {
    const league = (data.leagues || [])[0] || {};
    const cal = league.calendar || [];
    if (L.calendar === 'week') {
      const blocks = [];
      for (const block of cal) {
        if (!block || !block.entries) continue;
        blocks.push({
          seasontype: Number(block.value) || 2,
          label: block.label || '',
          weeks: block.entries.map(e => ({ value: Number(e.value) || 0, label: e.label || '' })),
        });
      }
      // The week in progress is at the TOP level as `week.number` — there is no
      // `season.type.week`, so reading it from the league block silently yields undefined
      // and the picker lands on Hall of Fame Weekend.
      return { blocks,
               week: (data.week || {}).number || null,
               seasontype: ((league.season || {}).type || {}).type || 2 };
    }
    // Golf's calendar is a list of TOURNAMENTS, not days: objects with a label and a
    // start/end date rather than ISO strings. Expand each into the days it covers so the
    // date picker still works when only golf is on the board.
    if (L.calendar === 'event') {
      const dates = [], events = [];
      for (const c of cal) {
        if (!c || !c.startDate) continue;
        events.push({ id: String(c.id || ''), label: c.label || '',
                      start: c.startDate, end: c.endDate || c.startDate });
        const a = new Date(c.startDate), b = new Date(c.endDate || c.startDate);
        for (let t = new Date(a); t <= b; t.setDate(t.getDate() + 1)) {
          const y = t.getFullYear(), m = String(t.getMonth() + 1).padStart(2, '0');
          const dd = String(t.getDate()).padStart(2, '0');
          const key = `${y}${m}${dd}`;
          if (!dates.includes(key)) dates.push(key);
        }
      }
      return { dates, events, served: null };
    }
    const dates = [];
    for (const iso of cal) {
      const d = String(iso).slice(0, 10).replace(/-/g, '');
      if (/^\d{8}$/.test(d)) dates.push(d);
    }
    // eventsDate says which day ESPN actually served. It is NULL for every pro league, so
    // callers must fall back to the device date — and even where present it can point at the
    // NEXT day with games, so it is never a safe answer to "what is today".
    const served = ((data.eventsDate || {}).date || '').slice(0, 10).replace(/-/g, '');
    return { dates, served: /^\d{8}$/.test(served) ? served : null };
  }

  return {
    scoreboardUrl, oddsUrl, standingsUrl,
    fetchRankings,
    toPar,
    parseEvent, parseOdds, pickOddsItem, parseCalendar, networkPackage,
    fetchGroups, fetchJson, impliedProb,
  };
})();
