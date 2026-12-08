// POGO Hockey League : récupère les matchs terminés de la LNH et enregistre les points de chaque joueur.
// Lancé par GitHub Actions (.github/workflows/stats.yml). Node 20+, aucune dépendance.
// Écrit : data/games/AAAA-MM.json (lignes de points par match), data/pid.json (noms des joueurs),
//         data/state.json (matchs déjà comptés, date de mise à jour), data/games/index.json.
import fs from "node:fs";

const DIR = "data/";
const API = "https://api-web.nhle.com/v1/";
const rd = (f, d) => { try { return JSON.parse(fs.readFileSync(DIR + f, "utf8")); } catch { return d; } };
const wr = (f, o) => { fs.mkdirSync(DIR + f.split("/").slice(0, -1).join("/"), { recursive: true }); fs.writeFileSync(DIR + f, JSON.stringify(o)); };
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function get(path) {
  let last;
  for (let i = 0; i < 4; i++) {
    try {
      const r = await fetch(API + path, { headers: { "user-agent": "pogo-hockey-league-stats" } });
      if (r.ok) return await r.json();
      last = new Error(path + " -> HTTP " + r.status);
    } catch (e) { last = e; }
    await sleep(1500 * (i + 1));
  }
  throw last;
}

const torontoDay = d => d.toLocaleDateString("en-CA", { timeZone: "America/Toronto" });
const addDays = (day, n) => { const d = new Date(day + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
function frenchNow() {
  const d = new Date();
  const date = d.toLocaleDateString("fr-CA", { timeZone: "America/Toronto", day: "numeric", month: "short", year: "numeric" });
  const [h, m] = d.toLocaleTimeString("en-GB", { timeZone: "America/Toronto", hour: "2-digit", minute: "2-digit", hour12: false }).split(":");
  return `${date}, ${+h} h ${m}`;
}
const posOf = p => (p === "G" ? "G" : p === "D" ? "D" : "F");

const state = rd("state.json", { start: "2026-12-08", processed: [], updated: "" });
const START = state.start || "2026-12-08";
const done = new Set(state.processed || []);
const pid = rd("pid.json", {});
const index = rd("games/index.json", { months: [] });
const monthCache = {};
const month = m => (monthCache[m] ??= rd(`games/${m}.json`, { rows: [] }));

// Dates à vérifier : depuis la dernière date traitée (moins 2 jours) jusqu'à aujourd'hui.
const today = torontoDay(new Date());
let from = state.lastDay ? addDays(state.lastDay, -2) : START;
if (from < START) from = START;
if (process.env.FROM_DAY) from = process.env.FROM_DAY;

let added = 0, skipped = [];
const newNames = new Set();
for (let day = from; day <= today; day = addDays(day, 1)) {
  const sc = await get("score/" + day);
  for (const g of sc.games || []) {
    if (g.gameType !== 2) continue;                     // saison régulière seulement
    if (!["OFF", "FINAL"].includes(g.gameState)) continue;
    const gid = "nhl:" + g.id;
    if (done.has(gid)) continue;
    const bx = await get(`gamecenter/${g.id}/boxscore`);
    const pbs = bx.playerByGameStats;
    if (!pbs) { skipped.push(gid + " (pas de sommaire)"); continue; }
    const lp = (g.gameOutcome && g.gameOutcome.lastPeriodType) || (bx.gameOutcome && bx.gameOutcome.lastPeriodType) || "REG";

    const pos = {};
    for (const side of ["awayTeam", "homeTeam"])
      for (const grp of ["forwards", "defense", "goalies"])
        for (const p of (pbs[side] && pbs[side][grp]) || []) pos[p.playerId] = posOf(p.position);

    const st = {};
    const add = (id, k, n = 1) => { if (!id) return; (st[id] ??= { b: 0, p: 0, tc: 0, v: 0, vp: 0, dp: 0, df: 0, bl: 0 })[k] += n; };

    // Buts et passes (tirs de barrage exclus)
    const goals = (g.goals || []).filter(x => !(x.periodDescriptor && x.periodDescriptor.periodType === "SO"));
    const perTeam = {};
    for (const x of goals) {
      perTeam[x.teamAbbrev] = (perTeam[x.teamAbbrev] || 0) + 1;
      add(x.playerId, "b");
      for (const a of x.assists || []) add(a.playerId, "p");
    }
    // Contrôle : les buts listés doivent correspondre au pointage (moins le but de fusillade du gagnant).
    let ok = true;
    for (const side of ["awayTeam", "homeTeam"]) {
      const t = g[side], other = g[side === "awayTeam" ? "homeTeam" : "awayTeam"];
      const expect = t.score - (lp === "SO" && t.score > other.score ? 1 : 0);
      if ((perTeam[t.abbrev] || 0) !== expect) ok = false;
    }
    if (!ok) { skipped.push(gid + " (buts incomplets)"); continue; }

    // Gardiens
    for (const side of ["awayTeam", "homeTeam"])
      for (const gk of (pbs[side] && pbs[side].goalies) || []) {
        if (gk.decision === "W") { add(gk.playerId, lp === "REG" ? "v" : "vp"); if (gk.goalsAgainst === 0) add(gk.playerId, "bl"); }
        else if (gk.decision === "O") add(gk.playerId, lp === "SO" ? "df" : "dp");
      }

    const m = month(day.slice(0, 7));
    for (const [id, s] of Object.entries(st)) {
      if (s.b >= 3) s.tc = 1;
      m.rows.push([day, g.id, +id, s.b, s.p, s.tc, s.v, s.vp, s.dp, s.df, s.bl]);
      if (!pid[id] || !pid[id][0]) newNames.add(+id);
      if (pos[id]) pid[id] = [pid[id] ? pid[id][0] : "", pos[id]];
    }
    if (!index.months.includes(day.slice(0, 7))) index.months.push(day.slice(0, 7));
    done.add(gid); added++;
  }
  state.lastDay = day;
}

// Noms complets des nouveaux joueurs
for (const id of newNames) {
  try {
    const l = await get(`player/${id}/landing`);
    const name = `${l.firstName && l.firstName.default} ${l.lastName && l.lastName.default}`.trim();
    pid[id] = [name, (pid[id] && pid[id][1]) || posOf(l.position)];
  } catch (e) { console.log("Nom introuvable pour", id, e.message); }
}

for (const [m, o] of Object.entries(monthCache)) wr(`games/${m}.json`, o);
index.months.sort();
wr("games/index.json", index);
wr("pid.json", pid);
state.processed = [...done];
if (added) state.updated = frenchNow();
wr("state.json", state);
console.log(`Matchs ajoutés : ${added}. Ignorés pour l'instant : ${skipped.length ? skipped.join(", ") : "aucun"}.`);
