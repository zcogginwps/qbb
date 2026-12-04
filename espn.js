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
    if (L.groups) u += `&groups=${L.groups}`;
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

  // Prefer DraftKings. Some NBA games carry a second entry named "DraftKings - Live Odds",
  // so match on the provider id rather than taking items[0].
  function pickOddsItem(items) {
    const list = items || [];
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

  /* Which subscription a network string belongs to. Rules are ordered: the first match wins,
   * so the specific cases (SECN+ is ESPN+, not the SEC Network) come before the general ones.
   * Built from a survey of 193 distinct strings across all eleven leagues on 2026-12-03.
   * Anything unmatched falls to 'other' rather than being dropped. */
  const NETWORK_RULES = [
    [/sunday ticket/i,                                                    'sunday'],
    [/league pass|^MLB\.TV|NHL\.TV|power play|^NBA TV$|^MLB Net|^NHL Net/i, 'leaguepass'],
    [/ESPN\+|ESPN ?Unlmtd|^ESPN3|SECN\+|ACCNX|ACCN Extra|B1G\+|MW\+|ESPNU\+|Big Ten Plus/i, 'espnplus'],
    [/peacock/i,                                                          'peacock'],
    [/paramount/i,                                                        'paramount'],
    [/prime video|^amazon/i,                                              'prime'],
    [/apple tv|MLS Season Pass/i,                                         'appletv'],
    [/netflix/i,                                                          'netflix'],
    [/^max$|hbo/i,                                                        'max'],
    [/disney\+/i,                                                         'disney'],
    [/^BTN$|B1G Network|SEC Network|ACC Network|Pac-12 Net|Big Ten Network/i, 'confnet'],
    // Regional sports networks come BEFORE the broadcast rule: "NBC Sports Bay Area" is an
    // RSN, not NBC, and matching on the leading "NBC" would have put it on broadcast TV.
    // The bare team codes (CBJNHL, CARNHL, MINNHL) are NHL regional feeds.
    [/NBC Sports|NESN|SNY|MASN|Marquee|SportsNet|Spectrum|^MSG|MNMT|CHSN|Space City|Scripps|Bally|FanDuel Sports|^YES$|Midco|Altitude|ROOT|SNLA|Monumental|^DAZN|NHL$|^DSN$|^ABTV$/i, 'rsn'],
    // Team-run direct services and apps.
    [/\.TV$|\.com$|\bApp$|Vision$|\+ ?[A-Z]{2,3}$|^Twins|^Cardinals|^Reds|^Marlins|^Padres|^Rockies|^Angels|^Rays|^Mariners|^Royals|^Tigers|^Nationals|^DBACKS|Jazz\+|Mammoth\+|Victory\+|MavsTV|Merc\+|Liberty Live/i, 'teamapp'],
    // Local over-the-air affiliates: call signs with or without a suffix (KJZZ-TV, KUNP 16,
    // KTVD-TV (My20)), plus station brand names. Anyone with an antenna gets these.
    [/^[KW][A-Z]{2,4}\b|-TV\b|News First$|Family \d|^Vegas \d|^Utah \d/,  'broadcast'],
    [/^(ABC|CBS|NBC|FOX|Fox|CW|Telemundo|Universo|Tele|Univision|FOX Deportes)\b/, 'broadcast'],
    [/^(ESPN|ESPN2|ESPNU|ESPNEWS|ESPN Deportes|FS1|FS2|TNT|TBS|truTV|USA|CBSSN|NBCSN|Golf Channel|NFL Net|NFL Network)\b/i, 'cable'],
    [/FloSports|YouTube|DAZN|BallerTV|Front Row|Stadium|Rumble|Twitch|Hulu/i, 'other'],
  ];
  function networkPackage(name) {
    for (const [re, key] of NETWORK_RULES) if (re.test(name)) return key;
    return 'other';
  }

  // Postseason and tournament games carry a headline naming the round.
  function parseNote(comp) {
    const headline = ((comp.notes || [])[0] || {}).headline || '';
    if (!headline) return '';
    if (!/championship|tournament|playoff|bowl|final|round|series|\bNIT\b|phase/i.test(headline)) return '';
    const parts = headline.split(' - ').map(s => s.trim()).filter(Boolean);
    return (parts.length > 1 ? parts.slice(1).join(' · ') : headline).replace(/ Region/g, '');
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

  function parseEvent(L, ev, spreadCache) {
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
    };
    if (L.clock === 'innings') g.bases = parseBaseball(comp, type);
    return g;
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
    parseEvent, parseOdds, pickOddsItem, parseCalendar, networkPackage,
    fetchGroups, fetchJson, impliedProb,
  };
})();
