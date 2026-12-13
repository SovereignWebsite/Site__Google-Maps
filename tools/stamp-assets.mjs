// Version every same-origin script, module import and data file in a built site with one deploy id, so a returning
// browser never mixes a cached file from the last deploy with this one.
// Called by .github/ci/build.mjs after it has copied site/ to _site; also usable alone: node tools/stamp-assets.mjs _site
//
// Why: GitHub Pages sends Cache-Control: max-age=600 for every file, and each URL is cached on its own. A reload
// revalidates the page but takes its scripts from the cache, and a first visit to one page reuses modules cached by
// another. So a new page could run with modules from the last deploy (13 Dec 2026: "a file did not pass its integrity
// check" until the cache was cleared). With ?v=<id> on every reference, a new page asks for new URLs all the way down
// its import graph.
//
// The id is a hash of every file the pages load (everything but the HTML), so a deploy that changes no script keeps
// its cache, and any change gives every reference a new URL at once: one deploy is consistent with itself.
// Not touched: anything under a vendor/ folder, kept byte for byte (a vendored release pinned by digest, as
// Site__Template__Health-Check's G17, must keep the exact URL its integrity preload names).
// Seeded by SovereignWebsite__IaC from Site__Template__Health-Check 32e5b42 (cl-1.google.conductor, 13 Dec 2026).
import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const walk = (d, out = []) => { for (const e of readdirSync(d, { withFileTypes: true })) { const p = join(d, e.name); e.isDirectory() ? walk(p, out) : out.push(p); } return out; };
const posix = (p) => p.split(sep).join('/');
const vendored = (ref) => /(^|\/)vendor\//.test(ref);
const otherHost = (ref) => /^[a-z][a-z0-9+.-]*:|^\/\//i.test(ref);

// One id for the deploy: sha256 over the path and bytes of every file but the pages and the build's own records.
export function deployId(dir) {
  const h = createHash('sha256');
  for (const f of walk(dir).map((p) => posix(relative(dir, p))).sort()) {
    if (f.endsWith('.html') || f === 'version.json' || f === 'changes.json') continue;
    h.update(f).update('\0').update(readFileSync(join(dir, f))).update('\0');
  }
  return h.digest('hex').slice(0, 12);
}

// In a page: <script src="..."> on this site. Stylesheets already carry ?v=<file hash> from build.mjs.
export function stampHtml(s, id) {
  return s.replace(/<script\b[^>]*>/gi, (tag) => tag.replace(/\bsrc=(["'])([^"'?#]+\.m?js)\1/i, (m, q, ref) =>
    otherHost(ref) || vendored(ref) ? m : `src=${q}${ref}?v=${id}${q}`));
}

// In a script or module: every relative path literal to a script, stylesheet or data file ('./x.mjs', '../data/q.json').
// That covers static imports, export-from, import(), new URL('../data/questions.json', import.meta.url) and the
// Digital Me viewer's srcdoc. A name without ./ or ../ (a Drive file name such as 'test-check.json') is left alone.
export function stampModule(s, id) {
  return s.replace(/(['"`])(\.\.?\/[^'"`\s?#]+\.(?:mjs|js|css|json))\1/g, (m, q, ref) =>
    vendored(ref) ? m : `${q}${ref}?v=${id}${q}`);
}

export function stampAssets(dir) {
  const id = deployId(dir);
  let pages = 0, scripts = 0;
  for (const p of walk(dir)) {
    const rel = posix(relative(dir, p));
    if (vendored(rel)) continue;
    const isPage = rel.endsWith('.html'), isScript = /\.m?js$/.test(rel);
    if (!isPage && !isScript) continue;
    const s = readFileSync(p, 'utf8');
    const t = isPage ? stampHtml(s, id) : stampModule(s, id);
    if (t !== s) { writeFileSync(p, t); isPage ? pages++ : scripts++; }
  }
  return { id, pages, scripts };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const r = stampAssets(process.argv[2] || '_site');
  console.log(`assets versioned ?v=${r.id}: ${r.pages} pages, ${r.scripts} scripts`);
}
