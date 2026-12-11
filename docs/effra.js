/*
 * Effra stats engine + small UI helpers, shared by index.html and master.html.
 * Everything is derived from matches.json (full rosters per match), so the
 * public site and the master sheet can never disagree.
 *
 * Conventions
 *  - Rates (win %, captain win %, pair win %) use decided games (W+D+L) as the
 *    denominator; a match with no recorded result counts as an appearance only.
 *  - Per-game stats divide by appearances.
 *  - Streaks run over a player's own appearances in order (season, GW); weeks
 *    they didn't play don't break a streak. A draw breaks win and loss streaks.
 *  - "OG" / "Own goal" rows are not players.
 */
(function (root) {
  'use strict';

  // ---------------------------------------------------------------- basics

  const NON_PLAYERS = new Set(['og', 'own goal']);
  const isPlayerName = (n) => !!n && !NON_PLAYERS.has(String(n).trim().toLowerCase());
  const byChrono = (a, b) => (Number(a.year) || 0) - (Number(b.year) || 0) || a.gw - b.gw;
  const matchKey = (m) => `${m.year ?? ''}-${m.gw}`;
  const gwLabel = (g, withYear = true) => `${withYear && g.year ? `${g.year} ` : ''}GW${g.gw}`;

  function seasons(matches) {
    return Array.from(new Set(matches.map(m => m.year).filter(y => y != null))).sort((a, b) => a - b);
  }

  function filterBySeason(matches, year) {
    if (year == null || year === 'all') return matches;
    return matches.filter(m => String(m.year) === String(year));
  }

  const record = () => ({ n: 0, W: 0, D: 0, L: 0 });
  function addResult(rec, r) {
    rec.n += 1;
    if (r === 'W' || r === 'D' || r === 'L') rec[r] += 1;
  }
  const decided = (rec) => rec.W + rec.D + rec.L;
  const winRate = (rec) => (decided(rec) ? rec.W / decided(rec) : null);
  /** Win calc: draws count as half a win, (W + ½D) ÷ (W + D + L). Neutralises draws. */
  const winCalc = (rec) => (decided(rec) ? (rec.W + 0.5 * rec.D) / decided(rec) : null);
  const minus = (a, b) => ({ n: a.n - b.n, W: a.W - b.W, D: a.D - b.D, L: a.L - b.L });

  // Which per-player stats a match's scorecard recorded. Older data without
  // the field is assumed to have everything (the 2026 layout).
  const ALL_TRACKED = ['goals', 'assists', 'clean_sheets', 'captain'];
  const tracks = (m) => new Set(Array.isArray(m.tracked) ? m.tracked : ALL_TRACKED);
  const sideResult = (m, side) => (side === 1 ? m.team1_result : m.team2_result);
  const roster = (m, side) => ((side === 1 ? m.team1_players : m.team2_players) || []).filter(p => isPlayerName(p.player));
  const ownGoals = (m, side) => ((side === 1 ? m.team1_players : m.team2_players) || [])
    .filter(p => !isPlayerName(p.player)).reduce((s, p) => s + (p.goals || 0), 0);

  // ------------------------------------------------------------- per player

  function longestStreak(games, pred) {
    let best = { length: 0, from: null, to: null };
    let cur = 0, start = null;
    for (const g of games) {
      if (pred(g)) {
        if (cur === 0) start = g;
        cur += 1;
        if (cur > best.length) best = { length: cur, from: start, to: g };
      } else {
        cur = 0;
      }
    }
    return best;
  }

  function currentStreak(games) {
    if (!games.length) return null;
    const last = games[games.length - 1].result;
    if (!last) return null;
    let n = 0;
    for (let i = games.length - 1; i >= 0 && games[i].result === last; i--) n++;
    return { result: last, length: n };
  }

  /** A 'close game' (Clutch / Choke) finished within this many goals; draws count. */
  const CLOSE_MARGIN = 2;

  /** One row per player with every derived stat. */
  // Spells when a player couldn't go in goal at all: those games are left out
  // of their clean-sheet rate (numerator and denominator), not counted as zeros.
  const NO_KEEPING = {
    Crell: (g) => g.year === 2026 && g.gw < 36,
  };
  const csCounts = (name, g) => g.tracked.has('clean_sheets') && !(NO_KEEPING[name] && NO_KEEPING[name](g));

  function buildPlayers(matches) {
    const map = new Map();
    for (const m of matches.slice().sort(byChrono)) {
      for (const side of [1, 2]) {
        const result = sideResult(m, side);
        const mine = roster(m, side);
        const theirs = roster(m, 3 - side);
        const seen = new Set();
        for (const p of mine) {
          if (seen.has(p.player)) continue; // guard against a name listed twice
          seen.add(p.player);
          if (!map.has(p.player)) map.set(p.player, { name: p.player, games: [] });
          map.get(p.player).games.push({
            key: matchKey(m), year: m.year, gw: m.gw, venue: m.venue, side, result,
            tracked: tracks(m),
            goals: p.goals || 0, assists: p.assists || 0, cs: p.clean_sheets || 0,
            captain: !!p.is_captain,
            teamGoals: side === 1 ? m.team1_goals : m.team2_goals,
            oppGoals: side === 1 ? m.team2_goals : m.team1_goals,
            teammates: mine.map(x => x.player).filter(n => n !== p.player),
            opponents: theirs.map(x => x.player),
          });
        }
      }
    }
    const out = [];
    for (const p of map.values()) {
      const rec = record(), cap = record(), close = record();
      let goals = 0, assists = 0, cs = 0, goalsInATracked = 0;
      let goalsW = 0, goalsL = 0;
      for (const g of p.games) {
        addResult(rec, g.result);
        if (g.captain) addResult(cap, g.result);
        if (Math.abs(g.teamGoals - g.oppGoals) <= CLOSE_MARGIN) addResult(close, g.result);
        if (g.result === 'W') goalsW += g.goals;
        if (g.result === 'L') goalsL += g.goals;
        goals += g.goals; assists += g.assists; if (csCounts(p.name, g)) cs += g.cs;
        if (g.tracked.has('assists')) goalsInATracked += g.goals;
      }
      const apps = p.games.length;
      // Per-game rates only over games whose scorecard recorded that stat
      // (2024/25 sheets recorded goals only), so old seasons don't count as zeros.
      const appsA = p.games.filter(g => g.tracked.has('assists')).length;
      const appsCS = p.games.filter(g => csCounts(p.name, g)).length;
      const csGames = p.games.filter(g => csCounts(p.name, g) && g.cs > 0).length;
      const csSkipped = p.games.filter(g => g.tracked.has('clean_sheets') && !csCounts(p.name, g)).length;
      const per = (n, d) => (d ? n / d : null);
      out.push({
        name: p.name, games: p.games, apps, appsA, appsCS, rec, cap,
        goals, assists, cs, ga: goals + assists,
        gpg: goals / apps, apg: per(assists, appsA), gapg: per(goalsInATracked + assists, appsA), cspg: per(cs, appsCS),
        // share of tracked appearances with a clean sheet credited (a game counts once)
        csGames, csSkipped, csPct: per(csGames, appsCS),
        winPct: winRate(rec), capWinPct: winRate(cap), winCalc: winCalc(rec), capWinCalc: winCalc(cap),
        drawPct: per(rec.D, decided(rec)),
        close, closeCalc: winCalc(close),
        gpgW: per(goalsW, rec.W), gpgL: per(goalsL, rec.L),
        streaks: {
          win: longestStreak(p.games, g => g.result === 'W'),
          loss: longestStreak(p.games, g => g.result === 'L'),
          unbeaten: longestStreak(p.games, g => g.result === 'W' || g.result === 'D'),
          scoring: longestStreak(p.games, g => g.goals > 0),
          current: currentStreak(p.games),
        },
      });
    }
    return out.sort((a, b) => a.name.localeCompare(b.name));
  }

  // ------------------------------------------------------------------ pairs

  /** Leader's head-to-head win %: wins ÷ all games against each other (draws count as not-wins). */
  function vsWinOf(pr) {
    return pr.vs.n ? Math.max(pr.vs.aW, pr.vs.bW) / pr.vs.n : null;
  }
  /** Leader's head-to-head win calc: (wins + ½ draws) ÷ games. */
  function vsCalcOf(pr) {
    return pr.vs.n ? (Math.max(pr.vs.aW, pr.vs.bW) + 0.5 * pr.vs.D) / pr.vs.n : null;
  }

  /** Exact two-sided binomial test p-value for k successes in n trials at p=0.5. */
  function binomialP(k, n) {
    if (n === 0) return 1;
    const probs = [];
    let c = 1; // C(n, 0)
    for (let i = 0; i <= n; i++) {
      probs.push(c * Math.pow(0.5, n));
      c = (c * (n - i)) / (i + 1);
    }
    const pk = probs[k];
    let p = 0;
    for (const q of probs) if (q <= pk * (1 + 1e-9)) p += q;
    return Math.min(1, p);
  }

  /**
   * Every pair of players who've shared a pitch. `with` is their shared
   * team record; `vs` is from a's point of view (a is alphabetically first).
   */
  function buildPairs(matches) {
    const map = new Map();
    const get = (x, y) => {
      const [a, b] = x < y ? [x, y] : [y, x];
      const k = `${a}\u0000${b}`;
      if (!map.has(k)) map.set(k, { a, b, with: record(), withGoals: 0, vs: { n: 0, aW: 0, D: 0, bW: 0 }, games: [] });
      return map.get(k);
    };
    for (const m of matches) {
      const t1 = roster(m, 1), t2 = roster(m, 2);
      const names1 = Array.from(new Set(t1.map(p => p.player)));
      const names2 = Array.from(new Set(t2.map(p => p.player)));
      const goalsOf = (list, n) => list.filter(p => p.player === n).reduce((s, p) => s + (p.goals || 0), 0);
      for (const [names, list, side] of [[names1, t1, 1], [names2, t2, 2]]) {
        for (let i = 0; i < names.length; i++) {
          for (let j = i + 1; j < names.length; j++) {
            const pr = get(names[i], names[j]);
            addResult(pr.with, sideResult(m, side));
            pr.withGoals += goalsOf(list, names[i]) + goalsOf(list, names[j]);
            pr.games.push({ key: matchKey(m), year: m.year, gw: m.gw, venue: m.venue, together: true, result: sideResult(m, side) });
          }
        }
      }
      for (const x of names1) {
        for (const y of names2) {
          if (x === y) continue;
          const pr = get(x, y);
          const aSide = pr.a === x ? 1 : 2;
          const r = sideResult(m, aSide);
          pr.vs.n += 1;
          if (r === 'W') pr.vs.aW += 1;
          else if (r === 'L') pr.vs.bW += 1;
          else if (r === 'D') pr.vs.D += 1;
          pr.games.push({ key: matchKey(m), year: m.year, gw: m.gw, venue: m.venue, together: false, aResult: r });
        }
      }
    }
    for (const pr of map.values()) {
      pr.withPct = winRate(pr.with);
      pr.withCalc = winCalc(pr.with);
      pr.withGpg = pr.with.n ? pr.withGoals / pr.with.n : null;
      pr.vsP = binomialP(pr.vs.aW, pr.vs.aW + pr.vs.bW);
      pr.games.sort(byChrono);
    }
    return Array.from(map.values());
  }

  /** A pair re-oriented so `me` is the first player. */
  function orientPair(pr, me) {
    const flip = pr.a !== me;
    return {
      me, other: flip ? pr.a : pr.b,
      with: pr.with, withPct: pr.withPct, withCalc: pr.withCalc, withGoals: pr.withGoals, withGpg: pr.withGpg,
      vs: { n: pr.vs.n, W: flip ? pr.vs.bW : pr.vs.aW, D: pr.vs.D, L: flip ? pr.vs.aW : pr.vs.bW },
      vsPct: (() => { const d = pr.vs.aW + pr.vs.bW + pr.vs.D; return d ? (flip ? pr.vs.bW : pr.vs.aW) / d : null; })(),
      vsP: pr.vsP,
      vsCalc: (() => { const d = pr.vs.aW + pr.vs.bW + pr.vs.D; return d ? ((flip ? pr.vs.bW : pr.vs.aW) + 0.5 * pr.vs.D) / d : null; })(),
      games: pr.games.map(g => g.together ? g : { ...g, result: flip ? ({ W: 'L', L: 'W' }[g.aResult] || g.aResult) : g.aResult }),
    };
  }

  function pairingsFor(pairs, me) {
    return pairs.filter(p => p.a === me || p.b === me).map(p => orientPair(p, me));
  }

  // ---------------------------------------------------------- data darling

  /**
   * Win-rate impact: a player's win % minus what their team-mates managed in
   * games *without* them, weighted by games shared. Positive = teams do
   * better with them in. Used as a data-led nudge for the subjective award.
   */
  function addImpact(players, pairs) {
    const byName = new Map(players.map(p => [p.name, p]));
    const pairIndex = new Map();
    for (const pr of pairs) pairIndex.set(`${pr.a}\u0000${pr.b}`, pr);
    for (const x of players) {
      let wSum = 0, eSum = 0;
      for (const pr of pairs) {
        if (pr.a !== x.name && pr.b !== x.name) continue;
        if (!pr.with.n) continue;
        const t = byName.get(pr.a === x.name ? pr.b : pr.a);
        if (!t) continue;
        const without = winRate(minus(t.rec, pr.with));
        if (without == null) continue;
        wSum += pr.with.n;
        eSum += pr.with.n * without;
      }
      x.expectedWinPct = wSum ? eSum / wSum : null;
      x.impact = x.winPct != null && x.expectedWinPct != null ? x.winPct - x.expectedWinPct : null;
    }
  }

  // ----------------------------------------------------------------- awards

  // Agreed with the gaffer (Nov 2026): fixed cut-offs, not scaled by season.
  // 12+ apps to qualify for individual awards (11 doesn't count); 8+ games
  // for any pairing (together for Better Together / Gruesome Twosome,
  // decided games against each other for Nemesis); 3+ captaincies.
  // showApps / showPairGames are looser display filters for the leaderboards
  // (gaffer's request, Nov 2026); they never change who qualifies for awards.
  // eslint-disable-next-line no-unused-vars
  function defaultThresholds(matchCount) {
    return { minApps: 12, minCaps: 3, minPairGames: 8, minVsGames: 8, minClose: 8, minSplit: 4, showApps: 7, showPairGames: 5 };
  }

  /** Inline ⓘ that explains a term on hover, focus or tap. */
  const tipHtml = (text) => `<span class="tip" tabindex="0" role="note" aria-label="${escapeHtml(text)}" data-tip="${escapeHtml(text)}">ⓘ</span>`;
  const regularsTip = (t) => `Regulars have played ${t.showApps}+ games in the selected season(s). To qualify for individual awards you need ${t.minApps}+.`;

  const fmt = {
    pg: (v) => (v == null ? '–' : v.toFixed(2)),
    pct: (v) => (v == null ? '–' : `${Math.round(v * 100)}%`),
    signedPct: (v) => (v == null ? '–' : `${v >= 0 ? '+' : '−'}${Math.abs(Math.round(v * 100))} pts`),
    wdl: (r) => `${r.W}-${r.D}-${r.L}`,
    /** Coloured record, e.g. [10W][4D][5L]; letters keep it readable without colour. */
    wdlHtml: (r) => `<span class="wdl" aria-label="${r.W} won, ${r.D} drawn, ${r.L} lost"><span class="W">${r.W}W</span><span class="D">${r.D}D</span><span class="L">${r.L}L</span></span>`,
    /** Win-rate meter: single-hue bar with the number beside it. */
    meterHtml: (v) => (v == null ? '–' : `<span class="meter"><span class="track" aria-hidden="true"><span class="fill" style="width:${Math.round(v * 100)}%"></span></span><span class="n">${Math.round(v * 100)}%</span></span>`),
    p: (v) => (v == null ? '–' : v < 0.001 ? '<0.001' : v.toFixed(3)),
    span: (s) => (s && s.length ? (s.from.key === s.to.key ? gwLabel(s.from) : `${gwLabel(s.from)} → ${gwLabel(s.to)}`) : ''),
  };

  /** Rank `items` by `value` (desc unless asc), return winners (ties) + top list. */
  function rank(items, value, { asc = false, tiebreak } = {}) {
    const scored = items.map(it => ({ it, v: value(it) })).filter(x => x.v != null && !Number.isNaN(x.v));
    scored.sort((x, y) => (asc ? x.v - y.v : y.v - x.v) || (tiebreak ? tiebreak(x.it, y.it) : 0));
    if (!scored.length) return { winners: [], value: null, ranked: [] };
    const top = scored[0].v;
    const winners = scored.filter(x => Math.abs(x.v - top) < 1e-9).map(x => x.it);
    return { winners, value: top, ranked: scored };
  }

  function computeAwards(matches, opts = {}) {
    const players = buildPlayers(matches);
    const pairs = buildPairs(matches);
    addImpact(players, pairs);
    const t = { ...defaultThresholds(matches.length), ...opts };
    const q = players.filter(p => p.apps >= t.minApps);
    // assist / clean-sheet awards need enough games where those were recorded
    const qA = players.filter(p => p.appsA >= t.minApps);
    const qCS = players.filter(p => p.appsCS >= t.minApps);
    const qCap = players.filter(p => decided(p.cap) >= t.minCaps);
    const qPair = pairs.filter(p => decided(p.with) >= t.minPairGames);
    const qVs = pairs.filter(p => p.vs.n >= t.minVsGames);
    const appsRule = `min ${t.minApps} apps`;
    // clean sheets are counted per keeper stint, so one game can hold two
    const csDetail = p => `${p.cs} clean sheets in ${p.appsCS} apps${p.cs > p.csGames ? ` (kept at least one in ${p.csGames} games; some games had two keeping stints)` : ''}${p.csSkipped ? ` · ${p.csSkipped} games left out when unable to go in goal` : ''}`;

    const names = (list) => list.map(p => p.name);
    const runners = (r, label, val, n = 5) => r.ranked.slice(0, n).map(x => ({ label: label(x.it), value: val(x.it, x.v) }));
    const pairName = (pr) => `${pr.a} & ${pr.b}`;

    const playerAward = (id, name, explanation, value, display, { asc = false, pool = q, rule = appsRule, detail } = {}) => {
      const r = rank(pool, value, { asc, tiebreak: (a, b) => b.apps - a.apps });
      return {
        id, name, explanation, rule,
        winners: names(r.winners),
        value: r.value == null ? '' : display(r.winners[0], r.value),
        detail: r.winners.length && detail ? detail(r.winners[0]) : '',
        runnersUp: runners(r, p => p.name, (p, v) => display(p, v)),
      };
    };

    const awards = [];
    const golden = playerAward('golden-boot', 'Golden Boot', 'Most goals per game', p => p.gpg,
      (p, v) => `${fmt.pg(v)} goals/game`, { detail: p => `${p.goals} goals in ${p.apps} apps` });
    const wooden = playerAward('wooden-boot', 'Wooden Boot', 'Fewest goals per game', p => p.gpg,
      (p, v) => `${fmt.pg(v)} goals/game`, { asc: true, detail: p => `${p.goals} goals in ${p.apps} apps` });
    const aRule = `min ${t.minApps} apps with assists recorded`;
    const assist = playerAward('assist-king', 'Assist King', 'Most assists per game', p => p.apg,
      (p, v) => `${fmt.pg(v)} assists/game`, { pool: qA, rule: aRule, detail: p => `${p.assists} assists in ${p.appsA} apps` });
    const ga = playerAward('g-plus-a', 'G+A', 'Most goals + assists per game (only awarded if different from both Golden Boot and Assist King)',
      p => p.gapg, (p, v) => `${fmt.pg(v)} G+A/game`, { pool: qA, rule: aRule, detail: p => `${Math.round(p.gapg * p.appsA)} G+A in ${p.appsA} apps` });
    const clash = ga.winners.filter(n => golden.winners.includes(n) || assist.winners.includes(n));
    if (clash.length) {
      ga.note = `Not awarded: ${clash.join(', ')} already won ${golden.winners.some(n => clash.includes(n)) ? 'Golden Boot' : 'Assist King'}.`;
      ga.notAwarded = true;
    }
    awards.push(golden, wooden, assist, ga);

    awards.push(
      playerAward('cleanest-sheets', 'Cleanest Sheets', 'Most clean sheets per game', p => p.cspg,
        (p, v) => `${fmt.pg(v)} CS/game`, { pool: qCS, rule: `min ${t.minApps} apps with clean sheets recorded`, detail: csDetail }),
      playerAward('soiled-sheets', 'Soiled Sheets', 'Fewest clean sheets per game', p => p.cspg,
        (p, v) => `${fmt.pg(v)} CS/game`, { asc: true, pool: qCS, rule: `min ${t.minApps} apps with clean sheets recorded`, detail: csDetail }),
      playerAward('armband-anchor', 'Armband Anchor', 'Highest win calc as captain (draws count half)', p => p.capWinCalc,
        (p, v) => `${fmt.pct(v)} win calc as captain`, { pool: qCap, rule: `min ${t.minCaps} captaincies`, detail: p => `${fmt.wdl(p.cap)} (W-D-L)` }),
      playerAward('asleep-at-the-wheel', 'Asleep at the Wheel', 'Lowest win calc as captain (draws count half)', p => p.capWinCalc,
        (p, v) => `${fmt.pct(v)} win calc as captain`, { asc: true, pool: qCap, rule: `min ${t.minCaps} captaincies`, detail: p => `${fmt.wdl(p.cap)} (W-D-L)` }),
      playerAward('winners-always-win', 'Winners Always Win', 'Highest win calc (draws count half)', p => p.winCalc,
        (p, v) => `${fmt.pct(v)} win calc`, { detail: p => `${fmt.wdl(p.rec)} (W-D-L)` }),
      { ...playerAward('drawmaster-general', 'Drawmaster General', 'Highest draw %', p => p.drawPct,
        (p, v) => `${fmt.pct(v)} of games drawn`, { detail: p => `${p.rec.D} draws in ${p.apps} games` }) },
    );

    const pairAward = (id, name, explanation, asc) => {
      const r = rank(qPair, p => p.withCalc, { asc, tiebreak: (a, b) => decided(b.with) - decided(a.with) });
      return {
        id, name, explanation, rule: `min ${t.minPairGames} games together`,
        winners: r.winners.map(pairName),
        value: r.value == null ? '' : `${fmt.pct(r.value)} win calc together`,
        detail: r.winners.length ? `${fmt.wdl(r.winners[0].with)} (W-D-L) in ${r.winners[0].with.n} games` : '',
        runnersUp: runners(r, pairName, (p, v) => `${fmt.pct(v)} win calc · ${fmt.wdl(p.with)}`),
      };
    };
    awards.push(pairAward('better-together', 'Better Together', 'Highest win calc as a pair (draws count half)', false),
      pairAward('gruesome-twosome', 'Gruesome Twosome', 'Lowest win calc as a pair (draws count half)', true));

    // Chemistry: a pair's win calc together minus what each manages without
    // the other (averaged). Strips out "two good players are good together",
    // so it surfaces genuine outliers rather than the two best individuals.
    const byName = new Map(players.map(p => [p.name, p]));
    const qChem = [];
    for (const pr of qPair) {
      const A = byName.get(pr.a), B = byName.get(pr.b);
      if (!A || !B) continue;
      const aw = minus(A.rec, pr.with), bw = minus(B.rec, pr.with);
      if (decided(aw) < t.minSplit || decided(bw) < t.minSplit) continue;
      const expected = (winCalc(aw) + winCalc(bw)) / 2;
      qChem.push({ ...pr, expected, aApart: winCalc(aw), bApart: winCalc(bw), aApartN: decided(aw), bApartN: decided(bw), chem: pr.withCalc - expected });
    }
    const chemAward = (id, name, explanation, asc) => {
      const r = rank(qChem, p => p.chem, { asc, tiebreak: (a, b) => decided(b.with) - decided(a.with) });
      return {
        id, name, explanation, isNew: true,
        rule: `min ${t.minPairGames} games together and ${t.minSplit}+ apart each; win calc`,
        winners: r.winners.map(pairName),
        value: r.value == null ? '' : `${fmt.signedPct(r.value)} vs apart`,
        detail: r.winners.length ? `${fmt.pct(r.winners[0].withCalc)} together vs ${fmt.pct(r.winners[0].expected)} apart · ${fmt.wdl(r.winners[0].with)} (W-D-L)` : '',
        runnersUp: runners(r, pairName, (p, v) => `${fmt.signedPct(v)} · ${fmt.pct(p.withCalc)} vs ${fmt.pct(p.expected)}`),
        method: r.winners.length ? (() => {
          const w = r.winners[0];
          return `Together: ${fmt.wdl(w.with)} = ${fmt.pct(w.withCalc)} win calc. Apart: ${w.a} ${fmt.pct(w.aApart)} (${w.aApartN} games), ${w.b} ${fmt.pct(w.bApart)} (${w.bApartN} games); average ${fmt.pct(w.expected)}. Chemistry = ${fmt.pct(w.withCalc)} − ${fmt.pct(w.expected)} = ${fmt.signedPct(w.chem)}.`;
        })() : '',
      };
    };
    awards.push(
      chemAward('better-together-chem', 'Better Together (chemistry)', 'Pair who do best together compared with how each does apart', false),
      chemAward('gruesome-twosome-chem', 'Gruesome Twosome (chemistry)', 'Pair who do worst together compared with how each does apart', true),
    );

    const streakAward = (id, name, explanation, kind, unit) => {
      const r = rank(players, p => p.streaks[kind].length || null, { tiebreak: (a, b) => b.apps - a.apps });
      return {
        id, name, explanation, rule: 'all players',
        winners: names(r.winners),
        value: r.value == null ? '' : `${r.value} ${unit}`,
        detail: r.winners.map(p => `${p.name}: ${fmt.span(p.streaks[kind])}`).join(' · '),
        runnersUp: runners(r, p => p.name, (p, v) => `${v} · ${fmt.span(p.streaks[kind])}`),
      };
    };
    awards.push(
      streakAward('rainbow-road', 'Rainbow Road', 'Longest win streak', 'win', 'wins in a row'),
      streakAward('jamie-vardy', 'Jamie Vardy Award', 'Longest scoring streak', 'scoring', 'games in a row scoring'),
      streakAward('skid-mark', 'Skid Mark', 'Longest losing streak', 'loss', 'losses in a row'),
    );

    const qClose = q.filter(p => decided(p.close) >= t.minClose);
    const closeRule = `min ${t.minApps} apps and ${t.minClose} close games (finished within ${CLOSE_MARGIN} goals, draws count half)`;
    const closeDetail = p => `${fmt.wdl(p.close)} (W-D-L) in ${decided(p.close)} close games`;
    awards.push(
      { ...playerAward('clutch', 'Clutch', 'Wins close games: best win calc in games decided by 2 goals or fewer', p => p.closeCalc,
        (p, v) => `${fmt.pct(v)} in close games`, { pool: qClose, rule: closeRule, detail: closeDetail }) },
      { ...playerAward('choke', 'Choke', 'Loses close games: worst win calc in games decided by 2 goals or fewer', p => p.closeCalc,
        (p, v) => `${fmt.pct(v)} in close games`, { asc: true, pool: qClose, rule: closeRule, detail: closeDetail }) },
    );

    const qSplit = q.filter(p => p.rec.W >= t.minSplit && p.rec.L >= t.minSplit);
    const splitRule = `min ${t.minApps} apps with ${t.minSplit}+ wins and ${t.minSplit}+ losses`;
    const splitDetail = p => `${fmt.pg(p.gpgW)} goals/game in wins, ${fmt.pg(p.gpgL)} in losses`;
    awards.push(
      { ...playerAward('got-that-dawg', 'Got that Dawg in him', 'Scores more in losses compared with wins', p => p.gpgL - p.gpgW,
        (p, v) => `${v >= 0 ? '+' : '−'}${fmt.pg(Math.abs(v))} goals/game in losses`, { pool: qSplit, rule: splitRule, detail: splitDetail }) },
      { ...playerAward('flat-track-bully', 'Flat Track Bully', 'Scores more in wins compared with losses', p => p.gpgW - p.gpgL,
        (p, v) => `${v >= 0 ? '+' : '−'}${fmt.pg(Math.abs(v))} goals/game in wins`, { pool: qSplit, rule: splitRule, detail: splitDetail }) },
    );

    awards.push(playerAward('data-darling', 'Data Darling',
      'Subjective. Data nudge: biggest win-rate impact, i.e. their win % minus what their team-mates win without them',
      p => p.impact, (p, v) => fmt.signedPct(v),
      { detail: p => `wins ${fmt.pct(p.winPct)} vs team-mates' ${fmt.pct(p.expectedWinPct)} without them` }));
    awards[awards.length - 1].subjective = true;

    // most one-sided rivalry by head-to-head win %; ties go to win calc, then the longer rivalry
    const nem = rank(qVs, p => vsWinOf(p), {
      tiebreak: (a, b) => (vsCalcOf(b) - vsCalcOf(a)) || (b.vs.n - a.vs.n),
    });
    const nemLine = (p) => {
      const [hi, lo, hiW, loW] = p.vs.aW >= p.vs.bW ? [p.a, p.b, p.vs.aW, p.vs.bW] : [p.b, p.a, p.vs.bW, p.vs.aW];
      return `${hi} ${hiW}–${loW} ${lo}${p.vs.D ? ` (${p.vs.D} D)` : ''}`;
    };
    awards.push({
      id: 'nemesis', name: 'Nemesis', explanation: 'The most one-sided rivalry: highest head-to-head win % when on opposite teams (draws count as not-wins)',
      rule: `min ${t.minVsGames} games against each other; ties go to win calc, then the longer rivalry`,
      winners: nem.winners.map(pairName),
      credited: nem.winners.map(p => (p.vs.aW >= p.vs.bW ? p.a : p.b)),
      value: nem.winners.length ? nemLine(nem.winners[0]) : '',
      detail: nem.winners.length ? `won ${fmt.pct(vsWinOf(nem.winners[0]))} of ${nem.winners[0].vs.n} games head-to-head · win calc ${fmt.pct(vsCalcOf(nem.winners[0]))}` : '',
      runnersUp: runners(nem, pairName, p => `${nemLine(p)} · ${fmt.pct(vsWinOf(p))} (calc ${fmt.pct(vsCalcOf(p))})`),
    });

    applyAwardRules(awards, opts.voted || null);
    return { awards, players, pairs, thresholds: t };
  }

  // ------------------------------------------------------ awards-night rules

  /**
   * The gaffer's M/C/R rules (Dec 2026 write-up).
   * M = mandatory: always presented. R = retired (not computed here).
   * C = conditional, either on a specific award (`dependsOn`) or on general
   * conditions: the winner (A) hasn't won more than 1 other stats-M award and
   * (B) hasn't won a thematically similar stats-M award (`similar`).
   * A conditional award whose winner fails is cut, not passed down; in a tie,
   * A and B pick between the tied winners.
   */
  const AWARD_RULES = {
    'golden-boot': { status: 'M' }, 'wooden-boot': { status: 'M' }, 'assist-king': { status: 'M' },
    'armband-anchor': { status: 'M' }, 'asleep-at-the-wheel': { status: 'M' }, 'winners-always-win': { status: 'M' },
    'better-together': { status: 'M' }, 'gruesome-twosome': { status: 'M' }, 'skid-mark': { status: 'M' }, 'nemesis': { status: 'M' },
    'g-plus-a': { status: 'C', dependsOn: ['Golden Boot', 'Assist King'] },
    'cleanest-sheets': { status: 'C', dependsOn: ['Golden Glove'], voted: true },
    'soiled-sheets': { status: 'C', dependsOn: ['Wooden Glove'], voted: true },
    'rainbow-road': { status: 'C', dependsOn: ['Winners Always Win'] },
    'drawmaster-general': { status: 'C', similar: [] },
    'jamie-vardy': { status: 'C', similar: ['golden-boot'] },
    'data-darling': { status: 'C', similar: ['winners-always-win'] },
    'clutch': { status: 'C', similar: ['winners-always-win'] },
    'choke': { status: 'C', similar: ['skid-mark'] },
    'got-that-dawg': { status: 'C', similar: ['golden-boot'] },
    'flat-track-bully': { status: 'C', similar: ['golden-boot'] },
  };

  /** Individual players credited with an award (pairs credit both). */
  function creditedNames(a) {
    if (a.notAwarded) return [];
    if (a.credited) return a.credited;
    return a.winners.flatMap(w => w.split(' & '));
  }

  function applyAwardRules(awards, voted) {
    const byId = new Map(awards.map(a => [a.id, a]));
    const mWins = new Map(); // player -> [M award names]
    const mIds = new Map();  // player -> Set of M award ids
    for (const a of awards) {
      const rule = AWARD_RULES[a.id];
      a.status = rule ? rule.status : 'Trial';
      if (!rule || rule.status !== 'M') continue;
      for (const n of creditedNames(a)) {
        if (!mWins.has(n)) { mWins.set(n, []); mIds.set(n, new Set()); }
        mWins.get(n).push(a.name);
        mIds.get(n).add(a.id);
      }
    }
    for (const a of awards) {
      const rule = AWARD_RULES[a.id];
      if (!rule || rule.status !== 'C' || !a.winners.length) continue;
      if (rule.dependsOn) {
        if (a.id === 'g-plus-a') { a.ruleText = 'Only awarded if different from both Golden Boot and Assist King'; continue; }
        const names = creditedNames(a);
        if (rule.voted) {
          const vw = voted ? voted.get(rule.dependsOn[0].toLowerCase()) : null;
          a.ruleText = `Not awarded if the same winner as ${rule.dependsOn[0]} (voted)`;
          if (!vw) { a.pending = `Check against the ${rule.dependsOn[0]} vote`; continue; }
          const clash = names.filter(n => vw.includes(n));
          if (clash.length) { a.notAwarded = true; a.note = `Not awarded: ${clash.join(', ')} also won ${rule.dependsOn[0]}.`; }
          continue;
        }
        const dep = awards.find(x => x.name === rule.dependsOn[0]);
        a.ruleText = `Not awarded if the same winner as ${rule.dependsOn[0]}`;
        const depNames = dep ? creditedNames(dep) : [];
        const keep = names.filter(n => !depNames.includes(n));
        if (!keep.length) { a.notAwarded = true; a.note = `Not awarded: ${names.join(', ')} also won ${rule.dependsOn[0]}.`; }
        else if (keep.length < names.length) { a.winners = keep; a.note = `Tie broken: ${names.filter(n => !keep.includes(n)).join(', ')} already won ${rule.dependsOn[0]}.`; }
        continue;
      }
      // general conditions A and B, checked per credited winner
      const similar = rule.similar || [];
      a.ruleText = `Cut if the winner has 2+ other stats-M awards (A)${similar.length ? ` or won ${similar.map(id => (byId.get(id) || {}).name || id).join(' / ')} (B)` : ''}`;
      const fails = (n) => {
        const why = [];
        const won = mWins.get(n) || [];
        if (won.length > 1) why.push(`A: already has ${won.length} stats-M awards (${won.join(', ')})`);
        const sim = similar.filter(id => mIds.get(n) && mIds.get(n).has(id));
        if (sim.length) why.push(`B: already won ${sim.map(id => byId.get(id).name).join(', ')}`);
        return why;
      };
      const isPair = a.winners.some(w => w.includes(' & '));
      const units = isPair ? a.winners.map(w => w.split(' & ')) : a.winners.map(w => [w]);
      const verdicts = units.map(u => ({ u, why: u.flatMap(n => fails(n).map(r => `${n}: ${r}`)) }));
      const ok = verdicts.filter(v => !v.why.length);
      if (!ok.length) {
        a.notAwarded = true;
        a.note = `Cut. ${verdicts.map(v => v.why.join('; ')).join(' · ')}`;
      } else if (ok.length < verdicts.length) {
        a.winners = ok.map(v => v.u.join(' & '));
        a.note = `Tie broken by conditions A/B: ${verdicts.filter(v => v.why.length).map(v => v.why.join('; ')).join(' · ')}`;
      }
    }
    return mWins;
  }

  // ------------------------------------------------------------- UI helpers

  function escapeHtml(value) {
    if (value == null) return '';
    return String(value).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  /**
   * Sortable table. columns: [{key, label, value(row) -> sortable, html(row) -> cell html,
   * num?: bool, title?: string, sticky?: bool}]. Click a header to sort; click again to flip.
   */
  function sortableTable(container, columns, rows, { sortKey, desc = true, rowAttrs, caption } = {}) {
    const state = { key: sortKey || columns[0].key, desc };
    function render() {
      const col = columns.find(c => c.key === state.key) || columns[0];
      const sorted = rows.slice().sort((a, b) => {
        const va = col.value(a), vb = col.value(b);
        if (va == null && vb == null) return 0;
        if (va == null) return 1;
        if (vb == null) return -1;
        const cmp = typeof va === 'string' ? va.localeCompare(vb) : va - vb;
        return state.desc ? -cmp : cmp;
      });
      container.innerHTML = `
        <table class="data">
          ${caption ? `<caption>${caption}</caption>` : ''}
          <thead><tr>${columns.map(c => `
            <th scope="col" class="${c.num ? 'num' : ''} ${c.sticky ? 'sticky-col' : ''}"
                aria-sort="${c.key === state.key ? (state.desc ? 'descending' : 'ascending') : 'none'}"
                ${c.title ? `title="${escapeHtml(c.title)}"` : ''}>
              <button type="button" data-sort="${c.key}">${c.label}<span class="sort-ind" aria-hidden="true">${c.key === state.key ? (state.desc ? '▾' : '▴') : ''}</span></button>
            </th>`).join('')}</tr></thead>
          <tbody>${sorted.map(r => `<tr ${rowAttrs ? rowAttrs(r) : ''}>${columns.map(c =>
            `<td class="${c.num ? 'num' : ''} ${c.sticky ? 'sticky-col' : ''}">${c.html ? c.html(r) : escapeHtml(c.value(r) ?? '–')}</td>`).join('')}</tr>`).join('')}</tbody>
        </table>`;
    }
    container.onclick = (e) => {
      const btn = e.target.closest('button[data-sort]');
      if (!btn) return;
      const key = btn.dataset.sort;
      if (state.key === key) state.desc = !state.desc;
      else { state.key = key; state.desc = typeof (columns.find(c => c.key === key).value(rows[0] || {})) !== 'string'; }
      render();
    };
    render();
    return { rows: () => rows, columns };
  }

  // ----------------------------------------------------------------- venues

  /** One player's record per venue (games with no venue are counted separately). */
  function venueSplit(games) {
    const map = new Map();
    let unknown = 0;
    for (const g of games) {
      if (!g.venue) { unknown += 1; continue; }
      if (!map.has(g.venue)) map.set(g.venue, { venue: g.venue, rec: record(), goals: 0 });
      const v = map.get(g.venue);
      addResult(v.rec, g.result);
      v.goals += g.goals;
    }
    const rows = Array.from(map.values()).map(v => ({ ...v, winPct: winRate(v.rec), winCalc: winCalc(v.rec), gpg: v.goals / v.rec.n }));
    return { rows: rows.sort((a, b) => b.rec.n - a.rec.n), unknown };
  }

  /** Squad-level view of each venue: goals per match, top scorer, best record there. */
  function venueTable(matches, players, minGames = 3) {
    const map = new Map();
    for (const m of matches) {
      if (!m.venue) continue;
      if (!map.has(m.venue)) map.set(m.venue, { venue: m.venue, n: 0, goals: 0, draws: 0 });
      const v = map.get(m.venue);
      v.n += 1;
      v.goals += (m.team1_goals || 0) + (m.team2_goals || 0);
      if (m.team1_result === 'D') v.draws += 1;
    }
    for (const v of map.values()) {
      const per = players.map(p => {
        const gs = p.games.filter(g => g.venue === v.venue);
        const rec = record();
        gs.forEach(g => addResult(rec, g.result));
        return { name: p.name, n: gs.length, goals: gs.reduce((s, g) => s + g.goals, 0), rec, winPct: winRate(rec) };
      }).filter(x => x.n);
      const scorer = per.slice().sort((a, b) => b.goals - a.goals || a.n - b.n)[0];
      const best = per.filter(x => decided(x.rec) >= minGames).sort((a, b) => b.winPct - a.winPct || b.n - a.n)[0];
      Object.assign(v, { gpm: v.goals / v.n, drawPct: v.draws / v.n, scorer, best, regulars: per.length });
    }
    return { rows: Array.from(map.values()).sort((a, b) => b.n - a.n), unknown: matches.filter(m => !m.venue).length };
  }

  // ------------------------------------------------------ data-quality notes
  /**
   * Plain-English caveats for the matches in scope: which stats the
   * scorecards didn't record, and source-sheet slips we know about.
   * Returns [] when there's nothing to say (e.g. 2026 alone).
   */
  const KNOWN_SLIPS = [
    [2024, 7, 'Jan'], [2024, 9, 'Jay'], [2024, 40, 'Joe'],
    [2025, 5, 'LG'], [2025, 24, 'Dave & Gman'], [2025, 32, 'Bill'],
  ];
  function dataNotes(matches) {
    const notes = [];
    const old = Array.from(new Set(matches.filter(m => !tracks(m).has('assists')).map(m => m.year))).sort();
    if (old.length) {
      notes.push(`${old.join(' & ')} scorecards recorded teams, goals and results only: no assists, clean sheets or captains. ` +
        'Those stats and their awards cover 2026 onward, and per-game figures use only games where they were recorded.');
      notes.push('Older sheets were typed by hand after the fact and some entries look off, so treat 2024/25 numbers as approximate.');
    }
    const years = new Set(matches.map(m => m.year));
    const slips = KNOWN_SLIPS.filter(([y]) => years.has(y));
    if (slips.length) {
      notes.push(`Same name on both teams in the source sheet (kept as recorded): ${slips.map(([y, g, n]) => `${y} GW${g} (${n})`).join(', ')}.`);
    }
    const noVenue = matches.filter(m => !m.venue).length;
    if (noVenue > matches.length * 0.2) notes.push(`${noVenue} of ${matches.length} matches have no venue recorded.`);
    return notes;
  }

  // ------------------------------------------------------------ theme toggle
  // Cycles auto -> light -> dark. "auto" follows the OS. Stored per browser.
  const THEMES = ['auto', 'light', 'dark'];
  const THEME_LABEL = { auto: 'Auto', light: 'Light', dark: 'Dark' };
  const THEME_ICON = { auto: '◐', light: '☀', dark: '☾' };
  function getTheme() {
    try { return THEMES.includes(localStorage.getItem('effra-theme')) ? localStorage.getItem('effra-theme') : 'auto'; } catch { return 'auto'; }
  }
  function applyTheme(t) {
    if (t === 'auto') document.documentElement.removeAttribute('data-theme');
    else document.documentElement.setAttribute('data-theme', t);
  }
  function mountThemeToggle(btn) {
    const paint = () => {
      const t = getTheme();
      btn.innerHTML = `<span aria-hidden="true">${THEME_ICON[t]}</span><span class="theme-label">${THEME_LABEL[t]}</span>`;
      btn.setAttribute('aria-label', `Theme: ${THEME_LABEL[t]}. Click to change.`);
    };
    btn.addEventListener('click', () => {
      const next = THEMES[(THEMES.indexOf(getTheme()) + 1) % THEMES.length];
      try { localStorage.setItem('effra-theme', next); } catch { /* private mode: still switch for this view */ }
      applyTheme(next);
      paint();
    });
    paint();
  }

  function toCsv(columns, rows) {
    const cell = (v) => {
      const s = v == null ? '' : String(v);
      return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    return [columns.map(c => cell(c.csvLabel || c.label.replace(/<[^>]+>/g, ''))).join(','),
      ...rows.map(r => columns.map(c => cell(c.csv ? c.csv(r) : c.value(r))).join(','))].join('\n');
  }

  function downloadText(filename, text, type = 'text/csv') {
    const url = URL.createObjectURL(new Blob([text], { type }));
    const a = Object.assign(document.createElement('a'), { href: url, download: filename });
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  root.Effra = {
    isPlayerName, byChrono, matchKey, gwLabel, seasons, filterBySeason, tracks, dataNotes, venueSplit, venueTable,
    record, addResult, decided, winRate, winCalc, sideResult, roster, ownGoals,
    buildPlayers, buildPairs, orientPair, pairingsFor, binomialP, addImpact,
    defaultThresholds, computeAwards, applyAwardRules, AWARD_RULES, fmt, tipHtml, regularsTip,
    escapeHtml, sortableTable, toCsv, downloadText, mountThemeToggle, applyTheme, getTheme,
  };
})(typeof window !== 'undefined' ? window : globalThis);
