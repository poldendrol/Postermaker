// Sync check with a fake Firebase: events uploaded late still reach everyone, and events wait in an outbox until Firebase answers.
const { chromium } = require('playwright');
(async () => { const b = await chromium.launch(); const ctx = await b.newContext({ viewport: { width: 390, height: 844 } }); const p = await ctx.newPage();
  const errs = []; p.on('pageerror', e => errs.push(e.message + ' @ ' + String(e.stack || '').split('\n').slice(1, 4).join(' | ')));
  const store = new Map(); let hang = false;
  await p.exposeFunction('__fsWrite', ops => { if (hang) return new Promise(() => {}); for (const [k, v] of ops) store.set(k, v); return true; });
  await p.exposeFunction('__fsQuery', q => [...store.entries()].filter(([k]) => k.startsWith(q.col + '/')).map(([, v]) => v).filter(v => { const x = v[q.w.f]; return x != null && (q.w.op === '>' ? x > q.w.v : true); }));
  await p.addInitScript(() => {
    const F = { collection: (db, ...a) => a.join('/'), doc: (db, ...a) => a.join('/'), where: (f, op, v) => ({ f, op, v }), query: (col, w) => ({ col, w }),
      writeBatch: () => { const ops = []; return { set: (r, d) => ops.push([r, JSON.parse(JSON.stringify(d))]), commit: () => window.__fsWrite(ops) }; },
      setDoc: (r, d) => window.__fsWrite([[r, JSON.parse(JSON.stringify(d))]]),
      getDocs: async q => ({ docs: (await window.__fsQuery(q)).map(x => ({ data: () => x })) }),
      onSnapshot: (q, cb) => { const seen = new Set(); const t = setInterval(async () => { const got = (await window.__fsQuery(q)).filter(x => !seen.has(x.i + x.rt)); got.forEach(x => seen.add(x.i + x.rt)); if (got.length) cb({ docChanges: () => got.map(x => ({ doc: { data: () => x } })) }); }, 700); return () => clearInterval(t); } };
    const fake = async () => ({ F, db: {} });
    Object.defineProperty(window, 'MarqueeFB', { get: () => fake, set: () => {} });
  });
  await p.route(/gstatic\.com|googleapis\.com|firebaseio\.com/, r => r.abort()); // never touch the real Firebase from tests
  await p.route('https://ntfy.sh/**', r => r.fulfill({ body: '', headers: { 'access-control-allow-origin': '*' } }));
  await p.route(/themoviedb|tmdb/, r => r.fulfill({ body: '{"results":[]}', headers: { 'content-type': 'application/json', 'access-control-allow-origin': '*' } }));
  await p.goto(process.argv[2]); await p.evaluate(() => localStorage.setItem('marqueeTour3', 'true')); await p.fill('#cbName', 'Bram'); await p.fill('#cbClub', 'Test Club'); await p.click('#cbCreate'); await p.waitForTimeout(1500);
  const club = await p.evaluate(() => Object.keys(localStorage).find(k => k.startsWith('marqueeClubEv_')).slice('marqueeClubEv_'.length));
  console.log('uploaded on create', store.size, 'rt set', [...store.values()].every(v => v.rt > 0));
  await p.reload(); await p.waitForTimeout(1500);
  // A friend's event made offline 3 days ago, uploaded just now (old t, fresh rt)
  const old = Date.now() - 3 * 864e5, m = { t: 'movie', i: 603, n: 'The Matrix', y: '1999', p: '' };
  store.set(`clubs/${club}/ev/late1`, { i: 'late1', k: 'join', a: 'fr1', n: 'Rikkert', t: old - 10, r: 0, rt: Date.now() });
  store.set(`clubs/${club}/ev/late2`, { i: 'late2', k: 'saw', a: 'fr1', n: 'Rikkert', t: old, r: 0, sk: 't:thematrix#movie:603', v: 1, s: 4, d: new Date(old).toISOString().slice(0, 10), m, rt: Date.now() });
  await p.waitForTimeout(2000); // live listener
  const live = await p.evaluate(c => !!JSON.parse(localStorage.getItem('marqueeClubEv_' + c)).late2, club);
  await p.reload(); await p.waitForTimeout(1500);
  const pulled = await p.evaluate(c => { const e = JSON.parse(localStorage.getItem('marqueeClubEv_' + c)).late2; return !!e && !('rt' in e); }, club);
  console.log('late event via live', live, 'via pull (rt stripped)', pulled);
  // Outbox: Firebase never answers, then comes back
  hang = true;
  const n0 = await p.evaluate(c => Object.keys(JSON.parse(localStorage.getItem('marqueeClubEv_' + c))).length, club);
  await p.evaluate(() => document.querySelector('#mwCard .mw-i .body > b')?.click()); await p.waitForTimeout(700); await p.fill('#tsSay', 'Outbox test'); await p.click('#tsSend'); await p.waitForTimeout(800);
  const n1 = await p.evaluate(c => Object.keys(JSON.parse(localStorage.getItem('marqueeClubEv_' + c))).length, club);
  console.log('events', n0, '->', n1);
  const out1 = await p.evaluate(c => JSON.parse(localStorage.getItem('marqueeOut_' + c) || '[]'), club);
  console.log('outbox while Firebase hangs', out1.length);
  hang = false; await p.reload(); await p.waitForTimeout(2500);
  const out2 = await p.evaluate(c => JSON.parse(localStorage.getItem('marqueeOut_' + c) || '[]'), club);
  console.log('outbox after reconnect', out2.length, 'in store', out1.every(i => store.has(`clubs/${club}/ev/${i}`)));
  await b.close();
  const ok = live && pulled && out1.length > 0 && out2.length === 0 && !errs.length;
  console.log(`sync: ${ok ? 'ok' : 'FAIL'}`, errs); process.exit(ok ? 0 : 1); })().catch(e => { console.log('sync: FAIL', e.message); process.exit(1); });
