# Quad Box Buddy (QBB)

Every televised league on one board, re-sorted by how worth watching each game is right now.
The name comes from the YouTube TV quad box: the app's whole job is to tell you what to turn on.

Static HTML + CSS + vanilla JS. No framework, no build step, no server. Phones talk to ESPN's
public endpoints directly, so hosting is free.

## Run it

```sh
python3 scripts/serve.py 8765
```

Then open http://localhost:8765. Use `python3 -m http.server` at your peril — it crashes in the
Claude Code sandbox and it caches, which means debugging a stale file.

- `?demo` fakes a mid-evening slate across every selected league, so the ordering can be seen on
  a day with no games.
- `?demo=alerts` stages one card per indicator — both flashing alerts, every edge, both finals
  and the delayed and new-game states — through the real flag and render path, so the whole set
  can be checked on a day when nothing qualifies. Nothing is faked downstream of `flagsFor()`.
- `?demo=shuffle` also nudges scores every few seconds, to watch cards trade places.
- `?date=YYYYMMDD` opens a particular day.

## Layout

| File | What is in it |
|---|---|
| `leagues.js` | **The league registry — the only file that names a league.** Tier scheme, clock shape, filters, reach constants. |
| `espn.js` | **The ESPN data layer — the only file that knows an ESPN url or field name.** |
| `app.js` | State, game maths, tiers, ordering, rendering, settings, demo mode. |
| `index.html` / `style.css` | Shell and dark theme. |
| `scripts/bump.sh` | Stamps a build number into `app.js`, `index.html` and `version.json`. |
| `scripts/serve.py` | Local dev server that sends `no-store`. |
| `icons/` | `icon.svg` is the artwork; the two PNGs are the same thing rendered square, because iOS ignores SVG icons and the manifest both. |

Those first two files are a deliberate seam. ESPN's endpoints are undocumented and have already
changed shape twice (odds stripped at kickoff; rankings cut to the current week), and a licensed
feed has to be droppable in without touching the rules. If you are about to type
`competitions[0]` outside `espn.js`, don't.

## What it does

**Thirty-nine leagues across nine sports.**

| Sport | Leagues |
|---|---|
| Football | NFL, college football, UFL |
| Basketball | NBA, men's and women's college basketball, WNBA, G League |
| Hockey | NHL, PWHL, men's and women's college hockey |
| Baseball | MLB, college baseball, college softball |
| Soccer | MLS, NWSL, Premier League, La Liga, Serie A, Bundesliga, Ligue 1, Champions League, Europa League, Conference League, men's and women's college soccer |
| Lacrosse | PLL, men's and women's college lacrosse |
| Volleyball | men's and women's college volleyball |
| Tennis | ATP, WTA |
| Golf | PGA, LPGA, DP World, Korn Ferry, PGA Tour Champions |

A **fresh install starts on ten**: the NFL, college football, the NBA, men's and women's
college basketball, the WNBA, MLB and the three golf tours. Everything else is off until you
tick it, because the combined board gives every checked league equal footing and turning on
thirty-nine at once would bury the NFL under college volleyball.

**Hockey and soccer are off by default**, which is the ordering deciding it rather than taste.
A tie is the smallest margin either sport has, so every level game is Tier 1 and nothing
separates them: 55–69% of soccer and 42.6% of hockey sit in the top tier, against 17–27% for
every sport with a continuous margin. On a combined board that is a wall of cards in front of
everything else. Somebody who wants them turns them on and accepts that, which is not a choice
to make for a new user. It is not a fix for the flood — see the open items — it is the default
not walking into it.

An **existing install follows the default forward, but only while it is still the default.**
Changing `LEAGUE_DEFAULT` alone would have changed nothing for anybody already running the app,
since their list is saved; overwriting a saved list outright would throw away a choice somebody
actually made. So a saved list matching the *previous* default exactly — which means it was
never touched — is replaced, and one that differs by a single league is left alone. Versioned
under `leagues_v`, and any save from Settings opts out of it permanently.

Settings controls which leagues exist in the app at all, grouped by sport with a count per
sport; the league dropdown picks between the ones you kept, with a **Combine Selected
Leagues** checkbox that turns it into a multi-select and renders one shared board.

Deliberately left out, and why: **racing** (F1, NASCAR, IndyCar return 22 drivers and a lap
count but no score and no margin — position and gap are concepts the app does not have),
**UFC** (two fighters, no score, no clock, nothing to sort on), **Euroleague** (zero games on
every date tried despite a 200 and a current season), the **FIFA Club World Cup** (stuck on
season 2025; next in 2029), and the smaller foreign domestic leagues and cups — Liga MX, the
EFL Championship, the FA and EFL Cups, the Nations League, Eredivisie, Primeira Liga, the
Scottish Premiership, the Saudi Pro League, Copa Libertadores, the NBL and the AFL. Zane's
call, 2026-12-07: keep the big European leagues and skip the non-US ones everywhere else.

**Favorites is selectable in combined mode**, alongside whole leagues. Checking it adds your
favourite teams' games from every enabled league on top of whatever leagues you picked — so
"my NBA teams, but not the rest of the NBA, alongside all of the NHL" is two checkboxes. A
favourite always shows even if that league's own conference chips would have filtered it out,
and only leagues you actually have a favourite in get fetched for it.

**Tiers.** A tier is how many scoring units separate the teams — football 8 points (one
possession), baseball and softball 2 runs, hockey and soccer 1 goal with a tie as its own Tier 1,
lacrosse 3 goals in college and 2 in the PLL. Volleyball and tennis count SETS, and golf strokes.
Basketball is the deliberate exception and keeps its calibrated reach curve, the margin divided by
what is still in reach, so its tier moves with the clock as well as the score. Sports with fewer
steps push their deepest one down the shared 1–6 scale, so a blowout drops about as far whatever
the sport.

**Basketball's reach is a hump, not a slope**, and that is the whole point of it. Reach is
`min(max(total / 7, 6), 10, 1.5 × minutes left + 2.5)` — three terms, and which one binds
changes as the game goes:

| Minute | Reach | Biggest lead still in Tier 1 |
|---|---|---|
| 1–11 | 6.0 | **6** |
| 13 | 6.9 | 7 |
| 15 | 8.0 | 8 |
| 17 | 9.1 | 9 |
| 19–35 | 10.0 | **10** |
| 36 | 8.5 | 8 |
| 37 | 7.0 | 7 |
| 38–39 | 5.5, 4.0 | **5** (the always-in-reach floor) |

So a team up ten two minutes in is **out** of Tier 1, and a game that drifts to nine points by
half time is **still in it** with a half to play. Early, before many points are on the board,
close has to mean closer; through the middle anything under ten is in reach whatever the
clock; at the end the clock takes over. That is why the board is not simply "the tightest
score first" — a three-point game in the opening minute is not the story a three-point game
with ninety seconds left is.

`div`, the 7 in that formula, is **anchored to the NCAAM app rather than scaled** like the
other constants. It sets how fast reach grows early, which is what gives the curve its hump,
and 7 means reach reaches the cap once about 70 points are on the board — 47.3% of an expected
148. Deriving it as `expectedTotal / (2 × cap)`, so reach caps exactly at halfway, looked
equivalent and gave 7.40, which made QBB tighter than the original through the eleventh to
nineteenth minute: a Tier 1 limit of 7 points at minute 16 rather than 8. Small, but a drift
from an app calibrated on 499 real game timelines. Fixed 2026-12-07; NCAAM now reproduces all
six of the original's constants exactly, and the other four basketball leagues scale off the
same anchor.

**Ordering.** Starred games, then tier, then **how far through the game is**, as a fraction,
then margin. Half time is half time whatever the sport, and an NFL game starting the fourth
quarter sits beside a college basketball game with ten minutes left — both three quarters done.
This replaced estimated real minutes remaining on 2026-12-05: that key sounds equivalent but an
NFL broadcast runs 185 minutes against college basketball's 122, so an NFL game always had more
minutes left at the same stage and always sorted behind.

There is **no per-league prominence weight**, by decision. A band-1 Tuesday G League game outranks
a band-2 Monday night NFL game, deliberately — the claim is "the most interesting game on, whatever
sport it is", not a popularity ranking.

**Golf is a leaderboard, not a matchup**, so a tournament is one card carrying the top of the
board: three players on a combined board, ten when golf has the board to itself, plus a row for
any favourite who did not make that cut, and a button for the full field. That cut extends
through anyone **tied with the last player shown** — cutting at exactly three would list Burns
at T3 and drop Scheffler on the same score — but it stops at that score, so three players at
1, T2, T2 is a full card and third place does not get pulled in behind them.

Every row has its own star. Following a golfer puts their row on the card and highlights them;
it deliberately does **not** star the tournament, because you can follow four players in one
field and that says nothing about whether it is worth watching. Starring the tournament itself
is still there, in the card's corner, and that is what pins it to the top. One scoreboard call
returns the entire field with every hole already played, so none of this costs a second request.

A tournament that has started but has no round being played reads **Between rounds**, and stays
out of Live on purpose: nothing is on, and the board's job is telling you what to turn on.

**Not every tour sends hole-by-hole scores**, and that is not the same as being late.
Measured across 2026: the PGA Tour sends them on 53 of 53 events, the LPGA on 4 of 30, the
DP World Tour on 0 of 5. Those tours post round TOTALS only, so during a round there is
genuinely nothing to read — the feed says "Round 1 - Play Complete" for as long as round 2 is
being played.

So "no holes" means **unknown**, never eighteen. Claiming thru 18 told the board every player
had finished while a round was still going: the card read "Between rounds" for four days
straight and the tournament sorted as though it were about to end. Now the thru column is
blank, the status reads "After R2" — which is what is actually known, the standings after
round 2 — and ordering falls back to the event's own date window, the same signal team match
play uses. A tour that does send holes is unaffected and still reads "R3 · thru 11".

This is detected per event, not per tour, because the LPGA is mixed.

**Golf's two final indicators.** A tournament has no opponent, so Upset and Close call stay
off — but Comeback win and Blowout win need none, and were hardcoded false in `flagsFor` and
so never fired at all until 2026-12-07.

Blowout win is a bare 6-stroke margin with no line to beat, and that is correct rather than a
compromise: golf has no expected margin, nobody is favoured to win a 150-man field by N
strokes, so the margin alone is the whole story. It is rare on its own terms — the median 2026
winning margin was 2 strokes and only **4.4%** of events were won by six or more, the same
sort of rarity the other sports' two-part test produces. It caught Scheffler by 8 at the FedEx
St. Jude, Yamashita by 9 at the CPKC Women's Open, Rose by 7 and Young by 6.

Comeback win is measured over the **final round only**, not the whole tournament: a leaderboard
churns for four days, so "trailed at some point" would catch almost every winner. Five back
with a round to play is **3.3%** of events. Four back would be about 9.5% if that ever feels
too quiet.

**Team match play is not a leaderboard.** The Presidents Cup, Solheim Cup and Ryder Cup come
back from ESPN as exactly two competitors of `type: "team"` — "USA" / "INTL" / "EUR" — with a
match-point score and a country flag for a logo. That is an ordinary head-to-head game, so it
takes the ordinary card and only the tier label changes: match points instead of strokes, on
the same two-per-tier scale, which is right because these run to 14.5 of 28 or 15.5 of 30.

Detect it by the competitor type, not the event name. Before this it parsed as a two-player
tournament whose players had blank names, because `parsePlayer` reads `competitor.athlete`
and a team competitor has none.

These events carry no progress at all — no linescores, no session, `period` is always 1 — so
the only honest signal for ordering is where we are in the event's own date window. That puts
the closing singles near the end and sorts them up the board, and the status line reads
"Day 3" rather than inventing a clock.

A golf tier is how many strokes separate first from second — Tier 1 is within two, and every
tier after that is another two. Only the lead matters, because people care who wins the thing.
That puts golf in Tier 1 about 82% of the time, measured over every hole of 68 completed 2026
events, and that is deliberate: a tournament is **one card**, not a sport full of them, so it
crowds nothing out. The flood argument that applies to soccer does not apply here. Don't
"fix" it; see `upset-alert/notes/QBB-golf-design.md` for the measurements.

The cross-sport sort does the rest. `broadcastMinutes` for golf is one day's coverage, so on
Thursday a tournament has hours left and sits at the bottom of its tier, while on Sunday's back
nine it has about one and rises to the top.

**Volleyball and tennis are "first to N sets"**, which is a third way of measuring a game
after a clock and an innings count. ESPN puts sets won in `score` for volleyball and the
points of each set in `linescores`; tennis sends no `score` at all, so sets are counted off
the per-set `winner` flags and the games of each set stand in for points.

The tier is the set lead, which makes the board read the way the match feels. Level on sets is
Tier 1, one set up is Tier 2, two sets up is Tier 3 — and two sets up drops a tier further
when the leader is **also** running away with the set being played. If the TRAILING side is
the one running away, nothing happens: that is a comeback, not a rout. Tennis splits a one-set
lead on the same signal, and splits it further in a best of three, where one set is half the
match, than in a best of five.

How much is left is the **minimum the match can still run** — the sets the leader still needs,
less how far the current set has got. So 2-1 up in the fourth set reads as nearly over even
though a fifth may follow, which is the convention baseball already uses for the bottom of the
ninth. Inside a tier, two sets matches are separated by the set being played: 2-2 at 13-13 in
the fifth is not 2-2 at 2-9.

Both sports' finals indicators are measured rather than assumed, because a bare sweep means
nothing — **45% of NCAA women's volleyball matches are 3-0**. Blowout win additionally requires
every set the winner took to have been a rout: seven points in volleyball (5.9% of matches) and
four games in tennis (5.5% of 1,881 ATP and WTA matches across four 2026 Grand Slam days).
Comeback win is a side that lost the first two sets and won: 3.3% in volleyball, 0.9% in
tennis — rarer there, correctly, because outside the men's draw at a major tennis is best of
three, where two sets down is already lost.

`peakLeads` needed a special case: in a sets sport `lines` holds the POINTS of each set, not a
running score, so summing them recorded a peak lead of twenty-odd points in a sport whose score
tops out at three.

**Tennis is the third data shape**, after head to head and leaderboard. ESPN returns a
TOURNAMENT whose `groupings` are the draws and whose competitions are individual matches, so
one event expands into many games — `format: 'draws'` means exactly that, and after the
expansion a tennis match is an ordinary card. Four things ESPN does not hand over:

- **No `score` on a competitor.** Sets won are counted from the linescores. `tiebreak` holds
  the tiebreak points, not the set score.
- **`format.regulation.periods` reads 5 on every match in every draw**, qualifying and doubles
  included, so it cannot say best of three from best of five. The event's `major` flag, the
  draw and the round decide it — best of five is men's singles in the main draw of a Grand
  Slam and nothing else, since even the majors play best of three in qualifying.
- **Singles carry `athlete`; doubles carry `roster`** with two athletes and no `athlete` at
  all, so names come from either place. The logo slot takes the player's country flag.
- **No standings tree and no rankings**, so a seed is the only number a player has. Seeds
  arrive per match as `curatedRank` and run to 32, not 25, and are shown through a `seeds`
  flag rather than `hasRankings` — that one would have the rankings endpoints polled forever
  for a league that publishes nothing.

Two things follow from the tournament being the event. The **same tournament object is served
by both tour feeds**, so at a Grand Slam the ATP feed carries the women's draws and the WTA
feed carries the men's; each tour claims only its own draws in the registry or every major
would show every match twice. Mixed doubles goes to the WTA, arbitrarily but once. And
**`dates=` filters by event, not by match**: asking for the first Tuesday of the US Open came
back with every match of the fortnight, the final included — 190 across fifteen days — so the
day is applied to the matches afterwards in `fetchLeague`. Qualifying is dropped everywhere; it
is not televised and a Grand Slam qualifying day is several hundred matches.

Tennis filters by **draw** rather than by conference — Singles, Doubles and, for the WTA,
Mixed — and starts on singles. Those chips need no request at all; they are declared in the
registry and a tennis match carries its own draw.

The draws double as the **Favorite Players** buckets: a player belongs to the draw their match
is in, and the list fills from the matches on the board, newest day first, the same way golf's
player pool does. So it is empty until you have opened a tennis day, while a player you have
already starred stays starred. A doubles pair is one entry with one id, which is right — you
follow the pairing.

**Blowout win where there is no line.** ESPN prices none of the leagues added in the
multi-sport pass — checked across full 2026 seasons, zero priced games in any of them — so
Upset alert, Upset watch, Close call and Blowout watch cannot fire there, which is correct:
all four ask what the market thought. Blowout win does not need a market, and leaving it to
return false everywhere would have been the golf bug again, where two indicators were dead
code for weeks.

So those leagues test the margin alone, as golf does, and a bare margin has to be calibrated
or the badge stops meaning anything: women's college lacrosse at the sport's nine goals fired
on **34.5%** of games. Every threshold in `ALERT_OVERRIDE` is the 95th percentile of that
league's own final margins over a **whole season**, rounded, which puts Blowout win in the
2.5–9.1% band across all of them. A whole season because part of one lies: the first pass
measured the G League and both college hockey leagues over their opening weeks and every
number came out too high, because non-conference play is far more lopsided than conference
play. Hockey is the one place the band cannot be hit at all — goals are integers and the step
from four to five is the step from 13.5% to 1.5%, so all three hockey leagues sit on five, the
rarer side. Lacrosse is the reason overrides exist at the league level rather than the sport's: the
college margins are half again as wide as the PLL's (sd 4.42 and 5.03 against 3.32), so the
tier unit genuinely differs between leagues of one sport, and the legend says so rather than
quoting the first league's number for all three.

**Women's college basketball was in the same position**, since ESPN prices only about one
game in eight there, and Zane turned it on on 2026-12-07 at **45 points**.

Its number is worth reading twice, because the first one was wrong. A three-week November
sample put the 95th percentile at 57 — an artefact of *when* it was taken, since non-conference
play averages a 21.8-point margin against conference play's 13.8. Over the whole 2026 season
(n=5,141) the 95th percentile is 46 and 57 would have fired on 2.2%. Forty-five fires on 5.4%.
Expect it commoner than that in November and rarer in March; that is the league, not the
threshold. The same seasonality applies to every number in `ALERT_OVERRIDE` — they are
full-season figures, so sample a full season if you ever re-measure one.

**Alerts and watches.** Two flashing alerts, four live edges, four final edges, plus delayed
and new-game — the college football app's scheme, ported with its colours and its football
constants unchanged. Everything "close" is **Tier 1** rather than a fixed margin, so each
sport gets its own notion of close for free: within 8 in football, a tie in hockey and
soccer, and in basketball whatever the reach curve says given the clock.

Every flashing card pulses on one shared beat toggled on `<body>`, not a per-card animation:
giving each card its own with a negative delay drifted them apart, because moving a card in
the DOM restarts its animation while it keeps the old offset. Badges float on the card's top
border, outside the grid — in the grid they take a row and shove the status line down.

A flashing Late Close Game grows an extra line: down, distance and ball spot in football;
outs and a bases diamond in baseball. Timing is a fraction of the game, rounded to whole
numbers (NBA 5:00 rather than a literal 10% of 4:48). The full matrix is in
`upset-alert/notes/QBB-indicators.xlsx`.

Where a sport has **no real point spread** — hockey, baseball and soccer, whose lines are a
fixed ±1.5 or ±0.5 — the moneyline-implied probability stands in. Blowout win asks the market
called it close rather than doing arithmetic against a puck line, which would be arithmetic on
a meaningless number.

**Possession dot.** A small yellow dot sits next to whoever is on offence, in the sports that
have a notion of it. Football states it outright (`situation.possession` is a team id);
baseball takes it from the half-inning, which the app already reads. Basketball and hockey
carry no possession in the feed at all — their `situation` block holds only `lastPlay` — so
they show nothing rather than a guess.

Football's field is **intermittent**: the same live game had `possession` on one request and
not on the next, with the rest of `situation` unchanged. The last known value is held per game
and only ever replaced, never cleared, or the dot blinks out between plays. The dot is
absolutely positioned in the card's left padding rather than taking a flex slot, because team
names already truncate on a phone.

**Only televised games.** Settings → TV & Streaming is **one service per thing you can
actually subscribe to** — 110 of them across 12 groups. ESPN and ESPN2 are separate because
they sit in different cable tiers; you get one regional network and not the other nineteen;
a club's own app is bought from that club alone, so all sixteen MLB team services are listed
individually. Groups exist only to keep the list scrollable: ticking a group ticks everything
under it and a half-check means some.

That granularity is the point. With MASN ticked a game on MASN shows; tick NESN instead and
the same game is hidden. One "regional sports" checkbox could not do that.

Built from a survey of 1,020 games across all fifteen feeds and ten sample days — 200 distinct
network strings, every one of which routes to a real service. A second survey over the
twenty-five leagues added on 2026-12-07 found 70 more strings and six services worth their own
checkbox: **ION**, **beIN Sports**, the **NBA App** (free, and how most G League games are
carried), **The Roku Channel**, **Fandango at Home** and **NWSL+**. `otherstream` is the
catch-all and is **on by default**, so a network nobody has seen before can never silently
hide a game.

The rule order in `NETWORK_RULES` is load-bearing, and several rules exist only because it was
wrong before: `NBC Sports BA` is the Bay Area regional network and was reading as NBC, telling
anyone with an antenna they could watch a game they cannot; `Fox 8` and `FOX32` are local
affiliates, not Fox; `CACC Network` is a Division II conference, not the ACC Network;
`WNBA League Pass` was being swallowed by the NBA rule; and `Hudl.com` was filed as an MLB club
service. The second survey added one more: **`ESPN Deportes` is a Spanish-language channel,
not ESPN**, and the `^ESPN` rule was claiming 154 Ligue 1 and tennis games for a channel
nobody with ESPN can watch them on.

Two services are deliberately absent. **Disney+** appeared on 2 games in 1,020 and both were
also on ESPN — a simulcast, never the only way to watch anything, so the checkbox could only
mislead. **NFL Sunday Ticket** is never emitted by ESPN at all; out-of-market NFL is handled by
the "regional" tag on the card.

Saved settings are migrated **once per version** and written back, under `tv_v`, and the
migration now knows which version it is coming FROM. That matters: the v1→v2 step expands keys
through `TV_SPLIT`, because `espn` used to mean the whole ESPN family and now means the
channel, so running it again on a v2 list would hand ESPN2 back to somebody who turned it off.

v3 adds the six services above, and a saved list written before them cannot mention them. Each
is ticked only where the group was left exactly as it shipped: somebody with Broadcast TV
untouched gets ION, somebody who had unticked a cable channel does not silently gain beIN
Sports, and nobody gains a paid service out of a group they never turned on.

**Rankings.** Settings → Rankings picks the poll per league: AP, Coaches, CFP and CFP Seeds
for college football, AP and Coaches for college basketball, which is all ESPN publishes.
**Every one is fetched straight from ESPN by the device**, so they are current whenever the app
is opened and depend on nothing else running anywhere.

The SP+, FPI, SRS and Elo computer ratings are deliberately not offered, and neither is the JP
Poll. All five need CollegeFootballData or a scrape and cannot be fetched from a phone; the
college football app gets them from a scheduled task that publishes a JSON file. That was
wired up here and then removed on 2026-12-05, after checking what the task actually does: last
success 2026-11-24, the three runs after it skipped or stopped, published ratings twelve days
stale. A ranking that silently freezes is worse than one that is not offered. Don't add them
back without fixing that task first.

The fallback when a poll has no entry for a team is **poll-level, never per team**. Falling back
per team meant that with the CFP selected, a team the committee had not ranked quietly borrowed
its AP number — Boise State and Liberty showed as ranked under a poll that does not rank them. The choice drives both the rank on the
card and what the Top 25 chip filters on. Teams below the top division get their own
level's poll applied automatically and tagged with it, so a Division II side reads as the
number with a small grey `D2` under it rather than a bare `#5`. Those level polls are
**display only and never feed the Top 25 chip** — an FCS team at #10 in the FCS coaches poll
is not a top-25 team, and its game should not come through on that chip. ESPN publishes those level polls for football only — there is no Division II
basketball poll, so a D2 basketball team correctly shows no rank at all.

Deliberately NOT offered, unlike the single-sport app: the JP Poll and the SP+/FPI/SRS/Elo
ratings. Every one is published by a weekly script on a Mac, and this app has to keep working
for months untouched.

**Regional games.** On Sunday afternoons CBS and Fox carry different games in different
markets, so "on CBS" does not mean you can watch it. ESPN cannot help: every NFL game comes
back tagged `market.type: "National"` — 58 of 58 across weeks 10-13 of 2026, including
plainly regional 1:00 kickoffs — because one network name is covering a dozen simultaneous
games. MLB and the NBA do get real Home/Away tags, since their regional feeds have distinct
names, so this is an NFL-only problem. Those games are tagged **regional 1/4**: the network
is right, the game may not be the one your affiliate shows, and four is how many that network
has in the window. Night games, Thanksgiving, Christmas and anything on cable or streaming
are single-game windows and go unflagged.

Actually *resolving* it is possible — the weekly market-by-market maps at 506sports.com are
colour-coded PNGs, and pixel-sampling them against a market-to-coordinate table works. It was
rejected deliberately: that needs a scheduled weekly scrape, and the app's premise is that it
keeps working untouched for months. A scraper nobody is watching is a scraper that is quietly
wrong. Don't add one.

**Filters** are per league and independent. In combined mode they collapse into one scrollable
list with a heading per league and that league's conferences underneath, so narrowing college
basketball to the SEC leaves college football showing everything.

**Several leagues have no standings tree at all.** ESPN answers that endpoint with nothing
for college lacrosse and college soccer, at every level and param tried, and prunes the
college baseball and softball trees to whatever is in season — softball was down to two
conferences in December. Two consequences.

Conferences are named by **name** rather than by standings id for the leagues added on
2026-12-07 (`ownNames` beside the older `own`), because the ids of an out-of-season conference
cannot be read at all and a guessed id silently drops a chip. Names are stable and are what
the chip displays anyway.

And a league whose tree comes back empty gets **one bucket named after itself**, which keeps
it off the filter chips — one group is nothing to filter by — while still giving the Favorite
Teams picker somewhere to put the teams found in the games. Without it, college lacrosse could
not be favourited at all. That is the same mechanism sub-D1 basketball already used, lifted
out of its special case.

**A null odds entry took down four whole leagues.** The European soccer feeds answer with
`odds: [null]` — a one-element array holding nothing — and reading `.provider` off it threw
inside `pickOddsItem`, which failed the league's entire fetch rather than one game's line. La
Liga, Serie A, the Bundesliga, Ligue 1 and women's college soccer returned no games at all
until 2026-12-07. The list is filtered now. And a league with `pricing: 'none'` no longer
backfills odds at all, which was a request per game every ten minutes that could only 404.

**Divisions below D1 have their own feed, and need their own request.** Division II football
is `groups=35` and sub-D1 basketball is `groups=51`; those games appear in no other feed, so
without the extra call a D2 game does not exist in the app — the chip was there from the start
and the games never were. The extra request only fires while that chip is on, and toggling a
chip that owns a feed triggers a refetch rather than just a re-render, or the games would not
turn up until the next poll a minute later.

Two traps lived here. An `extra` entry with no `param` must be skipped when fetching standings,
because `standingsUrl` falls back to the league's own group — asking for sub-D1 basketball
returned the whole of Division I and filed it under Div 2, after which every D1 team filtered
as Div 2. And a division whose standings endpoint is empty (sub-D1 basketball) gets its roster
seeded from the teams that turn up in the games, so they can still be favourited; without that
you can see your team on the board and have no way to star it.

Ranks below the top division read as the number with a small grey level tag underneath — `#2`
over `D2` — not "D2 #2" inline. That is the college football app's markup, copied.

College conference chips are **exactly the scheme the two single-sport apps already use** —
football is SEC, Big Ten, Big 12, ACC, Indep, G5, FCS, Div 2; basketball is the five majors
plus Mid, with Div 2 added here. So are the defaults, which matter just as much: football
starts on the Power 4 and basketball on the five majors, both plus ranked and starred games,
and everything else is opt-in. A full college slate is 70+ games, so starting with everything
on is not a neutral choice. Don't "improve" these; see `upset-alert/notes/QBB-BUILD-HANDOFF.md`
§4b.

## Not in v1, on purpose

- **A within-tier discriminator for soccer and hockey.** The alert and watch colour layer
  itself shipped on 2026-12-05. What is still open is underneath it: under equal footing those
  two sports flood Tier 1 — measured 55–69% and 42.6%, against 17–27% for every
  continuous-margin sport — because one goal is the smallest non-zero margin there is, so
  every tied game is Tier 1 and there is nothing to order them by. The 2026-12-07 expansion
  made this **four times bigger**: twelve soccer leagues and four hockey leagues now, where
  there were three and one. This is the largest open problem in the app. The fix is a
  within-tier discriminator; start with the moneyline-implied probability, which is verified
  present on every priced league's odds payload — though none of the leagues added on
  2026-12-07 is priced at all, so those need something else.
- **Reach constants for the NBA, NCAAW and WNBA.** The ones in `leagues.js` are derived
  from measured margin volatility, not calibrated. NCAAM's are the real thing, and the G
  League's rest on a real measurement too — sd 13.70 over 133 games, which is almost exactly
  NCAAM's 13.46, so its tiers behave like college basketball's rather than the NBA's.
- **The Olympics.** ESPN serves no Olympics data at all. Tennis shipped on 2026-12-07.
- **A ranked golf player list.** ESPN's golf standings endpoint returns `children: []` in every
  season tried, so there is no FedExCup to read. The favourite-player picker builds its pool out
  of the tournament fields the app has already loaded instead, newest first. It is empty until
  you have opened a golf league once.
- **Real-time-to-game-time ratios.** `broadcastMinutes` is measured only for college basketball
  (122 real minutes for 40 of play); the rest are estimates, and the combined sort leans on them.

## The date picker

Two traps, both found the hard way.

`eventsDate` from ESPN is **not "today"**. It is null for every pro league, and where it is
present it can name the next day with games. Accepting it set `servedDate` to tomorrow the
moment a combined board pulled in a league whose feed said so, and the picker jumped a day.
It is now only ever accepted when it is not in the future — ESPN still serving last night's
slate in the small hours is a useful hint; ESPN pointing at the next day is not.

A date the user picks is **always recorded, including today**. It used to store `null` for
today and let the default (`selectedDate || servedDate || localDateKey()`) work it out again,
so with a `servedDate` of tomorrow, choosing today was a no-op and the picker could not be
moved back. The URL still drops the parameter for today, but that is cosmetic and does not
feed state.

## Deploy

`scripts/bump.sh <N>` **before every deploy**, then push. GitHub Pages serves
`cache-control: max-age=600` and an iOS home-screen app caches harder; the app polls
`version.json` and, when the number changes, navigates to `?v=<build>` rather than calling
`location.reload()`, which the home-screen app answers from its cached `index.html`.

## Background

Design notes, the verified league catalog, measured margin distributions for about twenty leagues
and the tier matrix live in the sibling `upset-alert/notes/` folder:
`QBB-BUILD-HANDOFF.md`, `QBB-multisport-design.md`, `QBB-tiers.xlsx`.
