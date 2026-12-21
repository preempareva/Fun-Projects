// Turns database exports into backup files.
//   node tools/backup.mjs <outDir> <collection>=<exportFile> [...]
// Each export file holds one JSON document per line ({id, data, ...}), as the artifact's db_list writes it.
// Writes <outDir>/<collection>.json as {id: data}, the same shape as Settings > Export data, plus backup.json
// listing what was saved and when, and all.json with every collection for Settings > Import data. Collections not named are left as they are.
import fs from 'node:fs';
import path from 'node:path';

const [outDir, ...pairs] = process.argv.slice(2);
if (!outDir || !pairs.length) { console.error('usage: node tools/backup.mjs <outDir> <collection>=<exportFile> ...'); process.exit(1); }
fs.mkdirSync(outDir, { recursive: true });
const counts = {}, everything = {};
for (const p of pairs) {
  const [col, file] = p.split('=');
  const docs = {};
  if (file && fs.existsSync(file)) {
    for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
      const t = line.trim(); if (!t.startsWith('{')) continue;
      const j = JSON.parse(t);
      if (j && j.id && j.data) docs[j.id] = j.data;
    }
  }
  const ids = Object.keys(docs).sort();
  fs.writeFileSync(path.join(outDir, col + '.json'), JSON.stringify(Object.fromEntries(ids.map(i => [i, docs[i]])), null, 2) + '\n');
  counts[col] = ids.length;
  everything[col] = Object.fromEntries(ids.map(i => [i, docs[i]]));
}
// all.json is what Settings > Import data takes back in
fs.writeFileSync(path.join(outDir, 'all.json'), JSON.stringify(everything, null, 2) + '\n');
const info = { backedUpAt: new Date().toISOString(), counts };
fs.writeFileSync(path.join(outDir, 'backup.json'), JSON.stringify(info, null, 2) + '\n');
console.log(JSON.stringify(info));
