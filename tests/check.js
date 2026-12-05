// Automatic check of the club screens (run by .github/workflows/check.yml on every push).
// Usage: node tests/check.js <url> <width> <light|dark>. Exits 1 when something is broken. All network calls are mocked.
const { chromium } = require('playwright');
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mN8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg==', 'base64');
const W0 = +(process.argv[3] || 390), dark = process.argv[4] === 'dark', friend = process.env.ROLE === 'friend', out = `tests-out/${W0}-${dark ? 'dark' : 'light'}${friend ? '-friend' : ''}`;
async function run() { const b = await chromium.launch(); const ctx = await b.newContext({ viewport: { width: W0, height: 900 }, deviceScaleFactor: 1, colorScheme: dark ? 'dark' : 'light' }); const p = await ctx.newPage(); const errs = []; p.on('pageerror', e => /firebasejs|gstatic/.test(e.message) || errs.push(e.message + ' @ ' + String(e.stack || '').split('\n').slice(1, 4).join(' | ')));
  await p.route(/gstatic\.com|googleapis\.com|firebaseio\.com/, r => r.abort()); // never touch the real Firebase from tests
  await p.route('https://ntfy.sh/**', r => r.fulfill({ body: '', headers: { 'access-control-allow-origin': '*' } }));
  await p.route('https://image.tmdb.org/**', r => { r.fulfill({ body: PNG, contentType: 'image/png', headers: { 'access-control-allow-origin': '*' } }); });
  await p.route(/themoviedb\.org/, r => { const u = new URL(r.request().url()); const id = +(u.pathname.match(/\/(\d+)/) || [])[1] || 0; const G = [['Drama'], ['Comedy'], ['Horror']][id % 3];
    r.fulfill({ body: JSON.stringify({ id, genres: G.map(name => ({ name })), results: /\/(movie|tv)\/\d+\/watch\/providers/.test(u.pathname) ? { BE: { flatrate: [{ provider_id: 8, provider_name: 'Netflix', logo_path: '/nf.jpg' }, { provider_id: 119, provider_name: 'Amazon Prime Video', logo_path: '/ap.jpg' }, { provider_id: 1899, provider_name: 'HBO Max', logo_path: '/hb.jpg' }, { provider_id: 1796, provider_name: 'Netflix basic with Ads', logo_path: '/nf2.jpg' }, { provider_id: 999, provider_name: 'Some Other Service', logo_path: '/x.jpg' }] } } : /popular|trending|upcoming|discover|now_playing/.test(u.pathname) ? [1,2,3,4,5,6,7,8].map(i => ({ id: 100 + i, title: 'Film ' + i, name: 'Show ' + i, poster_path: `/p${i}.jpg`, vote_average: 7 + i / 10, release_date: '2026-12-1' + (i % 9), first_air_date: '2026-01-01', genre_ids: [18], popularity: 100 - i })) : [], overview: 'A tense and beautiful film about friends, fear and one very long night.', backdrop_path: `/b${id}.jpg`, poster_path: `/p${id}.jpg`, vote_average: 7.4, runtime: 118, credits: { cast: [{ name: 'Claes Bang' }, { name: 'Dolly Wells' }] } }), headers: { 'content-type': 'application/json', 'access-control-allow-origin': '*' } }); });
  await p.goto(process.argv[2]); await p.evaluate(() => localStorage.setItem('marqueeTour3', 'true')); await p.fill('#cbName', 'Bram'); await p.fill('#cbClub', 'People of the Couch'); await p.click('#cbCreate'); await p.waitForTimeout(600);
  if (friend) await p.evaluate(() => { window.__friend = 1; });
  await p.evaluate(() => { const k = Object.keys(localStorage).find(k => k.startsWith('marqueeClubEv_')); const map = JSON.parse(localStorage.getItem(k)); const me = Object.values(map)[0].a; let t = Date.now() - 3e6;
    const add = (a, n, x) => { const id = 'x' + Math.random().toString(36).slice(2, 10); map[id] = { i: id, a, n, t: t++, r: 0, ...x }; };
    const F = { fr1: 'Rikkert', fr2: 'Kristian', fr3: 'Wannes' }; for (const [a, n] of Object.entries(F)) add(a, n, { k: 'join' });
    const N = ['Coward', 'Clayface', 'Severance', 'Dune', 'Heat', 'Arrival', 'Alien', 'Solaris', 'Blade Runner', 'Dracula'];
    const m = i => ({ t: i === 3 ? 'tv' : 'movie', i, n: N[i - 1], y: i > 6 ? '1979' : '2026', p: `/p${i}.jpg` }), sk = i => 't:' + N[i - 1].toLowerCase().replace(/\W/g, '') + '#' + (i === 3 ? 'tv' : 'movie') + ':' + i;
    const today = new Date(), dd = n => new Date(today - n * 864e5).toISOString().slice(0, 10);
    const saw = (a, i, s, d, x) => add(a, F[a] || 'Bram', { k: 'saw', sk: sk(i), v: 1, s, d: dd(d), ...(x ? { x } : {}), m: m(i) });
    saw(me, 1, 4.1, 1, 'Great one'); saw('fr1', 1, 4, 3, 'Zwaar filmke wel'); saw('fr2', 1, 3.6, 2);
    saw('fr1', 2, 3.2, 2); saw('fr3', 2, 2.5, 4, 'Nope.'); saw(me, 4, 4.8, 5, 'Masterpiece on the big screen'); saw('fr2', 4, 4.5, 6);
    saw('fr3', 5, 4.2, 8); saw(me, 3, 4.5, 9); saw('fr1', 6, 3.9, 12); for (const i of [2,6,8,9]) add(me, 'Bram', { k: 'wl', m: m(i) }); add('fr1', 'Rikkert', { k: 'wl', m: m(6) }); add('fr2', 'Kristian', { k: 'wl', m: m(9) }); add('fr2', 'Kristian', { k: 'wl', m: m(7) }); saw(me, 10, 3.8, 70); saw('fr3', 10, 2.0, 71);
    add('fr1', 'Rikkert', { k: 'rx', sk: sk(1), e: '🔥' }); add('fr2', 'Kristian', { k: 'rx', sk: sk(1), e: '😂' });
    add('fr1', 'Rikkert', { k: 'sug', m: m(5), to: [me], d: dd(0), wk: 0 }); add('fr2', 'Kristian', { k: 'sug', m: m(7), to: ['*'], d: dd(1), wk: 0 });
    add(me, 'Bram', { k: 'list', lid: 'l1', pv: 'v1', name: 'Best sci-fi', pt: 0, np: 1, items: [4, 6, 7, 8, 9].map(m) });
    add('fr1', 'Rikkert', { k: 'saw', sk: sk(7), v: 1, old: 1, m: m(7) }); add('fr2', 'Kristian', { k: 'saw', sk: sk(8), v: 1, old: 1, m: m(8) });
    add('fr1', 'Rikkert', { k: 'say', sk: sk(1), x: '@Bram agreed, but too long' }); add('fr3', 'Wannes', { k: 'say', sk: sk(1), x: 'Who is up for the sequel?' }); add('fr2', 'Kristian', { k: 'say', sk: sk(1), x: 'Count me in' });
    if (window.__friend) { for (const e of Object.values(map)) if (e.k === 'meta') { e.a = 'fr1'; e.n = 'Rikkert'; e.t = 1; } for (const [id, e] of Object.entries(map)) if (e.k === 'list' && e.a === me) e.a = 'fr1'; }
    localStorage.setItem(k, JSON.stringify(map)); if (!window.__friend) localStorage.setItem('marqueeLists', JSON.stringify({ l1: { id: 'l1', name: 'Best sci-fi', items: [4, 6, 7, 8, 9].map(m), at: Date.now() } }));
  });
  await p.reload(); await p.waitForTimeout(1800);
  const shot = async n => { await p.waitForTimeout(500); await p.screenshot({ path: `${out}-${n}.png` }).catch(() => {}); };
  const errs2 = []; p.on('pageerror', e => { if (!/firebasejs|gstatic/.test(e.message)) errs2.push(e.message); }); p.on('console', m => { if (m.type() === 'error' && !/favicon|ERR_|Failed to load|EventSource|firebasejs/.test(m.text())) errs2.push(m.text()); });
  const phone = W0 < 900, bad = [];
  const tab = async t => { if (phone) { await p.evaluate(t => document.querySelector(`.club-tabs [data-ct="${t}"]`)?.click(), t); await p.waitForTimeout(400); } };
  const cnt = sel => p.locator(sel).count();
  const ok = async (name, cond) => { if (!cond) bad.push(name); };
  const over = async n => { const o = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth); if (o > 1) bad.push(`overflow ${o}px at ${n}`); };
  const sheet = async n => { await p.waitForTimeout(700); const c = await cnt('body > .sheet-bg'); await ok(`${n} sheet opens`, c > 0); await shot(n); await p.evaluate(() => document.querySelectorAll('.sheet-bg').forEach(x => x.remove())); await p.waitForTimeout(200); };
  // CLUB: wall
  await tab('mine'); await shot('c-wall'); await over('wall');
  await ok('wall tile', await cnt('[data-mwv=list]') === 1); await ok('watchlist tile in club', await cnt('[data-mwv=wl]') === 1); await ok('no ratings tile', await cnt('[data-mwv=rate]') === 0);
  await ok('history + checklists tiles in library', await cnt('[data-lsv=arch]') === 1 && await cnt('[data-lsv=ch]') === 1); await ok('explore has only popular + soon', await cnt('[data-rtv=ch]') === 0);
  await ok('wall rows', await cnt('#mwCard .mw-i') > 0);
  await ok('wall shows comments (v325)', await cnt('#mwCard .mw-i:has-text("Coward") .mw-say') === 2); await ok('wall comments link to the talk', await cnt('#mwCard .mw-i:has-text("Coward") [data-saymore]') === 1);
  await p.click('#mwCard [data-saymore] >> nth=0'); await p.waitForTimeout(700); await ok('comments link opens the title', await cnt('body > .sheet-bg #tsSay') === 1); await p.evaluate(() => document.querySelectorAll('.sheet-bg').forEach(x => x.remove())); await p.waitForTimeout(200); await p.waitForTimeout(800); await ok('wall shows where it streams', await cnt('#mwCard .mw-prov') > 0); await ok('wall shows every service', await cnt('#mwCard .mw-provs >> nth=0 >> .mw-prov') === 3); await p.locator('#mwCard .mw-i:has(.mw-prov) >> nth=1').screenshot({ path: `${out}-c-wall-prov.png` }).catch(() => {}); await ok('wall has no date column', await cnt('#mwCard .mw-d') === 0); await ok('green bar just says Seen, my score is my own ring', await p.evaluate(() => [...document.querySelectorAll('#mwCard .pb .cn-b.ok')].every(x => x.textContent.trim() === 'Seen')) && await cnt('#mwCard .fr-btn[data-mwrate] .fr-ring') > 0); await ok('wall has Seen it + Comment instead of emoji row', await cnt('#mwCard .mw-rx') === 0 && await cnt('#mwCard [data-sawold]') === 0 && await cnt('#mwCard [data-rxtalk]') === 0 && await cnt('#mwCard .mw-act[data-rxtip]') === 0); await ok('green bar only opens the title', await cnt('#mwCard .pb [data-mwrate]') === 0); await ok('no floating reaction tally', await cnt('#mwCard .mw-rxsum') === 0);
  await p.locator('#mwCard .mw-type').scrollIntoViewIfNeeded().catch(() => {}); await p.locator('#mwCard').screenshot({ path: `${out}-c-wall-type.png` }).catch(() => {}); await ok('wall filter tiles', await cnt('#mwCard .mw-type .pulp-head') >= 2);
  await p.click('[data-mwt=tips]'); await p.waitForTimeout(300); await ok('tips filter rows', await cnt('#mwCard .mw-list .mw-i') > 0); await ok('tips is a switch on top of All', await cnt('[data-mwt=all].on') === 1 && await cnt('[data-mwt=tips].on') === 1); await p.click('[data-mwt=tips]'); await p.waitForTimeout(300); await ok('tips switches off', await cnt('[data-mwt=all].on') === 1 && await cnt('[data-mwt=tips].on') === 0);
  await p.click('#mwCard .mw-list .mw-i .body > b >> nth=0'); await sheet('c-wall-title'); await p.click('#mwCard .fr-btn[data-mwrate] >> nth=0'); await p.waitForTimeout(600); await ok('tapping my ring opens rating', await cnt('body > .sheet-bg') > 0); await p.evaluate(() => document.querySelectorAll('.sheet-bg').forEach(x => x.remove()));
  // LIBRARY: checklists
  await tab('lists'); await p.click('[data-lsv=ch]'); await p.waitForTimeout(800); await shot('c-ch'); await over('checklists'); await ok('checklists render', (await p.evaluate(() => document.getElementById('listsView')?.innerText.length || 0)) > 20); await ok(friend ? 'friend cannot make lists' : 'owner can make lists', (await cnt('#lsNew')) === (friend ? 0 : 1));
  await p.click('[data-lsv=arch]'); await p.waitForTimeout(400); await ok('back to history', await cnt('#arCard') === 1); await ok('history shows comments (v325)', await cnt('#arCard .mw-say') >= 2);
  // CLUB: watchlist
  await tab('mine'); await p.click('[data-mwv=wl]'); await p.waitForTimeout(500); await shot('l-wl'); await over('watchlist');
  await ok('watchlist rows', await cnt('#wlCard .wl-ar') > 0); await ok('watchlist has no date column', await cnt('#wlCard .wl-ar .mw-d') === 0);
  await p.click('[data-wlfo]'); await p.waitForTimeout(300); await ok('filter opens', await cnt('[data-f4]') === 1);
  await p.click('[data-nb="1"]'); await p.waitForTimeout(300); await ok('filter count shows', /Filter · 1/.test(await p.locator('[data-wlfo]').innerText())); await p.click('[data-nb="0"]'); await p.waitForTimeout(300);
  await p.click('#wlCard .wl-ar >> nth=0'); await sheet('l-wl-title');
  // LIBRARY: combined watchlist
  await p.click('[data-wls=mine]'); await p.waitForTimeout(400); const nMine = await cnt('#wlCard .wl-ar');
  await p.click('[data-wls=club]'); await p.waitForTimeout(400); await shot('l-wl-club'); await over('combined watchlist');
  await ok('combined has more titles', await cnt('#wlCard .wl-ar') > nMine); await ok('combined shows who wants it', await cnt('#wlCard .wl-ar .fr-ring.want') > 0); if (await cnt('[data-wls=fr]')) { await p.click('[data-wls=fr]'); await p.waitForTimeout(400); await ok('watchlist friends picker', await cnt('#wlCard [data-libfr]') > 0 && await cnt('#wlCard .wl-ar') > 0); await shot('l-wl-fr'); await over('watchlist friends'); } else bad.push('no watchlist friends tile');
  await p.click('[data-wls=mine]'); await p.waitForTimeout(400); await ok('back to mine', await cnt('#wlCard .wl-ar') === nMine);
  // LIBRARY: archive
  await tab('lists'); await p.click('[data-lsv=arch]'); await p.waitForTimeout(500); if (await cnt('[data-arsc=fr]')) { await p.click('[data-arsc=fr]'); await p.waitForTimeout(400); await ok('seen before friends picker', await cnt('#arCard [data-libfr]') > 0); await shot('l-arch-fr'); await p.click('[data-arsc=mine]'); await p.waitForTimeout(300); } await ok('archive opens on shared Mine', await cnt('[data-arsc=mine].on') === 1); await p.click('[data-arsc=all]'); await p.waitForTimeout(400); await shot('l-arch'); await over('archive');
  await ok('archive rows', await cnt('#arCard .ar-i') > 0); await ok('watchlist not in library', await cnt('.fr-card[data-tab=lists] #wlCard') === 0);
  await ok('seen one-line toolbar', await cnt('#arCard select.lib-sort') === 1); await p.selectOption('#arCard select.lib-sort', 'div'); await p.waitForTimeout(300); await ok('seen most divided sort', await cnt('[data-arso=div].on') === 1 && await cnt('#arCard .ar-i') > 0); await ok('seen shows reviews', await cnt('#arCard .rt-x') > 0); await p.selectOption('#arCard select.lib-sort', 'new'); await p.waitForTimeout(300); await p.click('#arCard [data-arfo]'); await p.waitForTimeout(300); await ok('no friend faces in filter', await cnt('#arCard .lib-fold [data-arwho]') === 0); await ok('tips I sent chip', await cnt('#arCard [data-arsent]') === 1); await ok('seen filter has genres', await cnt('#arCard .lib-fold h5') >= 2); await shot('l-arch-filt'); if (await cnt('#arCard .lib-gens [data-argen]')) { await p.click('#arCard .lib-gens [data-argen] >> nth=0'); await p.waitForTimeout(300); await ok('genre chip shows', await cnt('#arCard .lib-chip[data-argen]') === 1); await p.click('#arCard .lib-chip[data-argen]'); await p.waitForTimeout(300); } await p.click('#arCard [data-arfo]'); await p.waitForTimeout(300);
  const n0 = await cnt('#arCard .ar-i'); await p.click('[data-arfo]'); await p.waitForTimeout(300); await p.click('[data-armin="4"]').catch(() => bad.push('archive score chip')); await p.waitForTimeout(300); await ok('archive 4+ filter narrows', await cnt('#arCard .ar-i') <= n0);
  await p.click('[data-armin="0"]').catch(() => {}); await p.waitForTimeout(300); await p.click('#arCard .lib-fold [data-arsent]'); await p.waitForTimeout(300); await ok('tips I sent filter chip', await cnt('#arCard .lib-chip[data-arsent]') === 1); await shot('l-arch-sent'); await p.click('#arCard .lib-chip[data-arsent]'); await p.waitForTimeout(300); await p.click('#arCard .ar-i >> nth=0'); await sheet('l-arch-title');
  await p.click('[data-arsc=mine]'); await p.waitForTimeout(300); await ok('archive mine', await cnt('#arCard .ar-i') > 0 && await cnt('[data-arsc=mine].on') === 1); await p.click('[data-arsc=all]'); await p.waitForTimeout(300);
  await tab('mine'); await p.click('[data-mwv=wl]'); await p.waitForTimeout(300); await ok('watchlist scope separate from history', await cnt('[data-wls=mine].on') === 1); await p.click('[data-wls=club]'); await p.waitForTimeout(300);
  await p.click('[data-mwv=list]'); await p.waitForTimeout(300); await ok('wall back', await cnt('#mwCard .mw-i') > 0);
  // EXPLORE
  await tab('weekly'); await shot('e-pop'); await over('popular'); await ok('popular rows', await cnt('.pop-row') > 0);
  await p.click('.pop-row >> nth=0'); await sheet('e-pop-title');
  await p.click('[data-rtv=soon]'); await p.waitForTimeout(600); await shot('e-soon'); await over('soon'); await p.click('[data-rtv=pop]'); await p.waitForTimeout(300);
  // Wall: older logs link goes to Seen
  await tab('mine'); if (await cnt('[data-toarch]')) { await p.click('[data-toarch]'); await p.waitForTimeout(500); await ok('older logs open History', await cnt('#arCard') === 1 && await cnt('[data-lsv=arch].on') === 1); } else bad.push('no older-logs link');
  // What's new feed
  if (phone) { await ok('phone header has one menu', await cnt('#cbMenu:visible') === 1 && await cnt('#cbAct:visible') === 0); await p.click('#cbMenu'); await p.waitForTimeout(300); await shot('menu'); await ok('menu has 3 items', await cnt('.cb-menu-sheet [data-mn]') === 3); await p.click('[data-mn=act]'); } else await p.click('#cbAct').catch(() => bad.push('bell')); await sheet('feed');
  // Other views
  for (const v of ['cine', 'leaders']) { await p.evaluate(v => document.querySelector(`#nav [data-view="${v}"]`)?.click(), v); await p.waitForTimeout(900); await shot('v-' + v); await over(v); }
  await ok('leaders has no outings', !(await p.$eval('#leadView', e => /outing/i.test(e.textContent)).catch(() => true)));
  await ok('leaders period switch', await cnt('#leadView [data-ldper]') >= 2);
  await p.click('#leadView [data-ldp=wrap]').catch(() => bad.push('recap tab')); await p.waitForTimeout(300); await shot('v-recap'); await ok('recap shows', await cnt('#leadView .ld-recaps') === 1); await p.click('#leadView [data-ldp=board]').catch(() => {});
  await p.evaluate(() => document.querySelector('#nav [data-view="club"]')?.click()); await p.waitForTimeout(500);
  await p.click(phone ? '#cbFab' : '#cbFind').catch(() => bad.push('add button')); await p.waitForTimeout(400); await ok('add sheet: type tiles + big buttons', await cnt('.find-sheet [data-ftype]') === 3 && await cnt('.find-sheet .find-x') === 1); await sheet('add');
  if (phone) { await p.click('#cbMenu'); await p.waitForTimeout(300); await p.click('[data-mn=set]'); } else await p.evaluate(() => document.querySelector('#nav [data-view="settings"], .nav-pc[data-view="settings"]')?.click()); await p.waitForTimeout(700); await shot('v-settings'); await over('settings'); await ok('settings opens', await p.evaluate(() => document.body.dataset.view) === 'settings'); await ok(friend ? 'friend cannot start a club' : 'owner can start a club', (await cnt('#cbNew')) === (friend ? 0 : 1));
  await p.evaluate(() => document.querySelector('#nav [data-view="club"]')?.click()); await p.waitForTimeout(500);
  // Tour: every step points at something that exists
  await p.evaluate(() => { localStorage.removeItem('marqueeTour3'); }); await p.reload(); await p.waitForTimeout(2500);
  for (let i = 0; i < 12 && await cnt('.tour-tip'); i++) { await p.waitForTimeout(400); await ok(`tour step ${i + 1} highlights something`, await cnt('.tour-on') > 0); await shot('tour-' + (i + 1)); await p.click('[data-tnext]').catch(() => {}); await p.waitForTimeout(500); }
  await b.close(); return { bad, errs: [...errs, ...errs2] }; }
run().then(({ bad, errs }) => { console.log(`${W0}px ${dark ? 'dark' : 'light'}: ${bad.length + errs.length ? 'FAIL' : 'ok'}`); bad.forEach(x => console.log('  broken:', x)); errs.forEach(x => console.log('  error:', x)); process.exit(bad.length + errs.length ? 1 : 0); })
  .catch(e => { console.log(`${W0}px ${dark ? 'dark' : 'light'}: FAIL\n  crashed:`, e.message); process.exit(1); });
