// Builds data/season-<year>.json for the Ferrari pit wall from the Jolpica F1 API (Ergast-compatible).
// Usage: node tools/build-season.mjs <year> [--out <file>]
// Prints one JSON line: { year, changed, rounds, calendar, ferrariPoints, raceSprintSum, file }.
// Writes the season file only when the data changed (the "fetched" date alone does not count),
// and adds the year to data/seasons.json when it has a calendar or results.
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const year = process.argv[2] || String(new Date().getFullYear());
const oi = process.argv.indexOf('--out');
const file = oi > 0 ? process.argv[oi + 1] : join(root, 'data', `season-${year}.json`);
const API = 'https://api.jolpi.ca/ergast/f1';
const wait = ms => new Promise(r => setTimeout(r, ms));

async function get(path) {
  for (let attempt = 0; attempt < 4; attempt++) {
    const res = await fetch(`${API}/${path}`, { headers: { 'User-Agent': 'pit-wall-refresh' } });
    if (res.status === 429 || res.status >= 500) { await wait(2000 * (attempt + 1)); continue; }
    if (!res.ok) throw new Error(`${path}: HTTP ${res.status}`);
    const j = await res.json();
    await wait(400); // Jolpica allows about 4 requests a second
    return j.MRData;
  }
  throw new Error(`${path}: gave up after retries`);
}

const num = x => (x === undefined || x === null || x === '' ? null : +x);
const cal = (await get(`${year}.json?limit=100`)).RaceTable.Races;
const cs = (await get(`${year}/constructorstandings.json`)).StandingsTable.StandingsLists[0];
const ds = (await get(`${year}/driverstandings.json?limit=100`)).StandingsTable.StandingsLists[0];
const winners = (await get(`${year}/results/1.json?limit=100`)).RaceTable.Races;
const fres = (await get(`${year}/constructors/ferrari/results.json?limit=100`)).RaceTable.Races;
const fq = (await get(`${year}/constructors/ferrari/qualifying.json?limit=100`)).RaceTable.Races;
const fs = (await get(`${year}/constructors/ferrari/sprint.json?limit=100`)).RaceTable.Races;

const base = r => ({ round: +r.round, name: r.raceName, circuit: r.Circuit.circuitName, locality: r.Circuit.Location.locality, country: r.Circuit.Location.country, date: r.date });
const races = fres.map(r => {
  const w = winners.find(x => x.round === r.round)?.Results?.[0];
  const q = fq.find(x => x.round === r.round)?.QualifyingResults || [];
  const sp = fs.find(x => x.round === r.round)?.SprintResults || [];
  return {
    ...base(r),
    winner: w ? `${w.Driver.givenName} ${w.Driver.familyName}` : null,
    winnerTeam: w ? w.Constructor.name : null,
    ferrari: r.Results.map(x => {
      const qq = q.find(y => y.Driver.driverId === x.Driver.driverId);
      return {
        code: x.Driver.code, grid: num(x.grid), qual: qq ? (qq.Q3 || qq.Q2 || qq.Q1 || null) : null,
        pos: num(x.position), positionText: x.positionText, points: num(x.points), status: x.status, laps: num(x.laps),
        fastestLapRank: num(x.FastestLap?.rank), fastestLapTime: x.FastestLap?.Time?.time ?? null
      };
    }),
    sprint: sp.map(x => ({ code: x.Driver.code, pos: num(x.position), points: num(x.points) }))
  };
}).sort((a, b) => a.round - b.round);

const out = {
  fetched: new Date().toISOString().slice(0, 10),
  source: 'Jolpica F1 API (Ergast-compatible), api.jolpi.ca',
  season: year,
  roundsCompleted: races.length,
  constructors: (cs?.ConstructorStandings || []).map(c => ({ pos: num(c.position), name: c.Constructor.name, points: num(c.points), wins: num(c.wins) })),
  drivers: (ds?.DriverStandings || []).map(d => ({ pos: num(d.position), code: d.Driver.code, name: `${d.Driver.givenName} ${d.Driver.familyName}`, team: d.Constructors?.at(-1)?.name ?? null, points: num(d.points), wins: num(d.wins) })),
  races,
  calendar: races.length >= cal.length ? [] : cal.map(base)
};

let prev = null;
try { prev = JSON.parse(await readFile(file, 'utf8')); } catch {}
const strip = o => JSON.stringify({ ...o, fetched: null, source: null });
const changed = (races.length > 0 || cal.length > 0) && (!prev || strip(prev) !== strip(out));
if (changed) await writeFile(file, JSON.stringify(out, null, 1) + '\n', 'utf8');

if (oi < 0 && (races.length || cal.length)) {
  const sp = join(root, 'data', 'seasons.json');
  const list = JSON.parse(await readFile(sp, 'utf8'));
  if (!list.some(s => s.year === year)) {
    list.push({ year, file: `season-${year}.json` });
    list.sort((a, b) => a.year.localeCompare(b.year));
    await writeFile(sp, JSON.stringify(list) + '\n', 'utf8');
  }
}

const fer = out.constructors.find(c => /ferrari/i.test(c.name));
const raceSprintSum = races.reduce((t, r) => t + r.ferrari.reduce((a, f) => a + (f.points || 0), 0) + r.sprint.reduce((a, s) => a + (s.points || 0), 0), 0);
console.log(JSON.stringify({ year, changed, rounds: races.length, calendar: cal.length, ferrariPoints: fer ? fer.points : null, raceSprintSum, file }));
