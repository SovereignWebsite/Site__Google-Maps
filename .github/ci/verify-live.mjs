// Check that GitHub Pages serves every built file whole after a deploy. Pages has answered 200 with 0 bytes for files
// that the deployed artifact held in full (Site__Health and Site__Health__MyKneeScore, 13 to 14 Dec 2026; re-running
// the deploy cured it each time). After cl-1.health.site's tools/verify-live.sh (Site__Health 5f94382).
//   node .github/ci/verify-live.mjs manifest _site   in the build, before upload: writes _site/deploy-manifest.json
//                                                     (version, and every file's path, size and sha256)
//   node .github/ci/verify-live.mjs check <page_url>  after deploy: waits until the live manifest names this version
//                                                     (EXPECT_VERSION), then fetches every file with a cache-busting
//                                                     query and compares size and sha256; exit 1 lists every bad file
// Seeded by SovereignWebsite__IaC. No dependencies. Dinis, 14 Dec 2026, in cl-1.infra's session: "yes, add the
// post-deploy check to the templates".
import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { createHash } from 'node:crypto';

export const MANIFEST = 'deploy-manifest.json';
const sha = (b) => createHash('sha256').update(b).digest('hex');
const walk = (d, out = []) => { for (const e of readdirSync(d, { withFileTypes: true })) { const p = join(d, e.name); e.isDirectory() ? walk(p, out) : out.push(p); } return out; };

export function manifest(dir, version = process.env.SITE_VERSION || 'v0.0.0') {
  const files = walk(dir).map((p) => relative(dir, p).split(sep).join('/')).filter((p) => p !== MANIFEST && p !== 'CNAME').sort()
    .map((p) => { const b = readFileSync(join(dir, p)); return { path: p, size: b.length, sha256: sha(b) }; });
  const m = { version, files };
  writeFileSync(join(dir, MANIFEST), JSON.stringify(m) + '\n');
  return m;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function get(url) {
  try { const r = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(20000) }); return { status: r.status, body: Buffer.from(await r.arrayBuffer()) }; }
  catch (e) { return { status: 0, body: Buffer.alloc(0), error: e.name }; }
}

// opts: { expect, waitMs, retryMs, pause, fetcher } (fetcher for tests)
export async function check(base, opts = {}) {
  const { expect = process.env.EXPECT_VERSION, waitMs = 180000, retryMs = 120000, pause = 10000 } = opts;
  const fetchOne = opts.fetcher || get;
  base = base.replace(/\/?$/, '/');
  const nonce = `verify=${Date.now().toString(36)}`;
  const q = (p) => `${base}${p.split('/').map(encodeURIComponent).join('/')}?${nonce}-${Math.random().toString(36).slice(2, 8)}`;
  let m = null;
  for (const until = Date.now() + waitMs; ;) {
    const r = await fetchOne(q(MANIFEST));
    try { m = r.status === 200 ? JSON.parse(r.body.toString('utf8')) : null; } catch { m = null; }
    if (m && (!expect || m.version === expect)) break;
    if (Date.now() >= until) return { ok: false, bad: [`${MANIFEST}: the live site does not serve ${expect || 'a manifest'} (${r.status}${m ? `, it has ${m.version}` : ''})`] };
    await sleep(pause);
  }
  const verify = async (f) => { const r = await fetchOne(q(f.path)); return r.status === 200 && r.body.length === f.size && sha(r.body) === f.sha256 ? null : `${f.path}: ${r.status}, ${r.body.length} bytes (built ${f.size})${r.status === 200 && r.body.length === f.size ? ', different content' : ''}`; };
  const pool = async (list) => { const out = []; let i = 0; await Promise.all(Array.from({ length: 8 }, async () => { while (i < list.length) { const f = list[i++]; const e = await verify(f); if (e) out.push([f, e]); } })); return out; };
  let bad = await pool(m.files);
  for (const until = Date.now() + retryMs; bad.length && Date.now() < until;) { await sleep(pause); bad = await pool(bad.map(([f]) => f)); }
  return { ok: !bad.length, checked: m.files.length, bad: bad.map(([, e]) => e) };
}

if (process.argv[1] && import.meta.url === `file://${process.argv[1]}`) {
  const [mode, arg] = process.argv.slice(2);
  if (mode === 'manifest') { const m = manifest(arg || '_site'); console.log(`${MANIFEST}: ${m.files.length} files for ${m.version}`); }
  else if (mode === 'check' && arg) {
    const r = await check(arg);
    console.log(r.ok ? `live site whole: ${r.checked} files match the build` : `live site NOT whole:\n${r.bad.map((b) => `::error::${b}`).join('\n')}`);
    process.exit(r.ok ? 0 : 1);
  } else { console.error('usage: node .github/ci/verify-live.mjs manifest _site | check <page_url>'); process.exit(2); }
}
