// Archive check (also: the owner's imported scores are removed once, seen kept; Newest order keeps original watch dates; imports without a diary date sink): Seen (v284) holds everything marked seen incl. imports and seen-before; Ratings include imported scores.
const { chromium } = require('playwright');
(async () => { const b = await chromium.launch(); const p = await (await b.newContext({ viewport: { width: 390, height: 844 } })).newPage(); const errs = []; p.on('pageerror', e => errs.push(e.message + ' @ ' + String(e.stack || '').split('\n').slice(1, 4).join(' | ')));
  await p.route(/gstatic\.com|googleapis\.com|firebaseio\.com/, r => r.abort()); // never touch the real Firebase from tests
  await p.route('https://ntfy.sh/**', r => r.fulfill({ body: '' })); await p.route(/themoviedb|gstatic/, r => r.fulfill({ body: '{"results":[]}', contentType: 'application/json' }));
  await p.goto(process.argv[2]); await p.evaluate(() => { localStorage.setItem('marqueeTour3', 'true'); localStorage.setItem('marqueeDebug', '1'); }); await p.fill('#cbName', 'Bram'); await p.fill('#cbClub', 'A'); await p.click('#cbCreate'); await p.waitForTimeout(800);
  await p.evaluate(() => { const k = Object.keys(localStorage).find(k => k.startsWith('marqueeClubEv_')); const map = JSON.parse(localStorage.getItem(k)); const me = Object.values(map)[0].a; let t = Date.now() - 50 * 864e5;
    const add = (a, n, x) => { const id = 'x' + Math.random().toString(36).slice(2, 10); map[id] = { i: id, a, n, t: t += 60000, r: 0, ...x }; };
    add('f1', 'Rikkert', { k: 'join' }); add('f2', 'Niels', { k: 'join' }); add('f2b', 'Niels', { k: 'join' }); // Niels rejoined from a new device
    const M = (i, n, tv) => ({ t: tv ? 'tv' : 'movie', i, n, y: '2024', p: '' }), SK = m => 't:' + m.n.toLowerCase().replace(/\W/g, '') + '#' + m.t + ':' + m.i;
    const dd = n => new Date(Date.now() - n * 864e5).toISOString().slice(0, 10);
    const sawE = (a, n, m, x) => add(a, n, { k: 'saw', sk: SK(m), v: 1, m, ...x });
    const dune = M(1, 'Dune'), sup = M(2, 'Supernatural', true), heat = M(3, 'Heat'), alien = M(4, 'Alien'), sev = M(5, 'Severance', true), re = M(6, 'Resident Evil'), re2 = M(66, 'Resident Evil'), pw = M(7, 'Power', true);
    sawE(me, 'Bram', dune, { s: 4.5, d: dd(3) }); sawE('f1', 'Rikkert', dune, { s: 3, d: dd(2) });
    sawE('f2', 'Niels', sup, { ss: { 1: dd(5), 2: dd(4) }, sr: { 1: 4, 2: 4.5 } }); // seasons rated only
    sawE('f2b', 'Niels', heat, { s: 4, d: dd(6) }); sawE('f2b', 'Niels', heat, { s: 4.5, d: dd(6) }); // second device, re-rated later
    sawE(me, 'Bram', alien, { s: 3.5, d: dd(10) }); sawE(me, 'Bram', alien, { s: 4, d: dd(1), rw: 1 }); // rewatch
    sawE('f1', 'Rikkert', sev, { old: 1, s: 4 }); sawE('f2', 'Niels', M(9, 'Unrated Old'), { old: 1 }); sawE('f2', 'Niels', M(10, 'Unrated Import'), { imp: 1 }); sawE(me, 'Bram', M(11, 'Logged No Score'), { d: dd(4) });
    sawE(me, 'Bram', re, { s: 2, d: dd(7) }); sawE('f1', 'Rikkert', re2, { s: 3, d: dd(7) }); // same name, other id
    add('f1', 'Rikkert', { k: 'saw', sk: 't:power', v: 1, s: 2.5, d: dd(8) }); // old-style key without id
    sawE('f2', 'Niels', pw, { s: 3, d: dd(8) });
    sawE(me, 'Bram', M(12, 'The Pitt', true), { ss: { 1: dd(1) }, sr: { 1: 4.7 } }); // v353: season-only score shows to 0.1, not rounded to a half star
    sawE(me, 'Bram', M(8, 'Coward'), { s: 4, d: dd(2), imp: 1 }); // import add(me, 'Bram', { k: 'saw', sk: SK(M(8, 'Coward')), v: 1, imp: 1, m: M(8, 'Coward'), t: Date.UTC(2026, 11, 1, 14, 18) }); // v276's score-less re-send
    localStorage.setItem(k, JSON.stringify(map)); });
  await p.reload(); await p.waitForTimeout(3500);
  const res = await p.evaluate(() => { const D = window.MarqueeDebug, c = Object.keys(localStorage).find(k => k.startsWith('marqueeClubEv_')).slice(14), s = D.derive(c), A = D.archiveItems(s), probs = [];
    for (const id of s.members.keys()) for (const w of D.myWatched(s, id)) { const it = D.archiveView(s).find(a => a.ppl.has(id) && (D.key(a.m) === D.key(w.m) || a.sk === w.sk));
      if (!it) probs.push(`missing ${w.m.n} for ${s.members.get(id).name}`); else if (w.s && !it.ppl.get(id).s) probs.push(`no score in archive: ${w.m.n} (${s.members.get(id).name} ★${w.s} on wall)`); else if (w.s && Math.abs(it.ppl.get(id).s - w.s) > .05 && w.rw === undefined && !w.ss) probs.push(`score differs ${w.m.n}: wall ${w.s} archive ${it.ppl.get(id).s}`); }
    const V = D.archiveView(s).filter(a => a.last > 0 || a.m.n === 'Coward').sort((a, b) => b.last - a.last); const cx = Object.entries(s.saw).find(([k]) => k.includes('coward'))?.[1].get([...s.members.keys()].find(id => s.members.get(id).name === 'Bram')); return { pitt: D.myWatched(s, [...s.members.keys()].find(id => s.members.get(id).name === 'Bram')).find(w => w.m.n === 'The Pitt')?.s, cow: cx && { v: cx.v, s: cx.s }, rh: D.ratingHist(s).map(r => r.m.n + ':' + r.s + '|' + r.a), rg: D.ratingGroups(s, 'all').map(g => D.key(g.m)), rgN: D.ratingGroups(s, 'all').map(g => g.m.n + '[' + g.ppl.length + ']'), order: V.map(a => a.m.n), heat: D.archiveView(s).find(a => a.m.n === 'Heat').last, heatWant: Date.parse(new Date(Date.now() - 6 * 864e5).toISOString().slice(0, 10)), probs, arch: D.archiveView(s).map(a => `${a.m.n}[${[...a.ppl.entries()].map(([i, x]) => s.members.get(i)?.name + ':' + x.s).join(',')}]`), members: [...s.members.values()].map(m => m.name) }; });
  await b.close(); const names = res.arch.map(x => x.split('[')[0]);
  if (!names.includes('Unrated Old') || !names.includes('Unrated Import')) res.probs.push('v284: Seen must include unrated imports and seen-before');
  if (!names.includes('Logged No Score')) res.probs.push('logged but unrated title missing');
  if (!res.cow || !res.cow.v || res.cow.s !== 4) res.probs.push('imported score not restored: ' + JSON.stringify(res.cow));
  if (res.order.indexOf('Coward') !== res.order.length - 1) res.probs.push('undated import is not at the bottom of Newest: ' + res.order.join(', '));
  if (res.rh.filter(x => x.startsWith('Heat:')).length !== 1 || !res.rh.some(x => x.startsWith('Heat:4.5|'))) res.probs.push('ratings history should show Heat once with the new 4.5: ' + res.rh.join(', '));
  if (new Set(res.rg).size !== res.rg.length) res.probs.push('ratings groups repeat a title: ' + res.rg.join(', '));
  if (new Set(res.rh.map(x => x.replace(/:[\d.]+\|/, '|'))).size !== res.rh.length) res.probs.push('ratings history has double entries: ' + res.rh.join(', '));
  if (!res.rh.some(x => x.startsWith('Coward:4|'))) res.probs.push('v284: imported score must show in Ratings: ' + res.rh.join(', '));
  if (res.pitt !== 4.7) res.probs.push('v353: season-only score on the Wall should be 4.7, got ' + res.pitt);
  if (res.heat !== res.heatWant) res.probs.push('re-rating moved Heat to a new date');
  const ok = !res.probs.length && !errs.length; console.log(`archive: ${ok ? 'ok' : 'FAIL'}`); [...res.probs, ...errs].forEach(x => console.log('  ' + x)); process.exit(ok ? 0 : 1); })().catch(e => { console.log('archive: FAIL', e.message); process.exit(1); });
