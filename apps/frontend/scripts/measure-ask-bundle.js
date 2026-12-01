// BICC-UX-007: measures (does not infer) the Ask bundle after `next build`: the launcher chunk that every dashboard page loads, the separate workspace chunk that is loaded only when
// Ask opens, and whether the workspace chunk is kept out of the initial build manifest. Prints JSON; exits 1 if the workspace is not lazy-loaded.
// Usage: node scripts/measure-ask-bundle.js   (run after `npx next build`)
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

const chunksDir = path.join(__dirname, '../.next/static/chunks');
const manifest = fs.readFileSync(path.join(__dirname, '../.next/build-manifest.json'), 'utf8');
const files = fs.readdirSync(chunksDir).filter((name) => name.endsWith('.js'));
const find = (marker) => files.filter((name) => fs.readFileSync(path.join(chunksDir, name), 'utf8').includes(marker));
const size = (name) => { const bytes = fs.readFileSync(path.join(chunksDir, name)); return { chunk: name, rawBytes: bytes.length, gzipBytes: zlib.gzipSync(bytes).length, inInitialBuildManifest: manifest.includes(name) }; };

const workspace = find('Ask anything about your home').map(size);
const launcher = find('Open Ask Cozy').map(size);
const report = { workspace, launcher, lazy: workspace.length > 0 && workspace.every((c) => !c.inInitialBuildManifest) && !workspace.some((c) => launcher.some((l) => l.chunk === c.chunk)) };
console.log(JSON.stringify(report, null, 2));
process.exit(report.lazy ? 0 : 1);
