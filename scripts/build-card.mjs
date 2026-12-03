// The link preview: a 1200×630 match poster for whoever pastes the site into a
// chat, plus the <meta> tags that point WhatsApp (and iMessage, Slack, Teams) at
// it. Run by the Pages workflow on every push; nothing here is committed.
//
//   node scripts/build-card.mjs _site https://<you>.github.io/<repo>/
//
// Chat apps do not run JavaScript, so a preview has to be a real image and the
// tags have to be in the HTML as served. The image is rendered by the Chrome the
// GitHub runner already has (CHROME_PATH), from plain HTML, so it can use the
// same fonts and faces as the page. Dates are absolute, never "in 3 days": the
// card is only rebuilt on push, and a relative date would go stale in hours.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { chromium } from 'playwright-core';
import * as L from '../lib/league.mjs';

const [site = '_site', base = ''] = process.argv.slice(2);
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const meta = JSON.parse(read('data/meta.json'));
const fixtures = L.readFixtures(read('data/fixtures.csv'));
const squad = L.readSquad(read('data/squad.csv'));
const apText = read('data/appearances.csv');
const formations = L.readFormations(apText);
const me = meta.team;

const pad = (n) => String(n).padStart(2, '0');
const now = new Date();   // the workflow sets TZ=Europe/Amsterdam
const today = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
const asDate = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const longDate = (s) => asDate(s).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
const ordinal = (n) => { const s = ['th', 'st', 'nd', 'rd'], v = n % 100; return n + (s[(v - 20) % 10] || s[v] || s[0]); };
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// ---- what the card says ----
const next = L.nextFixture(fixtures, me, today);
const ours = fixtures.filter((f) => (f.home === me || f.away === me) && L.isPlayed(f))
  .sort((a, b) => (L.whenPlayed(a) < L.whenPlayed(b) ? -1 : 1));
const last = ours[ours.length - 1];
const phase = next ? L.phaseOf(next) : 1;
const table = L.buildTable(L.inPhase(fixtures, phase, next?.group || null), null,
  phase === 2 ? L.phase1Seeds(fixtures) : null);
const row = L.rowFor(table, me);
const standing = row && row.p ? `${ordinal(row.pos)} · ${row.pts} pt${row.pts === 1 ? '' : 's'}` : '';
const lastLine = last ? (() => {
  const home = last.home === me, us = home ? last.hs : last.as, them = home ? last.as : last.hs;
  return `${us > them ? 'W' : us < them ? 'L' : 'D'} ${us}–${them} v ${home ? last.away : last.home}`;
})() : '';

const faceUri = (id) => {
  const p = squad.find((s) => s.id === id)?.photo;
  if (!p || p.includes('/')) return null;
  const file = new URL(`../data/faces/${p}`, import.meta.url);
  return existsSync(file) ? `data:image/webp;base64,${readFileSync(file).toString('base64')}` : null;
};
const nameOf = (id) => squad.find((s) => s.id === id)?.name || id;
const mug = (id, cls) => {
  const u = faceUri(id);
  return u ? `<img class="${cls}" src="${u}">` : `<span class="${cls} sil"></span>`;
};

// Right-hand side: the line-up on grass if one is logged, and nothing otherwise.
// Faces with no formation read as a team selection that nobody made, so until
// there is a line-up the stripes and the opponent carry the card alone.
let side = '';
const spots = next && formations.get(next.id);
if (spots) {
  const { lines, bench } = L.layout(spots);
  const chips = lines.map((ln) => ln.players.map((sp, i) => {
    const x = ((i + 1) / (ln.players.length + 1)) * 100;
    return `<div class="chip" style="left:${x}%;top:${ln.y}%">${mug(sp.player, 'ph')}
      <b>${esc(sp.pos)}</b><span class="nm">${esc(nameOf(sp.player))}</span></div>`;
  }).join('')).join('');
  side = `<div class="pitch"><i class="half"></i><i class="circle"></i><i class="box"></i><i class="box top"></i>${chips}</div>
    ${bench.length ? `<div class="bench">Bench · ${bench.map((b) => esc(nameOf(b.player))).join(', ')}</div>` : ''}`;
}

const opp = next ? (next.home === me ? next.away : next.home) : 'Season complete';

// The same matchup the page's hero draws: our crest and name, a gold "v", theirs
// with a monogram, each with their standing underneath.
const monogram = (name) => {
  const words = String(name).split(/\s+/).filter(Boolean);
  if (/^[A-Z]{2,}$/.test(words[0] || '')) return words[0].slice(0, 3);
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return words.slice(0, 2).map((w) => w[0]).join('').toUpperCase();
};
const formChips = (f) => f.slice(-5).map((r) => `<i class="${r}">${r}</i>`).join('');
const standOf = (team) => {
  const r = L.rowFor(table, team);
  if (!r || !r.p) return '<span class="dim">no games yet</span>';
  return `<b>${ordinal(r.pos)}</b><span class="dim">·</span>${r.pts} pt${r.pts === 1 ? '' : 's'}<span class="form">${formChips(r.form)}</span>`;
};
// Room for the names: the whole card without a line-up, the left part with one.
const room = spots ? 560 : 1000;
const longest = Math.max(me.length, opp.length);
const nameSize = Math.max(40, Math.min(78, Math.floor(room / (longest * 0.6))));

const prev = L.teamMatches(fixtures, me)[0];
const lastBug = prev ? `<div class="last"><span class="lbl">Last time out</span>
<span class="sc ${prev.gf > prev.ga ? 'w' : prev.gf < prev.ga ? 'l' : 'd'}">${prev.gf}–${prev.ga}</span>
  <span>v ${esc(prev.opp)}</span></div>` : '';

const html = `<!doctype html><html><head><meta charset="utf-8">
<link href="https://fonts.googleapis.com/css2?family=Barlow+Condensed:wght@600&family=Inter:wght@400;500;600&family=IBM+Plex+Mono:wght@500&display=block" rel="stylesheet">
<style>
*{box-sizing:border-box;margin:0}
body{width:1200px;height:630px;overflow:hidden;background:#0b0d14;color:#eef0f5;font-family:Inter,sans-serif;position:relative;font-variant-numeric:tabular-nums}
body::before{content:"";position:absolute;inset:0 0 auto 0;height:10px;background:repeating-linear-gradient(90deg,#0f6fc6 0 24px,#05060a 24px 48px)}
.stripes{position:absolute;top:0;bottom:0;left:38%;right:0;opacity:.42;
  background:repeating-linear-gradient(90deg,#0f6fc6 0 24px,#05060a 24px 48px);
  -webkit-mask-image:linear-gradient(90deg,transparent,rgba(0,0,0,.6) 45%,#000)}
.lft{position:absolute;left:60px;top:58px;right:${spots ? 500 : 60}px}
.tab{display:inline-flex;align-items:center;gap:12px;margin:0 0 30px;color:#e8b43a;font-weight:500;font-size:22px}
.tab::before{content:"";width:12px;height:12px;border-radius:50%;background:#e8b43a}
.lock{display:grid;grid-template-columns:64px 1fr;column-gap:24px;align-items:center}
.lock .crest,.lock .mono{grid-column:1;grid-row:span 2;justify-self:center;width:60px;height:60px;border-radius:50%}
.crest{background:repeating-linear-gradient(90deg,#0f6fc6 0 10px,#05060a 10px 20px);box-shadow:0 0 0 3px #eef0f5}
.mono{display:grid;place-items:center;background:#1a1e28;box-shadow:inset 0 0 0 2px rgba(238,240,245,.14);color:#a3a9b8;font-weight:600;font-size:18px;font-style:normal}
.lock .nm{grid-column:2;font-family:"Barlow Condensed",sans-serif;font-weight:600;text-transform:uppercase;line-height:.92;
  font-size:${nameSize}px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.lock .st{grid-column:2;display:flex;white-space:nowrap;align-items:center;gap:10px;margin-top:8px;font-size:22px;color:#a3a9b8}
.st b{font-weight:600;color:#eef0f5}.dim{color:#7a8296}
.form{display:inline-flex;gap:4px;margin-left:8px}
.form i{width:26px;height:26px;border-radius:5px;display:grid;place-items:center;font-style:normal;font-size:14px;font-weight:600;color:#05060a}
.form .W{background:#4cc38a}.form .L{background:#e5484d;color:#fff}.form .D{background:#3a4356;color:#eef0f5}
.lock .v{grid-column:1;justify-self:center;margin:14px 0;font-family:"IBM Plex Mono",monospace;font-size:18px;color:#7a8296}
.rule{height:0;margin:30px 0 0}
.when{display:flex;gap:14px;font-size:26px;font-weight:600;align-items:baseline}
.when i{font-style:normal;color:#7a8296}.when span{color:#a3a9b8;font-weight:400}
.last{position:absolute;left:60px;bottom:48px;display:flex;align-items:center;gap:16px;font-size:22px;color:#a3a9b8}
.last .lbl{color:#7a8296}
.sc{display:inline-block;padding:5px 14px;border-radius:8px;font-weight:600}
.sc.w{background:rgba(76,195,138,.15);color:#7dd8aa}.sc.l{background:rgba(229,72,77,.16);color:#f28a8d}.sc.d{background:rgba(238,240,245,.08);color:#eef0f5}
.r{position:absolute;right:56px;top:40px;width:400px}
.pitch{position:relative;height:500px;border-radius:16px;overflow:hidden;
  background:repeating-linear-gradient(180deg,#1b5733 0 50px,#17492b 50px 100px)}
.pitch .half{position:absolute;left:0;right:0;top:50%;border-top:3px solid rgba(255,255,255,.3)}
.pitch .circle{position:absolute;left:50%;top:50%;width:110px;height:110px;margin:-55px 0 0 -55px;border:3px solid rgba(255,255,255,.3);border-radius:50%}
.pitch .box{position:absolute;left:22%;right:22%;bottom:0;height:16%;border:3px solid rgba(255,255,255,.3);border-bottom:0}
.pitch .box.top{top:0;bottom:auto;border:3px solid rgba(255,255,255,.3);border-top:0}
.chip{position:absolute;transform:translate(-50%,-50%);display:grid;justify-items:center;width:110px}
.chip .ph{width:68px;height:68px;border-radius:50%;object-fit:cover;box-shadow:0 0 0 3px rgba(255,255,255,.9),0 6px 14px rgba(0,0,0,.4)}
.chip b{position:absolute;left:50%;top:54px;transform:translateX(-50%);background:#0a4f93;color:#fff;font-family:"IBM Plex Mono",monospace;font-weight:500;font-size:12px;padding:2px 6px;border-radius:4px 4px 0 0}
.chip .nm{margin-top:6px;background:rgba(4,10,6,.72);border-radius:6px;padding:3px 10px;font-size:16px;font-weight:500;line-height:1.2}
.sil{display:block;background:radial-gradient(circle at 50% 38%,#5b6a83 0 17%,transparent 18%),radial-gradient(ellipse 36% 30% at 50% 100%,#5b6a83 0 98%,transparent 100%) #2b3444}
.bench{margin-top:12px;font-size:18px;color:#a3a9b8;font-weight:500}
</style></head><body><div class="stripes"></div>
<div class="lft">
  <div class="tab">${next ? `Next up · ${esc(longDate(next.scheduled))}` : esc(meta.season)}</div>
  ${next ? `<div class="lock">
    <i class="crest"></i><div class="nm">${esc(me)}</div><div class="st">${standOf(me)}</div>
    <div class="v">v</div>
    <i class="mono">${esc(monogram(opp))}</i><div class="nm">${esc(opp)}</div><div class="st">${standOf(opp)}</div>
  </div>
  <div class="rule"></div>
  <div class="when"><div>${esc(next.time)} <span>kick-off</span></div><i>·</i>
    <div>${esc(next.field.replace('Football Field', 'Football').replace('Hockey Field', 'Hockey'))}</div><i>·</i>
    <div><span>${esc(meta.venue)}</span></div></div>`
    : `<div class="lock"><i class="crest"></i><div class="nm">${esc(me)}</div><div class="st">${standing || ''}</div></div>`}
</div>
${lastBug}
<div class="r">${side}</div>
</body></html>`;

// ---- render ----
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || '/usr/bin/google-chrome' });
const page = await browser.newPage({ viewport: { width: 1200, height: 630 } });
await page.setContent(html, { waitUntil: 'networkidle' });
await page.evaluate(() => document.fonts.ready);
// Both names share one size, the largest at which the longer one fits on its
// line in the real font — measured, because a guess from letter counts is
// either too timid or cuts a long name off.
await page.evaluate(() => {
  const names = [...document.querySelectorAll('.lock .nm')];
  let size = parseFloat(getComputedStyle(names[0]).fontSize);
  while (size > 30 && names.some((n) => n.scrollWidth > n.clientWidth)) {
    size -= 2; names.forEach((n) => { n.style.fontSize = `${size}px`; });
  }
});
await page.screenshot({ path: `${site}/card.png`, type: 'png' });
await browser.close();

// ---- the tags, written into the index.html that gets published ----
const title = next ? `${me} v ${opp} · ${longDate(next.scheduled)} ${next.time}` : `${me} · ${meta.season}`;
const desc = [standing && `${standing} in the ${meta.league}`, lastLine && `last: ${lastLine}`].filter(Boolean).join(' — ');
const img = base ? new URL('card.png', base).href : 'card.png';
const stamp = (process.env.GITHUB_SHA || String(Date.now())).slice(0, 8);   // new image URL per deploy
const tags = `
<meta name="description" content="${esc(desc)}">
<meta property="og:type" content="website">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(desc)}">
<meta property="og:image" content="${esc(img)}?v=${stamp}">
<meta property="og:image:width" content="1200"><meta property="og:image:height" content="630">
${base ? `<meta property="og:url" content="${esc(base)}">` : ''}
<meta name="twitter:card" content="summary_large_image">`;
const indexPath = `${site}/index.html`;
writeFileSync(indexPath, readFileSync(indexPath, 'utf8').replace('</title>', `</title>${tags}`));
console.log(`card.png + preview tags: "${title}" — ${desc}`);
