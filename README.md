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

**Fourteen leagues**: NFL, college football, NBA, men's and women's college basketball, WNBA,
NHL, MLB, MLS, the Premier League, the Champions League, and the PGA, LPGA and DP World tours. Settings controls which ones exist in the
app at all; the league dropdown picks between the ones you kept, with a **Combine Selected
Leagues** checkbox that turns it into a multi-select and renders one shared board.

**Favorites is selectable in combined mode**, alongside whole leagues. Checking it adds your
favourite teams' games from every enabled league on top of whatever leagues you picked — so
"my NBA teams, but not the rest of the NBA, alongside all of the NHL" is two checkboxes. A
favourite always shows even if that league's own conference chips would have filtered it out,
and only leagues you actually have a favourite in get fetched for it.

**Tiers.** A tier is how many scoring units separate the teams — football 8 points (one
possession), baseball and softball 2 runs, hockey and soccer 1 goal with a tie as its own Tier 1.
Basketball is the deliberate exception and keeps its calibrated reach curve, the margin divided by
what is still in reach, so its tier moves with the clock as well as the score. Sports with fewer
steps push their deepest one down the shared 1–6 scale, so a blowout drops about as far whatever
the sport.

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
actually subscribe to** — 104 of them across 12 groups. ESPN and ESPN2 are separate because
they sit in different cable tiers; you get one regional network and not the other nineteen;
a club's own app is bought from that club alone, so all sixteen MLB team services are listed
individually. Groups exist only to keep the list scrollable: ticking a group ticks everything
under it and a half-check means some.

That granularity is the point. With MASN ticked a game on MASN shows; tick NESN instead and
the same game is hidden. One "regional sports" checkbox could not do that.

Built from a survey of 1,020 games across all fifteen feeds and ten sample days — 200 distinct
network strings, every one of which routes to a real service. `otherstream` is the catch-all
and is **on by default**, so a network nobody has seen before can never silently hide a game.

The rule order in `NETWORK_RULES` is load-bearing, and several rules exist only because it was
wrong before: `NBC Sports BA` is the Bay Area regional network and was reading as NBC, telling
anyone with an antenna they could watch a game they cannot; `Fox 8` and `FOX32` are local
affiliates, not Fox; `CACC Network` is a Division II conference, not the ACC Network;
`WNBA League Pass` was being swallowed by the NBA rule; and `Hudl.com` was filed as an MLB club
service.

Two services are deliberately absent. **Disney+** appeared on 2 games in 1,020 and both were
also on ESPN — a simulcast, never the only way to watch anything, so the checkbox could only
mislead. **NFL Sunday Ticket** is never emitted by ESPN at all; out-of-market NFL is handled by
the "regional" tag on the card.

Saved settings are migrated **once** and written back, under `tv_v`. It has to be once, because
old key names overlap new ones: `espn` used to mean the whole ESPN family and now means the
channel, so migrating on every load would keep handing ESPN2 back to somebody who turned it off.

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

- **The alert and watch colour layer.** Upset alert, close game, comeback, blowout. Those need
  per-sport calibration, and soccer and hockey have an unsolved problem: under equal footing they
  flood Tier 1 (measured 55–69% and 42.6% against 17–27% for every continuous-margin sport),
  because one goal is the smallest non-zero margin there is. The fix is a within-tier
  discriminator — start with the moneyline-implied probability, which is verified present on every
  league's odds payload.
- **Reach constants for the NBA, NCAAW, WNBA and G League.** The ones in `leagues.js` are derived
  from measured margin volatility, not calibrated. NCAAM's are the real thing.
- **Tennis, the Olympics** and the rest of the catalog. ESPN serves no Olympics data at all.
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
