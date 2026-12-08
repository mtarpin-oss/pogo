// POGO Hockey League : met à jour la liste des joueurs de la LNH (data/nhl.json) à partir des alignements officiels.
// Les salaires connus sont conservés ; un nouveau joueur sans salaire connu reçoit « ? »
// (le commissaire peut le fixer sur le site). Lancé par .github/workflows/roster.yml.
import fs from "node:fs";

const FILE = "data/nhl.json";
const TEAMS = "ANA BOS BUF CGY CAR CHI COL CBJ DAL DET EDM FLA LAK MIN MTL NSH NJD NYI NYR OTT PHI PIT SJS SEA STL TBL TOR UTA VAN VGK WSH WPG".split(" ");
const norm = s => String(s || "").normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z]/g, "");
const alt = (name, pos) => { const w = String(name).trim().split(/\s+/); return norm(w.slice(1).join(" ")) + "|" + norm(w[0]).slice(0, 1) + "|" + pos; };
const posOf = p => (p === "G" ? "G" : p === "D" ? "D" : "F");
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function get(path) {
  let last;
  for (let i = 0; i < 4; i++) {
    try {
      const r = await fetch("https://api-web.nhle.com/v1/" + path, { headers: { "user-agent": "pogo-hockey-league-roster" } });
      if (r.ok) return await r.json();
      last = new Error(path + " -> HTTP " + r.status);
    } catch (e) { last = e; }
    await sleep(1500 * (i + 1));
  }
  throw last;
}

const old = JSON.parse(fs.readFileSync(FILE, "utf8"));
const byPid = {}, byKey = {}, byAlt = {};
for (const r of old.list) {
  if (r[5]) byPid[r[5]] = r;
  byKey[norm(r[0]) + "|" + r[2]] = r;
  const a = alt(r[0], r[2]); byAlt[a] = byAlt[a] === undefined ? r : null; // null = ambigu
}

const list = [];
for (const t of TEAMS) {
  const ro = await get(`roster/${t}/current`);
  for (const p of [...(ro.forwards || []), ...(ro.defensemen || []), ...(ro.goalies || [])]) {
    const name = `${p.firstName.default} ${p.lastName.default}`;
    const pos = posOf(p.positionCode);
    const prev = byPid[p.id] || byKey[norm(name) + "|" + pos] || byAlt[alt(name, pos)] || null;
    // On garde l'orthographe déjà utilisée par la ligue pour un joueur connu.
    list.push([prev ? prev[0] : name, t, pos, prev ? prev[3] : "?", prev ? prev[4] : "ROSTER", p.id]);
  }
}

const teams = new Set(list.map(r => r[1]));
if (list.length < 700 || teams.size < 32) {
  console.error(`Liste incomplète (${list.length} joueurs, ${teams.size} équipes) : rien n'est modifié.`);
  process.exit(1);
}
const updated = new Date().toLocaleDateString("fr-CA", { timeZone: "America/Toronto", day: "numeric", month: "short", year: "numeric" });
fs.writeFileSync(FILE, JSON.stringify({ updated, source: "alignements : LNH · salaires : CapWages et commissaire", list }));
const unknown = list.filter(r => r[3] === "?").length;
console.log(`${list.length} joueurs, ${unknown} sans salaire connu.`);
