// Movie club: a group watches one movie a week, votes on the next one and talks about it.
// No accounts and no server of our own. Every action is a small "event" that is saved on this
// device and sent to the club's private ntfy.sh topic, so everyone's copy fills in. ntfy keeps
// messages for about 12 hours, so whoever opens the club re-sends recent events the topic is
// missing. That way the club's state survives as long as any member still has it.
const M = window.Marquee;
const $ = id => document.getElementById(id);
const view = $("clubView"), cineEl = $("cineView"), hist = $("histView"), lead = $("leadView"), mwView = $("mwView");
const APP_URL = location.origin + location.pathname;
const NTFY = window.MARQUEE_NTFY || "https://ntfy.sh";
const TAG = "mqc1:";

const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const el = html => { const t = document.createElement("template"); t.innerHTML = html.trim(); return t.content.firstElementChild; };
const LS = {
  get: (k, d) => { try { const v = JSON.parse(localStorage.getItem(k)); return v ?? d; } catch { return d; } },
  set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} }
};
const rand = n => Array.from(crypto.getRandomValues(new Uint8Array(n)), b => "abcdefghijkmnpqrstuvwxyz23456789"[b % 32]).join("");
const b64 = o => btoa(unescape(encodeURIComponent(JSON.stringify(o)))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const unb64 = s => JSON.parse(decodeURIComponent(escape(atob(s.replace(/-/g, "+").replace(/_/g, "/")))));
const now = () => Date.now();
const when = ms => { const m = (now() - ms) / 6e4; return m < 1 ? "just now" : m < 60 ? Math.round(m) + "m ago" : m < 1440 ? Math.round(m / 60) + "h ago" : Math.round(m / 1440) + "d ago"; };
// v327: covers of games, books and comics are full https URLs; films and series keep TMDB paths.
const imgUrl = (p, size = "w154") => /^https:\/\//.test(p || "") ? p : M.IMG + size + p;
// v344: books and comics get a real cover, and a blank box beats a wrong one. A match must have the same title (or "title + volume") AND a matching author when we know one.
// Comic series: the first album's cover by the series' creators; otherwise English Wikipedia's page image. Titles without a cover: Google Books volume / Open Library work by id, then by ISBN, then by title + author. Cached on this device ("-" = show no picture).
const coverCache = LS.get("marqueeCovers2", {}), coverBusy = new Set(); let coverT = 0;
const needCover = m => !!m && (m.t === "book" || m.t === "comic") && !String(m.i).startsWith("mn_") && (!m.p || (String(m.i).startsWith("wd_") && /wikimedia|wikipedia/.test(m.p)));
let clubCov = {};
const coverOf = m => { if (!m) return ""; const k = key(m); if (clubCov[k]) return clubCov[k]; if (k in coverCache) return coverCache[k] === "-" ? "" : coverCache[k] || m.p; if (needCover(m) && !coverBusy.has(k)) { coverBusy.add(k); setTimeout(() => findCover(m).then(u => { coverCache[k] = u || (String(m.i).startsWith("wd_") ? "-" : ""); LS.set("marqueeCovers2", coverCache); clearTimeout(coverT); coverT = setTimeout(() => { try { render(); } catch {} }, 300); }).catch(() => {}), 0); } return String(m.i).startsWith("wd_") && needCover(m) ? "" : m.p; };
const normT = t => String(t || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/&/g, " and ").replace(/[^a-z0-9]+/g, " ").trim();
const sameT = (a, q) => { a = normT(a); q = normT(q); if (!a || !q) return false; if (a === q) return true; const r = a.startsWith(q + " ") ? a.slice(q.length + 1) : ""; return !!r && /^(\d|t\b|tome|vol|volume|deel|book|part|n\b|no\b|#)/.test(r); };
const authOk = (have, want) => { const w = (want || []).flatMap(x => normT(x).split(" ")).filter(x => x.length > 2 && x !== "series"); if (!w.length) return true; return (have || []).some(x => normT(x).split(" ").some(t => w.includes(t))); };
const imgOk = u => new Promise(r => { if (!u) return r(false); const im = new Image(), t = setTimeout(() => r(false), 8000); im.onload = () => { clearTimeout(t); r(im.naturalWidth > 20); }; im.onerror = () => { clearTimeout(t); r(false); }; im.src = u; });
const isbnCover = async ids => { for (const x of (ids || []).filter(i => /ISBN/.test(i.type)).map(i => i.identifier)) { const u = `https://covers.openlibrary.org/b/isbn/${x}-M.jpg?default=false`; if (await imgOk(u)) return u; } return ""; };
async function olCover(title, authors, comic) { const a = (authors || []).find(x => x && x !== "Series");
  const d = ((await jget(`https://openlibrary.org/search.json?title=${encodeURIComponent(title)}${a ? `&author=${encodeURIComponent(a)}` : ""}&limit=10&fields=title,cover_i,subject,author_name`)).docs || [])
    .filter(x => x.cover_i && sameT(x.title, title) && (a ? authOk(x.author_name, authors) : !comic || comicish(x.subject)));
  return d[0] ? `https://covers.openlibrary.org/b/id/${d[0].cover_i}-M.jpg` : ""; }
async function gbCover(title, authors, comic) { const a = (authors || []).find(x => x && x !== "Series");
  const v = ((await jget(`https://www.googleapis.com/books/v1/volumes?q=${encodeURIComponent(`intitle:"${title}"${a ? ` inauthor:"${a}"` : comic ? " subject:comics" : ""}`)}&maxResults=10&printType=books`)).items || []).map(x => x.volumeInfo || {})
    .filter(v => sameT(v.title, title) && (a ? authOk(v.authors, authors) : !comic || comicish(v.categories)));
  for (const x of v) { if (x.imageLinks?.thumbnail) return https(x.imageLinks.thumbnail); const u = await isbnCover(x.industryIdentifiers); if (u) return u; } return ""; }
async function wikiCover(title, lang = "en") { const j = await jget(`https://${lang}.wikipedia.org/w/api.php?action=query&prop=pageimages&piprop=thumbnail&pithumbsize=400&redirects=1&format=json&origin=*&titles=${encodeURIComponent(title)}`);
  const pg = Object.values(j.query?.pages || {})[0]; return pg?.thumbnail?.source && !/\.svg/i.test(pg.thumbnail.source) ? https(pg.thumbnail.source) : ""; }
const tryAll = async fs => { for (const f of fs) { try { const u = await f(); if (u) return u; } catch {} } return ""; };
async function findCover(m) { const comic = m.t === "comic", id = String(m.i);
  if (id.startsWith("wd_")) { const al = await albumList(m).catch(() => ({ titles: [], by: [], en: "" })), first = al.titles.find(Boolean) || "";
    return tryAll([...(first ? [() => olCover(first, al.by, true), () => gbCover(first, al.by, true)] : []), ...(al.en ? [() => wikiCover(al.en)] : []), ...(al.by.length ? [() => olCover(m.n, al.by, true), () => gbCover(m.n, al.by, true)] : [])]); }
  return tryAll([
    ...(id.startsWith("gb_") ? [async () => { const v = (await jget(`https://www.googleapis.com/books/v1/volumes/${encodeURIComponent(id.slice(3))}`)).volumeInfo || {}; const il = v.imageLinks || {}; return https(il.thumbnail || il.small || il.smallThumbnail || "") || isbnCover(v.industryIdentifiers); }] : []),
    ...(/^OL\d+W$/.test(id) ? [async () => { const c = ((await jget(`https://openlibrary.org/works/${id}.json`)).covers || []).find(x => x > 0); return c ? `https://covers.openlibrary.org/b/id/${c}-M.jpg` : ""; }] : []),
    () => olCover(m.n, [m.a], comic), () => gbCover(m.n, [m.a], comic), ...(comic ? [() => wikiCover(m.n)] : [])]); }
const poster = (p, size = "w154") => p ? `<img src="${esc(imgUrl(p, size))}" alt="" loading="lazy" decoding="async">` : `<i class="ph"></i>`;
const avatar = (name, on, col) => `<span class="avatar${on ? " on" : ""}${col ? " tint" : ""}" title="${esc(name)}"${col ? ` style="--c:${col}"` : ""}>${esc((name || "?")[0].toUpperCase())}</span>`;
const key = m => m ? m.t + ":" + m.i : "";
// A friendlier empty state: a big emoji, a pulp one-liner and what to do next.
const empty = (e, t, sub = "") => `<div class="empty-st"><span>${e}</span><b>${t}</b>${sub ? `<small>${sub}</small>` : ""}</div>`;
// "film" { from: key, v: 1|0 } marks a title the movie database only lists as a series as a film (for everyone).
let asFilm = new Set();
const isTv = m => !!m && m.t === "tv" && !asFilm.has(key(m));
// v327: five kinds of titles. Films and series come from TMDB, games from RAWG, books and comics from Open Library (Google Books as backup).
const KW = { v: "Watched", now: "I just watched this", old: "I've seen this before", again: "I watched it again", jn: "Just watched", sb: "Seen it before", on: "Watched on", vb: "watch" };
const KR = { v: "Read", now: "I just read this", old: "I've read this before", again: "I read it again", jn: "Just read", sb: "Read it before", on: "Read on", vb: "read" };
const TK = { movie: { l: "Film", pl: "Films", ic: "🎬", by: "Directed by", ...KW }, tv: { l: "Series", pl: "Series", ic: "📺", by: "Created by", ...KW },
  game: { l: "Game", pl: "Games", ic: "🎮", by: "Made by", v: "Played", now: "I just played this", old: "I've played this before", again: "I played it again", jn: "Just played", sb: "Played it before", on: "Played on", vb: "play" },
  book: { l: "Book", pl: "Books", ic: "📖", by: "Written by", ...KR }, comic: { l: "Comic", pl: "Comics", ic: "💥", by: "By", ...KR },
  board: { l: "Board game", pl: "Board games", ic: "🎲", by: "Designed by", v: "Played", now: "I just played this", old: "I've played this before", again: "I played it again", jn: "Just played", sb: "Played it before", on: "Played on", vb: "play" } }; // v330
const KIND_ORDER = ["movie", "tv", "game", "book", "comic", "board"], POP_KINDS = ["movie", "tv", "game", "book", "comic"]; // v330: board games have no free Popular list
const isTm = m => !!m && (m.t === "movie" || m.t === "tv"); // only these have TMDB info, streaming, seasons, posts
const kindOf = m => isTv(m) ? "tv" : m && m.t !== "tv" && TK[m.t] ? m.t : "movie";
const K = m => TK[kindOf(m)];
const busyList = s => { const out = []; for (const mp of Object.values(s.busy || {})) for (const [id, b] of mp) { const x = sawMap(s, b.m)?.get(id); if (x?.v && (x.at || 0) >= (b.at || 0)) continue; if (Date.now() - (b.at || 0) > 120 * 864e5) continue; out.push({ id, ...b }); } return out.sort((a, b) => (b.id === me.id) - (a.id === me.id) || b.at - a.at); };
const epOf = (s, m, id = me.id) => s?.eps?.[key(m)]?.get(id) || null;
const epProg = (s, m, id = me.id) => { const o = epOf(s, m, id); if (!o?.last) return null; const sn = o.last.sn, n = (o.ss[sn] || []).length, of = o.of?.[sn] || 0;
  return { sn, n, of, done: !!of && n >= of, lbl: (sn ? `S${sn} · ` : "") + (of ? `${n}/${of}` : String(n)) + (sn ? "" : " albums"), next: sn ? `S${sn}E${of ? Math.min(o.last.e + 1, of) : o.last.e + 1}` : `album ${of ? Math.min(o.last.e + 1, of) : o.last.e + 1}` }; };
const busyOn = (s, m, id) => busyList(s).some(b => b.id === id && key(b.m) === key(m));
const busyLine = s => { const l = busyList(s); return l.length ? `<p class="busy-line">▶ ${l.map(b => `<b style="color:${b.id === me.id ? "var(--me-c)" : frCol(s, b.id)}">${esc(b.id === me.id ? "You" : s.members.get(b.id)?.name || "?")}</b> ${b.id === me.id ? "are" : "is"} ${ingOf(b.m)} <button class="link" data-open="${esc(key(b.m))}">${esc(b.m.n)}</button>${(p => p && !p.done ? ` <small>${esc(p.next)}</small>` : "")(epProg(s, b.m, b.id))}`).join(" · ")}</p>` : ""; }; // v334
const ingOf = m => ({ watch: "watching", play: "playing", read: "reading" })[K(m).vb] || "watching"; // v334
const kindOk = (sel, m) => !sel || sel === "all" || kindOf(m) === sel;
const kindTag = m => ` <span class="tv-tag k-${kindOf(m)}">${K(m).l}</span>`; // v337: films and series get a coloured tag too (user)
// v340: three shelves, each its own little app. Board games sit with games.
const SHELVES = [["screen", "🎬", "Films & series", ["movie", "tv"]], ["games", "🎮", "Games & Boardgames", ["game", "board"]], ["read", "📚", "Books & comics", ["book", "comic"]]];
let shelf = (v => SHELVES.some(x => x[0] === v) ? v : "screen")(LS.get("marqueeShelf", "screen"));
const shelfKinds = (sh = shelf) => (SHELVES.find(x => x[0] === sh) || SHELVES[0])[3];
const onShelf = m => shelfKinds().includes(m ? kindOf(m) : "movie");
const kindOpts = ms => { const has = new Set(ms.map(kindOf)); return has.size > 1 ? [["all", "All"], ...KIND_ORDER.filter(k => has.has(k)).map(k => [k, TK[k].pl])] : [["all", "All"]]; };
const ckey = x => x ? key(x.m) + "@" + (x.sc ? `${x.sc.c}|${x.sc.d}|${x.sc.h}` : "") : "";
const seenKey = t => "t:" + String(t || "").toLowerCase().replace(/\s*\(\d{4}\)\s*$/, "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, " ").trim();
// A title's own key for "saw" and "say": its name plus its id, so two titles with the same name (Resident Evil 2002 and 2026) never share ratings, comments or sheets.
const skOf = m => m && m.t && m.i != null && m.i !== "" ? seenKey(m.n) + "#" + key(m) : seenKey(m?.n);
const skBase = sk => String(sk || "").split("#")[0];
// Everyone's watch of exactly this title (older events without a title only count when they can't belong to another one).
const sawMap = (s, m) => { const out = new Map(); if (!m) return out; const k = skOf(m), b = seenKey(m.n), km = key(m);
  for (const [a, x] of s.saw[k] || []) out.set(a, x);
  if (k !== b) for (const [a, x] of s.saw[b] || []) if (!out.has(a) && (x.m ? key(x.m) === km : !(s.sawIdx?.[b]?.size > 1))) out.set(a, x);
  return out; };
const talkOf = (s, m) => { const k = skOf(m), b = seenKey(m?.n); return k === b ? s.talk[b] || [] : [...(s.talk[k] || []), ...(s.sawIdx?.[b]?.size > 1 ? [] : s.talk[b] || [])].sort((x, y) => x.t - y.t); };
let lastState = null;
function seenTag(title, undo) { // title: the movie object {
  const s = lastState; if (!s || !me) return "";
  const k = skOf(title), who = [...sawMap(s, title).entries()].filter(([, x]) => x.v), mine = who.some(([a]) => a === me.id);
  const others = who.filter(([a]) => a !== me.id).map(([, x]) => x.name), myss = mine ? ssList(sawMap(s, title).get(me.id).ss) : [];
  return `<button class="seen-tag${mine ? " on" : ""}" data-saw="${esc(k)}" aria-pressed="${mine}" title="${esc(who.length ? "Watched by " + who.map(([a, x]) => a === me.id ? "you" : x.name).join(", ") : "Tap if you've already watched it")}">${mine ? (undo && !myss.length ? "Unwatch" : `✓ ${myss.length ? ssLabel(myss) : "Watched"}`) : "Watched?"}</button>`;
}
// Series seasons on a "saw": ss = { "1": "YYYY-MM-DD", ... } (the day each season was marked watched).
const ssList = ss => Object.keys(ss || {}).map(Number).filter(n => n > 0).sort((a, b) => a - b);
function ssLabel(list) {
  const parts = []; let i = 0;
  while (i < list.length) { let j = i; while (j + 1 < list.length && list[j + 1] === list[j] + 1) j++; parts.push(j > i ? `${list[i]}–${list[j]}` : `${list[i]}`); i = j + 1; }
  return "S" + parts.join(", ");
}
const monthOf = d => d.getFullYear() * 12 + d.getMonth();
// IMDb has no public API for writing lists, so the next best thing: a link to mark it there yourself.
const imdbUrl = m => /^tt\d+$/.test(m.im || "") ? `https://www.imdb.com/title/${m.im}/` : `https://www.imdb.com/find/?q=${encodeURIComponent(m.n + (m.y ? " " + m.y : ""))}&s=tt`;
const imdbLink = m => `<a class="link imdb-l" href="${esc(imdbUrl(m))}" target="_blank" rel="noopener" title="Open on IMDb to mark it there">IMDb ↗</a>`;
const scLabel = sc => { if (!sc || !sc.d) return sc?.c || ""; const [y, m, d] = sc.d.split("-").map(Number); return `${sc.c} · ${new Date(y, m - 1, d, 12).toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" })}${sc.h ? " " + sc.h : ""}`; };
// Scores are 0–5 stars in steps of 0.1 (4.1). Older half-star ratings keep working as they are.
const sc10 = n => (Math.round((+n || 0) * 10) / 10).toFixed(1);
const starStr = n => "★ " + sc10(n);
const stars = n => n ? starStr(n) : "";
// Star bar: tap where you want it, then slide your finger to fine-tune slowly (about one finger-width per 0.1, with a small buzz per step).
// With a mouse the stars follow the pointer before you click. Arrow keys or − / + move 0.1.
const SC_WORD = ["Bad", "Bad", "Meh", "Good", "Great", "Masterpiece"];
const scWord = v => v ? SC_WORD[Math.round(v)] : "Tap the stars";
const scoreBar = () => `<div class="mscore"><div class="ms-row"><div class="ms-track" role="slider" tabindex="0" aria-label="Stars out of 5" aria-valuemin="0" aria-valuemax="5"><span class="ms-stars">★★★★★</span><span class="ms-fill"><span class="ms-stars">★★★★★</span></span></div><div class="ms-out"><b class="ms-val">–</b><small class="ms-word">Tap the stars</small></div></div><div class="ms-fine"><button type="button" class="ms-step" data-ms="-1" aria-label="0.1 lower">− 0.1</button><small class="hint">slide to fine-tune</small><button type="button" class="ms-step" data-ms="1" aria-label="0.1 higher">+ 0.1</button></div></div>`;
const paintStars = (root, v) => root.querySelectorAll(".mscore").forEach(b => { const t = b.querySelector(".ms-track"); b.querySelector(".ms-fill").style.width = (v / 5 * 100) + "%"; b.querySelector(".ms-val").textContent = v ? sc10(v) : "–"; b.querySelector(".ms-word").textContent = scWord(v); t.setAttribute("aria-valuenow", v ? sc10(v) : "0"); b.classList.toggle("set", !!v); });
function wireScore(root, get, set) {
  root.querySelectorAll(".mscore").forEach(b => { const t = b.querySelector(".ms-track");
    const clamp = v => Math.max(.1, Math.min(5, Math.round(v * 10) / 10));
    const at = x => { const r = t.getBoundingClientRect(); return clamp(Math.max(0, Math.min(1, (x - r.left) / r.width)) * 5); };
    let drag = null;
    const show = v => { if (v !== b._v) { b._v = v; paintStars(root, v); if (drag?.touch) navigator.vibrate?.(6); } };
    // v309: on touch, a vertical swipe (scrolling or pulling the sheet down) never rates: it's undone the moment it turns out vertical.
    const undo = () => { drag = null; b._v = null; paintStars(root, get() || 0); };
    t.onpointerdown = e => { const touch = e.pointerType !== "mouse"; if (!touch) e.preventDefault(); drag = { x0: e.clientX, y0: e.clientY, v0: at(e.clientX), touch, lock: !touch }; b._v = null; if (!touch) { try { t.setPointerCapture?.(e.pointerId); } catch {} show(drag.v0); } };
    t.onpointermove = e => {
      if (!drag) { if (e.pointerType === "mouse") show(at(e.clientX)); return; } // hover preview
      if (!drag.touch) return show(at(e.clientX));
      const dx = e.clientX - drag.x0, dy = e.clientY - drag.y0;
      if (!drag.lock) { if (Math.abs(dy) > 8 && Math.abs(dy) > Math.abs(dx)) return undo(); if (Math.abs(dx) < 8) return; drag.lock = true; try { t.setPointerCapture?.(e.pointerId); } catch {} } show(Math.abs(dx) < 8 ? drag.v0 : clamp(drag.v0 + Math.trunc(dx / 22) * .1)); // slow, precise sliding
    };
    const pop = () => { const o = b.querySelector(".ms-out"); o.classList.remove("pop"); void o.offsetWidth; o.classList.add("pop"); }; // a little bounce when a score lands
    t.onpointerup = () => { if (!drag) return; if (b._v == null) show(drag.v0); drag = null; set(b._v); pop(); }; // a tap (no movement) still rates
    t.onpointercancel = () => { if (drag) undo(); };
    t.onpointerleave = e => { if (!drag && e.pointerType === "mouse") { b._v = null; paintStars(root, get() || 0); } };
    const nudge = d => { const v = clamp((get() || 0) + d * .1); b._v = v; paintStars(root, v); set(v); pop(); };
    t.onkeydown = e => { const d = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 }[e.key]; if (d) { e.preventDefault(); nudge(d); } };
    b.querySelectorAll("[data-ms]").forEach(x => x.onclick = () => nudge(+x.dataset.ms));
  });
}

// ---------- local data ----------
let me = LS.get("marqueeClubMe", null);                 // { id, name }
// Clubs you left stay in marqueeClubsGone, so the account sync never brings them back (rejoining with an invite clears it).
const clubs = () => { const gone = new Set(LS.get("marqueeClubsGone", [])); return LS.get("marqueeClubs", []).filter(c => !gone.has(c.id)); }; // [{ id, name, day }]
let activeId = LS.get("marqueeClubActive", null);
const evKey = id => "marqueeClubEv_" + id;
const store = {};                                         // club id -> { event id: event }
const evs = id => (store[id] ||= LS.get(evKey(id), {}));
// Merge what's already stored before writing, so events another tab or the account sync just wrote are never overwritten.
// Removed events stay as tombstones ({...e, gone}) so no device or sync brings them back; a tombstone always wins.
const foldIn = (m, cur) => { for (const k in cur) if (!(k in m) || (cur[k]?.gone && !m[k]?.gone)) m[k] = cur[k]; return m; };
const save = id => { const m = foldIn(store[id] ||= {}, LS.get(evKey(id), {})); LS.set(evKey(id), m); };
const active = () => clubs().find(c => c.id === activeId) || clubs()[0] || null;

function addClub(c) {
  const gone = LS.get("marqueeClubsGone", []); if (gone.includes(c.id)) LS.set("marqueeClubsGone", gone.filter(x => x !== c.id));
  const l = clubs();
  if (!l.some(x => x.id === c.id)) { l.push({ id: c.id, name: c.name || "Movie club", day: c.day ?? 0 }); LS.set("marqueeClubs", l); }
  activeId = c.id; LS.set("marqueeClubActive", activeId);
}
function ensureMe(name) {
  if (!me) me = { id: rand(10), name };
  else me.name = name;
  LS.set("marqueeClubMe", me);
  const fm = LS.get("marqueeMe", null);                  // share the name with Friends
  if (!fm) LS.set("marqueeMe", { name, topic: "mq_" + rand(20) });
}
const defaultName = () => me?.name || LS.get("marqueeMe", null)?.name || "";

// ---------- events ----------
// Event: { i: id, k: kind, a: author id, n: author name, t: time, r: round, ... }
// Kinds: meta {name, day} · join · nom {m} · drop {m} · vote {v: movie key or ""} · pick {m} · unpick
//        say {x} · seen {s}. Nominations and votes in round r choose the movie for round r + 1.
const KINDS = new Set(["cov", "ep", "busy", "meta", "join", "nom", "drop", "vote", "pick", "unpick", "say", "seen", "go", "saw", "wl", "wldrop", "sug", "in", "odate", "ospot", "acc", "sugdrop", "fix", "film", "list", "unlist", "pin", "rx"]);
// Cinema outings: a "nom" with tr: "m" is a suggested outing (key ok = ckey). "in" { ok, v: 1|0 } joins it, "odate" { ok, sc } sets the date.
// "sug" { m, to: [member ids] or ["*"] for everyone, d: "YYYY-MM-DD" first watch date, wk: 1 = remind weekly until seen }
// "acc" { sg: suggestion id, v: 1|0 } = "I'll watch it in the coming week" (replaces the old weekly reminders; wk is ignored now).
// "say" with sk: seenKey(title) is a comment on that title (talked about per film or series, not per week).
// "wl" { m } adds a film to the shared club watchlist (from IMDb, a saved list or search); "wldrop" { m } takes your add back.
// "saw" { sk: seenKey(title), v: 1|0 } marks that a member has already seen a film (any film, any list).
// Monthly cinema night: the same nom/drop/vote/pick events carry tr: "m", r = year * 12 + month, and sc = the screening
// { c: cinema, d: "YYYY-MM-DD", h: "HH:MM", u: link }. "go" { v: 1|0 } is an RSVP for that month's outing.
// "rx" { sk, e: emoji or "" } = your reaction to a watched title on the wall (one per person, the latest wins).
const RX = ["🔥", "😂", "🧐", "👎"];
// v327: games (RAWG, numeric id), books and comics (Open Library "OL…W" or Google Books "gb_…" id) are titles too.
const okM = m => !!m && typeof m === "object" && ((m.t === "movie" || m.t === "tv") ? Number.isFinite(+m.i) : m.t === "game" ? Number.isFinite(+m.i) || /^mn_[\w-]{1,40}$/.test(String(m.i)) : (m.t === "book" || m.t === "comic" || m.t === "board") && /^[\w-]{1,40}$/.test(String(m.i)));
const okP = p => /^\/[\w.-]{1,60}$/.test(p || "") || /^https:\/\/[\w./%()~+,-]{1,300}(\?[\w=&.%,+-]{0,300})?$/.test(p || "") ? p : "";
function valid(e) {
  return e && typeof e.i === "string" && e.i.length <= 16 && KINDS.has(e.k) && typeof e.a === "string" && typeof e.t === "number" && typeof e.r === "number"
    && (!e.m || okM(e.m));
}
function merge(clubId, list) {
  const map = evs(clubId); let fresh = [];
  for (const e of list) {
    if (!valid(e) || map[e.i]) continue;
    if (e.x) e.x = String(e.x).slice(0, 600);
    if (e.n) e.n = String(e.n).slice(0, 40);
    if (e.sk) e.sk = String(e.sk).slice(0, 200);
    if (e.k === "rx") e.e = RX.includes(e.e) ? e.e : "";
    if (e.k === "fix" || e.k === "film") e.from = String(e.from || "").slice(0, 40);
    if (e.k === "film") e.v = e.v ? 1 : 0;
    if (e.k === "cov") e.p = okP(e.p) || "";
    if (e.k === "ep") { e.sn = Math.max(0, Math.min(300, +e.sn | 0)); e.e = (Array.isArray(e.e) ? e.e : []).map(n => +n | 0).filter(n => n > 0 && n <= 2000).slice(0, 500); e.of = Math.max(0, Math.min(2000, +e.of | 0)); e.v = e.v ? 1 : 0; }
    if (e.k === "ospot") { e.ok = String(e.ok || "").slice(0, 200); e.x = String(e.x || "").slice(0, 80); }
    if (e.k === "saw") {
      if (e.rw) e.rw = 1;
      if (e.d && !/^\d{4}-\d\d-\d\d$/.test(e.d)) delete e.d; if (e.imp) e.imp = 1; if (e.old) e.old = 1; if (e.wd) e.wd = 1;
      if (e.sr) { const o = {}; if (typeof e.sr === "object") for (const [n, v] of Object.entries(e.sr).slice(0, 60)) if (+n > 0 && +n < 100 && +v >= .1 && +v <= 5) o[+n] = Math.round(+v * 10) / 10; e.sr = o; }
      if (e.ss) { const o = {}; if (typeof e.ss === "object") for (const [n, d] of Object.entries(e.ss).slice(0, 60)) if (+n > 0 && +n < 100 && (d === "" || /^\d{4}-\d\d-\d\d$/.test(d))) o[+n] = d; e.ss = o; }
    }
    if (e.k === "list" || e.k === "unlist") { e.lid = String(e.lid || "").slice(0, 16); e.pv = String(e.pv || "").slice(0, 16); e.name = String(e.name || "").slice(0, 60); e.pt = Math.max(0, Math.min(99, +e.pt || 0)); e.np = Math.max(1, Math.min(100, +e.np || 1));
      e.items = Array.isArray(e.items) ? e.items.slice(0, 40).filter(okM).map(m => ({ t: m.t, i: isNaN(+m.i) ? String(m.i) : +m.i, n: String(m.n || "").slice(0, 120), y: String(m.y || "").slice(0, 4), p: okP(m.p) })) : []; }
    if (e.k === "sugdrop") e.sg = String(e.sg || "").slice(0, 16);
    if (e.k === "pin") { e.lid = String(e.lid || "").slice(0, 16); e.v = e.v ? 1 : 0; }
    if (e.k === "acc") { e.sg = String(e.sg || "").slice(0, 16); e.v = e.v ? 1 : 0; }
    if (e.k === "in" || e.k === "odate") { e.ok = String(e.ok || "").slice(0, 200); e.v = e.v ? 1 : 0; }
    if (e.k === "sug") { e.pv = e.pv ? 1 : 0; e.to = Array.isArray(e.to) ? e.to.slice(0, 30).map(x => String(x).slice(0, 16)) : []; e.d = /^\d{4}-\d\d-\d\d$/.test(e.d) ? e.d : ""; e.wk = e.wk ? 1 : 0; }
    if (e.sc) e.sc = typeof e.sc === "object" ? { c: String(e.sc.c || "").slice(0, 40), d: /^\d{4}-\d\d-\d\d$/.test(e.sc.d) ? e.sc.d : "", h: /^\d\d:\d\d$/.test(e.sc.h) ? e.sc.h : "", u: /^https:\/\//.test(e.sc.u) ? String(e.sc.u).slice(0, 300) : "" } : null;
    map[e.i] = e; fresh.push(e);
  }
  if (fresh.length) save(clubId);
  return fresh;
}

// Before 26 Nov 2026 a log could be saved to an older title with the same name (the app looked titles up by name).
// A dated watch logged in the year a newer same-name title came out belongs to that newer one (Resident Evil 2026, not 2002), and so do suggestions sent with it.
function sameNameRepair(all) {
  const CUT = 1795701600000, yr = v => +String(v || "").slice(0, 4) || 0, pool = new Map();
  for (const e of all) if (e.m?.t && e.m.i != null && e.m.n) { const b = seenKey(e.m.n), mp = pool.get(b) || pool.set(b, new Map()).get(b); mp.set(key(e.m), e.m); }
  const newer = (m, y) => { const mp = pool.get(seenKey(m.n)); if (!mp || mp.size < 2 || !y) return null; return [...mp.values()].find(o => key(o) !== key(m) && o.t === m.t && yr(o.y) === y && yr(m.y) && yr(m.y) < y) || null; };
  const moved = new Map(), out = all.map(e => {
    if (e.t >= CUT || e.k !== "saw" || !e.v || !e.m || !e.d || e.old || e.imp) return e;
    const o = newer(e.m, yr(e.d)); if (!o) return e; moved.set(e.a + "|" + seenKey(e.m.n), e.t); return { ...e, m: o, sk: skOf(o) };
  });
  return out.map(e => { if (e.t >= CUT || e.k !== "sug" || !e.m) return e; const t0 = moved.get(e.a + "|" + seenKey(e.m.n)); if (t0 == null || Math.abs(e.t - t0) > 6e5) return e; const o = newer(e.m, new Date(e.t).getFullYear()); return o ? { ...e, m: o } : e; });
}
// One person, one member: joining again from a new phone or browser gives a fresh id, so ids that go by the same name are folded into one (your own id wins, else the oldest).
function oneId(E) {
  const nm = x => String(x || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().toLowerCase();
  const last = new Map(), first = new Map();
  for (const e of E) { if (e.n) last.set(e.a, nm(e.n)); if (!first.has(e.a) || e.t < first.get(e.a)) first.set(e.a, e.t); }
  const by = new Map(); for (const [id, n] of last) if (n && n !== "someone") (by.get(n) || by.set(n, []).get(n)).push(id);
  const to = new Map();
  for (const ids of by.values()) if (ids.length > 1) { const c = ids.includes(me?.id) ? me.id : ids.reduce((x, y) => first.get(y) < first.get(x) ? y : x); for (const id of ids) if (id !== c) to.set(id, c); }
  if (!to.size) return E;
  return E.map(e => { const a = to.get(e.a), t2 = Array.isArray(e.to) && e.to.some(x => to.has(x)); return a || t2 ? { ...e, ...(a ? { a } : {}), ...(t2 ? { to: [...new Set(e.to.map(x => to.get(x) || x))] } : {}) } : e; });
}
function derive(clubId) {
  const E = oneId(sameNameRepair(Object.values(evs(clubId)).filter(e => !e.gone).sort((x, y) => x.t - y.t || (x.i < y.i ? -1 : 1))));
  // Watchlist adds from a file come in bursts (5+ within milliseconds); only a single, deliberate add can put a watched title back on your list.
  const bulkWl = new Set(); { const per = {}; for (const e of E) if (e.k === "wl") (per[e.a] ||= []).push(e); for (const xs of Object.values(per)) for (let i = 0, j = 0; i < xs.length; i = j) { j = i + 1; while (j < xs.length && xs[j].t - xs[j - 1].t <= 5) j++; if (j - i >= 5) for (let k = i; k < j; k++) bulkWl.add(xs[k].i); } }
  const club = clubs().find(c => c.id === clubId) || {};
  const s = { covers: {}, eps: {}, busy: {}, name: club.name, day: club.day ?? 0, members: new Map(), picks: {}, cur: -1, rounds: {}, mon: {}, saw: {}, wl: new Map(), sugs: [], talk: {}, outs: new Map(), acc: {}, clists: new Map(), rw: {}, sawPrev: {}, sawIdx: {}, pins: {}, rx: {} };
  const R = r => (s.rounds[r] ||= { noms: [], dropped: new Set(), votes: new Map(), seen: new Map(), says: [] });
  const unpickAt = {}, fixes = {}, films = new Set(), idx = s.sawIdx;
  const fixK = k => { let m = null; for (let i = 0; i < 9 && fixes[k]; i++) { m = fixes[k]; k = key(m); } return m; };
  for (const e of E) if (e.k === "unpick" && e.tr !== "m") unpickAt[e.r] = Math.max(unpickAt[e.r] || 0, e.t);
  for (let e of E) {
    s.members.set(e.a, { name: e.n || "Someone", last: e.t });
    if (e.k === "in" || e.k === "odate" || e.k === "ospot") {
      const o = s.outs.get(e.ok); if (!o) continue;
      if (e.k === "ospot") { o.spot = e.x; o.spotBy = e.n; continue; }
      if (e.k === "in") { if (e.v) o.ins.set(e.a, e.n || "Someone"); else o.ins.delete(e.a); }
      else if (e.sc) o.sc = e.sc;
      continue;
    }
    if (e.tr === "m" && e.k === "nom") { const ok = ckey(e); if (!s.outs.has(ok)) s.outs.set(ok, { ok, m: e.m, sc: e.sc, by: e.n || "Someone", a: e.a, at: e.t, ins: new Map([[e.a, e.n || "Someone"]]) }); }
    if (e.tr === "m" && e.k === "drop") s.outs.delete(ckey(e));
    if (e.tr === "m") {
      const mo = (s.mon[e.r] ||= { noms: [], dropped: new Set(), votes: new Map(), pick: null, go: new Map() });
      switch (e.k) {
        case "nom": if (!mo.noms.some(n => ckey(n) === ckey(e))) mo.noms.push({ m: e.m, sc: e.sc, by: e.n, a: e.a, at: e.t }); else mo.dropped.delete(ckey(e)); break;
        case "drop": mo.dropped.add(ckey(e)); break;
        case "vote": mo.votes.set(e.a, e.v || ""); break;
        case "pick": mo.pick = { ...e.m, sc: e.sc, by: e.n, at: e.t }; break;
        case "unpick": mo.pick = null; break;
        case "go": mo.go.set(e.a, { v: !!e.v, name: e.n }); break;
      }
      continue;
    }
    const rd = R(e.r);
    switch (e.k) {
      case "meta": if (e.name) s.name = String(e.name).slice(0, 40); if (e.day >= 0 && e.day <= 6) s.day = e.day; break;
      case "pick": if (e.t > (unpickAt[e.r] || 0) && !s.picks[e.r]) s.picks[e.r] = { ...e.m, by: e.n, at: e.t }; break;
      case "nom": if (!rd.noms.some(n => key(n.m) === key(e.m))) rd.noms.push({ m: e.m, by: e.n, a: e.a, at: e.t }); else rd.dropped.delete(key(e.m)); break;
      case "drop": rd.dropped.add(key(e.m)); break;
      case "vote": rd.votes.set(e.a, e.v || ""); break;
      case "seen": rd.seen.set(e.a, { s: e.s || 0, name: e.n }); break;
      case "say": if (e.sk) { let k = e.sk; const h = k.indexOf("#"); if (h > 0 && fixK(k.slice(h + 1))) k = skOf(fixK(k.slice(h + 1))); (s.talk[k] ||= []).push(e); } else rd.says.push(e); break;
      case "sug": if (e.m && e.d) s.sugs.push({ id: e.i, m: fixes[key(e.m)] || e.m, a: e.a, by: e.n || "Someone", to: e.to, d: e.d, wk: !!e.wk, at: e.t, pv: !!e.pv }); break;
      case "sugdrop": if (e.sg) { const m = (s.sugDrop ||= new Map()); (m.get(e.sg) || m.set(e.sg, new Set()).get(e.sg)).add(e.a); } break;
      case "acc": if (e.sg) (s.acc[e.sg] ||= new Map()).set(e.a, { v: !!e.v, at: e.t, name: e.n }); break;
      // "fix": someone swapped a wrong match (e.g. the 2002 film for the 2026 series) for everyone.
      // "list" { lid, pv, name, pt, np, items }: a list published for the club, split into parts (ntfy messages are small); "unlist" { lid } takes it back.
      case "list": if (e.lid && e.pv) { const o = s.clists.get(e.lid); if (!o || o.pv < e.pv) s.clists.set(e.lid, { lid: e.lid, pv: e.pv, name: e.name, np: e.np, at: e.t, a: e.a, by: e.n, parts: { [e.pt]: e.items } }); else if (o.pv === e.pv) o.parts[e.pt] = e.items; } break;
      case "unlist": if (e.lid) s.clists.delete(e.lid); break;
      case "cov": if (e.m) { if (e.p) s.covers[key(e.m)] = e.p; else delete s.covers[key(e.m)]; } break; // v344: a cover someone picked, for the whole club
      case "ep": if (e.m && Array.isArray(e.e)) { const k = key(e.m), mp = (s.eps[k] ||= new Map()), o = mp.get(e.a) || { m: e.m, ss: {}, of: {}, at: 0, last: null }; // v342: episode / album ticks per person
          const set = new Set(o.ss[e.sn] || []); for (const n of e.e) e.v ? set.add(n) : set.delete(n); o.ss[e.sn] = [...set].sort((a, b) => a - b); if (e.of) o.of[e.sn] = e.of; o.m = e.m; o.at = e.t;
          if (e.v && e.e.length) o.last = { sn: e.sn, e: Math.max(...e.e) }; else if (o.last?.sn === e.sn) { const l = o.ss[e.sn]; o.last = l.length ? { sn: e.sn, e: l[l.length - 1] } : (sn => sn != null ? { sn: +sn, e: o.ss[sn].slice(-1)[0] } : null)(Object.keys(o.ss).filter(x => o.ss[x].length).sort((a, b) => b - a)[0]); }
          mp.set(e.a, o); } break;
      case "busy": if (e.m) { const k = key(e.m), mp = (s.busy[k] ||= new Map()); if (e.v) mp.set(e.a, { m: e.m, at: e.t }); else mp.delete(e.a); } break; // v334: "busy with" (watching / playing / reading)
      case "rx": if (e.sk) { const mp = (s.rx[e.sk] ||= new Map()); if (e.e) mp.set(e.a, e.e); else mp.delete(e.a); } break;
      case "pin": if (e.lid) { const p = (s.pins[e.a] ||= new Map()); if (e.v) p.set(e.lid, e.t); else p.delete(e.lid); } break; // challenges a member shows on their wall
      case "film": if (e.from) { e.v ? films.add(e.from) : films.delete(e.from); } break;
      case "fix": if (e.from && e.m && e.from !== key(e.m)) {
        const k2 = key(e.m), w = s.wl.get(e.from); fixes[e.from] = e.m;
        if (w) { s.wl.delete(e.from); const t = s.wl.get(k2); if (t) for (const [a, n] of w.adders) t.adders.set(a, n); else s.wl.set(k2, { ...w, m: e.m }); }
        for (const g of s.sugs) if (key(g.m) === e.from) g.m = e.m;
        const to = skOf(e.m); (idx[skBase(to)] ||= new Set()).add(to);
        for (const bag of [s.saw, s.sawPrev, s.rw, s.talk]) for (const k0 of Object.keys(bag)) if (k0.endsWith("#" + e.from) && k0 !== to) {
          if (Array.isArray(bag[k0])) bag[to] = [...(bag[to] || []), ...bag[k0]];
          else { const dst = (bag[to] ||= new Map()); for (const [a, x] of bag[k0]) if (!dst.has(a)) dst.set(a, bag === s.saw || bag === s.sawPrev ? { ...x, m: e.m } : x); }
          delete bag[k0];
        }
      } break;
      case "wl": if (e.m) { if (fixes[key(e.m)]) e = { ...e, m: fixes[key(e.m)] }; const k = key(e.m), w = s.wl.get(k) || { m: e.m, adders: new Map(), addAt: new Map(), addT: new Map(), at: e.t }; w.adders.set(e.a, e.n || "Someone"); (w.addT ||= new Map()).set(e.a, e.t); if (!bulkWl.has(e.i)) w.addAt.set(e.a, e.t); s.wl.set(k, w); } break;
      case "wldrop": if (e.m && fixes[key(e.m)]) e = { ...e, m: fixes[key(e.m)] }; if (e.m) s.wl.get(key(e.m))?.adders.delete(e.a); break;
      case "saw": if (e.sk) {
        // Each title has its own entry (name#id), so a same-name title never overwrites another's log.
        if (e.m && fixK(key(e.m))) e = { ...e, m: fixK(key(e.m)) };
        let k = e.m && e.m.t && e.m.i != null && e.m.i !== "" ? skOf(e.m) : e.sk; const h = k.indexOf("#");
        if (!e.m && h > 0 && fixK(k.slice(h + 1))) k = skOf(fixK(k.slice(h + 1)));
        if (!e.m && h < 0) { let best = null; for (const k2 of idx[k] || []) { const x = s.saw[k2]?.get(e.a); if (x && (!best || x.at > best.at)) best = { k: k2, at: x.at }; } if (best) k = best.k; } // an old-style tap goes to the title you last logged under that name
        const b = skBase(k); if (k !== b) (idx[b] ||= new Set()).add(k);
        let p0 = s.saw[k]?.get(e.a); const pb = k !== b ? s.saw[b]?.get(e.a) : null; if (pb && !pb.m) { if (!p0) p0 = pb; s.saw[b].delete(e.a); }
        e = { ...e, sk: k, _p0: p0 };
        // Remember a real log (date, stars or review) that a later change wiped, so it can be brought back from the title sheet.
        if (p0?.v && !p0.imp && (p0.d || p0.x || p0.s) && (!e.v || (p0.x && !e.x) || (p0.d && !e.d && !e.old) || (p0.m && e.m && key(p0.m) !== key(e.m)))) (s.sawPrev[e.sk] ||= new Map()).set(e.a, { ...p0 });
        // Editing stars or a review of an undated watch (import or quick tap) keeps it where it was: it isn't a new "just watched".
        // Before 26 Nov 2026 the review sheet stamped today's date on such edits; those get repaired here too.
        if (e.v && p0?.v && !e.rw && !e.old && !p0.d && !p0.old && (!e.d || (e.t < 1795698000000 && e.d === iso(new Date(e.t)) && iso(new Date(p0.at0 || p0.at || 0)) !== e.d && (e.x || "") === (p0.x || "")))) { e = { ...e, d: "", at0: p0.at0 || p0.at, imp: e.imp || p0.imp }; }
        if (e.v && p0?.v && p0.imp && !e.imp && !e.rw && !e.old && e.d && e.d === p0.d) e = { ...e, imp: 1 }; // v338: re-rating an import kept its diary date, it is still an import (History, not Just watched)
        if (!e.v) s.rw[e.sk]?.delete(e.a);
        else if (e.rw && p0?.v) { const r = (s.rw[e.sk] ||= new Map()), o = r.get(e.a) || { n: 0, past: [] }; o.n++; const d0 = p0.old || p0.imp ? "" : p0.d || iso(new Date(p0.at || 0)); if (d0) o.past.push({ d: d0, s: p0.s, x: p0.x }); r.set(e.a, o); } }
      if (e.sk) (s.saw[e.sk] ||= new Map()).set(e.a, { v: !!e.v, name: e.n, at: e.t, s: e.v ? Math.max(0, Math.min(5, Math.round((+e.s || 0) * 10) / 10)) : 0, x: e.v ? e.x || "" : "", d: e.v ? e.d || "" : "", imp: !!e.imp, old: !!e.old, at0: e.at0 || 0, lt: e.v && e._p0?.v && !e.rw && (e.d || "") === (e._p0.d || "") && !!e.old === !!e._p0.old ? e._p0.lt || e._p0.at : e.t, wd: e.v ? (e.wd && e.d ? e.d : e._p0?.wd || "") : "", m: e.m || e._p0?.m || null, ss: e.v ? e.ss || null : null, sr: e.v ? e.sr || null : null }); break;
    }
  }
  // Old events without a title (name only) join the one title with that name, when there is just one.
  { const pool = new Map(); for (const m of [...[...s.wl.values()].map(w => w.m), ...s.sugs.map(g => g.m), ...[...s.outs.values()].map(o => o.m), ...Object.values(s.picks), ...Object.values(s.rounds).flatMap(r => r.noms.map(n => n.m))]) if (m?.t && m.i != null) { const b = seenKey(m.n); (pool.get(b) || pool.set(b, new Map()).get(b)).set(key(m), m); }
    for (const b of Object.keys(s.saw)) { if (b.includes("#")) continue; const ks = [...(idx[b] || [])].filter(k => s.saw[k]?.size || s.talk[k]);
      let to = ks.length === 1 ? ks[0] : null, tm = to ? [...s.saw[to].values()].find(x => x.m)?.m : null;
      if (!ks.length && pool.get(b)?.size === 1) { tm = [...pool.get(b).values()][0]; to = skOf(tm); (idx[b] ||= new Set()).add(to); }
      if (!to) continue; const dst = (s.saw[to] ||= new Map());
      for (const [a, x] of s.saw[b]) if (!dst.has(a)) dst.set(a, { ...x, m: x.m || tm }); delete s.saw[b];
      if (s.talk[b]) { s.talk[to] = [...s.talk[b], ...(s.talk[to] || [])].sort((x, y) => x.t - y.t); delete s.talk[b]; }
      for (const bag of [s.rw, s.sawPrev]) if (bag[b]) { const d2 = (bag[to] ||= new Map()); for (const [a, x] of bag[b]) if (!d2.has(a)) d2.set(a, x); delete bag[b]; } } }
  // A title someone has watched leaves their watchlist (old imports also put every rated film on it).
  for (const w of s.wl.values()) for (const a of [...w.adders.keys()]) { const x = sawMap(s, w.m)?.get(a); if (x?.v && (!x.m || key(x.m) === key(w.m)) && !((w.addAt?.get(a) || 0) > (x.at || 0))) w.adders.delete(a); } // adding it again after watching keeps it on your list
  for (const [k, w] of s.wl) if (!w.adders.size) s.wl.delete(k);
  if (s.sugDrop) s.sugs = s.sugs.filter(g => !s.sugDrop.get(g.id)?.has(g.a)); // the sender takes it back for everyone; a recipient's drop only hides it for them (see sugTo)
  const rs = Object.keys(s.picks).map(Number);
  s.cur = rs.length ? Math.max(...rs) : -1;
  s.round = r => R(r);
  // Old imports weren't flagged: anything marked watched in a burst (5+ titles within milliseconds) came from a file, so treat it as imported everywhere.
  const per = {}; for (const mp of Object.values(s.saw)) for (const [id, x] of mp) if (x.v && !x.imp) (per[id] ||= []).push(x);
  const T0 = x => x.at0 || x.at;
  for (const xs of Object.values(per)) { xs.sort((a, b) => T0(a) - T0(b)); for (let i = 0, j = 0; i < xs.length; i = j) { j = i + 1; while (j < xs.length && T0(xs[j]) - T0(xs[j - 1]) <= 5) j++; if (j - i >= 5) for (let k = i; k < j; k++) xs[k].imp = true; } }
  if (clubId === activeId || clubId === active()?.id) { asFilm = films; clubCov = s.covers; }
  s.films = films;
  s.owner = E.find(e => e.k === "meta")?.a || "";
  s.pub = [...s.clists.values()].map(o => ({ id: o.lid, name: o.name, by: o.by, a: o.a, at: o.at, pv: o.pv, club: 1, items: Object.keys(o.parts).sort((x, y) => x - y).flatMap(k => o.parts[k]).filter((m, i, a) => a.findIndex(x => key(x) === key(m)) === i) })).filter(l => l.items.length).sort((a, b) => b.at - a.at);
  return s;
}
// Next week's pick is voted on straight from the club watchlist (older nominations still count).
// Only titles with at least one vote are candidates; most votes first, ties go to whatever was added first.
function tallyW(s, rd) {
  const count = {}; for (const v of rd.votes.values()) if (v) count[v] = (count[v] || 0) + 1;
  const map = new Map();
  for (const w of [...s.wl.values()].sort((a, b) => a.at - b.at)) map.set(key(w.m), { m: w.m, by: [...w.adders.values()][0], a: [...w.adders.keys()][0], at: w.at });
  for (const n of rd.noms) if (!rd.dropped.has(key(n.m)) && !map.has(key(n.m))) map.set(key(n.m), n);
  return [...map.values()].map((n, idx) => ({ ...n, votes: count[key(n.m)] || 0, idx })).filter(x => x.votes > 0).sort((a, b) => b.votes - a.votes || a.idx - b.idx);
}
// Candidates for the next movie, most votes first; ties go to whoever was nominated first.
function tally(rd) {
  const noms = rd.noms.filter(n => !rd.dropped.has(key(n.m)));
  const count = {}; for (const v of rd.votes.values()) if (v) count[v] = (count[v] || 0) + 1;
  return noms.map((n, idx) => ({ ...n, votes: count[key(n.m)] || 0, idx })).sort((a, b) => b.votes - a.votes || a.idx - b.idx);
}

// ---------- sync ----------
const topic = id => "mqc_" + id;
const newsTopic = id => "mqc_" + id + "_news";
async function post(body) {
  const r = await fetch(NTFY, { method: "POST", body: JSON.stringify(body) });
  if (!r.ok) throw new Error("ntfy " + r.status);
}
async function send(clubId, list, ntfyOnly) {
  list = list.filter(e => !e.demo); if (!list.length) return;
  // Keep each message well under ntfy's 4 KB limit.
  const chunks = []; let cur = [];
  for (const e of list) {
    cur.push(e);
    if (cur.length > 1 && (TAG + b64(cur)).length > 3400) { cur.pop(); chunks.push(cur); cur = [e]; }
  }
  if (cur.length) chunks.push(cur);
  if (!ntfyOnly) { outAdd(clubId, list); fsSend(clubId, list).then(ok => ok && outDel(clubId, list)).catch(e => console.warn("club sync", e)); }
  for (const c of chunks) await post({ topic: topic(clubId), message: TAG + b64(c) });
}
// Firebase copy of the club history (free plan, anonymous sign-in): ntfy only keeps ~12 hours, Firestore keeps everything,
// so someone who was away for weeks still gets every event. Each device uploads its own events once, then everything new.
const fsKey = id => "marqueeFsT_" + id;
const clean = e => JSON.parse(JSON.stringify(e));
async function fsDb() { if (!window.MarqueeFB) return null; try { return await window.MarqueeFB(); } catch (e) { console.warn("club sync", e); return null; } }
// v264: every copy carries rt, the time it reached Firebase. Others fetch by rt, so an event made offline days ago (old t) still
// reaches everyone once it's uploaded. Events that haven't reached Firebase yet wait in an outbox and go again on the next open.
const outKey = id => "marqueeOut_" + id;
function outAdd(clubId, list) { const o = new Set(LS.get(outKey(clubId), [])); for (const e of list) if (e?.i && !e.demo) o.add(e.i); LS.set(outKey(clubId), [...o].slice(-2000)); }
function outDel(clubId, list) { const done = new Set(list.map(e => e.i)), o = LS.get(outKey(clubId), []); if (o.length) LS.set(outKey(clubId), o.filter(i => !done.has(i))); }
async function outFlush(clubId) {
  const ids = LS.get(outKey(clubId), []); if (!ids.length) return;
  const map = evs(clubId), list = ids.map(i => map[i]).filter(Boolean);
  if (list.length < ids.length) outDel(clubId, ids.filter(i => !map[i]).map(i => ({ i })));
  if (!list.length) return;
  if (!(await fsDb())) return; // Firebase unreachable: keep them for next time (ntfy re-sends recent ones anyway)
  if (await fsSend(clubId, list)) outDel(clubId, list);
}
const noRt = d => { const { rt, ...e } = d.data(); return e; };
async function fsSend(clubId, list) {
  list = list.filter(e => e && e.i && !e.demo && !String(e.a || "").startsWith("demo_")); if (!list.length) return true;
  const fb = await fsDb(); if (!fb) return false; const { F, db } = fb; let ok = true;
  for (let i = 0; i < list.length; i += 400) { const part = list.slice(i, i + 400), rt = Date.now();
    try { const b = F.writeBatch(db); for (const e of part) b.set(F.doc(db, "clubs", clubId, "ev", e.i), { ...clean(e), rt }); await b.commit(); }
    catch (err) { console.warn("club sync batch", err); for (const e of part) await F.setDoc(F.doc(db, "clubs", clubId, "ev", e.i), { ...clean(e), rt }).catch(() => { ok = false; }); } }
  return ok;
}
async function fsBackfill(clubId) {
  if (LS.get("marqueeFsUp_" + clubId, false) || !me) return;
  const mine = Object.values(evs(clubId)).filter(e => e.a === me.id);
  try { await fsSend(clubId, mine); LS.set("marqueeFsUp_" + clubId, true); } catch (e) { console.warn("club backfill", e); }
}
async function fsPull(clubId) {
  const fb = await fsDb(); if (!fb) return null;
  const { F, db } = fb, top0 = LS.get(fsKey(clubId), 0), since = Math.max(0, top0 - 864e5), rtKey = "marqueeFsRt_" + clubId, rt0 = LS.get(rtKey, 0);
  const col = F.collection(db, "clubs", clubId, "ev");
  const snaps = await Promise.all([F.getDocs(F.query(col, F.where("t", ">", since))), ...(top0 ? [F.getDocs(F.query(col, F.where("rt", ">", Math.max(0, (rt0 || top0) - 864e5))))] : [])]);
  const docs = snaps.flatMap(sn => sn.docs), got = docs.map(noRt); let top = top0, rtTop = rt0;
  for (const d of docs) { const x = d.data(); if (x.t > top && x.t <= now() + 6e5) top = x.t; if (x.rt > rtTop && x.rt <= Date.now() + 6e5) rtTop = x.rt; }
  LS.set(fsKey(clubId), top); LS.set(rtKey, rtTop || top);
  return merge(clubId, got);
}
let fsUnsub = null, fsClub = null;
async function fsLive(clubId) {
  if (fsClub === clubId) return; fsUnsub?.(); fsUnsub = null; fsClub = clubId; if (!clubId) return;
  const fb = await fsDb(); if (!fb || fsClub !== clubId) return; const { F, db } = fb;
  const onSnap = snap => {
    const got = snap.docChanges().map(c => noRt(c.doc)); if (!got.length) return;
    const fresh = merge(clubId, got); if (fresh.length) { announce(clubId, fresh); render(); }
  }, col = F.collection(db, "clubs", clubId, "ev");
  const u1 = F.onSnapshot(F.query(col, F.where("t", ">", now() - 6e5)), onSnap, e => console.warn("club live", e));
  const u2 = F.onSnapshot(F.query(col, F.where("rt", ">", Date.now() - 6e5)), onSnap, e => console.warn("club live", e)); // late uploads of older events
  fsUnsub = () => { u1(); u2(); };
}
// Your streaming services (for the weekly "now on your services" push), stored under your member id.
async function fsServices() {
  if (!me) return; const ids = [...myServices()].sort((a, b) => a - b), sig = me.id + ":" + ids.join(",");
  if (LS.get("marqueeSvcSent", "") === sig) return;
  const fb = await fsDb(); if (!fb) return; const { F, db } = fb;
  try { await F.setDoc(F.doc(db, "svc", me.id), { ids, at: Date.now() }); LS.set("marqueeSvcSent", sig); } catch (e) { console.warn("services sync", e); }
}
function parseMsg(text) {
  if (typeof text !== "string" || !text.startsWith(TAG)) return [];
  try { const a = unb64(text.slice(TAG.length)); return Array.isArray(a) ? a : []; } catch { return []; }
}
const pulling = {};
async function pull(clubId) {
  if (pulling[clubId]) return pulling[clubId];
  return (pulling[clubId] = (async () => {
    try {
    let fresh = [], ok = false;
    try { const got = await fsPull(clubId); if (got) { fresh.push(...got); ok = true; fsBackfill(clubId); fsServices(); outFlush(clubId).catch(() => {}); } } catch (e) { console.warn("club sync", e); }
    try {
      const r = await fetch(`${NTFY}/${topic(clubId)}/json?poll=1&since=all`);
      if (!r.ok) throw new Error("ntfy " + r.status);
      const inWindow = new Set(); let incoming = [];
      for (const line of (await r.text()).split("\n")) {
        if (!line) continue;
        try { const m = JSON.parse(line); if (m.event === "message") parseMsg(m.message).forEach(e => { if (e && e.i) inWindow.add(e.i); incoming.push(e); }); } catch {}
      }
      fresh.push(...merge(clubId, incoming)); ok = true;
      await reseed(clubId, inWindow);
    } catch (e) { /* ntfy down: Firebase alone is enough */ }
    setOnline(ok);
    if (fresh.length) announce(clubId, fresh);
    return fresh;
    } finally { delete pulling[clubId]; }
  })());
}
// Re-send what the topic has forgotten: the club's settings, every pick, and everything from the
// current and previous week. Older chat stays on members' devices.
async function reseed(clubId, inWindow) {
  const s = derive(clubId), keepFrom = s.cur - 1;
  const all = Object.values(evs(clubId)).filter(e => !e.gone);
  const latestMeta = all.filter(e => e.k === "meta").sort((a, b) => b.t - a.t)[0];
  const want = all.filter(e => e === latestMeta || e.k === "pick" || e.k === "unpick" || e.k === "wl" || e.k === "wldrop" || e.k === "saw" || e.k === "sug" || e.k === "sugdrop" || e.k === "acc" || e.k === "fix" || e.k === "film" || e.k === "unlist" || e.k === "pin" || e.k === "rx" || (e.k === "list" && s.clists.get(e.lid)?.pv === e.pv) || e.k === "in" || e.k === "odate" || e.k === "ospot" || (e.tr === "m" && (e.k === "nom" || e.k === "drop")) || (e.k === "say" && e.sk) || (e.k !== "meta" && e.r >= keepFrom));
  const missing = want.filter(e => !inWindow.has(e.i)).sort((a, b) => a.t - b.t);
  if (!missing.length) return;
  try { await send(clubId, missing, true); } catch {}
}

let es = null, esClub = null;
function live() {
  const c = active();
  const want = c && me && document.visibilityState === "visible" ? c.id : null;
  if (want === esClub) return;
  fsLive(want);
  if (es) { es.close(); es = null; }
  esClub = want;
  if (!want || !("EventSource" in window)) return;
  es = new EventSource(`${NTFY}/${topic(want)}/sse`);
  es.onmessage = ev => {
    try {
      const m = JSON.parse(ev.data);
      if (m.event && m.event !== "message") return;
      const fresh = merge(want, parseMsg(m.message));
      if (fresh.length) { announce(want, fresh); render(); }
    } catch {}
  };
  es.onopen = () => setOnline(true);
}
let online = true;
function setOnline(v) { if (online === v) return; online = v; const n = $("clubOffline"); if (n) n.hidden = v; }

async function act(kind, fields = {}, news) {
  // v329: a fresh log always lands where you can see it: Wall filters that would hide it are cleared.
  if (kind === "saw" && fields.v && fields.m) try { mwWhen = fields.old ? "old" : "now"; LS.set("marqueeWallWhen", mwWhen); } catch {}
  if (kind === "saw" && fields.v && !fields.old && fields.m) { try { if (arScope === "fr") arScope = "all"; arQ = ""; arGen.clear(); arMin = 0; arSent = false; mwTips = false; if (!kindOk(mwType, fields.m)) mwType = "all"; } catch {} }
  const c = active(); if (!c || !me) return;
  const s = derive(c.id);
  const e = { i: rand(10), k: kind, a: me.id, n: me.name, t: now(), r: s.cur, ...fields };
  merge(c.id, [e]); markRead(); render();
  try {
    await send(c.id, [e]);
    if (news) { post({ topic: newsTopic(c.id), title: `${s.name || "Movie club"}: ${news.title}`, message: news.body || "Tap to open the club.", click: APP_URL + "?view=" + (news.view || "club"), tags: ["clapper"] }).catch(() => {}); pushNews(s, news); }
  } catch { M.toast("Saved here. It'll reach the club when you're back online."); }
}

// Many events at once (e.g. a whole IMDb watchlist): one merge, one redraw, one send.
async function actMany(items, news) {
  const c = active(); if (!c || !me || !items.length) return;
  const s = derive(c.id), t = now();
  const list = items.map(([kind, fields], i) => ({ i: rand(10), k: kind, a: me.id, n: me.name, t: t + i, r: s.cur, ...fields }));
  merge(c.id, list); markRead(); render();
  try {
    await send(c.id, list);
    if (news) { post({ topic: newsTopic(c.id), title: `${s.name || "Movie club"}: ${news.title}`, message: news.body || "Tap to open the club.", click: APP_URL + "?view=" + (news.view || "club"), tags: ["clapper"] }).catch(() => {}); pushNews(s, news); }
  } catch { M.toast("Saved here. It'll reach the club when you're back online."); }
}

// Push notifications (when Marquee is closed) go through push.js: a queue in Firestore that a GitHub job sends every few minutes.
const realIds = s => [...s.members.keys()].filter(id => id !== me.id && !id.startsWith("demo_"));
function pushNews(s, news) {
  const to = (news.to || realIds(s)).filter(id => id !== me.id && !id.startsWith("demo_"));
  if (!to.length || !window.MarqueePush) return;
  window.MarqueePush.send({ to, title: `${s.name || "Movie club"}: ${news.title}`, body: news.body || "Tap to open the club.", ...(news.view ? { url: "./?view=" + news.view } : {}), ...(news.at ? { at: news.at } : {}), ...(news.id ? { id: news.id } : {}) });
}

// Banner labels shrink until they fit their tile (long words like WATCHLIST in narrow desktop columns), instead of spilling into the next tile.
function fitPicks() {
  document.querySelectorAll("#clubView .wl-pick .pulp-head, #leadView .wl-pick .pulp-head, #cineView .wl-pick .pulp-head").forEach(h => {
    for (const sel of [".bang", ".chapter"]) { const x = h.querySelector(sel); if (!x || !x.offsetParent) continue; x.style.fontSize = ""; x.style.letterSpacing = "";
      let fs = parseFloat(getComputedStyle(x).fontSize), room = h.clientWidth - 12;
      if (sel === ".chapter" && x.scrollWidth > room) x.style.letterSpacing = ".02em";
      for (let i = 0; i < 12 && x.scrollWidth > room && fs > (sel === ".bang" ? 9 : 8); i++) { fs -= 1; x.style.fontSize = fs + "px"; } }
  });
}
addEventListener("resize", () => requestAnimationFrame(fitPicks));
document.addEventListener("marquee:view", () => setTimeout(fitPicks, 30));
document.addEventListener("mq-install", () => { if (lastState && !document.querySelector(".nudge.inst")) renderClub(); });
// ---------- unread badge & alerts ----------
const readKey = id => "marqueeClubRead_" + id;
function unread(clubId) {
  const since = LS.get(readKey(clubId), 0);
  return Object.values(evs(clubId)).filter(e => e.a !== me?.id && e.t > since && (e.k === "say" || e.k === "nom" || e.k === "pick")).length;
}
function markRead() { const c = active(); if (c && document.body.dataset.view === "club") LS.set(readKey(c.id), now()); badge(); }
function badge() {
  const n = me ? clubs().reduce((a, c) => a + unread(c.id), 0) : 0;
  let f = 0; try { const st = me && active() ? lastState : null; f = st ? sugForMe(st).filter(g => sugNew(st, g)).length : 0; } catch {}
  const t = n + f; // the same count on the phone tab and the desktop sidebar: new tips + unread comments
  document.querySelectorAll(".club-badge, .fy-badge").forEach(b => { b.hidden = !t; b.textContent = t > 9 ? "9+" : t; });
}
function announce(clubId, fresh) {
  const others = fresh.filter(e => e.a !== me?.id && now() - e.t < 36e5 * 6);
  if (!others.length) { badge(); return; }
  if (document.body.dataset.view !== "club" || document.visibilityState !== "visible") {
    const p = others.find(e => e.k === "pick"), say = others.filter(e => e.k === "say").pop(), nom = others.find(e => e.k === "nom");
    const msg = p ? `Next movie: ${p.m.n}` : say ? `${say.n}: ${say.x.slice(0, 60)}` : nom ? `${nom.n} nominated ${nom.m.n}` : "";
    if (msg) M.toast(msg);
  }
  markRead();
}

// ---------- links ----------
const inviteUrl = c => `${APP_URL}?club=${b64({ c: c.id, n: c.name, d: c.day })}`;
let pendingInvite = (() => {
  const q = new URLSearchParams(location.search), v = q.get("club");
  if (!v) return null;
  history.replaceState(null, "", location.pathname); M.setView("club");
  try { const p = unb64(v); if (typeof p.c === "string" && /^[a-z0-9]{8,32}$/.test(p.c)) return { id: p.c, name: String(p.n || "Movie club").slice(0, 40), day: +p.d || 0 }; } catch {}
  M.toast("That club link looks broken. Ask for a new one."); return null;
})();
async function shareText(text, url) {
  if (navigator.share) { try { await navigator.share({ text, url }); return; } catch (e) { if (e?.name === "AbortError") return; } }
  try { await navigator.clipboard.writeText(url ? text + " " + url : text); M.toast("Copied. Paste it in your group chat."); }
  catch { prompt("Copy this and send it to your group:", url ? text + " " + url : text); }
}
function nightAfter(t, day) {
  const d = new Date(t); d.setHours(12, 0, 0, 0);
  const add = (day - d.getDay() + 7) % 7 || 7;
  d.setDate(d.getDate() + add);
  return d;
}
const nightLabel = d => d.toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "short" });

// ---------- search sheet ----------
async function tmSearch(text) {
  // An IMDb or TMDB link (or tt-id) finds that exact title; otherwise films and series are searched separately too,
  // so a small film doesn't get pushed out by a series with the same name.
  const tl = text.match(/themoviedb\.org\/(movie|tv)\/(\d+)/i), il = text.match(/(tt\d{5,})/i);
  let raw;
  if (tl) { const j = await M.tm(`/${tl[1].toLowerCase()}/${tl[2]}`); raw = [{ ...j, media_type: tl[1].toLowerCase() }]; }
  else if (il) { const f = await M.tm("/find/" + il[1], { external_source: "imdb_id" }); raw = [...(f.movie_results || []).map(x => ({ ...x, media_type: "movie" })), ...(f.tv_results || []).map(x => ({ ...x, media_type: "tv" }))]; }
  else {
    const [d, dm, dt] = await Promise.all([M.tm("/search/multi", { query: text, include_adult: "false" }), M.tm("/search/movie", { query: text, include_adult: "false" }).catch(() => ({})), M.tm("/search/tv", { query: text, include_adult: "false" }).catch(() => ({}))]);
    const seenK = new Set(); raw = [];
    for (const x of [...(d.results || []), ...(dm.results || []).slice(0, 4).map(x => ({ ...x, media_type: "movie" })), ...(dt.results || []).slice(0, 4).map(x => ({ ...x, media_type: "tv" }))]) { const k = x.media_type + ":" + x.id; if (!seenK.has(k)) { seenK.add(k); raw.push(x); } }
  }
  return raw.filter(x => x.media_type === "movie" || x.media_type === "tv").slice(0, 16)
    .map(x => ({ t: x.media_type, i: x.id, n: x.title || x.name, y: (x.release_date || x.first_air_date || "").slice(0, 4), p: x.poster_path || "" }));
}
// ---------- v328/v329: games (RAWG) and books & comics (Open Library, Google Books as backup) ----------
const RAWG_KEY = "c46c47332bd746b8a0e711f464512d02"; // free key; visible in the app like the TMDB key, data shown with a "from RAWG" link
const jget = async u => { const r = await fetch(u); if (!r.ok) throw new Error(r.status); return r.json(); };
const comicish = xs => (xs || []).some(x => /comic|graphic novel|bande dessin|stripverhaal|manga|strips/i.test(x));
const https = u => String(u || "").replace(/^http:/, "https:").replace(/&edge=curl/, "");
const gameM = x => ({ t: "game", i: x.id, n: x.name, y: (x.released || "").slice(0, 4), p: https(x.background_image || "").replace("/media/games/", "/media/crop/600/400/games/"), a: (x.parent_platforms || []).map(p => p.platform?.name).filter(Boolean).slice(0, 3).join(", "), r: x.metacritic ? x.metacritic / 10 : 0 });
const olM = (x, kind) => ({ t: kind || (comicish(x.subject) ? "comic" : "book"), i: String(x.key || "").replace("/works/", ""), n: x.title, y: x.first_publish_year ? String(x.first_publish_year) : "", p: x.cover_i ? `https://covers.openlibrary.org/b/id/${x.cover_i}-M.jpg` : "", a: (x.author_name || [])[0] || "", r: x.ratings_average ? Math.round(x.ratings_average * 20) / 10 : 0 });
const gbM = (x, kind) => { const v = x.volumeInfo || {}; return { t: kind || (comicish(v.categories) ? "comic" : "book"), i: "gb_" + x.id, n: v.title + (v.subtitle && v.subtitle.length < 30 ? ": " + v.subtitle : ""), y: (v.publishedDate || "").slice(0, 4), p: https(v.imageLinks?.thumbnail || ""), a: (v.authors || [])[0] || "", r: v.averageRating ? v.averageRating * 2 : 0 }; };
// v334: PC and consoles only (user: no mobile games). RAWG parent platforms 1 PC, 2 PlayStation, 3 Xbox, 7 Nintendo, 5 Mac, 6 Linux; 4 iOS and 8 Android are left out.
const RAWG_PF = [1, 2, 3, 7, 5, 6];
const pcOrConsole = g => !g?.parent_platforms?.length || !g.parent_platforms.every(p => [4, 8].includes(p.platform?.id)); // mobile-only titles drop out
const RAWG = async (path, q) => { const j = await jget(`https://api.rawg.io/api/${path}?key=${RAWG_KEY}&${q}${path === "games" && !/(^|&)search=/.test(q) ? `&parent_platforms=${RAWG_PF.join(",")}` : ""}`); if (j && Array.isArray(j.results)) j.results = j.results.filter(pcOrConsole); return j; };
// v339: search asks RAWG without a platform filter (brand-new games often have no platforms yet, so they'd vanish); mobile-only titles are still dropped. Nothing found = retry with the exact title.
async function gameSearch(text) { let r = (await RAWG("games", `search=${encodeURIComponent(text)}&page_size=12`)).results || [];
  if (!r.length) r = (await RAWG("games", `search=${encodeURIComponent(text)}&search_precise=true&search_exact=true&page_size=12`)).results || [];
  return r.map(gameM); }
// v328: comic series (Philémon, Kuifje, Suske en Wiske…) come from Wikidata, with a cover from Wikipedia; they can be logged as a whole, like a TV series.
const WD = "https://www.wikidata.org/w/api.php?format=json&origin=*&";
const wdFile = f => f ? `https://commons.wikimedia.org/wiki/Special%3AFilePath/${encodeURIComponent(f.replace(/ /g, "_")).replace(/[()'!*]/g, c => "%" + c.charCodeAt(0).toString(16).toUpperCase())}?width=300` : "";
const comicSeries = text => wdSearch(text, /strip|comic|bande dessin|\bBD\b|manga|album/i, "comic", "Series");
// v330: board games come from Wikidata too (BoardGameGeek needs an approved token now).
const boardSearch = text => wdSearch(text, /board game|bordspel|jeu de soci|tabletop|card game|kaartspel|gezelschapsspel|brettspiel|dice game|party game/i, "board", "");
async function wdSearch(text, re, kind, tag) {
  const ls = ["nl", "fr", "en"], hits = (await Promise.all(ls.map(l => jget(`${WD}action=wbsearchentities&type=item&limit=15&language=${l}&uselang=${l}&search=${encodeURIComponent(text)}`).catch(() => ({}))))).flatMap(j => j.search || []);
  const ids = [...new Set(hits.filter(h => re.test(h.description || "")).map(h => h.id))].slice(0, 8); if (!ids.length) return [];
  const ents = (await jget(`${WD}action=wbgetentities&props=labels|descriptions|claims|sitelinks&languages=nl|fr|en&ids=${ids.join("|")}`)).entities || {};
  const out = [];
  for (const id of ids) { const e = ents[id]; if (!e) continue; const lab = o => o?.nl?.value || o?.fr?.value || o?.en?.value || "", c = k => e.claims?.[k]?.[0]?.mainsnak?.datavalue?.value;
    const y = String(c("P571")?.time || c("P580")?.time || c("P577")?.time || "").slice(1, 5);
    let p = wdFile(c("P18") || c("P154") || c("P3896"));
    if (!p) { const sl = ["frwiki", "enwiki", "nlwiki"].find(w => e.sitelinks?.[w]); if (sl) try { const t = e.sitelinks[sl].title, j = await jget(`https://${sl.slice(0, 2)}.wikipedia.org/w/api.php?action=query&prop=pageimages&piprop=thumbnail&pithumbsize=300&format=json&origin=*&titles=${encodeURIComponent(t)}`); p = https(Object.values(j.query?.pages || {})[0]?.thumbnail?.source || ""); } catch {} }
    out.push({ t: kind, i: "wd_" + id, n: lab(e.labels), y: /^\d{4}$/.test(y) ? y : "", p, a: tag }); }
  return out.filter(m => m.n);
}
async function bookSearch(text, kind) {
  // kind "book" or "comic" = what the user picked; "" (All) guesses comic from the subjects.
  // v328: Comics search = Wikidata comic series first, then Google Books limited to comics, then Open Library.
  const comic = kind === "comic", q = encodeURIComponent(text);
  const [ser, gb, ol] = await Promise.all([comic ? comicSeries(text).catch(() => []) : [],
    jget(`https://www.googleapis.com/books/v1/volumes?q=${q}${comic ? "+subject:comics" : ""}&maxResults=20&printType=books`).catch(() => ({})),
    jget(`https://openlibrary.org/search.json?q=${q}&limit=12&fields=key,title,author_name,first_publish_year,cover_i,subject,ratings_average`).catch(() => ({}))]);
  const out = [], seen = new Set(), add = m => { const k = seenKey(m.n) + "|" + seenKey(m.a); if (!m.n || seen.has(k)) return; seen.add(k); out.push(m); };
  const gbl = (gb.items || []).map(x => gbM(x, kind)), oll = (ol.docs || []).map(x => olM(x, kind));
  for (const m of comic ? [...gbl, ...oll.filter(m => comicish((ol.docs || []).find(x => String(x.key).endsWith(m.i))?.subject))] : [...oll, ...gbl]) add(m);
  const books = out.filter(m => /^[\w-]{1,40}$/.test(m.i)).sort((a, b) => !!b.p - !!a.p);
  return [...ser, ...books].slice(0, 20);
}
// One search for every kind: All mixes films/series with a few games and books.
async function anySearch(text, kind = "all") {
  if (kind === "game") return gameSearch(text);
  if (kind === "book" || kind === "comic") return bookSearch(text, kind);
  if (kind === "board") return boardSearch(text);
  if (kind === "movie" || kind === "tv") return tmSearch(text);
  const [t, g, b, bg] = await Promise.all([tmSearch(text).catch(() => []), gameSearch(text).catch(() => []), bookSearch(text, "").catch(() => []), boardSearch(text).catch(() => [])]);
  return [...t.slice(0, 10), ...g.slice(0, 4), ...b.slice(0, 4), ...bg.slice(0, 3)];
}
const linkOf = m => String(m.i).startsWith("mn_") ? [`https://duckduckgo.com/?q=${encodeURIComponent(`${m.n} ${TK[kindOf(m)]?.l || ""}`.trim())}`, "Search"] : String(m.i).startsWith("wd_") ? [`https://www.wikidata.org/wiki/Special:GoToLinkedPage/nlwiki/${encodeURIComponent(String(m.i).slice(3))}`, "Wikipedia"] : m.t === "game" ? [`https://rawg.io/games/${encodeURIComponent(m.i)}`, "RAWG"] : (m.t === "book" || m.t === "comic") ? (String(m.i).startsWith("wd_") ? [`https://www.wikidata.org/wiki/Special:GoToLinkedPage/nlwiki/${encodeURIComponent(String(m.i).slice(3))}`, "Wikipedia"] : String(m.i).startsWith("gb_") ? [`https://books.google.com/books?id=${encodeURIComponent(String(m.i).slice(3))}`, "Google Books"] : [`https://openlibrary.org/works/${encodeURIComponent(m.i)}`, "Open Library"]) : [imdbUrl(m), "IMDb"];
async function otherInfo(m) {
  const strip = h => String(h || "").replace(/<br\s*\/?>/gi, "\n").replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;/g, "'").trim();
  if (String(m.i).startsWith("mn_")) return { genres: "", len: "", rate: "", votes: 0, src: "", by: m.a || "", cast: "", plot: "Added by name.", trailer: "", bd: "" }; // v339: a title added by hand has no online info
  if (m.t === "game") { const j = await jget(`https://api.rawg.io/api/games/${encodeURIComponent(m.i)}?key=${RAWG_KEY}`);
    return { genres: (j.genres || []).map(g => g.name).slice(0, 3).join(", "), len: j.playtime ? `about ${j.playtime}h to play` : "", rate: j.metacritic ? (j.metacritic / 10).toFixed(1) : "", votes: 0, src: "Metacritic",
      by: (j.developers || []).map(d => d.name).slice(0, 2).join(" & "), cast: (j.platforms || []).map(p => p.platform?.name).filter(Boolean).slice(0, 5).join(", "), castL: "On", plot: strip(j.description_raw || j.description).slice(0, 1200), trailer: "", bd: https(j.background_image_additional || j.background_image || ""), gl: (j.genres || []).map(g => g.name) }; }
  if (String(m.i).startsWith("wd_")) { const id = String(m.i).slice(3), e = ((await jget(`${WD}action=wbgetentities&props=sitelinks|claims&ids=${id}`)).entities || {})[id] || {};
    const sl = ["nlwiki", "frwiki", "enwiki"].find(w => e.sitelinks?.[w]); let plot = "", bd = "";
    if (sl) try { const j = await jget(`https://${sl.slice(0, 2)}.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(e.sitelinks[sl].title.replace(/ /g, "_"))}`); plot = j.extract || ""; } catch {}
    const ids = (e.claims?.P50 || e.claims?.P170 || e.claims?.P287 || e.claims?.P178 || []).map(c => c.mainsnak?.datavalue?.value?.id).filter(Boolean).slice(0, 2); let by = "";
    if (ids.length) try { const ents = (await jget(`${WD}action=wbgetentities&props=labels&languages=nl|fr|en&ids=${ids.join("|")}`)).entities || {}; by = ids.map(i => (l => l?.nl?.value || l?.fr?.value || l?.en?.value)(ents[i]?.labels)).filter(Boolean).join(" & "); } catch {}
    const n = (e.claims?.P1113 || [])[0]?.mainsnak?.datavalue?.value?.amount;
    if (m.t === "board") { const q = k => +((e.claims?.[k] || [])[0]?.mainsnak?.datavalue?.value?.amount || 0), lo = q("P1872"), hi = q("P1873"), mins = q("P2047");
      const pl = lo && hi ? (lo === hi ? `${lo} players` : `${lo}–${hi} players`) : lo ? `${lo}+ players` : "";
      return { genres: "", len: [pl, mins ? `${mins} min` : ""].filter(Boolean).join(", "), rate: "", votes: 0, src: "Wikipedia", by, cast: "", plot: plot.slice(0, 1200), trailer: "", bd, gl: ["Board game"] }; }
    return { genres: "Comic series", len: n ? `${+n} albums` : "", rate: "", votes: 0, src: "Wikipedia", by, cast: "", plot: plot.slice(0, 1200), trailer: "", bd, gl: ["Comic series"] }; }
  if (String(m.i).startsWith("gb_")) { const v = (await jget(`https://www.googleapis.com/books/v1/volumes/${encodeURIComponent(String(m.i).slice(3))}`)).volumeInfo || {};
    const cats = [...new Set((v.categories || []).flatMap(c => c.split(" / ")).filter(c => c !== "Fiction" && c !== "General"))];
    return { genres: cats.slice(0, 3).join(", "), len: v.pageCount ? `${v.pageCount} pages` : "", rate: v.averageRating ? (v.averageRating * 2).toFixed(1) : "", votes: v.ratingsCount || 0, src: "Google Books", by: (v.authors || []).slice(0, 2).join(" & "), cast: v.publisher || "", castL: "Published by", plot: strip(v.description).slice(0, 1200), trailer: "", bd: "", gl: cats }; }
  const j = await jget(`https://openlibrary.org/works/${encodeURIComponent(m.i)}.json`), d = typeof j.description === "string" ? j.description : j.description?.value || "";
  const subs = (j.subjects || []).filter(x => x.length < 24 && !/^(fiction|general|accessible book|protected daisy|in library|large type)/i.test(x));
  return { genres: subs.slice(0, 3).join(", "), len: "", rate: m.r ? (+m.r).toFixed(1) : "", votes: 0, src: "Open Library", by: m.a || "", cast: "", plot: strip(d).replace(/\s*\(\[source\][^)]*\)/g, "").slice(0, 1200), trailer: "", bd: "", gl: subs };
}
// Tap a face in the club header: that person's ratings, next to yours.
let psSort = "top";
function openPerson(id) {
  const draw = () => {
    const s = lastState, p = s.members.get(id); if (!p) return bg.remove();
    const mine = id === me.id, name = mine ? "You" : p.name;
    const rs = Object.entries(s.saw).map(([sk, mp]) => { const x = mp.get(id); if (!x?.v || !x.s) return null; const m = titleBySk(s, sk) || x.m; if (!m) return null; const y = mp.get(me.id); return { m, x, my: !mine && y?.v ? y.s : 0 }; }).filter(Boolean)
      .sort(psSort === "low" ? (a, b) => a.x.s - b.x.s || a.m.n.localeCompare(b.m.n) : psSort === "recent" ? (a, b) => (b.x.at || 0) - (a.x.at || 0) : psSort === "split" ? (a, b) => (b.my ? Math.abs(b.x.s - b.my) : -1) - (a.my ? Math.abs(a.x.s - a.my) : -1) : (a, b) => b.x.s - a.x.s || a.m.n.localeCompare(b.m.n));
    const avg = rs.length ? rs.reduce((t, r) => t + r.x.s, 0) / rs.length : 0, ag = mine ? null : agreeOf(s, me.id, id), seen = Object.values(s.saw).filter(mp => mp.get(id)?.v).length;
    const seg = (opts) => `<div class="seg">${opts.map(([k, l]) => `<button class="${k === psSort ? "on" : ""}" data-pss="${k}">${l}</button>`).join("")}</div>`;
    bg.querySelector(".sheet").innerHTML = `<div class="ps-head">${avatar(p.name, false, id === me.id ? "var(--me-c)" : frCol(s, id))}<div><h3>${esc(mine ? `${p.name} (you)` : p.name)}</h3><small class="hint">${seen} seen · ${rs.length} rated${avg ? ` · average ${sc10(avg)}` : ""}</small></div></div>
      ${ag ? (() => { const both = Object.entries(s.saw).map(([sk, mp]) => ({ sk, a: mp.get(me.id), b: mp.get(id) })).filter(x => x.a?.v && x.b?.v && x.a.s && x.b.s), love = both.filter(x => x.a.s >= 4 && x.b.s >= 4).sort((p, q) => (q.a.s + q.b.s) - (p.a.s + p.b.s))[0], sp = ag.split, tn = sk => titleBySk(s, sk)?.n || "";
        const word = ag.pct >= 85 ? "Taste twins" : ag.pct >= 70 ? "Same wavelength" : ag.pct >= 55 ? "Sometimes agree" : "Opposites";
        return `<div class="tm"><div class="tm-top"><b class="tm-pct">${ag.pct}%</b><div><b>${word}</b><small class="hint">You and ${esc(p.name)} on ${ag.n} films you both rated</small></div></div><div class="tm-bar"><i style="width:${ag.pct}%"></i></div>
          ${love ? `<small class="tm-l">💛 You both loved <b>${esc(tn(love.sk))}</b> (you ${starStr(love.a.s)}, ${esc(p.name)} ${starStr(love.b.s)})</small>` : ""}${sp ? `<small class="tm-l">⚡ Biggest split: <b>${esc(tn(sp.sk))}</b> (you ${starStr(sp.a)}, ${esc(p.name)} ${starStr(sp.b)})</small>` : ""}</div>`; })() : !mine ? `<p class="mw-ag hint">🤝 Rate 3 films you've both seen to see how much you agree.</p>` : ""}
      ${rs.length > 1 ? seg([["top", "Top"], ["low", "Lowest"], ["recent", "Recent"], ...(mine ? [] : [["split", "We differ"]])]) : ""}
      <div class="ps-list">${rs.map(r => `<div class="ps-i" data-psopen="${esc(key(r.m))}">${poster(coverOf(r.m), "w92")}<div class="body"><b>${esc(r.m.n)}${r.m.y ? ` <small>${esc(r.m.y)}</small>` : ""}</b>${r.x.x ? `<small class="hint">“${esc(r.x.x)}”</small>` : ""}${r.my ? `<small class="hint">You: <span class="stars">${starStr(r.my, true)}</span></small>` : ""}</div><div class="cr-avg"><b>★ ${sc10(r.x.s)}</b></div></div>`).join("") || `<p class="hint">${esc(name)} hasn't rated anything yet.</p>`}</div>
      <button data-x>Close</button>`;
  };
  const bg = el(`<div class="sheet-bg"><div class="sheet ps-sheet" role="dialog" aria-label="Ratings"></div></div>`);
  document.body.appendChild(bg); draw();
  bg.addEventListener("click", e => {
    if (e.target === bg || e.target.closest("[data-x]")) return bg.remove();
    const so = e.target.closest("[data-pss]"); if (so) { psSort = so.dataset.pss; draw(); return; }
    const o = e.target.closest("[data-psopen]"); if (o) { const m = findTitle(lastState, o.dataset.psopen); if (m) { bg.remove(); openTitle(lastState, m); } }
  });
}
document.addEventListener("click", e => { const f = e.target.closest?.("[data-person]"); if (f && lastState) openPerson(f.dataset.person); });
// Welcome for a friend who just joined: step 1 was their name; step 2 tick films they've seen; step 3 add a few to their watchlist.
let welcomeDue = false;
async function openWelcome(c) {
  LS.set("marqueeWelcomed_" + c.id, true); welcomeDue = true;
  // The welcome steps come first: if the tour already started, take it down; it starts again once the welcome is done.
  document.querySelectorAll(".tour-veil, .tour-tip").forEach(x => x.remove()); document.querySelectorAll(".tour-on").forEach(x => x.classList.remove("tour-on"));
  const s = derive(c.id), uniq = a => a.filter((m, i) => m && a.findIndex(o => key(o) === key(m)) === i);
  const clubSeen = Object.entries(s.saw).flatMap(([sk, mp]) => [...mp.entries()].filter(([id, x]) => id !== me.id && x.v && !x.imp).map(() => titleBySk(s, sk)));
  const clubWant = [...s.wl.values()].filter(w => [...w.adders.keys()].some(id => id !== me.id)).map(w => w.m);
  const tmList = async (path, t) => { try { const j = await M.tm(path); return (j.results || []).filter(x => x.poster_path).map(x => ({ t: x.media_type || t, i: x.id, n: x.title || x.name, y: (x.release_date || x.first_air_date || "").slice(0, 4), p: x.poster_path })).filter(m => m.t === "movie" || m.t === "tv"); } catch { return []; } };
  const bg = el(`<div class="sheet-bg"><div class="sheet wel-sheet" role="dialog" aria-label="Welcome"><div class="wel-body"><p class="hint">Loading…</p></div></div></div>`);
  document.body.appendChild(bg);
  const [top, trend] = await Promise.all([tmList("/movie/top_rated", "movie"), tmList("/trending/all/week", "movie")]);
  const seenPool = uniq([...clubSeen, ...top]).slice(0, 24), wantPool = uniq([...clubWant, ...trend, ...top.slice(12)]).slice(0, 24);
  const seen = new Set(), want = new Set(), body = bg.querySelector(".wel-body");
  const grid = (pool, set, attr) => `<div class="wl-grid wl-rows">${pool.map((m, i) => `<button class="wl-row wel-r${set.has(i) ? " on" : ""}" ${attr}="${i}">${poster(coverOf(m), "w92")}<span class="body"><b>${esc(m.n)}${m.y ? ` <small>${esc(m.y)}</small>` : ""}</b><i class="wel-tick">${set.has(i) ? "✓" : "＋"}</i></span></button>`).join("")}</div>`;
  const step = n => {
    if (n === 2) body.innerHTML = `<small class="wel-step">Step 2 of 3</small><h3>Welcome to ${esc(s.name || c.name)}, ${esc(me.name)}! 🍿</h3><p class="hint">Tap the films you've already seen. It helps the club suggest the right things and shows how much your taste matches.</p>${grid(seenPool, seen, "data-ws")}<div class="wel-nav"><button data-wskip>Skip</button><button class="primary" data-wnext>Next${seen.size ? ` (${seen.size} seen)` : ""}</button></div>`;
    else body.innerHTML = `<small class="wel-step">Step 3 of 3</small><h3>What do you want to watch?</h3><p class="hint">Add a few to Up next. The ones your friends want too are at the top.</p>${grid(wantPool.filter(m => !seenPool.some((o, i) => seen.has(i) && key(o) === key(m))), want, "data-ww")}<div class="wel-nav"><button data-wback>Back</button><button class="primary" data-wdone>Done${want.size ? ` (${want.size} added)` : ""}</button></div>`;
  };
  let wantShown = [];
  bg.addEventListener("click", e => {
    const a = e.target.closest("[data-ws]"); if (a) { const i = +a.dataset.ws; seen.has(i) ? seen.delete(i) : seen.add(i); const y = bg.querySelector(".sheet").scrollTop; step(2); bg.querySelector(".sheet").scrollTop = y; return; }
    const b = e.target.closest("[data-ww]"); if (b) { const i = +b.dataset.ww; want.has(i) ? want.delete(i) : want.add(i); const y = bg.querySelector(".sheet").scrollTop; step(3); bg.querySelector(".sheet").scrollTop = y; return; }
    if (e.target.closest("[data-wnext]") || e.target.closest("[data-wskip]")) { if (e.target.closest("[data-wskip]")) seen.clear(); step(3); bg.querySelector(".sheet").scrollTop = 0; return; }
    if (e.target.closest("[data-wback]")) { step(2); return; }
    if (e.target.closest("[data-wdone]")) {
      wantShown = wantPool.filter(m => !seenPool.some((o, i) => seen.has(i) && key(o) === key(m)));
      const evs2 = [...[...seen].map(i => seenPool[i]).map(m => ["saw", { sk: skOf(m), v: 1, old: 1, m }]), ...[...want].map(i => wantShown[i]).map(m => ["wl", { m }])];
      bg.remove(); welcomeDue = false; if (evs2.length) actMany(evs2, null); setTimeout(maybeTour, 1200);
      M.toast(`You're all set${seen.size ? ` · ${seen.size} seen` : ""}${want.size ? ` · ${want.size} on Up next` : ""}. Enjoy the club!`); render();
    }
  });
  step(2);
}
// Activity: what friends did lately (watched, reviews, comments, suggestions, outings, shared lists), newest first.
const actKey = id => "marqueeActRead_" + id;
function activity(s, clubId) {
  const E = oneId(sameNameRepair(Object.values(evs(clubId)).filter(e => !e.gone))).filter(e => e.a !== me?.id && now() - e.t < 864e5 * 30).sort((a, b) => a.t - b.t);
  const burst = new Set(); { const per = {}; for (const e of E) if (e.k === "saw" && e.v) (per[e.a] ||= []).push(e);
    for (const xs of Object.values(per)) for (let i = 0, j = 0; i < xs.length; i = j) { j = i + 1; while (j < xs.length && xs[j].t - xs[j - 1].t <= 5) j++; if (j - i >= 5) for (let k = i; k < j; k++) burst.add(xs[k]); } }
  const out = [], tOf = e => e.m || (e.sk ? titleBySk(s, e.sk) : null);
  for (const e of E) {
    const m = tOf(e), who = e.n || s.members.get(e.a)?.name || "Someone";
    // Only what is aimed at you: logs and chatter already show on the wall.
    if (false) ;
    else if (e.k === "rx" && e.e && m && (s.saw[e.sk]?.get(me.id)?.v || s.sugs.some(g => g.a === me.id && key(g.m) === key(m)))) out.push({ t: e.t, who, m, ic: e.e, txt: `reacted to your <b>${esc(m.n)}</b>` });
    else if (e.k === "say" && m && e.sk && (s.saw[e.sk]?.get(me.id)?.v || (s.talk[e.sk] || []).some(x => x.a === me.id))) out.push({ t: e.t, who, m, ic: "💬", txt: `on <b>${esc(m.n)}</b>`, x: e.x });
    else if (e.k === "sug" && m && e.a !== me.id && (!e.pv || (e.to || []).includes(me.id))) out.push({ t: e.t, who, m, ic: e.pv ? "📨" : "👍", txt: e.pv ? `sent you <b>${esc(m.n)}</b>` : `recommends <b>${esc(m.n)}</b> to the club` });
    else if (e.k === "list" && !e.pt) out.push({ t: e.t, who, ic: "📋", txt: `shared a list: <b>${esc(e.name || "a list")}</b>`, list: e.lid });
  }
  return out.reverse().slice(0, 80);
}
function actNew(s) { const c = active(); if (!c || !s) return 0; const since = LS.get(actKey(c.id), 0); return activity(s, c.id).filter(a => a.t > since).length; }
function openActivity() {
  const c = active(), s = lastState; if (!c || !s) return;
  const since = LS.get(actKey(c.id), 0), list = activity(s, c.id); LS.set(actKey(c.id), now());
  let day = "";
  const rows = list.map((a, i) => { const d = iso(new Date(a.t)), head = d !== day ? `<h4 class="wl-sec">${esc(d === iso(new Date()) ? "Today" : d === isoAdd(iso(new Date()), -1) ? "Yesterday" : new Date(a.t).toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" }))}</h4>` : ""; day = d;
    return `${head}<div class="act-i${a.t > since ? " new" : ""}" data-ai="${i}">${a.m ? poster(coverOf(a.m), "w92") : `<span class="act-ic">${a.ic}</span>`}<div class="body"><span><b>${esc(a.who)}</b> ${a.txt}</span>${a.x ? `<small class="hint">“${esc(a.x)}”</small>` : ""}<small class="hint">${a.ic} ${esc(new Date(a.t).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" }))}</small></div></div>`; }).join("");
  const bg = el(`<div class="sheet-bg"><div class="sheet act-sheet" role="dialog" aria-label="What's new"><h3>What's new</h3>
    ${rows || `${empty("🔔", "All quiet on the couch.", "Recommendations, reactions to your logs, replies and cinema plans show up here.")}`}<button data-x>Close</button></div></div>`);
  document.body.appendChild(bg);
  bg.addEventListener("click", e => { if (e.target === bg || e.target.closest("[data-x]")) return bg.remove(); const r = e.target.closest("[data-ai]"); if (!r) return; const a = list[+r.dataset.ai];
    if (a.m) { bg.remove(); openTitle(lastState, a.m); } else if (a.list) { bg.remove(); openListsTab(); } });
  render();
}
// One search for everything: what the club knows about a title (your list, your log, friends) plus anything on TMDB.
let findType = "all"; // v306: All / Films / Series filter in the Add sheet
function openFind() {
  const bg = el(`<div class="sheet-bg"><div class="sheet find-sheet" role="dialog" aria-label="Add a title">
    <div class="find-top"><div class="find-head"><h3>Add a title</h3><button class="find-x" data-x aria-label="Close">✕</button></div>
    <div class="find-mode"></div>
    <input type="search" id="findQ" placeholder="Search a film or series…" autocomplete="off" enterkeyhint="search"></div>
    <div id="findRes"></div></div></div>`);
  document.body.appendChild(bg);
  const close = () => bg.remove(), q = bg.querySelector("#findQ"), res = bg.querySelector("#findRes"), modeEl = bg.querySelector(".find-mode");
  bg.addEventListener("click", e => { if (e.target === bg || e.target.closest("[data-x]")) close(); });
  let timer = 0, seq = 0, items = [];
  const drawMode = () => { modeEl.innerHTML = comicSeg("data-ftype", [["all", "All"], ...KIND_ORDER.filter(k => shelfKinds().includes(k)).map(k => [k, TK[k].pl])], findType); q.placeholder = findType === "all" ? `Search ${{ screen: "a film or series", games: "a game or board game", read: "a book or comic" }[shelf]}…` : `Search a ${TK[findType].l.toLowerCase()}…`; }; // v340: this shelf's kinds only // v327: six tiles, two rows
  modeEl.addEventListener("click", e => { const b = e.target.closest("[data-ftype]"); if (!b) return; const was = findType; findType = b.dataset.ftype; drawMode(); if (!(isTmK(was) && isTmK(findType)) && q.value.trim().length >= 2) q.dispatchEvent(new Event("input")); else redraw(); });
  const isTmK = k => k === "movie" || k === "tv";
  const typeOk = m => kindOk(findType, m) && onShelf(m);
  const known = s => { const out = new Map(), add = m => { if (m?.n && !out.has(key(m))) out.set(key(m), m); };
    for (const w of s.wl.values()) add(w.m); for (const sk of Object.keys(s.saw)) add(titleBySk(s, sk)); for (const g of s.sugs) add(g.m); for (const l of allLists(s)) l.items.forEach(add); return [...out.values()]; };
  const status = (s, m) => {
    const mx = sawMap(s, m).get(me.id), seen = !!mx?.v && (!mx.m || key(mx.m) === key(m)), w = s.wl.get(key(m)), onMine = !!w?.adders.has(me.id);
    const fr = [...sawMap(s, m).entries()].filter(([id, x]) => id !== me.id && x.v && s.members.has(id) && (!x.m || key(x.m) === key(m))).sort((a, b) => (b[1].s || 0) - (a[1].s || 0));
    const want = w ? [...w.adders.keys()].filter(id => id !== me.id && s.members.has(id) && !fr.some(([f]) => f === id)) : [];
    const mine = seen ? frRing(s, me.id, myScore(s, m), myScore(s, m) ? "" : "seen") : ""; // v307: your own ring first, like everywhere else
    const rings = [mine, ...fr.map(([id, x]) => frRing(s, id, x.s, x.s ? "" : "seen")), ...want.map(id => frRing(s, id, 0, "want"))].join("");
    return { seen, onMine, rings };
  };
  // Two clear buttons per title: save it for later, or log it (the next step asks "Just watched or seen before?").
  const btn = (st, i) => `<div class="find-btns">${st.seen ? `<button class="find-go done" data-flog="${i}">✎ Edit my log</button><button class="find-go" data-fnow="${i}">↻ Again</button>`
    : `${st.onMine ? `<button class="find-go on" data-fdrop="${i}">✓ Up next</button>` : `<button class="find-go" data-fadd="${i}">＋ Up next</button>`}<button class="find-go primary" data-fnow="${i}">${K(items[i] || {}).ic} Log</button>`}</div>`;
  const row = (s, m, i) => { const st = status(s, m);
    return `<div class="find-i" data-fi="${i}">${lastState ? posterB(lastState, m) : poster(coverOf(m), "w154")}<div class="body"><b>${esc(m.n)}</b><small class="hint">${[m.y, K(m).l, m.a].filter(Boolean).map(esc).join(" · ")}</small>${st.rings ? `<div class="mw-ppl">${st.rings}</div>` : ""}${btn(st, i)}</div>${(r => r ? `<div class="ar-avg">${rateRing(r)}<small>${esc(rateSrc(m))}</small></div>` : "")(rateOf(m))}</div>`; };
  let redraw = () => {}, lastDraw = null;
  const manK = () => isTmK(findType) ? [] : findType === "all" ? shelfKinds().filter(k => !isTmK(k)) : [findType];
  const manual = () => { const t = q.value.trim(), ks = manK(); return t.length >= 2 && ks.length ? `<div class="find-manual"><small class="hint">Can't find “${esc(t)}”? Add it by name as:</small><div class="wl-frow">${ks.map(k => `<button class="chip" data-fman="${k}">${TK[k].ic} ${esc(TK[k].l)}</button>`).join("")}</div></div>` : ""; }; // v339
  const draw = (local0, remote0) => { const s = lastState, local = local0.filter(typeOk), remote = remote0 && remote0.filter(typeOk); items = [...local, ...(remote || [])]; redraw = () => draw(local0, remote0); lastDraw = [local0, remote0];
    res.innerHTML = (local.length ? `<h4 class="wl-sec">In your club <i>${local.length}</i></h4>${local.map((m, i) => row(s, m, i)).join("")}` : "")
      + (remote === null ? `<p class="hint">Searching…</p>` : remote.length ? `<h4 class="wl-sec">${local.length ? "More results" : "Results"}</h4>${remote.map((m, i) => row(s, m, local.length + i)).join("")}` : local.length ? "" : `<p class="hint">Nothing found. Check the spelling${findType === "movie" || findType === "tv" || findType === "all" ? ", or paste an IMDb link" : ""}.</p>`) + ((remote || []).some(m => !isTm(m)) ? `<p class="hint find-help">Games from <a class="link" href="https://rawg.io" target="_blank" rel="noopener">RAWG</a> · books and comics from Open Library and Google Books · series and board games from Wikidata</p>` : "") + (remote ? manual() : ""); };
  q.addEventListener("input", () => { clearTimeout(timer); const text = q.value.trim(), my = ++seq;
    if (text.length < 2) { drawStart(); return; }
    const lq = text.toLowerCase(), local = known(lastState).filter(m => m.n.toLowerCase().includes(lq)).sort((a, b) => a.n.toLowerCase().indexOf(lq) - b.n.toLowerCase().indexOf(lq) || a.n.localeCompare(b.n)).slice(0, 12);
    draw(local, null);
    timer = setTimeout(async () => { try { const r = await anySearch(text, findType); if (my !== seq) return; const lk = new Set(local.map(key)); draw(local, r.filter(m => !lk.has(key(m)))); } catch { if (my === seq) draw(local, []); } }, 300); });
  res.addEventListener("click", e => {
    const mn = e.target.closest("[data-fman]"); if (mn && lastDraw) { const n = q.value.trim().slice(0, 120), h = [...n].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7).toString(36), m = { t: mn.dataset.fman, i: `mn_${n.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 24) || "x"}_${h}`, n, y: "", p: "" };
      draw(lastDraw[0], [m, ...(lastDraw[1] || []).filter(x => key(x) !== key(m))]); return; }
    const dr = e.target.closest("[data-fdrop]"); if (dr) { const m = items[+dr.dataset.fdrop]; act("wldrop", { m }); M.toast(`${m.n} removed from Up next.`); dr.outerHTML = `<button class="find-go" data-fadd="${dr.dataset.fdrop}">＋ Up next</button>`; return; }
    const a = e.target.closest("[data-fadd]"); if (a) { const m = items[+a.dataset.fadd]; act("wl", { m }); M.toast(`${m.n} saved to Up next.`); a.outerHTML = `<button class="find-go on" data-fdrop="${a.dataset.fadd}">✓ Up next</button>`; return; }
    const lg = e.target.closest("[data-flog]"); if (lg) { const m = items[+lg.dataset.flog]; close(); openReview(lastState, skOf(m), m); return; }
    const nw = e.target.closest("[data-fnow], [data-fold]"); if (nw) { const m = items[+(nw.dataset.fnow ?? nw.dataset.fold)]; const old = "fold" in nw.dataset; const sh = bg.querySelector(".sheet"); openReview(lastState, skOf(m), m, old ? { host: bg, old: true } : { host: bg, log: true, ...(lastState?.wl.get(key(m))?.adders.has(me.id) ? { now: true } : {}) }); return; } // v346: it was on your Up next, so it's just now // v306: Log it asks "Just watched or seen before?" in the next step
    const r = e.target.closest("[data-fi]"); if (r) { const m = items[+r.dataset.fi]; close(); openTitle(lastState, m); }
  });
  // Before typing: what you looked up lately, and what's popular this week that you haven't seen, so logging is often two taps.
  const drawStart = () => { const s = lastState, seen = m => sawIt(s, m); redraw = drawStart;
    const tips = [...new Map(s.sugs.filter(g => g.a !== me.id && s.members.has(g.a) && sugTo(s, g).includes(me.id) && !seen(g.m) && !accAt(s, g, me.id) && !s.wl.get(key(g.m))?.adders.has(me.id)).map(g => [key(g.m), g.m])).values()].slice(0, 6), tk = new Set(tips.map(key));
    const rec = LS.get("marqueeFindRecent", []).filter(m => m?.n && !tk.has(key(m))).slice(0, 6), rk = new Set([...tk, ...rec.map(key)]);
    const pop = (popList || []).filter(m => !rk.has(key(m)) && !seen(m)).slice(0, 6);
    [tips, rec, pop].forEach(a => a.splice(0, a.length, ...a.filter(typeOk)));
    items = [...tips, ...rec, ...pop];
    res.innerHTML = (tips.length ? `<h4 class="wl-sec">👍 Tips from friends</h4>${tips.map((m, i) => row(s, m, i)).join("")}` : "")
      + (rec.length ? `<h4 class="wl-sec">Recent</h4>${rec.map((m, i) => row(s, m, tips.length + i)).join("")}` : "")
      + (pop.length ? `<h4 class="wl-sec">Popular this week</h4>${pop.map((m, i) => row(s, m, tips.length + rec.length + i)).join("")}` : "")
      + `<p class="hint find-help">Tap a title itself to see more about it.</p>`; };
  const remember = m => { const l = LS.get("marqueeFindRecent", []).filter(x => key(x) !== key(m)); l.unshift({ t: m.t, i: m.i, n: m.n, y: m.y, p: m.p, ...(m.a ? { a: m.a } : {}), ...(m.r ? { r: m.r } : {}) }); LS.set("marqueeFindRecent", l.slice(0, 8)); };
  res.addEventListener("click", e => { const b = e.target.closest("[data-flog], [data-fadd], [data-fi], [data-fnow], [data-fold]"); if (!b) return; const m = items[+(b.dataset.flog ?? b.dataset.fadd ?? b.dataset.fi ?? b.dataset.fnow ?? b.dataset.fold)]; if (m) remember(m); }, true);
  drawMode(); drawStart(); if (!popList && !popBusy) loadPop().then(() => { if (q.value.trim().length < 2 && document.body.contains(bg)) drawStart(); });
  setTimeout(() => q.focus(), 50);
}
document.addEventListener("keydown", e => { if (e.key === "/" && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName || "") && !document.querySelector(".sheet-bg") && lastState) { e.preventDefault(); openFind(); } });
function openSearch(title, onPick, initial = "", foot = null, kind = "") {
  const bg = el(`<div class="sheet-bg"><div class="sheet" role="dialog" aria-label="${esc(title)}">
    <h3>${esc(title)}</h3>
    <input type="search" id="clubQ" placeholder="Search, or paste an IMDb link" autocomplete="off">
    <div class="results" id="clubRes"><p class="hint">Start typing a title.</p></div>
    ${foot ? foot.html : ""}<button id="clubCancel">Cancel</button></div></div>`);
  document.body.appendChild(bg);
  const close = () => bg.remove();
  if (foot) bg.querySelectorAll("[data-foot]").forEach(b => b.onclick = () => { close(); foot.on(b.dataset.foot); });
  bg.addEventListener("click", e => { if (e.target === bg) close(); });
  bg.querySelector("#clubCancel").onclick = close;
  const q = bg.querySelector("#clubQ"), res = bg.querySelector("#clubRes");
  let timer = 0, seq = 0, items = [];
  q.addEventListener("input", () => {
    clearTimeout(timer);
    timer = setTimeout(async () => {
      const text = q.value.trim(), my = ++seq;
      if (text.length < 2) { res.innerHTML = `<p class="hint">Start typing a title.</p>`; return; }
      try {
        const found = kind && kind !== "movie" && kind !== "tv" ? await anySearch(text, kind) : await tmSearch(text);
        if (my !== seq) return;
        items = found;
        res.innerHTML = items.length ? items.map((m, i) => `<button data-i="${i}">${poster(coverOf(m), "w92")}<span><b>${esc(m.n)}</b><br><small class="hint">${K(m).ic} ${K(m).l}${m.y ? ` · ${esc(m.y)}` : ""}${m.a ? ` · ${esc(m.a)}` : ""}</small></span></button>`).join("") : `<p class="hint">Nothing found.</p>`;
      } catch { res.innerHTML = `<p class="hint">Search isn't working right now. Check your connection.</p>`; }
    }, 300);
  });
  res.addEventListener("click", e => { const b = e.target.closest("[data-i]"); if (b) { close(); onPick(items[+b.dataset.i]); } });
  if (initial) { q.value = initial; q.dispatchEvent(new Event("input")); }
  setTimeout(() => q.focus(), 50);
}

// ---------- screens ----------
const openPast = new Set();
let showStart = false;
let peek = {};

function keepInputs(fn) {
  // Live updates re-draw the page; don't lose what someone is typing.
  const vals = {}; document.querySelectorAll("#clubView input[id], #histView input[id]").forEach(i => vals[i.id] = i.value);
  const focus = document.activeElement?.id, pos = document.activeElement?.selectionStart;
  fn();
  Object.entries(vals).forEach(([id, v]) => { const i = $(id); if (i && i.type !== "checkbox" && i.type !== "file" && v) i.value = v; });
  if (focus && $(focus)) { $(focus).focus(); try { $(focus).setSelectionRange(pos, pos); } catch {} }
}

// v304: only people who run a club (or a brand-new device) can start one; friends who joined by invite can't.
const canCreate = () => !clubs().length || clubs().some(c => { try { return derive(c.id).owner === me?.id; } catch { return false; } });
function renderStart() {
  const inv = pendingInvite, mayCreate = !inv && canCreate();
  view.innerHTML = `
    <h2>Movie club</h2>
    <p>Like a book club, but for movies. Log what you watch, keep an Up next list, see what your friends watch and think of it, and find what's worth seeing in Ghent. No accounts, nothing to install.</p>
    ${inv ? `<div class="fr-card">
      <h3>You're invited to ${esc(inv.name)}</h3>
      <label>Your name (the club sees this) <input type="text" id="cbName" maxlength="40" value="${esc(defaultName())}" placeholder="e.g. Bram"></label>
      <button class="primary" id="cbJoin">Join ${esc(inv.name)}</button>
    </div>` : ""}
    ${mayCreate ? `<div class="fr-card">
      <h3>${inv ? "Or start your own club" : "Start a club"}</h3>
      ${inv ? "" : `<label>Your name (the club sees this) <input type="text" id="cbName" maxlength="40" value="${esc(defaultName())}" placeholder="e.g. Bram"></label>`}
      <label>Club name <input type="text" id="cbClub" maxlength="40" placeholder="e.g. Sunday Screenings"></label>
      <button class="${inv ? "" : "primary"}" id="cbCreate">Start the club</button>
      ${showStart && clubs().length ? `<button class="link" id="cbBack">Back to my club</button>` : ""}
      <p class="hint">You'll get a link to drop in your WhatsApp group. Anyone with the link can join and read the club, so only share it with your group.</p>
    </div>` : !inv ? `<div class="fr-card"><p class="hint">To join a club, open the invite link someone sent you.</p>${clubs().length ? `<button class="link" id="cbBack">Back to my club</button>` : ""}</div>` : ""}`;
  $("cbBack")?.addEventListener("click", () => { showStart = false; render(); });
  const nameOk = () => { const n = $("cbName").value.trim(); if (!n) { M.toast("Type your name first."); $("cbName").focus(); } return n; };
  $("cbJoin")?.addEventListener("click", async () => {
    const n = nameOk(); if (!n) return;
    ensureMe(n); addClub(inv); pendingInvite = null; showStart = false;
    welcomeDue = !LS.get("marqueeWelcomed_" + inv.id, false); // hold the tour until the welcome steps are done
    render(); await pull(inv.id);
    const s = derive(inv.id), fresh = ![...s.members.keys()].includes(me.id); if (fresh) act("join");
    live(); render();
    if (fresh && !LS.get("marqueeWelcomed_" + inv.id, false)) setTimeout(() => openWelcome(inv), 400); else welcomeDue = false;
  });
  if ($("cbCreate")) $("cbCreate").onclick = () => {
    const n = nameOk(); if (!n) return;
    const name = $("cbClub").value.trim() || "Movie club", day = 0;
    ensureMe(n); const c = { id: rand(20), name, day }; addClub(c); pendingInvite = null; showStart = false;
    act("meta", { name, day }); live(); render();
    setTimeout(() => shareInvite(c, true), 300);
  };
}

function shareInvite(c, first) {
  if (first) M.toast("Club started. Send the link to your group.");
  shareText(`Join our movie club "${c.name}" on Marquee: we watch one movie a week, vote on the next one and talk about it.`, inviteUrl(c));
}


document.addEventListener("marquee:view", e => { if (e.detail === "settings") renderSettingsExtras(); });
function render() {
  badge(); renderSettingsExtras(); setTimeout(navTab, 0);
  if (showStart || !me || !clubs().length || pendingInvite && !clubs().some(c => c.id === pendingInvite.id)) {
    renderStart();
    hist.innerHTML = `<div class="fr-card"><h3>No history yet</h3><p class="hint">Start or join a movie club, and every movie the group votes on shows up here.</p><button class="primary" id="hsGo">Go to the club</button></div>`;
    $("hsGo").onclick = () => M.setView("club");
    if (listsEl) listsEl.innerHTML = `<div class="fr-card"><h3>Checklists</h3><p class="hint">Start or join a movie club first. Then you can import lists, make your own and add ready-made ones like the Oscar winners.</p></div>`;
    if (lead) lead.innerHTML = `<div class="fr-card"><h3>No leaderboard yet</h3><p class="hint">Start or join a movie club first. Then everyone's watching and reviews get ranked here.</p></div>`;
    if (mwView) mwView.innerHTML = `<div class="fr-card"><h3>My watched list</h3><p class="hint">Start or join a movie club first, then everything you watch is logged here with its date.</p></div>`;
    return;
  }
  if (pendingInvite) { activeId = pendingInvite.id; LS.set("marqueeClubActive", activeId); pendingInvite = null; }
  syncSaved(); repairImdbWatchlist();
  keepInputs(renderClub);
}
// Titles saved with "+ Watchlist" on the poster page also belong on your Personal watchlist in the club.
// Each one is copied once per club (so taking it off the club list later sticks), skipping titles you already watched or dropped.
// Repair (v111): IMDb watchlist imports were marked as watched. Unrated IMDb imports go back to the Personal watchlist.
function repairImdbWatchlist() {
  const c = active(); if (!c || !me || LS.get("marqueeFixImdb_" + c.id, false)) return;
  LS.set("marqueeFixImdb_" + c.id, true);
  const map = evs(c.id), back = []; let n = 0;
  for (const [i, e] of Object.entries(map)) if (!e.gone && e.a === me.id && e.k === "saw" && e.imp && e.m?.im && !e.s && !e.d) { map[i] = { ...e, gone: "imdbwl" }; back.push(e.m); n++; }
  if (!n) return;
  save(c.id);
  const have = new Set(Object.values(map).filter(e => !e.gone && e.a === me.id && e.k === "wl" && e.m).map(e => key(e.m)));
  const add = back.filter(m => !have.has(key(m)));
  if (add.length) actMany(add.map(m => ["wl", { m }]), null); else render();
  M.toast(`Fixed: ${n} title${n === 1 ? "" : "s"} from your IMDb watchlist ${n === 1 ? "was" : "were"} wrongly marked as watched. ${n === 1 ? "It's" : "They're"} back on Up next.`);
}
let syncingSaved = false;
// The poster page's "+ Personal watchlist" button goes straight onto your list in the active club.
M.clubList = {
  ready: () => !!(active() && me),
  has: m => { const c = active(); return !!(c && me && derive(c.id).wl.get(key(m))?.adders.has(me.id)); },
  toggle: m => { const on = M.clubList.has(m); act(on ? "wldrop" : "wl", { m }); M.toast(on ? `${m.n} removed from Up next.` : `${m.n} added to Up next.`); return !on; },
};
function syncSaved() {
  const c = active(); if (!c || !me || syncingSaved) return;
  const saved = LS.get("marqueeWatchlist", []).filter(x => x && x.id && (x.type === "movie" || x.type === "tv"));
  if (!saved.length) return;
  const done = new Set(LS.get("marqueeWlSaved_" + c.id, []));
  const mine = Object.values(evs(c.id)).filter(e => e.a === me.id && !e.gone);
  const had = new Set(mine.filter(e => (e.k === "wl" || e.k === "wldrop") && e.m).map(e => key(e.m)));
  const seen = new Set(mine.filter(e => e.k === "saw" && e.v).map(e => e.sk));
  const fresh = [];
  for (const x of saved) {
    const m = { t: x.type, i: x.id, n: x.title || "", y: String(x.year || ""), p: x.poster || "" }, k = key(m);
    if (done.has(k)) continue; done.add(k);
    if (!had.has(k) && !seen.has(skOf(m)) && !seen.has(seenKey(m.n))) fresh.push(m);
  }
  LS.set("marqueeWlSaved_" + c.id, [...done]);
  if (!fresh.length) return;
  syncingSaved = true;
  try { actMany(fresh.map(m => ["wl", { m }]), { title: `${me.name} added ${fresh.length} title${fresh.length === 1 ? "" : "s"} to the club watchlist`, body: "From their Marquee watchlist" }); }
  finally { syncingSaved = false; }
}

function donut(parts, total, label) {
  const R = 54, C = 2 * Math.PI * R; let off = 0;
  const segs = total ? parts.filter(p => p.v).map(p => { const len = p.v / total * C; const seg = `<circle r="${R}" cx="70" cy="70" fill="none" stroke="${p.c}" stroke-width="22" stroke-dasharray="${len} ${C - len}" stroke-dashoffset="${-off}"><title>${esc(p.n)}: ${p.v}</title></circle>`; off += len; return seg; }).join("") : "";
  return `<svg class="donut" viewBox="0 0 140 140" role="img" aria-label="${esc(label)}">
    <circle r="${R}" cx="70" cy="70" fill="none" stroke="var(--field)" stroke-width="22"/>
    <g transform="rotate(-90 70 70)">${segs}</g>
    <text x="70" y="68" text-anchor="middle" class="dn">${total}</text><text x="70" y="88" text-anchor="middle" class="dl">${total === 1 ? "vote" : "votes"}</text></svg>`;
}

// ---------- calendar ----------
let calNominate = () => {};
// Ghent cinema listings: screenings.json is refreshed daily by a GitHub Action (scripts/cinemas.mjs).
const CINEMAS = ["KASKcinema", "Sphinx", "Studio Skoop", "Kinepolis Gent", "Elsewhere"];
// One-off screenings (o: 1) come from UiT in Vlaanderen and are grouped under one filter chip.
const chipOf = x => x.o ? (/kinepolis/i.test(x.c) ? "Kinepolis Gent" : "Elsewhere") : x.c;
let cine = null, cineByDay = {};
// Kinepolis Gent's own programme can't be read automatically, so its films come from TMDB's Belgian release dates:
// a film shows as "Opens" on its release day and as "Showing" for five weeks after. Times are on Kinepolis's site.
let kp = [];
const KP_RUN = 35;
const kpOn = () => !cineOff().has("Kinepolis Gent");
const dayDiff = (a, b) => Math.round((new Date(a + "T12:00") - new Date(b + "T12:00")) / 864e5);
const kpOpening = d => kpOn() ? kp.filter(f => f.d === d) : [];
const kpRunning = d => kpOn() ? kp.filter(f => f.d < d && dayDiff(d, f.d) <= KP_RUN) : [];
// TMDB falls back to the original script (Japanese, Korean…) when a film has no Dutch title, so fetch English too and
// use the first title written in Latin letters.
const latin = t => !!t && /^[\p{Script=Latin}\p{N}\p{P}\p{S}\s]+$/u.test(t);
async function kpList(path, page = 1) {
  const [nl, en] = await Promise.all([M.tm(path, { region: "BE", language: "nl-BE", page }), M.tm(path, { region: "BE", language: "en-US", page }).catch(() => ({ results: [] }))]);
  const ens = new Map((en.results || []).map(x => [x.id, x]));
  return (nl.results || []).map(x => {
    const e = ens.get(x.id) || {};
    const n = [x.title, e.title, x.original_title].find(latin) || e.title || x.title;
    return { d: x.release_date || "", m: { t: "movie", i: x.id, n, y: (x.release_date || "").slice(0, 4), p: x.poster_path || e.poster_path || "" } };
  });
}
async function loadKp() {
  const seen = new Set(), out = [];
  for (const [path, page] of [["/movie/now_playing", 1], ["/movie/now_playing", 2], ["/movie/upcoming", 1], ["/movie/upcoming", 2]]) {
    try {
      for (const f of await kpList(path, page)) if (f.d && !seen.has(f.m.i)) { seen.add(f.m.i); out.push(f); }
    } catch {}
  }
  kp = out.sort((a, b) => a.d.localeCompare(b.d) || a.m.n.localeCompare(b.m.n));
  const box = $("cbCal"); if (box && box._redraw) box._redraw();
}
const iso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const cineOff = () => new Set(LS.get("marqueeCinemasOff", []));
function indexCine() {
  const off = cineOff(); cineByDay = {};
  for (const x of cine?.screenings || []) if (!off.has(chipOf(x))) (cineByDay[x.d] ||= []).push(x);
}
async function loadCine() {
  for (const u of ["https://raw.githubusercontent.com/poldendrol/Postermaker/main/screenings.json", "screenings.json"]) {
    try { const r = await fetch(u, { cache: "no-cache" }); if (!r.ok) continue; cine = await r.json(); indexCine(); const box = $("cbCal"); if (box && box._redraw) box._redraw(); return; } catch {}
  }
}
// In Ghent: the best films playing in Ghent's cinemas in the next two weeks (Sphinx, Studio Skoop, KASKcinema, Kinepolis…),
// each matched to TMDB once (cached on this device) and ranked by score; only well-rated films with enough votes make the list.
let ghentList = null, ghentBusy = false;
const ghentCache = LS.get("marqueeGhentTm", {});
async function loadGhent() {
  if (ghentBusy || !cine) return; ghentBusy = true;
  const today = iso(new Date()), end = isoAdd(today, 14), nowHm = new Date().toTimeString().slice(0, 5), shows = new Map();
  for (const x of cine.screenings || []) { if (x.d < today || x.d > end || (x.d === today && x.h < nowHm)) continue; const k = seenKey(x.t); (shows.get(k) || shows.set(k, { t: x.t, l: [] }).get(k)).l.push(x); }
  const work = [...shows.values()].filter(f => !(f.t in ghentCache));
  await Promise.all([1, 2, 3, 4].map(async () => { while (work.length) { const f = work.shift(); try {
    const j = await M.tm("/search/movie", { query: f.t.replace(/\s*\((OV|NL|FR|EN|ondertiteld)[^)]*\)/gi, "").replace(/\s+(OV|NL|FR|EN|2D|3D|ATMOS|IMAX)$/i, ""), include_adult: "false" });
    const rs = (j.results || []).filter(x => x.poster_path), want = seenKey(f.t), yr = new Date().getFullYear();
    const best = rs.map(x => ({ x, sc: (seenKey(x.title) === want || seenKey(x.original_title) === want ? 3 : 0) + (+(x.release_date || "").slice(0, 4) >= yr - 2 ? 1 : 0) + Math.min(1, (x.popularity || 0) / 50) })).sort((a, b) => b.sc - a.sc)[0]?.x;
    ghentCache[f.t] = best ? { m: tmdbToM(best), r: +(+best.vote_average || 0).toFixed(1), v: best.vote_count || 0 } : null;
  } catch { } } }));
  try { LS.set("marqueeGhentTm", ghentCache); } catch {}
  const out = new Map();
  for (const f of shows.values()) { const g = ghentCache[f.t]; if (!g) continue; const k = key(g.m), o = out.get(k) || { ...g, l: [] }; o.l.push(...f.l); out.set(k, o); }
  for (const f of kpRunning(today).concat(kpOpening(today))) { const k = key(f.m); if (out.has(k)) continue; const g = ghentCache["kp:" + k] || await M.tm(`/movie/${f.m.i}`).then(j => (ghentCache["kp:" + k] = { m: f.m, r: +(+j.vote_average || 0).toFixed(1), v: j.vote_count || 0 })).catch(() => null); if (g) out.set(k, { ...g, l: [{ c: "Kinepolis Gent", d: "", h: "" }] }); }
  try { LS.set("marqueeGhentTm", ghentCache); } catch {}
  ghentList = [...out.values()].filter(g => g.r >= 6.5 && g.v >= 25).sort((a, b) => b.r - a.r || b.v - a.v);
  for (const g of ghentList) rateCache[key(g.m)] = g.r;
  ghentBusy = false; render();
}
// v257: Cinema has two tabs. Now playing = the overview of well-rated films in Ghent (was Explore › In Ghent); Schedule = the week strip with times.
let cnPane = LS.get("marqueeCnPane", "day") === "now" ? "now" : "day";
// v299: a friend as a letter in a ring that fills up with their score (like the TMDB ring). Wants = dashed ring, seen without score = ✓.
const frRing = (s, id, sc, kind) => { const n = id === me.id ? "You" : s.members.get(id)?.name || "?", c = id === me.id ? "var(--me-c)" : frCol(s, id), L = (id === me.id ? me.name || "Y" : n).slice(0, 1).toUpperCase();
  return `<span class="fr-ring${kind === "want" ? " want" : sc ? "" : " nos"}" style="--c:${c};--p:${sc ? Math.round(sc / 5 * 100) : 0}" title="${esc(n)}${sc ? " · ★ " + sc10(sc) : kind === "want" ? " wants to watch it" : " saw it"}" aria-label="${esc(n)}${sc ? " ★ " + sc10(sc) : kind === "want" ? " wants it" : " saw it"}"><span class="fr-av"><b>${esc(L)}</b></span><small>${sc ? sc10(sc) : kind === "want" ? "want" : kind === "rate" ? "rate" : "✓"}</small></span>`; };
const cnChips = (s, m) => { const it = m ? archiveItems(s).find(x => x.k === key(m)) : null, sawFr = it ? [...it.ppl.entries()].sort((a, b) => (b[0] === me.id) - (a[0] === me.id) || (b[1].s || 0) - (a[1].s || 0)) : [];
  const wantFr = m ? [...(s.wl.get(key(m))?.adders.keys() || [])].filter(id => id !== me.id && s.members.has(id) && !it?.ppl.has(id)) : [];
  const av = sawFr.map(([, x]) => x.s).filter(Boolean);
  return { avg: av.length ? av.reduce((a, b) => a + b, 0) / av.length : 0, html: [...sawFr.map(([id, x]) => frRing(s, id, x.s)), ...wantFr.map(id => frRing(s, id, 0, "want"))].join("") }; };
const cnScore = (avg, r) => `<div class="ar-avg">${avg ? `<b>★ ${sc10(avg)}</b><small>club</small>` : r ? `${rateRing(r)}<small>TMDB</small>` : "<small>no score</small>"}</div>`;
const cnCard = (m, t, r, c, seen, mine, extra) => {
  const sc = c.avg ? `<span class="cn-sc club">★ ${sc10(c.avg)} club</span>` : r ? `<span class="cn-sc" style="--c:${rateCol(r)}">★ ${r.toFixed(1)}</span>` : "";
  const badge = seen ? `<em class="cn-b ok">${lastState && m ? seenLbl(lastState, m) : "✓ Seen"}</em>` : mine ? `<em class="cn-b list">On your list</em>` : "";
  return `<div class="cn-card${seen ? " seen" : ""}"${m ? ` data-open="${esc(key(m))}"` : ""}><div class="cn-pic">${poster(coverOf(m), "w342")}${sc}${badge}</div><b class="cn-n">${esc(m?.n || t)}</b>${c.html ? `<div class="cn-ppl">${c.html}</div>` : ""}${extra}</div>`; };
function ghentHtml(s) {
  if (!ghentList) { if (cine) setTimeout(loadGhent, 0); return `<p class="hint">Checking what's playing in Ghent…</p>`; }
  if (!ghentList.length) return empty("🎬", "Nothing well-rated playing.", "Check the Schedule tab for everything that's on.");
  const today = iso(new Date());
  return `<p class="hint">Well-rated films playing in Ghent in the next two weeks, best first. Tap one for details.</p><div class="cn-grid">${ghentList.map(g => { const m = g.m, c = cnChips(s, m);
    const cs = [...new Set(g.l.map(x => x.c))], nx = g.l.filter(x => x.d).sort((a, b) => (a.d + a.h).localeCompare(b.d + b.h))[0];
    return cnCard(m, m.n, g.r, c, sawIt(s, m), !!s.wl.get(key(m))?.adders.has(me.id), `<small class="cn-nx">${esc(cs.join(", "))}${nx ? `<br>Next: ${esc(nx.d === today ? "today" : fmtDay(nx.d, "wd"))} ${esc(nx.h)}` : ""}</small>`); }).join("")}</div>`;
}
const ymd = d => `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
// Suggestions: who it's for, whether they've seen it, and the days it comes up (once, or weekly until seen).
// Club tips go to everyone (old personal ones from before v243 too). v251: a "📨 Send to" (pv) goes only to the friends picked.
const sugTo = (s, g) => { const gone = s.sugDrop?.get(g.id); return (g.pv ? g.to.filter(id => s.members.has(id)) : [...s.members.keys()]).filter(id => id !== g.a && !gone?.has(id)); };
const sawAt = (s, m, id) => { const x = sawMap(s, m)?.get(id); return x?.v ? x.at || 1 : 0; };
const sugOpen = (s, g, id) => !sawAt(s, g.m, id);
// The same title suggested twice (by one friend or several) shows once: "From Emma and Rikkert".
const dedupeSugs = list => { const by = new Map(); for (const g of list) { const k = key(g.m), o = by.get(k); if (!o) by.set(k, { ...g, ids: [g.id], froms: [g.by] }); else { o.ids.push(g.id); if (!o.froms.includes(g.by)) o.froms.push(g.by); o.by = o.froms.join(" and "); } } return [...by.values()]; };
const sugForMe = s => dedupeSugs(s.sugs.filter(g => g.a !== me.id && sugTo(s, g).includes(me.id) && sugOpen(s, g, me.id)).sort((a, b) => a.d.localeCompare(b.d)));
const sugMine = s => s.sugs.filter(g => g.a === me.id && sugTo(s, g).some(id => sugOpen(s, g, id)));
// Suggestions to me that I've already seen stay visible (greyed, with "✓ Seen" to undo a misclick).
const sugSent = s => s.sugs.filter(g => g.a === me.id).sort((a, b) => b.at - a.at); // including ones everybody has watched
const isoAdd = (d, n) => { const x = new Date(d + "T12:00"); x.setDate(x.getDate() + n); return iso(x); };
function sugDays(g, from, to) {
  const out = []; if (!g.wk) { if (g.d >= from && g.d <= to) out.push(g.d); return out; }
  let d = g.d; if (d < from) { const skip = Math.ceil(dayDiff(from, d) / 7); d = isoAdd(d, skip * 7); }
  for (; d <= to; d = isoAdd(d, 7)) out.push(d);
  return out;
}
// Accepting a suggestion means watching it within a week of accepting.
const accAt = (s, g, id) => { const x = s.acc[g.id]?.get(id); return x?.v ? x.at : 0; };
const accBy = (s, g, id) => accAt(s, g, id) ? iso(new Date(accAt(s, g, id) + 7 * 864e5)) : "";
const sugNew = (s, g) => !accAt(s, g, me.id);
function acceptSug(s, g) {
  // Saving a recommendation puts it on my Personal watchlist and lets the friend who sent it know. No deadline.
  const onMine = !!s.wl.get(key(g.m))?.adders.has(me.id);
  if (!onMine) act("wl", { m: g.m }, null);
  act("acc", { sg: g.id, v: 1 }, { to: [g.a], title: `${me.name} saved ${g.m.n}`, body: `Your recommendation is on ${me.name}'s watchlist.` });
  M.toast(`${g.m.n} is on Up next.`);
}

// Cinema: one week at a time. Tap a day: your picks first, then every film as a poster card with its times per cinema.
let cineSel = "", cineWk = 0, cineWhen = LS.get("marqueeCineWhen", "all"); // all | day (before 18:00) | eve (18:00 and later)
function cineDayHtml(s) {
  const today = iso(new Date()), nowHm = new Date().toTimeString().slice(0, 5);
  if (!cineSel || cineSel < today) cineSel = today;
  if (cine && !ghentList && !ghentBusy) setTimeout(loadGhent, 0);
  const tabs = pulpPick([["now", ghentList ? `${ghentList.length} film${ghentList.length === 1 ? "" : "s"}` : "In Ghent", "Now playing"], ["day", "Times per day", "Schedule"]], cnPane, "data-cnp");
  if (cnPane === "now") return `${tabs}${ghentHtml(s)}<small class="hint cn-src">Times from the cinemas' own sites and UiT in Vlaanderen, updated every morning.</small>`;
  const start = isoAdd(today, cineWk * 7), days = Array.from({ length: 7 }, (_, i) => isoAdd(start, i)), dd = d => new Date(d + "T12:00");
  const okH = h => cineWhen === "all" || !h || (cineWhen === "eve" ? h >= "18:00" : h < "18:00");
  // One card per film: screenings of the same film under different titles ("Soudain (All of a Sudden)") are merged by their match.
  const filmsOn = d => { const by = new Map();
    for (const x of cineByDay[d] || []) { if (!okH(x.h)) continue; const g = ghentCache[x.t] || null, k = g?.m ? key(g.m) : seenKey(x.t), f = by.get(k) || by.set(k, { t: x.t, u: x.u, g, cs: new Map() }).get(k);
      const c = f.cs.get(x.c) || f.cs.set(x.c, { u: x.u, h: [] }).get(x.c); if (x.h && !c.h.includes(x.h)) c.h.push(x.h); }
    if (cineWhen !== "eve") for (const f of kpOpening(d)) { const k = key(f.m); if (!by.has(k)) by.set(k, { t: f.m.n, u: KP_URL, g: { m: f.m, r: rateOf(f.m) }, kp: 1, cs: new Map([["Kinepolis Gent", { u: KP_URL, h: [] }]]) }); }
    return [...by.values()]; };
  const strip = `<div class="cn-week"><button class="cn-arrow" data-cwk="-1" aria-label="Previous week"${cineWk <= 0 ? " disabled" : ""}>‹</button>${days.map(d => { const n = filmsOn(d).length;
    return `<button class="cn-day${d === cineSel ? " on" : ""}${d === today ? " today" : ""}" data-cday="${d}"><small>${d === today ? "Today" : dd(d).toLocaleDateString(undefined, { weekday: "short" })}</small><b>${dd(d).getDate()}</b>${n ? `<i title="${n} film${n === 1 ? "" : "s"}">${n}</i>` : "<i class='z'>–</i>"}</button>`; }).join("")}<button class="cn-arrow" data-cwk="1" aria-label="Next week">›</button></div>`;
  const off = cineOff(), have = new Set((cine?.screenings || []).map(chipOf)); if (kp.length) have.add("Kinepolis Gent");
  const filters = `<div class="cn-filters"><div class="seg">${[["all", "All day"], ["day", "☀️ Day"], ["eve", "🌙 Evening"]].map(([k, l]) => `<button class="${cineWhen === k ? "on" : ""}" data-cwhen="${k}">${l}</button>`).join("")}</div>
    ${have.size > 1 ? `<details class="cn-cins"><summary>Cinemas${off.size ? ` <i>${[...have].filter(c => !off.has(c)).length} of ${have.size}</i>` : ""}</summary><div class="cine-chips">${CINEMAS.filter(c => have.has(c)).map(c => `<button class="chip${off.has(c) ? "" : " on"}" data-cine="${esc(c)}" aria-pressed="${!off.has(c)}">${off.has(c) ? "" : "✓ "}${esc(c)}</button>`).join("")}</div></details>` : ""}</div>`;
  const onWl = m => !!m && !!s.wl.get(key(m))?.adders.has(me.id), want = m => m ? [...(s.wl.get(key(m))?.adders.entries() || [])].filter(([id]) => id !== me.id).map(([, n]) => n) : [];
  const films = filmsOn(cineSel).map(f => { const m = f.g?.m, seen = !!m && sawIt(s, m), fr = want(m); return { ...f, m, seen, mine: onWl(m), fr, pick: !seen && (onWl(m) || fr.length > 0) }; })
    .sort((a, b) => (b.mine - a.mine) || (b.fr.length - a.fr.length) || ((b.g?.r || 0) - (a.g?.r || 0)) || a.t.localeCompare(b.t));
  // Poster cards (the look from before v257): score on the poster, friends below the title, times per cinema.
  const card = f => { const m = f.m, r = f.g?.r || 0, c = cnChips(s, m);
    const times = [...f.cs.entries()].map(([c, x]) => `<div class="cn-cl"><small>${esc(c)}</small><span>${x.h.length ? x.h.sort().map(h => `<a class="cn-t${cineSel === today && h < nowHm ? " past" : ""}" href="${esc(x.u || f.u)}" target="_blank" rel="noopener">${esc(h)}</a>`).join("") : `<a class="cn-t" href="${esc(x.u || f.u)}" target="_blank" rel="noopener">${f.kp ? "Opens · times ↗" : "Times ↗"}</a>`}</span></div>`).join("");
    return cnCard(m, f.t, r, c, f.seen, f.mine, `<div class="cn-times">${times}</div>`); };
  const picks = films.filter(f => f.pick), rest = films.filter(f => !f.pick);
  const body = !cine && !kp.length ? `<p class="hint">Loading what's on in Ghent…</p>`
    : !films.length ? empty("🎬", "Dark screens.", cineWhen === "all" ? "No screenings listed for this day. Try another day." : "Nothing at that time of day. Try All day.")
    : `${picks.length ? `<h4 class="wl-sec">⭐ For you <i>${picks.length}</i></h4><div class="cn-grid">${picks.map(card).join("")}</div>` : ""}<h4 class="wl-sec">${picks.length ? "Also playing" : "Playing"} <i>${rest.length}</i></h4><div class="cn-grid">${rest.map(card).join("")}</div>`;
  const running = kpRunning(cineSel);
  return `${tabs}<div class="cn-top"><div class="cn-head"><h3>What's on in Ghent</h3><small class="hint">${esc(dd(cineSel).toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" }))} · tap a film for details, a time for tickets</small></div>${strip}</div>${filters}
    <div class="cn-body">${body}</div>
    ${running.length ? `<details class="g-sec cn-kp"><summary>Also showing at Kinepolis <i>${running.length}</i></summary><div class="cn-grid">${running.map(f => card({ t: f.m.n, m: f.m, g: { m: f.m, r: rateOf(f.m) }, kp: 1, fr: want(f.m), seen: sawIt(s, f.m), mine: onWl(f.m), cs: new Map([["Kinepolis Gent", { u: KP_URL, h: [] }]]) })).join("")}</div></details>` : ""}
    <small class="hint cn-src">Times from the cinemas' own sites and UiT in Vlaanderen, updated every morning. Kinepolis films from TMDB; <a class="link" href="${esc(KP_URL)}" target="_blank" rel="noopener">times on kinepolis.be ↗</a></small>`;
}
function bindCineDay(s) {
  const box = $("cbCal"); if (!box) return;
  box._redraw = () => { box.innerHTML = cineDayHtml(lastState || s); bindCineDay(lastState || s); box.querySelectorAll("[data-open]").forEach(b => b.onclick = e => { if (!e.target.closest("a")) openTitleByKey(lastState || s, b.dataset.open); }); };
  box.querySelectorAll("[data-cnp]").forEach(b => b.onclick = () => { cnPane = b.dataset.cnp; LS.set("marqueeCnPane", cnPane); box._redraw(); fitPicks(); });
  box.querySelectorAll("[data-cday]").forEach(b => b.onclick = () => { cineSel = b.dataset.cday; box._redraw(); });
  box.querySelectorAll("[data-cwhen]").forEach(b => b.onclick = () => { cineWhen = b.dataset.cwhen; LS.set("marqueeCineWhen", cineWhen); box._redraw(); });
  const cins = box.querySelector(".cn-cins"); if (cins) { cins.open = !!bindCineDay.cinsOpen; cins.ontoggle = () => { bindCineDay.cinsOpen = cins.open; }; }
  box.querySelectorAll("[data-cwk]").forEach(b => b.onclick = () => { cineWk = Math.max(0, cineWk + +b.dataset.cwk); cineSel = isoAdd(iso(new Date()), cineWk * 7); box._redraw(); });
  box.querySelectorAll("[data-cine]").forEach(b => b.onclick = () => { const off = cineOff(), c = b.dataset.cine; off.has(c) ? off.delete(c) : off.add(c); LS.set("marqueeCinemasOff", [...off]); indexCine(); box._redraw(); });
}

// ---------- cinema night (monthly) ----------
const KP_URL = "https://kinepolis.be/nl/bioscopen/kinepolis-gent";
// Upcoming outings: no date yet, or a date from today on. Soonest first, undated last.
function outings(s) {
  const today = iso(new Date());
  return [...s.outs.values()].filter(o => !o.sc?.d || o.sc.d >= today).sort((a, b) => (a.sc?.d || "9999").localeCompare(b.sc?.d || "9999") || b.at - a.at);
}

// ---------- club watchlist ----------
let wlScope = (v => v === "all" || v === "club" ? "club" : v === "fr" ? "fr" : "mine")(LS.get("marqueeWlScope3", LS.get("marqueeLibScope", "mine"))), libPick = LS.get("marqueeLibPick", ""), wlAll = false, wlQs = {}, wlMsg = "", wlType = "all", wlView = "common", wlNobody = false, wlFiltOpen = false, wlFr4 = false;
// Watchlist: "mine" (what I added) or "club" (what the friends I pick added). wlFriends empty = all friends.
let wlMode = LS.get("marqueeWlMode", "club"), wlFriends = new Set(LS.get("marqueeWlFriends", [])), wlUnseen = LS.get("marqueeWlUnseen", true);
function parseCsv(text) {
  const rows = []; let row = [], f = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) { if (ch === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += ch; }
    else if (ch === '"') q = true; else if (ch === ",") { row.push(f); f = ""; }
    else if (ch === "\n" || ch === "\r") { if (ch === "\r" && text[i + 1] === "\n") i++; row.push(f); rows.push(row); row = []; f = ""; }
    else f += ch;
  }
  if (f || row.length) { row.push(f); rows.push(row); }
  return rows;
}
function wlCard(s, cands, wlMode) {
  const wlQ = wlQs[wlMode] || ""; // each list has its own search box
  const nominated = new Map(cands.map(x => [key(x.m), x]));
  const picked = new Set(Object.values(s.picks).map(key)); // already watched as a club: lives in History now
  const base = [...s.wl.values()].filter(w => !picked.has(key(w.m))).map(w => ({ ...w, nom: nominated.get(key(w.m)) }));
  // To watch list: what I added and haven't watched yet. Club watchlist: what the friends I pick added that I haven't watched.
  // Watching something takes it off both (it lives in My watched). Recommending is a separate, explicit step.
  // Watched means this exact title: a 2002 film you rated doesn't hide a 2026 series with the same name.
  const iSaw = w => { const x = sawMap(s, w.m)?.get(me.id); return !!x?.v && (!x.m || key(x.m) === key(w.m)) && !((w.addAt?.get(me.id) || 0) > (x.at || 0)); };
  const friends = [...s.members.entries()].filter(([id]) => id !== me.id).map(([id, m]) => ({ id, name: m.name, n: base.filter(w => w.adders.has(id) && !iSaw(w)).length })).filter(p => p.n);
  wlFriends.clear(); // the club watchlist always shows every friend's adds
  const sel = wlFriends.size ? [...wlFriends] : friends.map(f => f.id);
  const mineAll = base.filter(w => w.adders.has(me.id) && !iSaw(w)), mineN = mineAll.length;
  // Everything you logged as watched in Marquee also shows on your Personal watchlist, with a ✓, in a Watched section at the bottom (imports stay out).
  const mineDone = []; // watched titles live in Seen before
  // v264: Mine / Club toggle. Club = everyone's watchlists combined (yours included), minus what you've already seen.
  const comb = wlMode === "mine" && wlScope === "club", combAll = base.filter(w => !iSaw(w) && [...w.adders.keys()].some(id => s.members.has(id)));
  const frOn = wlMode === "mine" && wlScope === "fr", wnOf = id => base.filter(w => w.adders.has(id)).length, wfrs = wlMode === "mine" ? libFriends(s, wnOf) : [];
  if (frOn && !wfrs.length) wlScope = "club";
  const frList = wlScope === "fr" ? base.filter(w => w.adders.has(libPick)) : []; // a friend's own watchlist, even what you've seen
  let items = wlScope === "fr" && wlMode === "mine" ? frList : comb ? combAll : wlMode === "mine" ? mineAll : base.filter(w => !iSaw(w) && sel.some(id => w.adders.has(id)));
  // Date added: when you put it on your list (Club list: the newest add by a friend you picked).
  const addedAt = w => comb ? Math.max(0, ...[...(w.addT?.values() || [])]) || w.at || 0 : wlMode === "mine" ? w.addT?.get(wlScope === "fr" ? libPick : me.id) || w.at || 0 : Math.max(0, ...sel.map(id => w.addT?.get(id) || 0)) || w.at || 0;
  const wlKinds = kindOpts(items.map(w => w.m)), mixed = wlKinds.length > 1; // v327: every kind on the list gets a type button
  const svc = myServices(), onMine = w => (provCache[key(w.m)]?.l || []).some(p => svc.has(p.id));
  const preStream = items;
  const nobodySaw = m => ![...(sawMap(s, m)?.values() || [])].some(x => x.v);
  // v256: the Personal watchlist looks like the Club archive: friends who saw a title show as score chips, with the club average on the right.
  const arBy = new Map(archiveItems(s).map(it => [it.k, it])), frOf = w => { const it = arBy.get(key(w.m)); return it ? [...it.ppl.entries()].filter(([id]) => id !== me.id) : []; };
  const frAvg = w => { const sc = frOf(w).map(([, x]) => x.s).filter(Boolean); return sc.length ? sc.reduce((a, b) => a + b, 0) / sc.length : 0; };
  if (wlMode === "mine" && !["added", "club", "rate", "az", "year", ...(comb ? ["want"] : [])].includes(wlSort)) wlSort = comb ? "want" : "added";
  const preGen = items; items = items.filter(w => genOk(wlGen, w.m) && (!wlQ || w.m.n.toLowerCase().includes(wlQ)) && (!mixed || wlType === "all" || kindOk(wlType, w.m)) && (wlMode === "club" || !wlStream || onMine(w)) && (!wlNobody || nobodySaw(w.m)) && (!wlFr4 || frOf(w).some(([, x]) => (x.s || 0) >= 4)))
    .sort(wlSort === "club" ? (a, b) => frAvg(b) - frAvg(a) || frOf(b).length - frOf(a).length || a.m.n.localeCompare(b.m.n)
      : wlSort === "az" ? (a, b) => a.m.n.localeCompare(b.m.n)
      : wlSort === "year" ? (a, b) => (+b.m.y || 0) - (+a.m.y || 0) || a.m.n.localeCompare(b.m.n)
      : wlSort === "rate" ? (a, b) => rateOf(b.m) - rateOf(a.m) || a.m.n.localeCompare(b.m.n)
      : wlSort === "added" ? (a, b) => addedAt(b) - addedAt(a) || a.m.n.localeCompare(b.m.n)
      : wlSort === "want" ? (a, b) => b.adders.size - a.adders.size || addedAt(b) - addedAt(a) || a.m.n.localeCompare(b.m.n)
      : (a, b) => b.adders.size - a.adders.size || b.at - a.at);
  const done = mineDone.filter(w => (!wlQ || w.m.n.toLowerCase().includes(wlQ)) && (!mixed || wlType === "all" || kindOk(wlType, w.m)) && !wlNobody);
  const grouped = wlMode !== "mine" && wlSort === "genre" && items.length >= 8 && !wlQ;
  const shown = items;
  if ([...items, ...done].some(w => !(key(w.m) in rateCache))) setTimeout(() => fillGenres([...items, ...done]), 0);
  { const need = wlStream ? preStream : shown; setTimeout(() => fillProv(need), 0); } // streaming logos show on every tile automatically
  const fchip = (id, l, n, on) => `<button class="chip${on ? " on" : ""}" data-wlf="${esc(id)}">${esc(l)}${n != null ? ` <i>${n}</i>` : ""}</button>`;
  // Netflix-style poster tiles: tap opens the title sheet (Watched?, remove, suggest, where to stream live there).
  const tile = w => {
    const l = provCache[key(w.m)]?.l || [], mp = l.filter(p => svc.has(p.id)), pv = (mp.length ? mp : l)[0];
    const mx = sawMap(s, w.m)?.get(me.id), mineSaw = !!mx?.v && (!mx.m || key(mx.m) === key(w.m)), n = w.adders.size;
    if (wlMode === "mine") { const r = rateOf(w.m), g = genreOf(w.m), fr = frOf(w).sort((a, b) => (b[1].s || 0) - (a[1].s || 0)), av = frAvg(w);
      return `<div class="mw-i ar-i wl-ar" data-open="${esc(key(w.m))}">${posterB(s, w.m)}<div class="body"><b>${esc(w.m.n)}${w.m.y ? ` <small>${esc(w.m.y)}</small>` : ""}${kindTag(w.m)}</b>
        ${g && g !== "Other" ? `<small class="hint">${esc(g)}</small>` : ""}
        ${(wants => fr.length || wants.length ? `<div class="mw-ppl">${fr.map(([id, x]) => frRing(s, id, x.s)).join("")}${wants.map(id => frRing(s, id, 0, "want")).join("")}</div>` : `<small class="hint">No friend has seen it yet</small>`)(comb ? [...w.adders.keys()].filter(id => id !== me.id && s.members.has(id) && !fr.some(([f]) => f === id)) : [])}</div>
        <div class="ar-avg">${av ? `<b>★ ${sc10(av)}</b><small>club</small>` : r ? `${rateRing(r)}<small>TMDB</small>` : `<small>no score</small>`}${pv ? `<img class="row-prov${mp.length ? " mine" : ""}" src="${M.IMG}w92${esc(pv.logo)}" alt="${esc(pv.n)}" title="${esc(pv.n)}">` : ""}</div></div>`; }
    return "";
  };
  // Long lists become Netflix-style rows per genre (each title in its main genre); short ones stay a simple grid.
  const tiles = list => {
    const gc = wlMode === "mine" ? "mw-list" : "wl-grid wl-rows";
    if (!grouped) return `<div class="${gc}">${list.map(tile).join("")}</div>`;
    if (list.some(w => !genreCache[key(w.m)])) setTimeout(() => fillGenres(list), 0);
    const groups = {}; for (const w of list) (groups[genreOf(w.m) || "Loading…"] ||= []).push(w);
    return Object.entries(groups).sort((a, b) => (a[0] === "Loading…") - (b[0] === "Loading…") || (a[0] === "Other") - (b[0] === "Other") || b[1].length - a[1].length)
      .map(([g, ws]) => `<details class="g-sec" data-g="${esc(g)}"${genreShut.has(g) ? "" : " open"}><summary>${esc(g)} <i>${ws.length}</i></summary><div class="${gc}">${ws.map(tile).join("")}</div></details>`).join("");
  };
  return `<div id="wlCard">
    ${wlMode === "mine" ? (n => n ? `<button class="wl-clash" data-clash>⚠️ ${n} title${n === 1 ? " is" : "s are"} on Up next but also marked as seen. <b>Check ${n === 1 ? "it" : "them"}</b></button>` : "")(seenClash(s).length) : ""}
    ${wlMode === "mine" ? `<p class="hint" id="wlStatus"${wlMsg ? "" : " hidden"}>${esc(wlMsg)}</p>` : ""}
    ${wlMode === "club" && location.hash === "#demo" && !hasDemo(active().id) ? `<button class="fy-demo" data-demo="1">Add test friends</button>` : ""}
    ${false ? "" : `
    ${wlMode === "club" && !friends.length ? `<p class="hint">Your friends' watchlists show up here once they add films. Invite them with the Invite button above.</p>` : ""}
    ${(() => { if (wlMode !== "mine") return ""; const sel = cmpSel("data-wlssel", [["club", "Everyone"], ...(wfrs.length ? [["fr", "Friends"]] : []), ["mine", "Mine"]], wlScope, "Whose list"), fr = wlScope === "fr" && wfrs.length ? libFrRow(s, wfrs, wnOf) : "";
      const ty = mixed ? `<div class="ty-chips">${wlKinds.map(([k, l]) => `<button class="tyc${k === wlType ? " on" : ""}" data-wlt="${k}">${l}</button>`).join("")}</div>` : ""; // v336: same compact row as the Wall
      return preStream.length > 1 || wlQ ? "" : `<div class="wl-tools lib-tools cmp">${sel}</div>${fr}${ty}`; })()}
    ${wlMode === "mine" && (preStream.length > 1 || wlQ) ? libTools({ compact: { pre: cmpSel("data-wlssel", [["club", "Everyone"], ...(wfrs.length ? [["fr", "Friends"]] : []), ["mine", "Mine"]], wlScope, "Whose list") }, below: (wlScope === "fr" && wfrs.length ? libFrRow(s, wfrs, wnOf) : "") + (mixed ? `<div class="ty-chips">${wlKinds.map(([k, l]) => `<button class="tyc${k === wlType ? " on" : ""}" data-wlt="${k}">${l}</button>`).join("")}</div>` : ""), qid: "wlQ_" + wlMode, q: wlQ, fattr: "data-wlfo", nf: (wlFr4 ? 1 : 0) + (wlNobody ? 1 : 0) + (wlStream ? 1 : 0) + wlGen.size + 0, open: wlFiltOpen, foldT: "Show",
      chips: [...[...wlGen].map(g => [g, "data-wlgen", g]), ...(wlFr4 ? [["★ Friends 4+", "data-f4", 0]] : []), ...(wlNobody ? [["Nobody's seen", "data-nb", 0]] : []), ...(wlStream ? [["My services", "data-st", 0]] : [])],
      gen: { attr: "data-wlgen", sel: wlGen, list: genreCounts(preGen.map(w => w.m)) },
      sortSel: ["data-so", [["added", "Added"], ["club", "Friends loved it"], ["rate", "TMDB score"], ["az", "A–Z"], ["year", "Year"], ...(comb ? [["want", "Most wanted"]] : [])], wlSort],
      fold: (chip => `<div class="ar-who ar-min">${allLists(s).length || listMaker(s) ? chip("data-wlchk", false, "📋 Checklists") : ""}${chip("data-f4", wlFr4, "★ Friends 4+")}${chip("data-nb", wlNobody, "👀 Nobody's seen")}${chip("data-st", wlStream, "📺 My services" + (wlStream && provBusy ? "…" : ""))}</div>`)((attr, on, l) => `<button class="chip${on ? " on" : ""}" ${attr}="${on ? 0 : 1}" aria-pressed="${on}">${l}</button>`) }) : ""}
    ${wlMode === "mine" ? libSum(shown.map(w => w.m), (xs => xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0)(shown.map(frAvg).filter(Boolean))).replace("club average", "friends' average") : ""}${tiles(shown)}${done.length ? `<details class="g-sec wl-done" data-g="__watched"${genreShut.has("__watched") ? "" : " open"}><summary>✓ Watched <i>${done.length}</i></summary><div class="wl-grid">${done.map(tile).join("")}</div></details>` : ""}${items.length || done.length ? "" : `${!base.length ? empty("🍿", "Nothing to watch? Impossible.", "Tap ＋ Add to put titles here, or import a list in Settings.") : `<p class="hint">${wlMode === "mine" ? "Nothing left to watch on your list. Tap + Add to add more." : "Nothing here that you haven't watched yet."}</p>`}`}
`}
  </div>`;
}
// v326: Checklists live inside the Watchlist: one fold on top (open state remembered), and a "📋 Checklists" chip that shows only them.
let wlChkOpen = LS.get("marqueeWlChk", false), wlChkOnly = false;
function wlPane(s, cands) {
  const ls = allLists(s), nb = ls.filter(l => listProg(s, l).done).length, maker = listMaker(s);
  if (!ls.length && !maker) wlChkOnly = false;
  const fold = ls.length || maker ? `<details class="more wl-chk" id="wlChk"${wlChkOpen || wlChkOnly ? " open" : ""}><summary>📋 Checklists · ${ls.length}${nb ? ` · 🏅 ${nb}` : ""}</summary><div id="listsView"></div></details>` : "";
  return wlChkOnly ? `<div class="lib-chips wl-chkonly"><button class="lib-chip" data-wlchk="0">📋 Checklists <i>✕</i></button></div>${fold}` : `${fold}${wlCard(s, cands, "mine")}`;
}
const myWlCount = s => { const picked = new Set(Object.values(s.picks).map(key)); return [...s.wl.values()].filter(w => !picked.has(key(w.m)) && w.adders.has(me.id) && !(x => !!x?.v && (!x.m || key(x.m) === key(w.m)) && !((w.addAt?.get(me.id) || 0) > (x.at || 0)))(sawMap(s, w.m)?.get(me.id))).length; };
const _shc = new WeakMap();
function shelvesUsed(s) { const has = new Set(); const add = m => m && has.add(SHELVES.find(x => x[3].includes(kindOf(m)))?.[0]);
  for (const [sk, mp] of Object.entries(s.saw)) add(titleBySk(s, sk) || [...mp.values()].find(x => x.m)?.m); for (const w of s.wl.values()) add(w.m); for (const g of s.sugs) add(g.m); return has; }
function shelfState(s) { // v340: the club as seen from one shelf (logs, Up next, tips and busy lines of that shelf only)
  const c = _shc.get(s); if (c?.sh === shelf) return c.v;
  const v = {}; for (const k of Object.keys(s)) if (!k.startsWith("_")) v[k] = s[k];
  v.saw = {}; for (const [sk, mp] of Object.entries(s.saw)) if (onShelf(titleBySk(s, sk) || [...mp.values()].find(x => x.m)?.m)) v.saw[sk] = mp;
  v.wl = new Map([...s.wl].filter(([, w]) => onShelf(w.m))); v.sugs = s.sugs.filter(g => onShelf(g.m));
  v.busy = Object.fromEntries(Object.entries(s.busy || {}).filter(([, mp]) => onShelf([...mp.values()][0]?.m)));
  _shc.set(s, { sh: shelf, v }); return v; }
const shelfBar = s => { const used = shelvesUsed(s); used.add(shelf); used.add("screen"); const l = SHELVES.filter(x => used.has(x[0])); if (l.length < 2) return "";
  return `<div class="shelves" role="tablist" aria-label="Shelf">${l.map(([k, ic, lb]) => `<button class="shelf${k === shelf ? " on" : ""}" data-shelf="${k}" role="tab" aria-selected="${k === shelf}"><span aria-hidden="true">${ic}</span>${esc(lb)}</button>`).join("")}</div>`; };
function setShelf(k) { if (k === shelf) return; shelf = k; LS.set("marqueeShelf", k); const ks = shelfKinds();
  mwType = "all"; mwTips = false; wlType = "all"; if (!ks.includes(findType)) findType = "all";
  const pk = POP_KINDS.filter(x => ks.includes(x)); if (!pk.includes(popType)) { popType = pk[0] || "movie"; LS.set("marqueePopType", popType); popList = null; }
  soonType = k === "games" ? "game" : "movie"; if (k === "read") rtPane = "pop"; }
const pulpPick = (opts, cur, attr, three) => `<div class="wl-pick${three ? " three" : ""}" role="tablist">${opts.map(([k, ch, l, dot], i) => `<button class="pulp-head${i ? " alt" : ""}${cur === k ? " on" : ""}${dot ? " dot" : ""}" ${attr}="${k}" role="tab" aria-selected="${cur === k}"><span class="chapter">${ch}</span><span class="bang${!/\s/.test(l) && String(l).length >= 10 ? " long" : ""}">${l}</span></button>`).join("")}</div>`;
let rtPane = (v => v === "soon" || v === "ch" ? v : "pop")(LS.get("marqueeRtPane", "pop")), clubPane = LS.get("marqueeClubPane", "club"); if (clubPane === "rate") clubPane = "club"; let lsPane = LS.get("marqueeLsPane", "arch"); if (lsPane !== "ch") lsPane = "arch"; if (rtPane === "old") rtPane = "pop";
// ---------- Coming soon: films opening in Belgian cinemas in the next six months (TMDB), by Belgian release date ----------
let soonList = LS.get("marqueeSoon", null), soonBusy = false, soonGenFor = null;
if (soonList && (Date.now() - soonList.at > 432e5)) soonList = null;
async function loadSoon() {
  if (soonBusy) return; soonBusy = true;
  const today = iso(new Date()), end = isoAdd(today, 183);
  try {
    const pages = await Promise.all([1, 2, 3].map(page => M.tm("/discover/movie", { region: "BE", with_release_type: "2|3", "release_date.gte": isoAdd(today, 1), "release_date.lte": end, sort_by: "popularity.desc", include_adult: "false", page })));
    const xs = pages.flatMap(d => d.results || []).filter(x => x.poster_path && (x.popularity || 0) >= 3).filter((x, i, a) => a.findIndex(o => o.id === x.id) === i).slice(0, 45);
    const work = [...xs], out = [];
    await Promise.all([1, 2, 3, 4].map(async () => { while (work.length) { const x = work.shift(); let d = "";
      try { const j = await M.tm(`/movie/${x.id}/release_dates`); const be = (j.results || []).find(r => r.iso_3166_1 === "BE"); d = ((be?.release_dates || []).filter(r => r.type === 2 || r.type === 3).map(r => r.release_date.slice(0, 10)).sort()[0]) || ""; } catch {}
      d ||= x.release_date || ""; if (d > today && d <= end) out.push({ m: tmdbToM(x), d, r: x.vote_count >= 5 ? +(+x.vote_average || 0).toFixed(1) : 0 }); } }));
    soonList = { at: Date.now(), l: out.sort((a, b) => a.d.localeCompare(b.d) || a.m.n.localeCompare(b.m.n)) };
    try { LS.set("marqueeSoon", soonList); } catch {}
  } catch { soonList = soonList || { at: 0, l: [] }; }
  soonBusy = false; render();
}
// v328: Coming soon has Films / Games (upcoming games from RAWG, by release date).
let soonType = LS.get("marqueeSoonType", "movie") === "game" ? "game" : "movie", soonGames = null, soonGBusy = false;
async function loadSoonGames() {
  if (soonGBusy) return; soonGBusy = true; const today = iso(new Date());
  try { const j = await RAWG("games", `dates=${isoAdd(today, 1)},${isoAdd(today, 183)}&ordering=-added&page_size=40`);
    soonGames = { at: Date.now(), l: (j.results || []).filter(x => x.released && !x.tba).map(x => ({ m: gameM(x), d: x.released, r: 0 })).sort((a, b) => a.d.localeCompare(b.d) || a.m.n.localeCompare(b.m.n)) };
  } catch { soonGames = { at: 0, l: [] }; }
  if (!soonGames.l.filter(f => f.d > today).length) { exEmpty("soon-game", true); soonType = "movie"; } else exEmpty("soon-game", false);
  soonGBusy = false; render();
}
function soonHtml(s) {
  soonType = shelf === "games" ? "game" : "movie"; const seg = ""; // v340: the shelf picks films or games
  if (soonType === "game") return seg + soonRows(s, soonGames, loadSoonGames, "Games coming out in the next six months, by release date.", "Looking up upcoming games…");
  return seg + soonRows(s, soonList, loadSoon, "Films coming to Belgian cinemas, by release date.", "Looking up what's coming to cinemas…");
}
function soonRows(s, soonList, load, intro, wait) {
  if (!soonList) { setTimeout(load, 0); return `<p class="hint">${wait}</p>`; }
  const today = iso(new Date()), l = soonList.l.filter(f => f.d > today);
  if (!l.length) return `<p class="hint">Couldn't load upcoming releases. Check your connection.</p>`;
  if (soonGenFor !== soonList && l.some(f => !genreCache[key(f.m)])) { soonGenFor = soonList; setTimeout(() => fillGenres(l.map(f => ({ m: f.m }))), 0); }
  let lastMo = "";
  return `<p class="hint">${intro}</p><div class="wl-grid wl-rows pop-rows">${l.map(f => { const m = f.m, mine = s.wl.get(key(m))?.adders.has(me.id), mo = f.d.slice(0, 7);
    const head = mo !== lastMo ? `<h5 class="mw-mo">${esc(fmtDay(f.d, "mo"))}${f.d.slice(0, 4) !== today.slice(0, 4) ? " " + f.d.slice(0, 4) : ""}</h5>` : ""; lastMo = mo;
    return `${head}<button class="wl-row pop-row" data-open="${esc(key(m))}" aria-label="${esc(m.n)}"><span class="pop-rk soon-d"><b>${+f.d.slice(8)}</b><small>${esc(fmtDay(f.d, "wd"))}</small></span>${posterB(s, m)}<span class="body"><b>${esc(m.n)}</b>
      <small class="hint">${esc([genreOf(m) !== "Other" ? genreOf(m) : "", (n => n ? `${n} want it` : "")(s.wl.get(key(m))?.adders.size || 0)].filter(Boolean).join(" · "))}</small>
      </span></button>`; }).join("")}</div>`;
}
// ---------- Popular: this week's most popular films (TMDB trending), with who in the club wants or saw them ----------
// v330: Explore tiles whose source came back empty stay hidden for a day (user: take out what shows no results).
const exEmptyMap = LS.get("marqueeExEmpty", {}), exEmpty = (k, on) => { if (on) exEmptyMap[k] = Date.now(); else delete exEmptyMap[k]; LS.set("marqueeExEmpty", exEmptyMap); };
const exOk = k => !(exEmptyMap[k] && Date.now() - exEmptyMap[k] < 864e5);
let popGenFor = null, popList = null, popBusy = false, popType = (v => POP_KINDS.includes(v) && exOk(v) ? v : "movie")(LS.get("marqueePopType", "movie")), popSort = "pop"; // v257: Coming soon is its own Explore tab again
async function loadPop() {
  if (popBusy) return; popBusy = true;
  try {
    // v328: games, books and comics have their own Popular lists
    if (popType === "game") popList = ((await RAWG("games", `dates=${isoAdd(iso(new Date()), -90)},${iso(new Date())}&ordering=-added&page_size=40`)).results || []).map(gameM).filter(m => m.p);
    else if (popType === "book") popList = ((await jget("https://openlibrary.org/trending/weekly.json?limit=40")).works || []).map(x => olM(x, "book")).filter(m => m.p && m.i);
    else if (popType === "comic") { const g = l => jget(`https://www.googleapis.com/books/v1/volumes?q=subject:comics&orderBy=newest&maxResults=40&printType=books${l ? "&langRestrict=" + l : ""}`).then(j => (j.items || []).map(x => gbM(x, "comic")).filter(m => m.p)).catch(() => []);
      const nl = await g("nl"); popList = nl.length >= 10 ? nl : [...nl, ...(await g(""))].filter((m, i, a) => a.findIndex(o => o.i === m.i) === i); }
    if (!isTm({ t: popType })) { popList = popList.filter((m, i, a) => a.findIndex(o => o.i === m.i) === i);
      if (!popList.length) { exEmpty(popType, true); popType = "movie"; LS.set("marqueePopType", popType); popList = null; } else exEmpty(popType, false); // v330: a tile that comes back empty is hidden for a day
      popBusy = false; render(); return; }
    const pages = await Promise.all([1, 2].map(page => M.tm(`/trending/${popType}/week`, { page })));
    popList = pages.flatMap(d => d.results || []).filter(x => x.poster_path).map(x => ({ t: popType, i: x.id, n: x.title || x.name, y: (x.release_date || x.first_air_date || "").slice(0, 4), p: x.poster_path || "", _r: x.vote_count >= 5 ? +(+x.vote_average || 0).toFixed(1) : 0 })).filter((m, i, a) => a.findIndex(o => o.i === m.i) === i);
    for (const m of popList) { rateCache[key(m)] = m._r; delete m._r; }
  } catch { if (!isTm({ t: popType })) { exEmpty(popType, true); popType = "movie"; LS.set("marqueePopType", popType); popList = null; popBusy = false; render(); return; } popList = popList || []; }
  popBusy = false; render();
}
function popHtml(s) {
  if (!shelfKinds().includes(popType)) { const k = POP_KINDS.filter(exOk).find(x => shelfKinds().includes(x)); if (!k) return `<p class="hint">Nothing to explore for this shelf yet.</p>`; popType = k; popList = null; }
  // Same readable rows as the watchlist: rank, poster, title, score, and whether you've seen it or listed it.
  const tile = (w, rank) => { const r = rateOf(w.m), g = genreOf(w.m), saw = sawIt(s, w.m), mine = w.adders.has(me.id), ch = cnChips(s, w.m);
    // v294: same row as Seen Before / Watchlist (no rank column).
    return `<div class="mw-i ar-i pop-row" data-open="${esc(key(w.m))}" role="button" aria-label="${esc(w.m.n)}">${posterB(s, w.m)}<div class="body"><b>${esc(w.m.n)}${w.m.y ? ` <small>${esc(w.m.y)}</small>` : ""}${kindTag(w.m)}</b>
      ${g && g !== "Other" ? `<small class="hint">${esc(g)}</small>` : ""}
      ${(c => c.html ? `<div class="mw-ppl">${c.html}</div>` : "")(ch)}</div>${cnScore(ch.avg, r)}</div>`; };
  if (!popList) { loadPop(); return `<p class="hint">Loading what's popular this week…</p>`; }
  const popKs = POP_KINDS.filter(exOk).filter(k => shelfKinds().includes(k)), popSeg = popKs.length > 1 ? comicSeg("data-popt", popKs.map(k => [k, TK[k].pl]), popType) : ""; // v340: only this shelf's kinds
  if (!popList.length) return `${popSeg}<p class="hint">Couldn't load the popular list. Check your connection.</p>`;
  const sg = (attr, opts, cur) => `<div class="seg">${opts.map(([k, l]) => `<button class="${k === cur ? "on" : ""}" ${attr}="${k}">${l}</button>`).join("")}</div>`;
  // v294: same look as the other columns: Films / Series as comic tiles, sort as a pill row underneath.
  const seg = `${popSeg}${popType === "game" ? `<p class="hint">Most added on <a class="link" href="https://rawg.io" target="_blank" rel="noopener">RAWG</a> in the last 3 months.</p>` : popType === "book" ? `<p class="hint">Trending this week on Open Library.</p>` : popType === "comic" ? `<p class="hint">New comic albums on Google Books.</p>` : ""}<div class="wl-filt"><div class="wl-frow"><label class="lib-sortw"><span class="sr">Sort</span><select class="lib-sort" data-popsel aria-label="Sort">${[["pop", "Most popular"], ["rate", "★ Rating"]].map(([k, l]) => `<option value="${k}"${k === popSort ? " selected" : ""}>${l}</option>`).join("")}</select></label></div></div>`; // v334: dropdown like the Wall
  const ranked = popList.map((m, i) => ({ m, i })); if (popSort === "rate") ranked.sort((a, b) => rateOf(b.m) - rateOf(a.m));
  if (popGenFor !== popList && ranked.some(({ m }) => !genreCache[key(m)])) { popGenFor = popList; setTimeout(() => fillGenres(ranked.map(({ m }) => ({ m }))), 0); }
  return `${seg}<div class="mw-list pop-rows">${ranked.map(({ m }, i) => { const w = s.wl.get(key(m)) || { m, adders: new Map() }; return tile({ ...w, m: w.m || m }, i + 1); }).join("")}</div>`;
}
// ---------- genres for the watchlist rows (cached on this device) ----------
const genreCache = LS.get("marqueeGenres", {});
const rateCache = LS.get("marqueeRates", {}); // TMDB score per title, for the Rating sort and badges
const rateOf = m => isTm(m) ? rateCache[key(m)] || 0 : +m?.r || rateCache[key(m)] || 0; // v327: games/books carry their own score (out of 10)
const rateSrc = m => isTm(m) ? "TMDB" : m.t === "game" ? "Metacritic" : String(m.i).startsWith("wd_") ? "Wikipedia" : "Google";
// Score badge: a comic stamp with a ring that fills to the score, green / yellow / grey by how good it is.
const rateCol = r => r >= 7.5 ? "#2fbf5b" : r >= 6 ? "#ffd400" : "#9a94a6";
const rateRing = (r, big) => `<span class="rring${big ? " big" : ""}" style="--p:${Math.round(r * 10)};--c:${rateCol(r)}" aria-label="Rated ${r.toFixed(1)} out of 10"><b>${r.toFixed(1)}</b></span>`;
const genreShut = new Set(); // genre sections you folded (all open by default)
let cinePane = "cal", mwPane = "list", genreBusy = false, wlSort = LS.get("marqueeWlSort2", "az");
async function fillGenres(items) {
  if (genreBusy) return;
  const work = items.filter(w => !genreCache[key(w.m)] || !(key(w.m) in rateCache)).slice(0, 400); if (!work.length) return;
  genreBusy = true;
  await Promise.all([1, 2, 3, 4].map(async () => { while (work.length) { const w = work.shift(); if (!isTm(w.m)) { genreCache[key(w.m)] ||= ["Other"]; rateCache[key(w.m)] = +w.m.r || 0; continue; } try { const j = await M.tm(`/${w.m.t}/${w.m.i}`); genreCache[key(w.m)] = (j.genres || []).map(g => g.name).slice(0, 3); rateCache[key(w.m)] = j.vote_count >= 5 ? +(+j.vote_average || 0).toFixed(1) : 0; if (!genreCache[key(w.m)].length) genreCache[key(w.m)] = ["Other"]; } catch {} } }));
  try { LS.set("marqueeGenres", genreCache); LS.set("marqueeRates", rateCache); } catch {}
  genreBusy = false; render();
}
const genreOf = m => (genreCache[key(m)] || [])[0]?.replace(/^Sci-Fi & Fantasy$/, "Science Fiction").replace(/^Action & Adventure$/, "Action") || "";
// ---------- general info for the title sheet (genres, length, rating, people, plot, trailer) ----------
const infoCache = {};
async function titleInfo(m) {
  const k = key(m); if (infoCache[k]) return infoCache[k];
  if (!isTm(m)) { try { const i = await otherInfo(m); if (i.gl?.length) genreCache[k] = i.gl.slice(0, 3); return (infoCache[k] = i); } catch { return null; } }
  try {
    const j = await M.tm(`/${m.t}/${m.i}`, { append_to_response: "credits,videos" });
    const crew = j.credits?.crew || [];
    const by = m.t === "tv" ? (j.created_by || []).map(x => x.name).slice(0, 2).join(" & ") : crew.filter(x => x.job === "Director").map(x => x.name).slice(0, 2).join(" & ");
    const len = m.t === "tv" ? [j.number_of_seasons ? `${j.number_of_seasons} season${j.number_of_seasons === 1 ? "" : "s"}` : "", j.status === "Ended" ? "ended" : j.in_production ? "still running" : ""].filter(Boolean).join(", ")
      : j.runtime ? `${Math.floor(j.runtime / 60)}h ${String(j.runtime % 60).padStart(2, "0")}m` : "";
    const yt = (j.videos?.results || []).filter(v => v.site === "YouTube"), tr = yt.find(v => v.type === "Trailer" && v.official) || yt.find(v => v.type === "Trailer") || yt[0];
    return (infoCache[k] = { genres: (j.genres || []).map(g => g.name).slice(0, 3).join(", "), len, rate: j.vote_count && j.vote_average ? j.vote_average.toFixed(1) : "", votes: j.vote_count || 0,
      by, cast: (j.credits?.cast || []).slice(0, 4).map(x => x.name).join(", "), plot: j.overview || "", trailer: tr?.key || "", bd: /^\/[\w.-]{1,60}$/.test(j.backdrop_path || "") ? j.backdrop_path : "" });
  } catch { return null; }
}
// ---------- where to stream (Belgium) ----------
const PROV_TTL = 3 * 864e5;
let provCache = LS.get("marqueeProv", {});
// v324: the Wall only shows these services (user's pick), under a short name. Ad tiers and channel add-ons fold into the main one.
const PROV_OK = [[/^netflix/i, "Netflix"], [/^disney/i, "Disney+"], [/^amazon prime video/i, "Prime Video"], [/^(hbo )?max\b|^hbo max/i, "HBO Max"], [/^apple tv(\+| plus)/i, "Apple TV+"], [/^vrt ?max/i, "VRT MAX"], [/^goplay/i, "GoPlay"], [/^vtm ?go/i, "VTM GO"]];
const provShort = n => (PROV_OK.find(([r]) => r.test(n || "")) || [])[1] || "";
const myServices = () => new Set(LS.get("marqueeMyServices", []));
async function getProv(m) {
  const k = key(m), c = provCache[k];
  if (!isTm(m)) return (provCache[k] = { t: now(), l: [], u: "" }); // games and books: no streaming (cached, so nothing keeps asking)
  if (c && now() - c.t < PROV_TTL) return c;
  const j = await M.tm(`/${m.t}/${m.i}/watch/providers`), be = j.results?.BE || {};
  const l = [...(be.flatrate || []), ...(be.free || []), ...(be.ads || [])].filter((x, i, a) => a.findIndex(y => y.provider_id === x.provider_id) === i).map(x => ({ id: x.provider_id, n: x.provider_name, logo: x.logo_path }));
  provCache[k] = { t: now(), l, u: be.link || "" };
  const keys = Object.keys(provCache); if (keys.length > 400) for (const x of keys.sort((a, b) => provCache[a].t - provCache[b].t).slice(0, 100)) delete provCache[x];
  LS.set("marqueeProv", provCache);
  return provCache[k];
}
const provLogos = (l, mine) => l.map(p => `<img class="prov${mine?.has(p.id) ? " mine" : ""}" src="${M.IMG}w92${esc(p.logo)}" alt="${esc(p.n)}" title="${esc(p.n)}">`).join("");
let allServices = null;
async function loadServices() {
  if (allServices) return allServices;
  const [a, b] = await Promise.all(["movie", "tv"].map(t => M.tm(`/watch/providers/${t}`, { watch_region: "BE" }).catch(() => ({ results: [] }))));
  const map = new Map();
  for (const x of [...(a.results || []), ...(b.results || [])]) if (!map.has(x.provider_id)) map.set(x.provider_id, { id: x.provider_id, n: x.provider_name, logo: x.logo_path, pr: x.display_priorities?.BE ?? x.display_priority ?? 99 });
  return (allServices = [...map.values()].sort((x, y) => x.pr - y.pr).slice(0, 24));
}
async function openServices(done) {
  const bg = el(`<div class="sheet-bg"><div class="sheet" role="dialog" aria-label="My streaming services"><h3>My streaming services</h3><p class="hint">Pick what you pay for. Titles on these get marked, and you can filter Up next on them.</p><div class="svc-grid"><p class="hint">Loading…</p></div><button class="primary" id="svcDone">Done</button></div></div>`);
  document.body.appendChild(bg);
  const mine = myServices(), grid = bg.querySelector(".svc-grid");
  const list = await loadServices();
  grid.innerHTML = list.map(p => `<button class="svc${mine.has(p.id) ? " on" : ""}" data-svc="${p.id}"><img src="${M.IMG}w92${esc(p.logo)}" alt=""><span>${esc(p.n)}</span></button>`).join("") || `<p class="hint">Couldn't load the services. Try again later.</p>`;
  grid.querySelectorAll("[data-svc]").forEach(b => b.onclick = () => { const id = +b.dataset.svc; mine.has(id) ? mine.delete(id) : mine.add(id); b.classList.toggle("on", mine.has(id)); });
  const close = () => { LS.set("marqueeMyServices", [...mine]); bg.remove(); done?.(); fsServices(); };
  bg.querySelector("#svcDone").onclick = close;
  bg.addEventListener("click", e => { if (e.target === bg) close(); });
}
// Settings: streaming services and notifications live there.
function leaveClub(id) {
  LS.set("marqueeClubsGone", [...new Set([...LS.get("marqueeClubsGone", []), id])]);
  LS.set("marqueeClubs", LS.get("marqueeClubs", []).filter(x => x.id !== id)); try { localStorage.removeItem(evKey(id)); } catch {}
  delete store[id]; if (activeId === id) { activeId = clubs()[0]?.id || null; LS.set("marqueeClubActive", activeId); } live(); render();
}
function renderSettingsExtras() {
  const st = $("setStream"), pu = $("setPush"), cl = $("setClubs");
  const im = $("setImport"); // importing watchlists, ratings and diaries lives in Settings
  if (im) { im.innerHTML = `<b>Import</b><button class="imp-card" id="lsImp"><span class="imp-ic"><i class="imdb">IMDb</i><i class="lb"><b></b><b></b><b></b></i></span><span class="imp-tx"><b>Import from IMDb or Letterboxd</b><small>Watchlists go on Up next; ratings and diaries mark titles as watched</small></span><span class="imp-go">›</span></button><p class="hint" id="lsStatus"${wlMsg ? "" : " hidden"}>${esc(wlMsg)}</p>`;
    im.hidden = !me || !clubs().length; im.querySelector("#lsImp").onclick = () => { if (wlApi) wlApi.openImport(); else M.toast("Open your club once first."); }; }
  // Version line at the bottom of Settings, so a screenshot shows which version a device runs.
  if (!$("appVer")) { const v = document.createElement("p"); v.id = "appVer"; v.className = "hint"; v.style.textAlign = "center"; $("setClubs")?.parentElement.appendChild(v); fetch("sw.js", { cache: "no-cache" }).then(r => r.text()).then(t => { v.textContent = "Marquee " + ((t.match(/marquee-(v\d+)/) || [])[1] || ""); }).catch(() => {}); }
  if (cl) {
    const list = clubs();
    cl.innerHTML = `<b>My clubs</b>${list.length ? list.map(c => { const s = derive(c.id), n = s.members.size, here = c.id === active()?.id;
      return `<div class="club-row"><div><b>${esc(s.name || c.name)}</b><small class="hint">${n} member${n === 1 ? "" : "s"}${here ? " · open now" : ""}</small></div>${here ? "" : `<button data-copen="${esc(c.id)}">Open</button>`}<button class="link danger" data-cleave="${esc(c.id)}">Leave</button></div>`; }).join("") : `<p class="hint">You're not in a club yet.</p>`}
`;
    cl.querySelectorAll("[data-copen]").forEach(b => b.onclick = () => { activeId = b.dataset.copen; LS.set("marqueeClubActive", activeId); live(); render(); M.setView("club"); });
    cl.querySelectorAll("[data-cleave]").forEach(b => b.onclick = () => { const c = clubs().find(x => x.id === b.dataset.cleave); if (!c || !confirm(`Leave ${derive(c.id).name || c.name}? It's removed from all your devices. You can rejoin with an invite link.`)) return; leaveClub(c.id); renderSettingsExtras(); M.toast("Left the club."); });
  }
  if (st) {
    const n = myServices().size;
    st.innerHTML = `<b>My streaming services</b><p class="hint">${n ? `${n} picked. Titles on them get marked and you can filter the club watchlist with "📺 On my services".` : "Pick what you pay for to see which titles you can stream right away."}</p><button id="setSvc">${n ? "Change services" : "Pick services"}</button>`;
    st.querySelector("#setSvc").onclick = () => openServices(() => { renderSettingsExtras(); render(); });
  }
  if (pu) {
    const P = window.MarqueePush;
    if (!P?.ready) { pu.hidden = true; return; }
    pu.hidden = false;
    const on = P.on();
    pu.innerHTML = `<b>Notifications</b><p class="hint">${on ? "On for this device. You hear about recommendations and reviews, even when Marquee is closed." : me ? "Get told about recommendations and reviews, even when Marquee is closed. Turn it on for each phone or computer." : "Join or start a club first, then turn notifications on here."}</p>${me ? `<button id="setPushBtn">${on ? "Turn off" : "🔔 Turn on notifications"}</button>` : ""}`;
    pu.querySelector("#setPushBtn")?.addEventListener("click", async e => {
      e.target.disabled = true;
      if (on) { await P.disable(); M.toast("Notifications off for this device."); }
      else { const r = await P.enable(me.id); M.toast(r === true ? "Notifications on. A test one arrives within a few minutes." : r); if (r === true) P.send({ to: [me.id], title: "Marquee notifications work 🎬", body: "You'll hear about recommendations and reviews, even when Marquee is closed." }); }
      renderSettingsExtras();
    });
  }
}
let wlStream = false, provBusy = false;
async function fillProv(items) {
  if (provBusy) return; provBusy = true;
  const todo = items.filter(w => !(provCache[key(w.m)] && now() - provCache[key(w.m)].t < PROV_TTL));
  const work = todo.slice();
  await Promise.all([1, 2, 3, 4].map(async () => { while (work.length) { const w = work.shift(); try { await getProv(w.m); } catch {} } }));
  provBusy = false; if (todo.length) render();
}

// ---------- suggestions (At home) ----------
// Recommendations, two parts (v241): "tips" = the strip on top of the Watched wall, "sentList" = You recommended, folded under it.
function forYouCard(s, part) {
  // Once a friend logs a suggestion as watched (just now or seen before) it clears: from their list and from "You recommended".
  const mine = sugForMe(s), sent = sugSent(s).filter(g => sugTo(s, g).some(id => sugOpen(s, g, id))), today = iso(new Date());
  const newest = (a, b) => (b.d || "").localeCompare(a.d || "") || (b.at || 0) - (a.at || 0);
  const fresh = mine.filter(g => !accAt(s, g, me.id)).sort(newest); sent.sort(newest);
  // Same readable rows as Watched: date, poster, title, who it's from (or to), and where it stands.
  const row = (g, out) => {
    const rec = sugTo(s, g), done = out ? rec.length && rec.every(id => !sugOpen(s, g, id)) : !sugOpen(s, g, me.id);
    const by = accBy(s, g, me.id), d = g.d || today, talkN = talkOf(s, g.m).length;
    const person = id => { const open = sugOpen(s, g, id), acc = accAt(s, g, id), x = sawMap(s, g.m)?.get(id); return `<span class="mw-p" style="--c:${frCol(s, id)}"${x?.x ? ` title="${esc(x.x)}"` : ""}>${esc(s.members.get(id)?.name || "?")}${!open ? ` ✓${x?.s ? " " + starStr(x.s) : ""}` : acc ? " 👍" : ""}</span>`; };
    const nSaw = rec.filter(id => !sugOpen(s, g, id)).length;
    const ppl = out ? (g.pv ? `<span class="rec-badge pv">📨 Sent to</span>${rec.map(person).join("")}` : `<span class="rec-badge">👍 Club</span><small class="hint">${nSaw ? `${nSaw} of ${rec.length} watched it` : "nobody watched it yet"}</small>`)
      : g.pv ? `<small class="hint">Just for you</small>` : ""; // v305: who it's from is the bar on top of the poster
    const status = [out ? (done ? "Everyone watched it" : "") : done ? "You watched it" : by ? "✓ On Up next" : "", talkN ? `💬 ${talkN}` : "", !out && (done || by) ? `<button class="link" data-sugdrop="${esc((g.ids || [g.id]).join(","))}">remove</button>` : ""].filter(Boolean).join(" · ");
    const said = talkOf(s, g.m).slice(-2).filter(e => e.x).map(e => `<small class="hint mw-rev"><b style="color:${e.a === me.id ? "var(--me-c)" : frCol(s, e.a)}">${esc(e.a === me.id ? "You" : s.members.get(e.a)?.name || e.n || "?")}</b> “${esc(String(e.x).slice(0, 140))}”</small>`).join(""); // v308: show the comments, not just a count
    return `<div class="mw-i sug-row${done ? " done" : ""}" data-open="${esc(key(g.m))}">${posterB(s, g.m)}<div class="body"><b>${esc(g.m.n)}${g.m.y ? ` <small>${esc(g.m.y)}</small>` : ""}${kindTag(g.m)}</b><div class="mw-ppl">${ppl}</div>${status ? `<small class="hint">${status}</small>` : ""}${said}</div>${out ? `<span class="sug-acts"><button class="sug-x" data-sugdrop="${esc((g.ids || [g.id]).join(","))}" aria-label="Take back" title="Take back this recommendation">✕</button></span>` : !done && !by ? `<span class="sug-acts"><button class="acc-btn" data-acc="${esc(g.id)}">＋ Up next</button><button class="sug-x" data-sugdrop="${esc((g.ids || [g.id]).join(","))}" aria-label="Dismiss" title="Not for me">✕</button></span>` : ""}</div>`;
  };
  if (part === "tips") { // v241: short strip on top of the Watched wall, only recommendations you haven't saved or dismissed yet
    const nr = newReviews(s);
    if (!nr.length && (!fresh.length || mwTips)) return "";
    return `<div id="fyCard" class="fy-tips">
    ${nr.length ? `<div class="rev-new"><b>🎬 Your recommendations got watched</b>${nr.map(r => `<p><b>${esc(r.name)}</b> watched <b>${esc(r.m.n)}</b>${r.s ? ` <span class="stars">${starStr(r.s)}</span>` : ""}${r.x ? `<br><i>“${esc(r.x)}”</i>` : ""}</p>`).join("")}<button class="link" id="revRead">Got it</button></div>` : ""}
    ${fresh.length && !mwTips ? `<button class="fy-line" data-fyline>👍 <b>${fresh.length}</b> new tip${fresh.length === 1 ? "" : "s"} <span aria-hidden="true">→</span></button>` : ""}</div>`; } // v334: one line; tapping it turns on the Tips switch
  if (part === "sentList") return sent.length ? `<details class="g-sec mw-older" id="fySent"><summary>You recommended <i>${sent.length}</i></summary><div class="mw-list">${sent.map(g => row(g, true)).join("")}</div></details>` : "";
  return "";
}
function findTitle(s, k) {
  return s.wl.get(k)?.m || [...(s.busy?.[k]?.values() || [])][0]?.m || [...(s.eps?.[k]?.values() || [])][0]?.m || popList?.find(m => key(m) === k) || ghentList?.find(g => key(g.m) === k)?.m || Object.values(ghentCache).find(g => g?.m && key(g.m) === k)?.m || kp.find(f => key(f.m) === k)?.m || soonList?.l.find(f => key(f.m) === k)?.m || s.sugs.find(g => key(g.m) === k)?.m || [...s.outs.values()].find(o => key(o.m) === k)?.m || Object.values(s.saw).length && Object.keys(s.saw).map(sk => titleBySk(s, sk)).find(m => m && key(m) === k) || Object.values(s.picks).find(m => key(m) === k) || null;
}
function openTitleByKey(s, k, focusSuggest) { const m = findTitle(s, k); if (m) openTitle(s, m, focusSuggest); }
let titleSheet = null;
// Seasons on a series' title sheet: tap one to mark it watched and give it its own stars ("ss" dates and "sr" ratings on your saw event).
function seasonsRow(bg, s, sk, m) {
  const box = bg.querySelector(".ts-seasons"); if (!box) return;
  M.tm(`/tv/${m.i}`).then(j => {
    const list = (j.seasons || []).map(x => ({ n: x.season_number, eps: x.episode_count || 0, y: (x.air_date || "").slice(0, 4) })).filter(x => x.n > 0);
    const seasons = list.length ? list : Array.from({ length: j.number_of_seasons || 0 }, (_, i) => ({ n: i + 1, eps: 0, y: "" }));
    if (!seasons.length) { box.innerHTML = ""; return; }
    const draw = () => { const x = (lastState || s).saw[sk]?.get(me.id), mine = x?.v ? x : null;
      box.innerHTML = `<b class="ts-sh">Seasons</b><div class="ss-row">${seasons.map(q => { const on = !!mine?.ss && q.n in mine.ss, r = mine?.sr?.[q.n];
        return `<button class="ss-chip${on ? " on" : ""}" data-ssn="${q.n}">S${q.n}${on ? " ✓" : ""}${r ? ` <i>${sc10(r)}</i>` : ""}</button>`; }).join("")}</div>
        <small class="hint">Tap a season to mark it watched and rate it.</small>`;
      box.querySelectorAll("[data-ssn]").forEach(b => b.onclick = () => openSeason(s, sk, m, seasons.find(q => q.n === +b.dataset.ssn), draw)); };
    draw();
  }).catch(() => { box.innerHTML = ""; });
}
// v342: tick episodes (series) or albums (comic series). One "ep" event per tap: { m, sn: season (0 = albums), e: [numbers], v, of: how many there are }.
async function albumList(m) { const id = String(m.i).slice(3), e = ((await jget(`${WD}action=wbgetentities&props=claims|sitelinks&ids=${id}`)).entities || {})[id] || {};
  const cr = ["P50", "P170", "P110", "P86"].flatMap(k => (e.claims?.[k] || []).map(c => c.mainsnak?.datavalue?.value?.id)).filter(Boolean).slice(0, 4); let by = [];
  if (cr.length) try { const ents = (await jget(`${WD}action=wbgetentities&props=labels&languages=nl|fr|en&ids=${cr.join("|")}`)).entities || {}; by = cr.map(q => (l => l?.nl?.value || l?.fr?.value || l?.en?.value || "")(ents[q]?.labels)).filter(Boolean); } catch {}
  const parts = (e.claims?.P527 || []).map(c => c.mainsnak?.datavalue?.value?.id).filter(Boolean).slice(0, 200), n = +((e.claims?.P1113 || [])[0]?.mainsnak?.datavalue?.value?.amount || 0);
  let titles = []; for (let i = 0; i < parts.length; i += 50) try { const ents = (await jget(`${WD}action=wbgetentities&props=labels&languages=nl|fr|en&ids=${parts.slice(i, i + 50).join("|")}`)).entities || {}; titles.push(...parts.slice(i, i + 50).map(q => (l => l?.nl?.value || l?.fr?.value || l?.en?.value || "")(ents[q]?.labels))); } catch { titles.push(...parts.slice(i, i + 50).map(() => "")); }
  return { n: Math.max(n, titles.length), titles, by, en: e.sitelinks?.enwiki?.title || "" }; }
function epsBox(bg, s, sk, m) {
  const sec = bg.querySelector(".ts-eps"), box = sec?.querySelector(".eps-box"); if (!box) return;
  const mm = { t: m.t, i: m.i, n: m.n, y: m.y, p: m.p }, tv = isTv(m), names = {};
  const parts0 = tv ? M.tm(`/tv/${m.i}`).then(j => (j.seasons || []).filter(x => x.season_number > 0 && x.episode_count > 0).map(x => ({ sn: x.season_number, of: x.episode_count, y: (x.air_date || "").slice(0, 4) })))
    : albumList(m).then(a => { if (a.titles.length) names[0] = a.titles; return a.n ? [{ sn: 0, of: a.n, y: "" }] : []; });
  Promise.race([parts0, new Promise(r => setTimeout(() => r(null), 8000))]).then(parts => { if (!bg.isConnected) return; if (!parts?.length) { sec.remove(); return; }
    let openSn = null;
    const loadNames = sn => { if (!tv || names[sn]) return; names[sn] = []; M.tm(`/tv/${m.i}/season/${sn}`).then(j => { names[sn] = (j.episodes || []).map(x => x.name || ""); if (bg.isConnected) draw(); }).catch(() => {}); };
    const draw = () => { const o = epOf(lastState || s, m), cnt = q => (o?.ss?.[q.sn] || []).filter(x => x <= q.of).length;
      if (openSn == null) openSn = (parts.find(q => q.sn === o?.last?.sn && cnt(q) < q.of) || parts.find(q => cnt(q) < q.of) || parts[0]).sn;
      box.innerHTML = parts.map(q => { const got = new Set(o?.ss?.[q.sn] || []), n = cnt(q), done = n >= q.of, nm = names[q.sn] || [], nx = Array.from({ length: q.of }, (_, i) => i + 1).find(e => !got.has(e));
        const sx = tv ? (lastState || s).saw[sk]?.get(me.id) : null, sr = sx?.v ? sx.sr?.[q.sn] : 0, sLog = !!(sx?.v && sx.ss && q.sn in sx.ss);
        return `<details class="eps-s${done ? " done" : ""}" data-sn="${q.sn}"${q.sn === openSn ? " open" : ""}><summary><b>${q.sn ? `Season ${q.sn}` : `${q.of} albums`}</b><small>${sr ? `★ ${sc10(sr)} · ` : ""}${n}/${q.of}${done ? " ✓" : ""}</small></summary>
          ${nx && nm[nx - 1] ? `<small class="hint eps-next">Next: ${q.sn ? "E" : "#"}${nx} · ${esc(nm[nx - 1])}</small>` : ""}
          <div class="eps-chips">${Array.from({ length: q.of }, (_, i) => i + 1).map(e => `<button class="ep${got.has(e) ? " on" : ""}" data-ep="${e}"${nm[e - 1] ? ` title="${esc(nm[e - 1])}"` : ""}>${q.sn ? "E" : ""}${e}</button>`).join("")}</div>
          <div class="eps-ft"><button class="link eps-all" data-epall="${done ? 0 : 1}">${done ? "Untick all" : `✓ ${q.sn ? "Whole season" : "All albums"}`}</button>${tv ? `<button class="link" data-eprate="${q.sn}">${sr ? `★ ${sc10(sr)} · change` : sLog ? "★ Rate this season" : "★ Log & rate this season"}</button>` : ""}</div></details>`; }).join(""); // v346: season stars live here now
      if (tv) loadNames(openSn);
      box.querySelectorAll("details").forEach(d => d.ontoggle = () => { if (d.open) { openSn = +d.dataset.sn; loadNames(openSn); } });
      const tick = async (q, es, v) => { await act("ep", { m: mm, sn: q.sn, e: es, v, of: q.of }); if (!bg.isConnected) return; draw();
        const o = epOf(lastState, m), full = v && (o?.ss?.[q.sn] || []).filter(x => x <= q.of).length >= q.of, all = parts.every(p => (o?.ss?.[p.sn] || []).filter(x => x <= p.of).length >= p.of);
        if (v && !all && !busyOn(lastState, m, me.id)) act("busy", { m: mm, v: 1 }); else if (all && busyOn(lastState, m, me.id)) act("busy", { m: mm, v: 0 }); // v346: ticking means you're busy with it; finishing clears it
        if (!full) return;
        if (tv) { const x = lastState.saw[sk]?.get(me.id); if (!(x?.v && x.ss && q.sn in x.ss)) openSeason(lastState, sk, m, { n: q.sn, eps: q.of, y: q.y }, () => {}); if (parts.every(p => (o.ss[p.sn] || []).length >= p.of)) M.toast(`🎉 You finished ${m.n}!`); }
        else if (!sawIt(lastState, m)) openReview(lastState, sk, m, { log: true }); };
      box.querySelectorAll("[data-ep]").forEach(b => b.onclick = () => { const q = parts.find(p => p.sn === +b.closest("details").dataset.sn), v = !b.classList.contains("on"); b.classList.toggle("on", v); tick(q, [+b.dataset.ep], v ? 1 : 0); });
      box.querySelectorAll("[data-eprate]").forEach(b => b.onclick = () => { const q = parts.find(p => p.sn === +b.dataset.eprate); openSeason(lastState || s, sk, m, { n: q.sn, eps: q.of, y: q.y }, () => setTimeout(draw, 300)); });
      box.querySelectorAll("[data-epall]").forEach(b => b.onclick = () => { const q = parts.find(p => p.sn === +b.closest("details").dataset.sn); tick(q, Array.from({ length: q.of }, (_, i) => i + 1), +b.dataset.epall); }); };
    draw(); }).catch(() => sec.remove());
}
// v344: pick a cover by hand (everyone in the club sees it): covers found on Open Library, Google Books and Wikipedia, or paste an image link.
async function coverCands(m) { const out = [], add = (u, l) => { u = https(u || ""); if (u && !out.some(x => x.u === u)) out.push({ u, l }); }, q = encodeURIComponent(m.n), tasks = [];
  let titles = [m.n]; if (String(m.i).startsWith("wd_")) try { const al = await albumList(m); titles = [m.n, ...al.titles.filter(Boolean).slice(0, 3)]; } catch {}
  for (const t of titles) tasks.push(jget(`https://openlibrary.org/search.json?q=${encodeURIComponent(t)}&limit=12&fields=title,cover_i,author_name,first_publish_year`).then(j => (j.docs || []).filter(d => d.cover_i).forEach(d => add(`https://covers.openlibrary.org/b/id/${d.cover_i}-M.jpg`, [d.title, (d.author_name || [])[0], d.first_publish_year].filter(Boolean).join(" · ")))).catch(() => {}));
  tasks.push(jget(`https://www.googleapis.com/books/v1/volumes?q=${q}&maxResults=12&printType=books`).then(j => (j.items || []).map(x => x.volumeInfo || {}).filter(v => v.imageLinks?.thumbnail).forEach(v => add(v.imageLinks.thumbnail, [v.title, (v.authors || [])[0], (v.publishedDate || "").slice(0, 4)].filter(Boolean).join(" · ")))).catch(() => {}));
  for (const l of ["en", "fr", "nl"]) tasks.push(wikiCover(m.n, l).then(u => add(u, `Wikipedia (${l})`)).catch(() => {}));
  if (m.t === "game") tasks.push(gameSearch(m.n).then(r => r.forEach(g => add(g.p, `${g.n}${g.y ? " · " + g.y : ""}`))).catch(() => {}));
  await Promise.all(tasks); return out.slice(0, 30); }
function pickCover(m, done) {
  const bg = el(`<div class="sheet-bg"><div class="sheet cover-sheet" role="dialog" aria-label="Pick a cover"><h3>Pick a cover</h3><small class="hint">For ${esc(m.n)}. Everyone in the club will see the one you pick.</small>
    <div class="cv-grid"><small class="hint">Looking for covers…</small></div>
    <div class="say"><input type="url" id="cvUrl" placeholder="…or paste an image link (https://…)" autocomplete="off"><button class="primary" id="cvGo">Use</button></div>
    ${clubCov[key(m)] ? `<button class="link" id="cvReset">Go back to the automatic cover</button>` : ""}<button data-x>Close</button></div></div>`);
  document.body.appendChild(bg); const close = () => bg.remove();
  bg.addEventListener("click", e => { if (e.target === bg || e.target.closest("[data-x]")) close(); });
  const use = u => { act("cov", { m: { t: m.t, i: m.i, n: m.n, y: m.y, p: m.p }, p: u }); clubCov = { ...clubCov, [key(m)]: u }; M.toast(u ? "Cover saved for the club." : "Back to the automatic cover."); close(); done?.(); };
  bg.querySelector("#cvGo").onclick = () => { const u = bg.querySelector("#cvUrl").value.trim(); if (!okP(u)) { M.toast("Paste a link that starts with https:// and points to an image."); return; } use(u); };
  bg.querySelector("#cvReset")?.addEventListener("click", () => use(""));
  coverCands(m).then(l => { const g = bg.querySelector(".cv-grid"); if (!g) return; g.innerHTML = l.length ? l.map((c, i) => `<button class="cv-c" data-cv="${i}" title="${esc(c.l)}"><img src="${esc(c.u)}" alt="" loading="lazy"><small>${esc(c.l)}</small></button>`).join("") : `<small class="hint">No covers found. Paste an image link below.</small>`;
    g.querySelectorAll("img").forEach(im => im.onerror = () => im.closest(".cv-c")?.remove());
    g.querySelectorAll("[data-cv]").forEach(b => b.onclick = () => use(l[+b.dataset.cv].u)); }); }
function openSeason(s0, sk, m, q, redraw) {
  const s = lastState || s0, prev = s.saw[sk]?.get(me.id)?.v ? s.saw[sk].get(me.id) : null, today = iso(new Date());
  const had = !!prev?.ss && q.n in prev.ss, d0 = had ? prev.ss[q.n] : "";
  let score = prev?.sr?.[q.n] || 0, old = had && !d0;
  const bg = el(`<div class="sheet-bg"><div class="sheet" role="dialog" aria-label="Season ${q.n}">
    <h3>${esc(m.n)} · Season ${q.n}</h3>${q.eps || q.y ? `<small class="hint">${[q.y, q.eps ? `${q.eps} episodes` : ""].filter(Boolean).join(" · ")}</small>` : ""}
    ${(o => `<div class="rev-btns rev-pick"${had ? " hidden" : ""}>${o ? `<button class="primary" data-when="old">${K(m).sb}</button><button data-when="now">${K(m).jn}</button>` : `<button class="primary" data-when="now">${K(m).jn}</button><button data-when="old">${K(m).sb}</button>`}<small class="hint rev-why">"Just watched" puts it on today's wall. Rating something from a while ago? Pick "Seen it before".</small></div>`)(+(q.y || 0) && +q.y < new Date().getFullYear())}
    <div class="rev-step2"${had ? "" : " hidden"}>
      <p class="rev-mode"><b>${old ? "Seen it before" : "Just watched"}</b> <button class="link" data-sw>change</button></p>
      ${scoreBar()}
      <small class="hint">Your stars for this season. The series keeps its own score.</small>
      <label class="rev-d"${old ? " hidden" : ""}>Watched on <input type="date" id="ssD" value="${d0 || today}" max="${today}"></label>
      <button class="primary" id="ssSave">Save</button>
    </div>
    ${had ? `<button class="link" id="ssUn">Mark season ${q.n} as not watched</button>` : ""}
    <button data-x>Close</button></div></div>`);
  document.body.appendChild(bg);
  paintStars(bg, score);
  wireScore(bg, () => score, v => { score = v; });
  const step = o => { old = o; bg.querySelector(".rev-pick").hidden = true; bg.querySelector(".rev-step2").hidden = false; bg.querySelector(".rev-mode b").textContent = o ? "Seen it before" : "Just watched"; bg.querySelector(".rev-d").hidden = o; };
  bg.querySelectorAll("[data-when]").forEach(b => b.onclick = () => step(b.dataset.when === "old"));
  bg.querySelector("[data-sw]").onclick = () => { bg.querySelector(".rev-pick").hidden = false; bg.querySelector(".rev-step2").hidden = true; };
  const close = () => bg.remove();
  bg.addEventListener("click", e => { if (e.target === bg || e.target.closest("[data-x]")) close(); });
  const base = () => prev ? { ...(prev.s ? { s: prev.s } : {}), ...(prev.x ? { x: prev.x } : {}), ...(prev.old ? { old: 1 } : prev.d ? { d: prev.d } : {}), ...(prev.imp ? { imp: 1 } : {}), ...(prev.imp && prev.wd ? { wd: 1 } : {}) } : (old ? { old: 1 } : { d: bg.querySelector("#ssD").value || today });
  const mm = { t: m.t, i: m.i, n: m.n, y: m.y, p: m.p };
  bg.querySelector("#ssSave").onclick = () => {
    const ss = { ...(prev?.ss || {}) }, sr = { ...(prev?.sr || {}) };
    ss[q.n] = old ? "" : (bg.querySelector("#ssD").value || today); if (score) sr[q.n] = score; else delete sr[q.n];
    close(); act("saw", { sk, v: 1, ...base(), ss, ...(Object.keys(sr).length ? { sr } : {}), m: mm });
    M.toast(`Season ${q.n} of ${m.n} ${had ? "updated" : "marked as watched"}${score ? ` · ${starStr(score, true)}` : ""}.`); setTimeout(redraw, 50);
  };
  bg.querySelector("#ssUn")?.addEventListener("click", () => {
    const ss = { ...(prev?.ss || {}) }, sr = { ...(prev?.sr || {}) }; delete ss[q.n]; delete sr[q.n];
    close();
    if (!Object.keys(ss).length && !prev.s && !prev.x) act("saw", { sk, v: 0 });
    else act("saw", { sk, v: 1, ...base(), ss, ...(Object.keys(sr).length ? { sr } : {}), m: mm });
    M.toast(`Season ${q.n} unmarked.`); setTimeout(redraw, 50);
  });
}
function openTitle(s, m, focusSuggest) {
  titleSheet?.remove();
  const sk = skOf(m), others = [...s.members.entries()].filter(([id]) => id !== me.id);
  const sugs = s.sugs.filter(g => key(g.m) === key(m));
  const forMe = sugs.filter(g => g.a !== me.id && sugTo(s, g).includes(me.id));
  const seen = [...(s.saw[sk] || new Map()).entries()].filter(([, x]) => x.v && (!x.m || key(x.m) === key(m))).map(([id, x]) => id === me.id ? "you" : x.name);
  const talk = talkOf(s, m).slice(-30);
  const wl = s.wl.get(key(m));
  const next = iso(nightAfter(now(), s.day));
  // v335: redesigned title sheet. ✕ on top, score pills, two clear buttons (or your green log card), chip row, Friends, About, Talk.
  const mineX = s.saw[sk]?.get(me.id), iSaw = !!mineX?.v && (!mineX.m || key(mineX.m) === key(m)), onL = !!wl?.adders.has(me.id);
  const clubSc = [...(s.saw[sk] || new Map()).values()].map(x => x.v && x.s).filter(Boolean), cAvg = clubSc.length ? clubSc.reduce((x, y) => x + y, 0) / clubSc.length : 0;
  const frSaw = [...(s.saw[sk] || new Map()).entries()].filter(([id, x]) => id !== me.id && x.v && s.members.has(id) && (!x.m || key(x.m) === key(m))).sort((a, b) => (b[1].s || 0) - (a[1].s || 0));
  const frWant = wl ? [...wl.adders.keys()].filter(id => id !== me.id && s.members.has(id) && !frSaw.some(([f]) => f === id)) : [];
  const nmOf = id => s.members.get(id)?.name || "?", andJ = a => a.length > 1 ? `${a.slice(0, -1).join(", ")} and ${a[a.length - 1]}` : a[0] || "";
  const bg = el(`<div class="sheet-bg"><div class="sheet title-sheet" role="dialog" aria-label="${esc(m.n)}">
    <button class="ts-x" id="tsClose" aria-label="Close">✕</button>
    <div class="ts-hero"></div>
    <div class="ts-head">${poster(coverOf(m), "w154")}<div class="ts-hd">
      <h3>${esc(m.n)}</h3>
      <small class="ts-meta">${K(m).ic} ${K(m).l}${m.y ? ` · ${esc(m.y)}` : ""}<span class="ts-facts"></span></small>
      <small class="ts-by hint"></small>
      <div class="ts-pills"><span class="ts-pill ext skel"><i></i>${esc(rateSrc(m))}</span>${cAvg ? `<span class="ts-pill club" title="Club average of ${clubSc.length}"><i>${sc10(cAvg)}</i>Club · ${clubSc.length}</span>` : ""}</div>
    </div></div>
    ${iSaw ? `<div class="ts-log">
        <div class="tl-top"><span class="tl-ok">✓ ${K(m).v}</span><small class="hint">${mineX.old ? esc(K(m).sb.toLowerCase()) : mineX.d ? esc(new Date(mineX.d + "T12:00").toLocaleDateString(undefined, { day: "numeric", month: "short", year: mineX.d.slice(0, 4) === String(new Date().getFullYear()) ? undefined : "numeric" })) : ""}</small><button class="link tl-ed" data-tsw>✎ Edit</button></div>
        ${scoreBar()}
        ${mineX.x ? `<p class="tl-x" data-tsedit>“${esc(mineX.x)}”</p>` : `<button class="link tl-wr" data-tsedit>＋ Write a review</button>`}
      </div>`
      : `<div class="ts-btns two"><button class="ts-btn${onL ? " on" : ""}" data-tslist>${onL ? "✓ Up next" : "＋ Up next"}</button><button class="ts-btn pri" data-tsnow>${K(m).ic} I ${K(m).v.toLowerCase()} it</button></div>`}
    ${(() => { const pv = s.sawPrev[sk]?.get(me.id), cur = s.saw[sk]?.get(me.id); if (!pv || (cur?.v && (!pv.x || cur.x === pv.x) && (!pv.d || cur.d === pv.d) && (!pv.s || cur.s === pv.s))) return "";
      return `<button class="chip ts-restore" data-tsrestore>↺ Bring back your earlier log${pv.m?.y ? ` of ${esc(pv.m.n)} (${esc(pv.m.y)})` : ""}${pv.d ? ` · ${esc(pv.d)}` : ""}${pv.s ? ` · ${starStr(pv.s, true)}` : ""}${pv.x ? ` · “${esc(pv.x.slice(0, 50))}”` : ""}</button>`; })()}
    <div class="ts-acts">
      ${iSaw ? `<button class="chip ts-act" data-tsagain>↻ ${K(m).v} again</button><button class="chip ts-act${onL ? " on" : ""}" data-tslist>${onL ? "✓ Up next" : "＋ Up next"}</button>` : ""}
      ${others.length ? `<button class="chip ts-act${sugs.some(g => g.a === me.id) ? " on" : ""}" id="tsSendOpen">👍 ${sugs.some(g => g.a === me.id && !g.pv) ? "Recommended ✓" : "Recommend"}</button>` : ""}
      ${(on => `<button class="chip ts-act${on ? " on" : ""}" data-tsbusy="${on ? 0 : 1}">${on ? "■ Stop" : `▶ I'm ${ingOf(m)}`}</button>`)(busyOn(s, m, me.id))}
      <button class="chip ts-act" data-tsmore aria-label="More">⋯</button>
    </div>
    ${others.length ? `<div class="ts-send" hidden><small class="hint">👍 Recommend ${esc(m.n)} to:</small><button class="primary ts-club" id="tsSugOpen">👥 The whole club</button><small class="hint">or only to:</small><div class="wl-views ts-to">${others.map(([id, x]) => `<button class="chip" data-sendto="${esc(id)}" style="--c:${frCol(s, id)}">${esc(x.name)}</button>`).join("")}</div><button class="primary" id="tsSendGo" disabled>Pick who to send it to</button></div>` : ""}
    ${(() => { const mineG = sugs.filter(g => g.a === me.id), by = [...new Map(forMe.map(g => [g.a, g])).values()]; if (!by.length && !mineG.length) return "";
      const st = by.some(g => accAt(s, g, me.id)) || wl?.adders.has(me.id), saw = by.length && !sugOpen(s, by[0], me.id);
      const pvOnly = by.length && by.every(g => g.pv);
      return `<div class="sug-due"><span class="rec-badge${pvOnly ? " pv" : ""}">${pvOnly ? "📨 Sent to you" : "👍 Tip"}</span> ${by.length ? `${pvOnly ? "by" : "from"} <b>${esc(by.map(g => s.members.get(g.a)?.name || g.by).join(" & "))}</b>${saw ? ` · you ${K(m).v.toLowerCase()} it` : st ? " · ✓ on Up next" : ""}` : ""}${mineG.length ? `${by.length ? "<br>" : ""}${(c => c.length ? `You recommended this to the club · <button class="link" data-sugdrop="${esc(c.map(g => g.id).join(","))}">take back</button>` : "")(mineG.filter(g => !g.pv))}${(p => p.length ? `${mineG.some(g => !g.pv) ? "<br>" : ""}📨 You sent this to ${esc([...new Set(p.flatMap(g => sugTo(s, g)))].map(id => s.members.get(id)?.name || "?").join(", "))} · <button class="link" data-sugdrop="${esc(p.map(g => g.id).join(","))}">take back</button>` : "")(mineG.filter(g => g.pv))}` : ""}</div>`; })()}
    ${isTv(m) || (m.t === "comic" && String(m.i).startsWith("wd_")) ? `<div class="ts-sec ts-eps"><h4 class="ts-h">${isTv(m) ? "Episodes" : "Albums"}</h4><div class="eps-box"><small class="hint">Loading…</small></div></div>` : ""}
    <div class="ts-fix" hidden><div class="ts-fixrow">${isTm(m) ? `<button class="chip" data-tspost>📸 Make a post</button>` : ""}${(([u, l]) => `<a class="chip" href="${esc(u)}" target="_blank" rel="noopener">🔗 ${l}</a>`)(linkOf(m))}<button class="chip" data-tsfix>✎ Wrong match? Pick the right one</button>${isTm(m) ? "" : `<button class="chip" data-tscover>🖼 Pick a cover</button>`}${m.t === "tv" ? `<button class="chip" data-tsfilm>${isTv(m) ? "🎬 It's a film" : "📺 It's a series"}</button>` : ""}</div></div>
    ${others.length ? `<div class="ts-sec ts-friends"><h4 class="ts-h">Friends</h4>${frSaw.length || frWant.length ? `<div class="ts-rings">${[...frSaw.map(([id, x]) => frRing(s, id, x.s)), ...frWant.map(id => frRing(s, id, 0, "want"))].join("")}</div>
      <small class="hint">${[frSaw.length ? `${K(m).v} by ${esc(andJ(frSaw.map(([id]) => nmOf(id))))}` : "", frWant.length ? `on ${esc(andJ(frWant.map(nmOf)))}'s Up next` : ""].filter(Boolean).join(" · ")}</small>`
      : `<small class="hint">No friend has ${K(m).v.toLowerCase()} it yet${iSaw ? ". 👍 Recommend it to the club?" : "."}</small>`}</div>` : ""}
    <div class="ts-sec ts-about"><h4 class="ts-h">About</h4><div class="ts-info"><i class="ts-skel"></i><i class="ts-skel"></i><i class="ts-skel short"></i></div>
    ${isTm(m) ? `<div class="ts-prov"><small class="hint">Where to stream…</small></div>` : ""}</div>
    ${(() => { // Friends' reviews (each with the replies aimed at it), then the rest of the talk. Your own review lives in your log card, unless someone replied to it.
      const rs = [...(s.saw[sk] || new Map()).entries()].filter(([, x]) => x.v && (x.s || x.x)).sort(([a, x], [b, y]) => (b === me.id) - (a === me.id) || (y.at || 0) - (x.at || 0));
      const nm = (id, n) => id === me.id ? "You" : s.members.get(id)?.name || n || "?", col = id => id === me.id ? "var(--me-c)" : frCol(s, id) || "#888";
      const when = t => { if (!t) return ""; const d = (Date.now() - t) / 6e4; return d < 1 ? "now" : d < 60 ? `${Math.round(d)}m` : d < 1440 ? `${Math.round(d / 60)}h` : d < 1440 * 7 ? `${Math.round(d / 1440)}d` : new Date(t).toLocaleDateString(undefined, { day: "numeric", month: "short" }); };
      // A comment that starts with "@Name " is a reply to that person's review (whole name only: "@Kristian" is not Kris).
      const rName = id => id === me.id ? me.name : s.members.get(id)?.name || s.saw[sk]?.get(id)?.name || "";
      const target = e => rs.map(([id]) => [id, rName(id)]).filter(([, n]) => n && e.x.toLowerCase().startsWith("@" + n.toLowerCase()) && /^(\s|[,.:!?]|$)/.test(e.x.slice(n.length + 1))).sort((a, b) => b[1].length - a[1].length)[0] || null;
      const replyTo = new Map(), loose = [];
      for (const e of talk) { const t = target(e); if (t) (replyTo.get(t[0]) || replyTo.set(t[0], []).get(t[0])).push(e); else loose.push(e); }
      const msg = e => { const id = e.a, t = target(e); let x = esc(e.x); if (t) { const n = t[1].length + 1; x = `<b class="tk-at">${esc(e.x.slice(0, n))}</b>${esc(e.x.slice(n))}`; }
        return `<div class="tk-msg${id === me.id ? " me" : ""}"><span class="tk-av" style="--c:${col(id)}">${esc(((id === me.id ? me.name : nm(id, e.n)) || "?")[0].toUpperCase())}</span><div class="tk-b"><span class="tk-h"><b>${esc(nm(id, e.n))}</b><small>${when(e.t)}</small></span><p>${x}</p></div></div>`; };
      const rev = ([id, x]) => { const mine = id === me.id, reps = replyTo.get(id) || [];
        return `<div class="tk-rev${mine ? " mine" : ""}"><div class="tk-top"${mine ? " data-tsedit" : ""}><span class="tk-av" style="--c:${col(id)}">${esc(((id === me.id ? me.name : nm(id, x.name)) || "?")[0].toUpperCase())}</span><b>${esc(nm(id, x.name))}</b>${x.s ? `<span class="tk-st">${starStr(x.s)}</span>` : ""}<small>${when(x.at)}</small>${mine ? "" : `<button class="link ts-reply" data-tsreply="${esc(nm(id, x.name))}">↩ Reply</button>`}</div>${x.x ? `<p class="tk-x">“${esc(x.x)}”</p>` : ""}${reps.length ? `<div class="tk-reps">${reps.map(msg).join("")}</div>` : ""}</div>`; };
      const shown = rs.filter(([id]) => id !== me.id || (iSaw && replyTo.get(id)?.length)), n = shown.length + talk.length;
      return `<div class="ts-sec"><h4 class="ts-h">Talk${n ? ` · ${n}` : ""}</h4><div class="ts-talk">${shown.map(rev).join("")}${loose.length ? `<div class="tk-chat">${loose.map(msg).join("")}</div>` : ""}</div>
        <div class="say"><input type="text" id="tsSay" maxlength="600" placeholder="Say something about it…" enterkeyhint="send"><button class="primary" id="tsSend">Send</button></div></div>`; })()}
  </div></div>`);
  document.body.appendChild(bg); titleSheet = bg;
  // v335: never stuck on "Loading…": the lookup gets 8 seconds, then whatever didn't come is hidden.
  Promise.race([titleInfo(m), new Promise(r => setTimeout(() => r(null), 8000))]).then(i => {
    if (!bg.isConnected) return;
    const hero = bg.querySelector(".ts-hero"); if (hero && i?.bd) { const im = new Image(), u = imgUrl(i.bd, "w780"); im.onload = () => { hero.style.backgroundImage = `url("${u}")`; bg.querySelector(".sheet")?.classList.add("has-hero"); }; im.src = u; }
    const box = bg.querySelector(".ts-info"), pill = bg.querySelector(".ts-pill.ext");
    const fx = bg.querySelector(".ts-facts"); if (fx && i) fx.textContent = [(i.genres || "").split(", ").slice(0, 2).join(", "), i.len].filter(Boolean).map(x => " · " + x).join("");
    const by = bg.querySelector(".ts-by"); if (by && i?.by) by.innerHTML = `${K(m).by} <b>${esc(i.by)}</b>`;
    if (pill) { if (i?.rate) { const r = +i.rate, src = i.src || "TMDB", fmtN = n => n >= 1000 ? (n / 1000).toFixed(n >= 10000 ? 0 : 1) + "k" : String(n);
        pill.classList.remove("skel"); pill.title = i.votes ? `${fmtN(i.votes)} votes` : src; pill.innerHTML = `<i style="--c:${rateCol(r)}">${src === "Metacritic" ? Math.round(r * 10) : r.toFixed(1)}</i>${esc(src)}`; }
      else pill.remove(); }
    if (!box) return;
    const html = i ? `${i.plot ? `<p class="ts-plot">${esc(i.plot)}</p>` : ""}
      ${i.cast ? `<small class="hint">${i.castL || "With"} ${esc(i.cast)}</small>` : ""}
      ${i.trailer ? `<a class="link" href="https://www.youtube.com/watch?v=${esc(i.trailer)}" target="_blank" rel="noopener">▶ Watch the trailer</a>` : ""}`.trim() : "";
    box.innerHTML = html; if (!html) box.remove();
    if (!html && !bg.querySelector(".ts-prov")) bg.querySelector(".ts-about")?.remove();
    box.querySelector(".ts-plot")?.addEventListener("click", e => e.currentTarget.classList.toggle("open"));
  });
  if (isTm(m)) getProv(m).then(pv => {
    const box = bg.querySelector(".ts-prov"); if (!box) return; const mine = myServices();
    box.innerHTML = pv.l.length ? `<span class="provs">${provLogos(pv.l, mine)}</span><small class="hint">${pv.l.some(p => mine.has(p.id)) ? "On your services" : "Streaming in Belgium"}${pv.u ? ` · <a class="link" href="${esc(pv.u)}" target="_blank" rel="noopener">all options ↗</a>` : ""}</small>`
      : `<small class="hint">Not streaming in Belgium right now${pv.u ? ` · <a class="link" href="${esc(pv.u)}" target="_blank" rel="noopener">rent or buy ↗</a>` : ""}</small>`;
  }).catch(() => { const box = bg.querySelector(".ts-prov"); if (box) box.innerHTML = ""; });

  const say = () => { const i = bg.querySelector("#tsSay"), x = i.value.trim(); if (!x) return; i.value = ""; act("say", { sk, x }, { title: `${me.name} on ${m.n}`, body: x.slice(0, 200) }).then(() => { const n = derive(active().id); close(); openTitle(n, m); }); };
  bg.querySelector("#tsSend").onclick = say;
  bg.querySelectorAll("[data-tsreply]").forEach(b => b.onclick = e => { e.stopPropagation(); const i = bg.querySelector("#tsSay"), tag = `@${b.dataset.tsreply} `; if (!i.value.startsWith(tag)) i.value = tag + i.value; i.focus(); i.scrollIntoView({ block: "center", behavior: "smooth" }); try { i.setSelectionRange(i.value.length, i.value.length); } catch {} });
  bg.querySelector("#tsSay").addEventListener("keydown", e => { if (e.key === "Enter" && !e.isComposing) say(); });
  const close = () => { bg.remove(); if (titleSheet === bg) titleSheet = null; };
  epsBox(bg, s, sk, m);
  bg.addEventListener("click", e => { if (e.target === bg || e.target.id === "tsClose") close(); });
  if (!isTm(m)) { const pe = bg.querySelector(".ts-head > img, .ts-head > .ph"); if (pe) { pe.style.cursor = "pointer"; pe.title = "Pick a cover"; pe.addEventListener("click", () => pickCover(m, () => { close(); openTitle(lastState, m); })); } } // v344: tap the cover to change it
  bg.querySelector("[data-tscover]")?.addEventListener("click", () => pickCover(m, () => { close(); openTitle(lastState, m); }));
  bg.querySelector("[data-tsfix]")?.addEventListener("click", () => { bg.remove(); openSearch("Pick the right one", m2 => { if (key(m2) === key(m)) return; act("fix", { from: key(m), m: m2 }); M.toast(`Changed to ${m2.n}${m2.y ? ` (${m2.y})` : ""} for everyone.`); }, m.n, null, isTm(m) ? "" : m.t); });
  bg.querySelector("[data-tsmore]")?.addEventListener("click", e => { const f = bg.querySelector(".ts-fix"); f.hidden = !f.hidden; e.currentTarget.classList.toggle("on", !f.hidden); if (!f.hidden) f.scrollIntoView({ block: "nearest" }); });
  { let cur = s.saw[sk]?.get(me.id)?.s || 0; const box = bg.querySelector(".ts-log");
    if (box) { paintStars(box, cur); wireScore(box, () => cur, v => {
      const x = (lastState || s).saw[sk]?.get(me.id); if (!x?.v) { paintStars(box, cur); return; } cur = v; paintStars(box, cur);
      rescore(sk, m, cur); }); } }
  bg.querySelector("[data-tsrestore]")?.addEventListener("click", () => { const pv = s.sawPrev[sk]?.get(me.id); if (!pv) return; close();
    act("saw", { sk, v: 1, ...(pv.old ? { old: 1 } : pv.d ? { d: pv.d } : {}), ...(pv.s ? { s: pv.s } : {}), ...(pv.x ? { x: pv.x } : {}), ...(pv.ss ? { ss: pv.ss } : {}), ...(pv.sr ? { sr: pv.sr } : {}), ...(pv.m ? { m: pv.m } : {}) });
    M.toast(`Your log of ${pv.m?.n || m.n} is back.`); });
  bg.querySelector("[data-tspost]")?.addEventListener("click", () => { const x = s.saw[sk]?.get(me.id); bg.remove(); titleSheet = null; M.open(m.t, m.i, m.n, x?.v ? { rating: x.s ? x.s * 2 : null, take: x.x || "" } : {}); });
  bg.querySelector("[data-tsfilm]")?.addEventListener("click", () => { const f = isTv(m); act("film", { from: key(m), v: f ? 1 : 0 }); M.toast(`${m.n} now shows as a ${f ? "film" : "series"} for everyone.`); bg.remove(); });
  const reopen = () => setTimeout(() => { if (!bg.isConnected) return; close(); openTitle(derive(active().id), m); }, 80);
  bg.querySelectorAll("[data-tslist]").forEach(b => b.addEventListener("click", () => { const on = !!wl?.adders.has(me.id), tip = !on && forMe.find(g => sugOpen(s, g, me.id) && !accAt(s, g, me.id));
    if (tip) { acceptSug(s, tip); reopen(); return; } // adding a friend's tip also tells them you saved it
    act(on ? "wldrop" : "wl", { m }); M.toast(on ? `${m.n} removed from Up next.` : `${m.n} added to Up next.`); reopen(); }));
  bg.querySelector("[data-tsw]")?.addEventListener("click", () => { if (titleSheet === bg) titleSheet = null; openReview(s, sk, m, { host: bg }); });
  bg.querySelector("[data-tsbusy]")?.addEventListener("click", e => { const b = e.currentTarget, v = +b.dataset.tsbusy; act("busy", { m, v }); b.dataset.tsbusy = v ? 0 : 1; b.classList.toggle("on", !!v); b.textContent = v ? "■ Stop" : `▶ I'm ${ingOf(m)}`; M.toast(v ? `▶ The club sees you're ${ingOf(m)} ${m.n}` : "Stopped"); });
  bg.querySelector("[data-tsnow]")?.addEventListener("click", () => { if (titleSheet === bg) titleSheet = null; openReview(s, sk, m, { host: bg }); }); // asks Just played / Played before
  bg.querySelector("[data-tsagain]")?.addEventListener("click", () => { if (titleSheet === bg) titleSheet = null; openReview(s, sk, m, { host: bg, log: true, now: true }); });
  bg.querySelectorAll("[data-tsedit]").forEach(b => b.addEventListener("click", () => { if (titleSheet === bg) titleSheet = null; openReview(s, sk, m, { host: bg }); }));
  // One tap: a recommendation always goes to the whole club (v243).
  bg.querySelector("#tsSugOpen")?.addEventListener("click", () => {
    if (s.sugs.some(g => g.a === me.id && !g.pv && key(g.m) === key(m) && !(s.sugDrop?.get(g.id)?.has(me.id)))) { M.toast(`You already recommended ${m.n} to the club.`); return; }
    close(); act("sug", { m, to: ["*"], d: iso(new Date()), wk: 0 }, { title: `${me.name} recommends ${m.n}`, body: "Open Marquee to see it." });
    M.toast(`Recommended ${m.n} to the club.`);
  });
  // 📨 Send to…: just for the friends you pick (v251).
  const sendBox = bg.querySelector(".ts-send"), sendGo = bg.querySelector("#tsSendGo"), sendTo = new Set();
  bg.querySelector("#tsSendOpen")?.addEventListener("click", e => { sendBox.hidden = !sendBox.hidden; e.currentTarget.classList.toggle("on", !sendBox.hidden); if (!sendBox.hidden) sendBox.scrollIntoView({ block: "nearest" }); });
  bg.querySelectorAll("[data-sendto]").forEach(b => b.onclick = () => { const id = b.dataset.sendto; sendTo.has(id) ? sendTo.delete(id) : sendTo.add(id); b.classList.toggle("on", sendTo.has(id));
    const names = [...sendTo].map(x => s.members.get(x)?.name).join(", "); sendGo.disabled = !sendTo.size; sendGo.textContent = sendTo.size ? `📨 Send to ${names}` : "Pick who to send it to"; });
  sendGo?.addEventListener("click", () => { const to = [...sendTo], names = to.map(x => s.members.get(x)?.name).join(", ");
    close(); act("sug", { m, to, pv: 1, d: iso(new Date()), wk: 0 }, { to: to.filter(id => !id.startsWith("demo_")), title: `${me.name} sent you ${m.n}`, body: "Just for you. Open Marquee to see it." });
    M.toast(`Sent ${m.n} to ${names}.`); });
}


// ---------- Lists: imports, your own lists and ready-made ones (Oscars, top rated…), with a badge for every list you finish ----------
let listsEl = null;
function openListsTab() { mwPane = "wl"; wlChkOpen = true; LS.set("marqueeWlChk", true); M.setView("club"); setClubTab("mine"); render(); } // v326: checklists live inside the Watchlist
let wlApi = null, lsOpen = null, oscYear = new Date().getFullYear(), oscMode = "win", bestYear = new Date().getFullYear() - 1;
const myLists = () => Object.values(LS.get("marqueeLists", {})).filter(l => l && !l.gone && Array.isArray(l.items)).sort((a, b) => (b.at || 0) - (a.at || 0));
function saveList(l) { const all = LS.get("marqueeLists", {}); all[l.id] = { ...l, at: now() }; LS.set("marqueeLists", all); window.MarqueeAccount?.save?.(); }
function dropList(id) { const all = LS.get("marqueeLists", {}); if (all[id]) all[id] = { id, gone: 1, at: now() }; LS.set("marqueeLists", all); }
// v296: the coloured bar from the Cinema cards on every row poster: green "✓ Seen" or yellow "Watchlist".
// v305: friends' tips to you, per title (a bar on top of the poster, in the tipper's colour).
const tipsTo = (s, m) => { if (!m) return []; if (!s._tipm) { s._tipm = new Map(); for (const g of s.sugs) if (g.a !== me.id && s.members.has(g.a) && sugTo(s, g).includes(me.id)) { const k = key(g.m), a = s._tipm.get(k) || []; if (!a.some(x => x.a === g.a)) a.push(g); s._tipm.set(k, a); } } return s._tipm.get(key(m)) || []; };
const posterB = (s, m, size = "w154", noList, rateSk) => { const seen = !!m && sawIt(s, m), mine = !seen && !noList && !!m && !!s.wl.get(key(m))?.adders.has(me.id), tips = tipsTo(s, m);
  const tip = tips.length ? `<em class="cn-b tip" style="background:${frCol(s, tips[0].a)}" title="${tips.every(g => g.pv) ? "Sent to you by" : "Tip from"} ${esc(tips.map(g => s.members.get(g.a)?.name || g.by).join(" & "))}">${tips.every(g => g.pv) ? "📨" : "👍"} ${esc(s.members.get(tips[0].a)?.name || tips[0].by || "Tip")}${tips.length > 1 ? ` +${tips.length - 1}` : ""}</em>` : "";
  const pr = m && epProg(s, m); if (pr && !(seen && pr.done)) return `<span class="pb">${poster(coverOf(m), size)}${tip}<em class="cn-b prog" title="Your progress">▶ ${esc(pr.lbl)}</em></span>`; // v342: episode / album progress
  return seen || mine || tip ? `<span class="pb">${poster(coverOf(m), size)}${tip}${seen || mine ? `<em class="cn-b ${seen ? "ok" : "list"}"${seen && rateSk ? ` data-mwrate="${esc(rateSk)}" title="Change your score" role="button"` : ""}>${seen ? seenLbl(s, m) + (rateSk ? " ✎" : "") : "Up next"}</em>` : ""}</span>` : poster(coverOf(m), size); };
// v296: the green bar shows your own score when you rated it ("✓ ★ 4.1").
const myScore = (s, m) => { const x = sawMap(s, m)?.get(me.id); if (!x?.v) return 0; const srs = x.sr ? Object.values(x.sr).map(Number).filter(v => v > 0) : []; return +x.s || (srs.length ? srs.reduce((a, b) => a + b, 0) / srs.length : 0); };
const seenLbl = (s, m) => ({ game: "Played", board: "Played", book: "Read", comic: "Read" })[kindOf(m)] || "Seen"; // v329: Played for games, Read for books and comics // v301: the bar only says Seen; your score is your own ring next to your friends'
const sawIt = (s, m) => { const x = sawMap(s, m)?.get(me.id); return !!x?.v && (!x.m || key(x.m) === key(m)); };
const listProg = (s, l) => { const n = l.items.filter(m => sawIt(s, m)).length; return { n, total: l.items.length, done: l.items.length > 0 && n === l.items.length }; };
// Only the club's list maker (whoever started the club, or already has lists) sees the tools; everyone else gets the lists they published.
const listMaker = s => s.owner === me.id || myLists().length > 0;
// The race: everyone's progress on a list as one board, you included (in yellow), most seen first, the leader crowned.
const FR_COL = ["#3b82f6", "#9b6bff", "#ff4fa8", "#22d3ee", "#ff8a1f", "#a3e635"]; // v305: six clearly different hues (blue, purple, pink, cyan, orange, lime), never the Seen green or Watchlist yellow
const frCol = (s, id) => { const ids = [...s.members.keys()].sort().filter(x => x !== me.id); const i = ids.indexOf(id); return i < 0 ? "#888" : FR_COL[i % FR_COL.length]; }; // the same colour a friend has on the race board
function friendBars(s, l, withMe = true) {
  const tot = l.items.length || 1, ids = [...s.members.keys()].sort();
  const rows = ids.map(id => ({ id, n: l.items.filter(m => !!sawMap(s, m).get(id)?.v).length, col: FR_COL[ids.filter(x => x !== me.id).indexOf(id) % FR_COL.length] }))
    .filter(r => r.id === me.id ? withMe : r.n > 0).sort((a, b) => b.n - a.n || (a.id === me.id ? -1 : b.id === me.id ? 1 : 0));
  if (!rows.length) return "";
  const top = rows[0].n;
  return `<span class="fr-progs">${rows.map(r => { const mine = r.id === me.id, pct = Math.round(r.n / tot * 100);
    return `<span class="fr-prog${mine ? " me" : ""}"><em${mine ? "" : ` style="color:${r.col}"`}>${r.n && r.n === top && rows.length > 1 ? "👑 " : ""}${esc(mine ? "You" : s.members.get(r.id)?.name || "")}</em><span class="ls-prog fr"><i style="width:${pct}%${mine ? "" : `;background:${r.col}`}"></i></span><small><b>${r.n}</b> · ${pct}%</small></span>`; }).join("")}</span>`;
}
// My wall: the challenges people pinned (📌 in a challenge), with their own progress.
// Friends without an email login get a new id on every new phone or browser. Nudge them to log in, so they stay one person everywhere.
function loginNudge() {
  if (M.acct !== "out" || LS.get("marqueeNudgeOff", 0) > Date.now()) return "";
  return `<div class="nudge"><p><b>Log in with your email</b> so you stay the same person on every phone and computer, and nothing you log gets lost.</p><div class="nudge-b"><button class="primary" data-nudge="go">Log in</button><button class="link" data-nudge="later">Not now</button></div></div>`;
}
// v264: one-time "Add to home screen" card, from the second day on. Installed, Marquee opens like an app and (on iPhone) can get push notifications.
function installNudge() {
  const standalone = matchMedia("(display-mode: standalone)").matches || navigator.standalone;
  if (standalone || LS.get("marqueeInstallOff", false)) return "";
  const first = LS.get("marqueeFirstSeen", 0); if (!first) { LS.set("marqueeFirstSeen", Date.now()); return ""; } if (Date.now() - first < 864e5) return "";
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  if (ios) return `<div class="nudge inst"><p><b>📲 Put Marquee on your home screen</b> so it opens like an app and can send you notifications. In Safari, tap <b>Share</b> <span aria-hidden="true">⬆️</span>, then <b>Add to Home Screen</b>.</p><div class="nudge-b"><button class="link" data-inst="off">Got it</button></div></div>`;
  if (window.MarqueeInstall?.can()) return `<div class="nudge inst"><p><b>📲 Install Marquee</b> so it opens like an app, straight from your home screen.</p><div class="nudge-b"><button class="primary" data-inst="go">Install</button><button class="link" data-inst="off">Not now</button></div></div>`;
  return "";
}
function chalBar(s) {
  const lists = new Map([...s.pub, ...allLists(s)].map(l => [l.id, l])), who = typeof mwWho === "undefined" ? me.id : mwWho === "*" ? "*" : mwWho || me.id;
  const progOf = (l, id) => { const n = l.items.filter(m => id === me.id ? sawIt(s, m) : !!sawMap(s, m).get(id)?.v).length; return { n, total: l.items.length, done: l.items.length > 0 && n === l.items.length }; };
  const ids = who === "*" ? [me.id, ...[...s.members.keys()].filter(id => id !== me.id)] : [who];
  const rows = ids.flatMap(id => [...(s.pins[id] || new Map()).entries()].sort((a, b) => a[1] - b[1]).map(([lid]) => lists.get(lid)).filter(l => l?.items.length).map(l => ({ l, id, p: progOf(l, id) })));
  // Only what people pinned shows (no automatic pick).
  const many = who === "*" && new Set(rows.map(r => r.id)).size > 1;
  return rows.map(({ l, id, p, auto }) => `<button class="chal-bar${p.done ? " done" : ""}" data-chal="${esc(l.id)}"${auto ? ' title="Your closest challenge. Open a challenge and tap 📌 to choose what shows here."' : ""}><span class="chal-t">${p.done ? "🏅" : auto ? "🎯" : "📌"} ${many || id !== me.id ? `<em>${esc(id === me.id ? "You" : s.members.get(id)?.name || "")}</em> · ` : ""}<b>${esc(l.name)}</b>${p.done ? " · done!" : ` · ${p.total - p.n} to go`}</span>${id === me.id ? friendBars(s, l) : `<span class="chal-track"><i style="width:${Math.round(p.n / (p.total || 1) * 100)}%"></i></span><small>${p.n}/${p.total}</small>`}</button>`).join("");
}
document.addEventListener("click", e => { const b = e.target.closest("[data-chal]"); if (!b || !lastState) return; const id = b.dataset.chal, own = allLists(lastState).find(x => x.id === id && !x.club), l = own || lastState.pub.find(x => x.id === id); if (l) openListSheet(lastState, l); });
const allLists = s => { const mine = listMaker(s) ? myLists() : []; return [...mine, ...s.pub.filter(p => !mine.some(l => l.id === p.id))]; };
const pubOf = (s, l) => s.pub.find(p => p.id === l.id);
const sameItems = (a, b) => a.length === b.length && a.every((m, i) => key(m) === key(b[i]));
function publishList(l) {
  const pv = now().toString(36), np = Math.max(1, Math.ceil(l.items.length / 20)), parts = [];
  for (let pt = 0; pt < np; pt++) parts.push(["list", { lid: l.id, pv, name: l.name, pt, np, items: l.items.slice(pt * 20, pt * 20 + 20).map(m => ({ t: m.t, i: m.i, n: m.n, y: m.y || "", p: m.p || "" })) }]);
  actMany(parts, { title: `${me.name} shared a list: ${l.name}`, body: `${l.items.length} titles. Open Lists to add it to Up next and tick off what you've seen.` });
}
const tmdbToM = (x, t = "movie") => ({ t, i: x.id, n: x.title || x.name || "", y: (x.release_date || x.first_air_date || "").slice(0, 4), p: x.poster_path || "" });
// Oscar data comes from Wikidata (free, no key): every film that won (or was nominated for) an Academy Award in a ceremony year, with its TMDB id.
async function wikidata(q) {
  const r = await fetch("https://query.wikidata.org/sparql?format=json&query=" + encodeURIComponent(q), { headers: { Accept: "application/sparql-results+json" } });
  if (!r.ok) throw new Error("wikidata " + r.status);
  return (await r.json()).results.bindings;
}
async function tmdbFilms(ids) {
  const work = [...new Set(ids)], out = new Map();
  await Promise.all([1, 2, 3, 4].map(async () => { while (work.length) { const id = work.shift(); try { const j = await M.tm(`/movie/${id}`); out.set(id, tmdbToM(j)); } catch {} } }));
  return ids.map(id => out.get(id)).filter(Boolean).filter((m, i, a) => a.findIndex(o => o.i === m.i) === i);
}
async function byTitles(pairs) {
  const near = (l, y) => (l || []).find(x => Math.abs(+(x.release_date || "").slice(0, 4) - y) <= 1);
  const out = await Promise.all(pairs.map(async ([q, y, alt]) => { try {
    for (const t of [q, alt].filter(Boolean)) { const x = near((await M.tm("/search/movie", { query: t, year: y })).results, y) || near((await M.tm("/search/movie", { query: t })).results, y); if (x) return tmdbToM(x); }
    return null; } catch { return null; } }));
  return out.filter(Boolean);
}
const GENRES = [[28, "Action"], [12, "Adventure"], [16, "Animation"], [35, "Comedy"], [80, "Crime"], [99, "Documentary"], [18, "Drama"], [10751, "Family"], [14, "Fantasy"], [36, "History"], [27, "Horror"], [10402, "Music"], [9648, "Mystery"], [10749, "Romance"], [878, "Science fiction"], [53, "Thriller"], [10752, "War"], [37, "Western"]];
let genType = LS.get("marqueeGenType", "person"), genQ = { person: "", topic: "" }, genGenre = 27, genBusy = false, genMsg = "";
const OSC = `?award rdfs:label ?al. FILTER(LANG(?al) = "en" && STRSTARTS(?al, "Academy Award for"))`;
const READY = {
  osc: { name: y => `Oscar winners ${y}`, load: async y => {
    const rows = await wikidata(`SELECT DISTINCT ?tmdb ?al WHERE { { ?film p:P166 ?st. ?st ps:P166 ?award; pq:P585 ?t. } UNION { ?x p:P166 ?st. ?st ps:P166 ?award; pq:P585 ?t; pq:P1686 ?film. } ${OSC} FILTER(YEAR(?t) = ${+y}) ?film wdt:P4947 ?tmdb. }`);
    const score = {}; for (const r of rows) { const id = +r.tmdb.value; score[id] = (score[id] || 0) + (/Best Picture/.test(r.al.value) ? 100 : 1); }
    return tmdbFilms(Object.keys(score).map(Number).sort((a, b) => score[b] - score[a])); } },
  oscnom: { name: y => `Best Picture nominees ${y}`, load: async y => {
    const rows = await wikidata(`SELECT DISTINCT ?tmdb WHERE { ?film p:P1411 ?st. ?st ps:P1411 wd:Q102427; pq:P585 ?t. FILTER(YEAR(?t) = ${+y}) ?film wdt:P4947 ?tmdb. }`);
    return tmdbFilms(rows.map(r => +r.tmdb.value)); } },
  bp: { name: () => "Every Best Picture winner", load: async () => {
    const rows = await wikidata(`SELECT DISTINCT ?tmdb (MIN(YEAR(?t)) AS ?y) WHERE { ?film p:P166 ?st. ?st ps:P166 wd:Q102427; pq:P585 ?t. ?film wdt:P4947 ?tmdb. } GROUP BY ?tmdb ORDER BY DESC(?y)`);
    return tmdbFilms(rows.map(r => +r.tmdb.value)); } },
  dir: { name: y => READY.dir.acting ? `Every film with ${y}` : `Every film by ${y}`, load: async q => {
    const pp = (await M.tm("/search/person", { query: q })).results || [], person = pp[0]; // a director gets the films they directed, an actor their roles
    if (!person) return [];
    READY.dir.who = person.name; READY.dir.acting = person.known_for_department === "Acting";
    const cr = await M.tm(`/person/${person.id}/movie_credits`);
    const src = READY.dir.acting ? (cr.cast || []).filter(x => !/uncredited|himself|herself|archive/i.test(x.character || "")) : (cr.crew || []).filter(x => x.job === "Director");
    return src.filter(x => x.release_date && x.release_date <= iso(new Date()) && !(x.genre_ids || []).includes(99)).sort((a, b) => a.release_date.localeCompare(b.release_date)).map(x => tmdbToM(x)).filter((m, i, a) => a.findIndex(o => o.i === m.i) === i); } },
  top: { name: () => "Top 100 rated films", load: async () => (await Promise.all([1, 2, 3, 4, 5].map(page => M.tm("/movie/top_rated", { page })))).flatMap(d => d.results || []).map(x => tmdbToM(x)).slice(0, 100) },
  // Hand-picked lists: titles + years, matched on TMDB when you open them.
  lee: { name: () => "Christopher Lee as Dracula", load: () => byTitles([["Dracula", 1958], ["Dracula: Prince of Darkness", 1966], ["Dracula Has Risen from the Grave", 1968], ["Taste the Blood of Dracula", 1970], ["Scars of Dracula", 1970], ["Count Dracula", 1970], ["Dracula A.D. 1972", 1972], ["The Satanic Rites of Dracula", 1973], ["Dracula and Son", 1976, "Dracula père et fils"]]) },
  // Every film TMDB tags "based on video game" (with enough votes to be a real release), oldest first.
  game: { name: () => "Video game movies", load: async () => {
    const kw = ((await M.tm("/search/keyword", { query: "based on video game" })).results || []).find(k => k.name === "based on video game") || { id: 41645 };
    const first = await M.tm("/discover/movie", { with_keywords: kw.id, sort_by: "primary_release_date.asc", "vote_count.gte": 50, page: 1 });
    const pages = Math.min(first.total_pages || 1, 15), rest = pages > 1 ? await Promise.all(Array.from({ length: pages - 1 }, (_, i) => M.tm("/discover/movie", { with_keywords: kw.id, sort_by: "primary_release_date.asc", "vote_count.gte": 50, page: i + 2 }))) : [];
    return [first, ...rest].flatMap(d => d.results || []).filter(x => x.release_date && x.release_date <= iso(new Date())).map(x => tmdbToM(x)).filter((m, i, a) => a.findIndex(o => o.i === m.i) === i); } },
  // Any topic TMDB tags films with: "zombie", "time travel", "heist", "based on novel or book"…
  topic: { name: q => `${q[0].toUpperCase()}${q.slice(1)} movies`, load: async q => {
    const find = async t => ((await M.tm("/search/keyword", { query: t })).results || []);
    let ks = await find(q); if (!ks.length && /s$/i.test(q)) ks = await find(q.replace(/s$/i, ""));
    const k = ks.find(x => x.name.toLowerCase() === q.toLowerCase() || x.name.toLowerCase() === q.toLowerCase().replace(/s$/, "")) || ks[0];
    if (!k) return [];
    READY.topic.who = k.name;
    const go = page => M.tm("/discover/movie", { with_keywords: k.id, sort_by: "primary_release_date.asc", "vote_count.gte": 25, page });
    const first = await go(1), n = Math.min(first.total_pages || 1, 15), rest = n > 1 ? await Promise.all(Array.from({ length: n - 1 }, (_, i) => go(i + 2))) : [];
    return [first, ...rest].flatMap(d => d.results || []).filter(x => x.release_date && x.release_date <= iso(new Date())).map(x => tmdbToM(x)).filter((m, i, a) => a.findIndex(o => o.i === m.i) === i); } },
  genre: { name: g => `Best ${GENRES.find(x => x[0] === +g)?.[1].toLowerCase() || ""} films`, load: async g => (await Promise.all([1, 2, 3, 4, 5].map(page => M.tm("/discover/movie", { with_genres: g, sort_by: "vote_average.desc", "vote_count.gte": 1500, page })))).flatMap(d => d.results || []).map(x => tmdbToM(x)).filter((m, i, a) => a.findIndex(o => o.i === m.i) === i).slice(0, 100) },
  best: { name: y => `Best films of ${y}`, load: async y => (await Promise.all([1, 2].map(page => M.tm("/discover/movie", { primary_release_year: y, sort_by: "vote_average.desc", "vote_count.gte": 300, page })))).flatMap(d => d.results || []).map(x => tmdbToM(x)).slice(0, 30) },
};
let justTicked = "";
function listTiles(s, items, canDrop) {
  const jt = justTicked; justTicked = "";
  return `<div class="wl-grid wl-rows">${items.map(m => { const r = rateOf(m), ok = sawIt(s, m), fr = [...sawMap(s, m).entries()].filter(([id, x]) => id !== me.id && x.v && (!x.m || key(x.m) === key(m))).map(([id, x]) => [id, s.members.get(id)?.name || x.name]).filter(([, n]) => n); return `<button class="wl-row ls-r${ok ? " seen" : ""}${ok && key(m) === jt ? " stamp" : ""}" data-lsopen="${esc(key(m))}" aria-label="${esc(m.n)}">${poster(coverOf(m), "w92")}<span class="body"><b>${esc(m.n)}${m.y ? ` <small>${esc(m.y)}</small>` : ""}</b><span class="wl-rb">${r ? rateRing(r) : ""}${ok ? `<i class="row-ok tile-ok">✓ seen</i>` : `<i class="row-tick">tap if seen</i>`}</span>${fr.length ? `<span class="ls-fr">${fr.map(([id, n]) => `<i style="--c:${frCol(s, id)}">${esc(n)}</i>`).join("")}</span>` : ""}</span>${canDrop ? `<i class="ls-x" data-lsx="${esc(key(m))}" aria-label="Remove">✕</i>` : ""}</button>`; }).join("")}</div>`;
}
function openListSheet(s, l, ready, keepY) {
  const p = listProg(s, l), unseen = l.items.filter(m => !sawIt(s, m));
  const onWl = new Set([...s.wl.values()].filter(w => w.adders.has(me.id)).map(w => key(w.m))), toAdd = unseen.filter(m => !onWl.has(key(m)));
  const club = !!l.club, mine = !ready && !club, pub = mine && pubOf(s, l), stale = pub && (pub.name !== l.name || !sameItems(pub.items, l.items));
  const bg = el(`<div class="sheet-bg"><div class="sheet ls-sheet" role="dialog" aria-label="${esc(l.name)}">
    <h3>${p.done ? "🏅 " : ""}${esc(l.name)}</h3>
    ${friendBars(s, l)}
    <small class="hint">${p.total ? `You've seen ${p.n} of ${p.total}${p.done ? " · badge earned!" : ` · see them all for a badge`}${club && l.by ? ` · from ${esc(l.by)}` : ""}` : "Empty list. Add titles below."}</small>
    <div class="ts-btns">${toAdd.length ? `<button class="ts-btn" data-lsa="wl">＋ ${club ? `Add list to Up next (${toAdd.length})` : `${toAdd.length} to Up next`}</button>` : `<button class="ts-btn on" disabled>${unseen.length ? "✓ All on Up next" : "✓ All seen"}</button>`}${ready ? `<button class="ts-btn" data-lsa="save">💾 Save as my list</button>` : mine ? `<button class="ts-btn" data-lsa="add">＋ Add title</button>` : ""}</div>
    ${(mine || club) && l.id && l.items.length ? (on => `<button class="ts-btn pin-btn${on ? " on" : ""}" data-lsa="${on ? "unpin" : "pin"}">📌 ${on ? "On my wall · tap to remove" : "Show on my wall"}</button>`)(!!s.pins?.[me.id]?.has(l.id)) : ""}
    ${mine && l.items.length ? `<div class="ls-pub">${pub ? `<span>📣 Shared with the club${stale ? " · you changed it since" : ""}</span>${stale ? `<button class="ts-btn" data-lsa="pub">Update</button>` : ""}<button class="link" data-lsa="unpub">Stop sharing</button>` : `<button class="primary" data-lsa="pub">📣 Share with the club</button>`}</div>` : ""}
    ${p.total && !p.done ? `<small class="hint">Tap a title you've already seen to tick it off.</small>` : ""}
    ${listTiles(s, l.items, mine)}
    ${mine ? `<button class="link" data-lsa="del">Delete this list</button>` : ""}
    <button data-lsa="x">Close</button></div></div>`);
  document.body.appendChild(bg);
  const close = () => bg.remove(), sh = bg.querySelector(".sheet"), scrollOf = () => Math.max(sh.scrollTop, bg.scrollTop);
  if (keepY) { sh.scrollTop = keepY; bg.scrollTop = keepY; }
  bg.addEventListener("click", e => {
    if (e.target === bg) return close();
    const x = e.target.closest("[data-lsx]"); if (x) { e.stopPropagation(); l.items = l.items.filter(m => key(m) !== x.dataset.lsx); const y = scrollOf(); saveList(l); close(); render(); openListSheet(lastState, l, false, y); return; }
    const t = e.target.closest("[data-lsopen]"); if (t) { const m = l.items.find(m => key(m) === t.dataset.lsopen); if (!m) return; const y = scrollOf(); close();
      if (sawIt(s, m)) openTitle(s, m); else { act("saw", { sk: skOf(m), v: 1, old: 1, m: { t: m.t, i: m.i, n: m.n, y: m.y, p: m.p } }); justTicked = key(m);
        undoOffer(`✓ ${m.n} marked as seen.`, () => { act("saw", { sk: skOf(m), v: 0, m: { t: m.t, i: m.i, n: m.n, y: m.y, p: m.p } }); M.toast(`${m.n} is unmarked.`); setTimeout(() => { const n = derive(active().id), l2 = club ? n.pub.find(x => x.id === l.id) || l : l; if (document.querySelector(".ls-sheet")) { document.querySelector(".ls-sheet")?.closest(".sheet-bg")?.remove(); openListSheet(n, l2, ready, y); } }, 80); }); openListSheet(lastState, club ? lastState.pub.find(x => x.id === l.id) || l : l, ready, y); }
      return; }
    const a = e.target.closest("[data-lsa]")?.dataset.lsa; if (!a) return;
    if (a === "x") close();
    if (a === "wl") { actMany(toAdd.map(m => ["wl", { m }]), { title: `${me.name} added ${toAdd.length} title${toAdd.length === 1 ? "" : "s"} to the club watchlist`, body: l.name }); M.toast(`${toAdd.length} title${toAdd.length === 1 ? "" : "s"} from ${l.name} added to Up next.`); close(); }
    if (a === "pin" || a === "unpin") { if (a === "pin" && mine && !pub) publishList(l); act("pin", { lid: l.id, v: a === "pin" ? 1 : 0 }); M.toast(a === "pin" ? `"${l.name}" is on your wall${mine && !pub ? " and shared with the club" : ""}.` : `"${l.name}" is off your wall.`); close(); setTimeout(() => { render(); const n = derive(active().id); openListSheet(n, club ? n.pub.find(x => x.id === l.id) || l : l, ready); }, 60); return; }
    if (a === "pub") { publishList(l); M.toast(pub ? `Updated "${l.name}" for the club.` : `Shared "${l.name}" with the club.`); close(); render(); openListSheet(lastState, l); }
    if (a === "unpub" && confirm(`Stop sharing "${l.name}"? It disappears from everyone's Lists; their ticks stay.`)) { act("unlist", { lid: l.id }); close(); render(); openListSheet(lastState, l); }
    if (a === "save") { const nl = { id: "l" + rand(8), name: l.name, items: l.items, src: l.src || "" }; saveList(nl); M.toast(`Saved "${l.name}" to your lists.`); close(); render(); }
    if (a === "add") { close(); openSearch(`Add to ${l.name}`, m => { if (!l.items.some(o => key(o) === key(m))) { l.items.push(m); saveList(l); } render(); openListSheet(lastState, l); }); }
    if (a === "del" && confirm(`Delete "${l.name}"? Up next and badges from other lists stay.`)) { if (pub) act("unlist", { lid: l.id }); dropList(l.id); close(); render(); }
  });
}
async function openReady(s, kind, y) {
  const r = READY[kind]; let name = r.name(y);
  const say = t => { genMsg = t; const m = $("genMsg"); if (m) { m.textContent = t; m.hidden = !t; } const g = $("genGo"); if (g) { g.disabled = genBusy; g.textContent = genBusy ? "Making the list…" : "Make the list"; } };
  genBusy = true; say(`Looking up ${name}…`);
  try {
    const items = await r.load(y); if ((kind === "dir" || kind === "topic") && r.who) name = r.name(r.who);
    genBusy = false;
    if (!items.length) { say(`Found nothing for ${name}. Try another spelling or a different year.`); return; }
    say(""); openListSheet(lastState || s, { id: "", name, items, src: kind + (y ? ":" + y : "") }, true);
  } catch (e) { console.error(e); genBusy = false; say(`Couldn't load ${name}: ${kind.startsWith("osc") || kind === "bp" ? "the Oscar database (Wikidata) didn't answer" : "TMDB didn't answer"}. Check your connection and try again.`); }
}
function renderLists(s) {
  listsEl = $("listsView"); if (!listsEl) return;
  if (!listMaker(s)) return renderClubLists(s);
  const act0 = l => (s.pins[me.id]?.has(l.id) ? 2 : 0) + (pubOf(s, l) ? 1 : 0); // active lists first: pinned to your wall, then shared with the club
  const ls = myLists().map((l, i) => [l, i]).sort((a, b) => act0(b[0]) - act0(a[0]) || a[1] - b[1]).map(x => x[0]), done = allLists(s).filter(l => listProg(s, l).done), hadFocus = document.activeElement?.id === "genQ";
  const yrs = Array.from({ length: new Date().getFullYear() - 1928 }, (_, i) => new Date().getFullYear() - i);
  listsEl.innerHTML = `    <div class="ls-cols">
    <div class="ls-sec"><h3>My lists</h3>
      ${ls.length ? `<div class="ls-list">${ls.map(l => { const p = listProg(s, l); return `<button class="ls-row${p.done ? " done" : ""}${pubOf(s, l) ? " shared" : ""}" data-lsid="${esc(l.id)}">${l.items[0] ? poster(l.items[0].p, "w92") : `<i class="ph"></i>`}<span><b>${p.done ? "🏅 " : ""}${esc(l.name)}</b><small>${p.n} of ${p.total} seen${pubOf(s, l) ? ` · <span class="ls-sh">● Shared with the club</span>` : ""}</small>${friendBars(s, l)}</span></button>`; }).join("")}</div>` : `${empty("📋", "No checklists yet.", "Make one, or grab a ready-made one below.")}`}
      <button class="primary" id="lsNew">＋ New list</button>
      <p class="hint">Open a list and tap 📣 Share to put it in everyone's Lists.</p></div>
    <div class="ls-sec gen"><h3>Make a list</h3>
      <div class="gen-types">${[["person", "👤 Director or actor"], ["topic", "🏷️ Topic"], ["genre", "🎭 Best of a genre"], ["best", "⭐ Best of a year"], ["osc", "🏆 Oscars"], ["bp", "🎬 All Best Picture winners"], ["top", "💯 Top 100"], ["game", "🎮 Video games"], ["lee", "🧛 Lee as Dracula"]].map(([k, l]) => `<button class="chip${genType === k ? " on" : ""}" data-gt="${k}">${l}</button>`).join("")}</div>
      <div class="gen-ctl">${genType === "person" ? `<input type="search" id="genQ" placeholder="A name, e.g. Jenna Coleman" value="${esc(genQ.person)}" autocomplete="off" enterkeyhint="go">`
        : genType === "topic" ? `<input type="search" id="genQ" placeholder="e.g. zombies, time travel, heist" value="${esc(genQ.topic)}" autocomplete="off" enterkeyhint="go">`
        : genType === "genre" ? `<select id="genG" aria-label="Genre">${GENRES.map(([id, n]) => `<option value="${id}"${id === genGenre ? " selected" : ""}>${n}</option>`).join("")}</select>`
        : genType === "best" ? `<select id="genY" aria-label="Year">${yrs.map(y => `<option${y === bestYear ? " selected" : ""}>${y}</option>`).join("")}</select>`
        : genType === "osc" ? `<select id="genY" aria-label="Ceremony year">${yrs.map(y => `<option${y === oscYear ? " selected" : ""}>${y}</option>`).join("")}</select><div class="seg">${[["win", "All winners"], ["nom", "Best Picture nominees"]].map(([k, l]) => `<button class="${k === oscMode ? "on" : ""}" data-oscm="${k}">${l}</button>`).join("")}</div>`
        : `<small class="hint">${{ bp: "Every film that won Best Picture, newest first.", top: "TMDB's 100 highest rated films.", game: "Every film based on a video game, oldest first.", lee: "The 9 films where Christopher Lee plays Dracula." }[genType]}</small>`}</div>
      <button class="primary" id="genGo"${genBusy ? " disabled" : ""}>${genBusy ? "Making the list…" : "Make the list"}</button>
      <p class="hint" id="genMsg"${genMsg ? "" : " hidden"}>${esc(genMsg)}</p>
      <small class="hint">The list opens so you can check it, then 💾 Save it and 📣 Share it with the club.</small></div>
    </div>`;
  const gq = listsEl.querySelector("#genQ"); if (gq) { if (hadFocus) { gq.focus(); try { gq.setSelectionRange(gq.value.length, gq.value.length); } catch {} } gq.oninput = () => { genQ[genType] = gq.value; }; gq.onkeydown = e => { if (e.key === "Enter") listsEl.querySelector("#genGo").click(); }; }
  listsEl.querySelector("#lsNew").onclick = () => { const n = (prompt("Name your list", "") || "").trim().slice(0, 60); if (!n) return; const l = { id: "l" + rand(8), name: n, items: [] }; saveList(l); render(); openListSheet(lastState, l); };
  listsEl.querySelectorAll("[data-lsid]").forEach(b => b.onclick = () => { const l = myLists().find(x => x.id === b.dataset.lsid); if (l) openListSheet(s, l); });
  listsEl.querySelectorAll("[data-gt]").forEach(b => b.onclick = () => { genType = b.dataset.gt; LS.set("marqueeGenType", genType); genMsg = ""; renderLists(s); listsEl.querySelector("#genQ")?.focus(); });
  listsEl.querySelectorAll("[data-oscm]").forEach(b => b.onclick = () => { oscMode = b.dataset.oscm; renderLists(s); });
  const gy = listsEl.querySelector("#genY"); if (gy) gy.onchange = e => { if (genType === "osc") oscYear = +e.target.value; else bestYear = +e.target.value; };
  const gg = listsEl.querySelector("#genG"); if (gg) gg.onchange = e => { genGenre = +e.target.value; };
  listsEl.querySelector("#genGo").onclick = () => { if (genBusy) return;
    if (genType === "person" || genType === "topic") { const q = (genQ[genType] || "").trim(); if (!q) { listsEl.querySelector("#genQ").focus(); return; } return openReady(s, genType === "person" ? "dir" : "topic", q); }
    if (genType === "osc") return openReady(s, oscMode === "nom" ? "oscnom" : "osc", oscYear);
    if (genType === "best") return openReady(s, "best", bestYear);
    if (genType === "genre") return openReady(s, "genre", genGenre);
    openReady(s, genType, 0); };
}

// What everyone but the list maker sees: the shared lists, plus their own import.
function renderClubLists(s) {
  const ls = s.pub.map((l, i) => [l, i]).sort((a, b) => (s.pins[me.id]?.has(b[0].id) ? 1 : 0) - (s.pins[me.id]?.has(a[0].id) ? 1 : 0) || a[1] - b[1]).map(x => x[0]), done = ls.filter(l => listProg(s, l).done), who = s.members.get(s.owner)?.name || "the club";
  listsEl.innerHTML = `    <div class="ls-cols">
    <div class="ls-sec"><h3>Club lists</h3>
      ${ls.length ? `<div class="ls-list">${ls.map(l => { const p = listProg(s, l); return `<button class="ls-row${p.done ? " done" : ""}" data-lsid="${esc(l.id)}">${poster(l.items[0].p, "w92")}<span><b>${p.done ? "🏅 " : ""}${esc(l.name)}</b><small>${p.n} of ${p.total} seen · from ${esc(l.by || who)}</small>${friendBars(s, l)}</span></button>`; }).join("")}</div>` : `<p class="hint">No lists yet. When ${esc(who)} shares one, it shows up here.</p>`}</div>
    </div>`;
  listsEl.querySelectorAll("[data-lsid]").forEach(b => b.onclick = () => { const l = lastState?.pub.find(x => x.id === b.dataset.lsid) || ls.find(x => x.id === b.dataset.lsid); if (l) openListSheet(lastState || s, l); });
}

// ---------- test friends (only on this device) ----------
const DEMO = [
  { id: "demo_lotte", n: "Lotte", wl: ["Past Lives", "Aftersun", "Severance"], saw: ["Aftersun"] },
  { id: "demo_jonas", n: "Jonas", wl: ["Dune: Part Two", "The Bear", "Oppenheimer"], saw: ["Oppenheimer"] },
  { id: "demo_emma", n: "Emma", wl: ["Poor Things", "Fallen Leaves", "Shōgun"], saw: ["Fallen Leaves"] },
];
const hasDemo = clubId => Object.values(evs(clubId)).some(e => e.demo && !e.gone);
async function addDemo() {
  const c = active(); if (!c || !me) return;
  M.toast("Adding test friends…");
  const find = async q => { try { const j = await M.tm("/search/multi", { query: q }); const x = (j.results || []).find(r => r.media_type === "movie" || r.media_type === "tv"); return x ? { t: x.media_type, i: x.id, n: x.title || x.name, y: (x.release_date || x.first_air_date || "").slice(0, 4), p: x.poster_path || "" } : null; } catch { return null; } };
  const t0 = now() - 3600e3, list = []; let n = 0;
  const ev = (f, k, extra) => list.push({ i: "dm" + rand(8), k, a: f.id, n: f.n, t: t0 + (n++) * 1000, r: derive(c.id).cur, demo: 1, ...extra });
  const titles = {};
  for (const f of DEMO) { ev(f, "join"); for (const q of f.wl) { const m = titles[q] ||= await find(q); if (!m) continue; ev(f, "wl", { m }); if (f.saw.includes(q)) ev(f, "saw", { sk: seenKey(m.n), v: 1 }); } }
  const today = iso(new Date());
  if (titles["Past Lives"]) ev(DEMO[0], "sug", { m: titles["Past Lives"], to: [me.id], d: today });
  if (titles["Dune: Part Two"]) ev(DEMO[1], "sug", { m: titles["Dune: Part Two"], to: ["*"], d: today });
  if (titles["Poor Things"]) { ev(DEMO[2], "sug", { m: titles["Poor Things"], to: [me.id, "demo_jonas"], d: isoAdd(today, -3) }); ev(DEMO[1], "say", { sk: seenKey(titles["Poor Things"].n), x: "Saw the trailer, looks wild. Let's do it this week?" }); }
  // A few things the test friends watched, so their watched lists aren't empty.
  if (titles["Dune: Part Two"]) ev(DEMO[0], "saw", { sk: seenKey(titles["Dune: Part Two"].n), v: 1, s: 4, d: isoAdd(today, -30), x: "That sandworm ride!" });
  if (titles["Past Lives"]) ev(DEMO[1], "saw", { sk: seenKey(titles["Past Lives"].n), v: 1, s: 5, d: isoAdd(today, -12) });
  if (titles["Poor Things"]) ev(DEMO[0], "saw", { sk: seenKey(titles["Poor Things"].n), v: 1, old: 1, s: 3 });
  const wk = titles["Wicked: For Good"] ||= await find("Wicked: For Good");
  if (wk) { const sc = { c: "Kinepolis Gent", d: "", h: "", u: KP_URL }; ev(DEMO[2], "nom", { tr: "m", r: monthOf(new Date()), m: wk, sc }); ev(DEMO[1], "in", { ok: ckey({ m: wk, sc }), v: 1 }); }
  if (titles["Aftersun"]) ev(DEMO[0], "say", { sk: seenKey(titles["Aftersun"].n), x: "That ending wrecked me. Everyone needs to see this." });
  merge(c.id, list); setClubTab("weekly"); render(); M.toast(Object.keys(titles).some(k => titles[k]) ? "Lotte, Jonas and Emma joined (only on this device)." : "Test friends joined, but their films couldn't load. Check your connection.");
}
function removeDemo() {
  const c = active(); if (!c) return;
  const map = evs(c.id); for (const [i, e] of Object.entries(map)) if (e.demo && !e.gone) map[i] = { ...e, gone: "demo" };
  save(c.id); render(); M.toast("Test friends removed.");
}
// Back to right after the list imports: keeps imported watched titles and bulk-imported watchlists (and real friends' activity);
// removes test friends and everything else you did since. Reversible with Undo (the events are kept as tombstones).
// v278: v276 briefly removed the owner's imported scores (the owner then said wait). Once, on the owner's device, every title whose
// latest log is that score-less re-send gets its previous score back (same fields as before), for the whole club.
let restoreTried = 0;
function restoreImportScores(s, c) {
  if (!me || s.owner !== me.id || LS.get("marqueeImpRestored_" + c.id, false) || restoreTried > 2) return; restoreTried++; // a few tries per open (sync may still be filling in)
  const T0 = Date.UTC(2026, 11, 1, 14, 0), T1 = Date.UTC(2026, 11, 1, 15, 0), by = {};
  for (const e of oneId(sameNameRepair(Object.values(evs(c.id)).filter(e => !e.gone)))) if (e.k === "saw" && e.a === me.id && e.sk) (by[e.sk] ||= []).push(e);
  const list = [];
  for (const arr of Object.values(by)) { arr.sort((x, y) => x.t - y.t); const last = arr[arr.length - 1];
    if (!(last.v && last.imp && !last.s && !(last.sr && Object.keys(last.sr).length) && last.t >= T0 && last.t <= T1)) continue;
    const p = arr.slice(0, -1).reverse().find(e => e.v && (e.s > 0 || (e.sr && Object.keys(e.sr).length))); if (!p) continue;
    const { i, t, a, n, r, k, ...f } = p; list.push(["saw", f]); }
  if (!list.length) return; LS.set("marqueeImpRestored_" + c.id, true);
  actMany(list); M.toast(`Scores restored on ${list.length} imported title${list.length === 1 ? "" : "s"}.`);
}
function resetToImports() {
  const c = active(); if (!c) return;
  const map = evs(c.id), mine = Object.values(map).filter(e => e.a === me.id && !e.gone && !e.demo);
  const keep = new Set(mine.filter(e => e.k === "meta" || (e.k === "saw" && e.imp)).map(e => e.i));
  const wl = mine.filter(e => e.k === "wl").sort((a, b) => a.t - b.t); let run = [];
  const flush = () => { if (run.length >= 5) run.forEach(e => keep.add(e.i)); run = []; };
  for (const e of wl) { if (run.length && e.t - run[run.length - 1].t > 5) flush(); run.push(e); } flush();
  const tag = "reset" + now(); let n = 0;
  for (const [i, e] of Object.entries(map)) if (!e.gone && (e.demo || (e.a === me.id && !keep.has(i)))) { map[i] = { ...e, gone: tag }; n++; }
  LS.set("marqueeLastReset_" + c.id, tag); save(c.id); render();
  M.toast(`Reset: ${n} later change${n === 1 ? "" : "s"} removed. You can undo this in club settings.`);
}
function undoReset() {
  const c = active(); if (!c) return; const tag = LS.get("marqueeLastReset_" + c.id, ""); if (!tag) return;
  const map = evs(c.id); for (const [i, e] of Object.entries(map)) if (e.gone === tag) { const { gone, ...x } = e; map[i] = { ...x, back: 1 }; }
  // A restored event must beat its own tombstone everywhere, so it comes back under a new id.
  for (const [i, e] of Object.entries(map)) if (e.back) { const { back, ...x } = e; map[i] = { ...e, gone: tag }; const ni = "u" + rand(9); map[ni] = { ...x, i: ni }; }
  LS.set("marqueeLastReset_" + c.id, ""); save(c.id); render(); M.toast("Reset undone.");
}

function bindWl(s, cands) {
  const status = t => { wlMsg = t || ""; for (const id of ["wlStatus", "lsStatus"]) { const n = $(id); if (n) { n.hidden = !t; n.textContent = wlMsg; } } };
  const addAll = (ms, label, seenIt) => {
    const have = new Set([...s.wl.values()].filter(w => w.adders.has(me.id)).map(w => key(w.m)));
    const fresh = []; const seen = new Set();
    for (const m of ms) { const k = key(m); if ((have.has(k) && !seenIt) || seen.has(k)) continue; seen.add(k); fresh.push(m); }
    if (!fresh.length) { M.toast("Those are all on the club watchlist already."); return; }
    if (seenIt) {
      // Imported ratings/diary only mark titles as watched (with stars and dates); they don't go on anyone's to-watch list.
      actMany(fresh.map(({ _s, _d, _w, ...m }) => ["saw", { sk: skOf(m), v: 1, imp: 1, m, ...(_d ? { d: _d, ...(_w ? { wd: 1 } : {}) } : {}), ...(_s ? { s: _s } : {}) }]), null);
      M.toast(`${fresh.length === 1 ? fresh[0].n : fresh.length + " titles"} marked as watched.`); return;
    }
    actMany(fresh.map(({ _s, _d, _w, ...m }) => ["wl", { m }]), { title: `${me.name} added ${fresh.length} film${fresh.length === 1 ? "" : "s"} to the club watchlist`, body: label });
    M.toast(`${fresh.length} film${fresh.length === 1 ? "" : "s"} added to Up next.`);
  };
  // One small button holds sorting and the filters (films/series, on my services).
  // Sort and filter sit right above the tiles: one tap each.
  view.querySelectorAll("#wlCard .wl-filt button, #wlCard [data-wlfo]").forEach(b => b.onclick = () => {
    if ("wlfo" in b.dataset) wlFiltOpen = !wlFiltOpen;
    if (b.dataset.f4) wlFr4 = b.dataset.f4 === "1";
    if (b.dataset.so) { wlSort = b.dataset.so; LS.set("marqueeWlSort2", wlSort); wlAll = wlSort !== "genre"; }
    if (b.dataset.ty) wlType = b.dataset.ty;
    if (b.dataset.wlgen) { const g = b.dataset.wlgen; wlGen.has(g) ? wlGen.delete(g) : wlGen.add(g); }
    if (b.dataset.nb) wlNobody = b.dataset.nb === "1";
    if (b.dataset.st) { if (b.dataset.st === "1" && !myServices().size) { M.toast("Pick your streaming services in Settings first."); M.setView("settings"); return; } wlStream = b.dataset.st === "1"; }
    render();
  });
  view.querySelectorAll("[data-wlt]").forEach(b => b.onclick = () => { wlType = b.dataset.wlt; render(); });
  const fromSaved = () => addAll(LS.get("marqueeWatchlist", []).filter(x => x && x.id && (x.type === "movie" || x.type === "tv")).map(x => ({ t: x.type, i: x.id, n: x.title || "", y: String(x.year || ""), p: x.poster || "" })), "From their Marquee watchlist");
  const fromFile = () => { status("Pick the file you exported from IMDb or Letterboxd."); $("wlFile").click(); };
  // + Add: straight into search; importing a whole list is one tap below it.
  const openImport = () => {
    const saved = LS.get("marqueeWatchlist", []).length;
    const bg = el(`<div class="sheet-bg"><div class="sheet" role="dialog" aria-label="Import a list"><h3>Import a list</h3>
      <ol class="imp-steps"><li>Export your list: <a class="link" href="https://www.imdb.com/list/watchlist/" target="_blank" rel="noopener" data-a="go">IMDb ↗</a> (⋯ › Export, then <a class="link" href="https://www.imdb.com/exports/" target="_blank" rel="noopener" data-a="go">Exports page ↗</a>) or <a class="link" href="https://letterboxd.com/settings/data/" target="_blank" rel="noopener" data-a="go">Letterboxd ↗</a> (the ZIP as it is).</li>
      <li>Pick the file here.</li></ol>
      <button class="primary" data-a="file">Pick the file</button>
      <small class="hint">Watchlists go on Up next. Ratings and diaries mark titles as watched.</small>
      ${saved ? `<button class="link" data-a="saved">Or add the ${saved} titles from your Marquee watchlist</button>` : ""}
      <button data-a="x">Cancel</button></div></div>`);
    document.body.appendChild(bg);
    bg.addEventListener("click", e => { const a = e.target.closest("[data-a]")?.dataset.a; if ((e.target !== bg && !a) || a === "go") return; bg.remove(); if (a === "file") fromFile(); else if (a === "saved") fromSaved(); });
  };
  wlApi = { openImport, addAll };
  // Imports: IMDb CSV (watchlist or ratings) and Letterboxd (watchlist, ratings, watched or diary CSV, or the whole export ZIP).
  const pool = async (list, fn, label) => {
    const work = list.slice(), out = []; let done = 0, missed = 0;
    const worker = async () => { while (work.length) { const it = work.shift(); try { const m = await fn(it); m ? out.push(m) : missed++; } catch { missed++; } if (++done % 10 === 0) status(`Matching ${label}… ${done} of ${list.length}`); } };
    status(`Matching ${list.length} ${label}…`);
    await Promise.all([worker(), worker(), worker(), worker()]);
    return { out, missed };
  };
  const fromImdbRows = async rows => {
    const head = rows[0].map(h => h.trim().toLowerCase()), ci = head.indexOf("const"), ri = head.indexOf("your rating"), di = head.indexOf("date rated");
    const seen = new Map(), dates = new Map(); for (const r of rows.slice(1)) { const tt = (r[ci] || "").trim(); if (/^tt\d+$/.test(tt) && !seen.has(tt)) { seen.set(tt, ri >= 0 ? Math.round(+r[ri] || 0) / 2 : 0); if (di >= 0 && /^\d{4}-\d\d-\d\d/.test(r[di] || "")) dates.set(tt, r[di].slice(0, 10)); } }
    const { out, missed } = await pool([...seen.keys()], async tt => {
      const f = await M.tm("/find/" + tt, { external_source: "imdb_id" }), mv = (f.movie_results || [])[0], x = mv || (f.tv_results || [])[0];
      return x ? { t: mv ? "movie" : "tv", i: x.id, n: x.title || x.name, y: (x.release_date || x.first_air_date || "").slice(0, 4), p: x.poster_path || "", im: tt, _s: seen.get(tt) || 0, _d: dates.get(tt) || "" } : null;
    }, "IMDb titles");
    // IMDb's watchlist export also has a (mostly empty) "Your Rating" column: only titles you actually rated count as watched.
    const rated = out.filter(m => m._s > 0), want = out.filter(m => !(m._s > 0));
    return { out, rated, want, missed, total: seen.size, seenIt: rated.length > 0, src: rated.length ? "IMDb ratings" : "IMDb watchlist" };
  };
  const fromLbRows = async (rows, kind) => {
    const head = rows[0].map(h => h.trim().toLowerCase()), ni = head.indexOf("name"), yi = head.indexOf("year"), ri = head.indexOf("rating"), di = head.indexOf("watched date") >= 0 ? head.indexOf("watched date") : head.indexOf("date"), realDate = head.includes("watched date");
    const seenIt = kind === "seen" || ri >= 0, films = new Map();
    for (const r of rows.slice(1)) { const n = (r[ni] || "").trim(); if (!n) continue; const k = n + "|" + (r[yi] || ""); const sc = ri >= 0 ? Math.round((+r[ri] || 0) * 2) / 2 : 0; const d = di >= 0 && /^\d{4}-\d\d-\d\d/.test(r[di] || "") ? r[di].slice(0, 10) : ""; if (!films.has(k) || sc) films.set(k, { n, y: (r[yi] || "").trim(), s: sc, d }); }
    const { out, missed } = await pool([...films.values()], async f => {
      // Only accept the same title (or original title) from the same year, give or take one: a loose first search hit
      // used to turn an obscure film into a popular new one with a similar name (e.g. "Clay" became "Clayface").
      const want = seenKey(f.n), yr = +f.y || 0;
      const fits = x => (seenKey(x.title) === want || seenKey(x.original_title) === want) && (!yr || Math.abs((+(x.release_date || "").slice(0, 4) || yr) - yr) <= 1);
      let j = await M.tm("/search/movie", { query: f.n, ...(yr ? { year: yr } : {}) }), x = (j.results || []).find(fits);
      if (!x && yr) { j = await M.tm("/search/movie", { query: f.n }); x = (j.results || []).find(fits); }
      return x ? { t: "movie", i: x.id, n: x.title, y: (x.release_date || "").slice(0, 4), p: x.poster_path || "", _s: Math.max(0, Math.min(5, f.s)), _d: f.d, _w: realDate } : null;
    }, "Letterboxd films");
    return { out, missed, total: films.size, seenIt, src: seenIt ? "Letterboxd" : "Letterboxd watchlist" };
  };
  const report = (r) => status(`${r.out.length} of ${r.total} ${r.src} titles found${r.missed ? ` (${r.missed} couldn't be matched)` : ""}.`);
  $("wlFile")?.addEventListener("change", async e => {
    const file = e.target.files[0]; if (!file) return; e.target.value = "";
    try {
      if (/\.zip$/i.test(file.name) || file.type.includes("zip")) {
        status("Opening the Letterboxd export…");
        if (!window.JSZip) await new Promise((ok, no) => { const sc = document.createElement("script"); sc.src = "https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js"; sc.onload = ok; sc.onerror = no; document.head.appendChild(sc); });
        const zip = await window.JSZip.loadAsync(file), read = async n => { const f = zip.file(n); return f ? parseCsv(await f.async("string")) : null; };
        const wl = await read("watchlist.csv"), rated = await read("ratings.csv"), watched = await read("watched.csv"), diary = await read("diary.csv");
        if (!wl && !rated && !watched) { status("That ZIP doesn't look like a Letterboxd export."); return; }
        const msg = [];
        if (wl && wl.length > 1) { const r = await fromLbRows(wl, "want"); addAll(r.out, "From their Letterboxd watchlist"); msg.push(`${r.out.length} of ${r.total} watchlist films found.`); }
        // ratings carry stars; watched adds the films seen without a rating
        const seenRows = rated && rated.length > 1 ? rated : null, extra = watched && watched.length > 1 ? watched : null;
        if (seenRows || extra) {
          const r1 = seenRows ? await fromLbRows(seenRows, "seen") : { out: [], missed: 0, total: 0 };
          const r2 = extra ? await fromLbRows(extra, "seen") : { out: [], missed: 0, total: 0 };
          // The diary is the only file with real watch dates ("Watched Date"); use the latest one per film.
          const r3 = diary && diary.length > 1 ? await fromLbRows(diary, "seen") : { out: [] }, dd = new Map();
          for (const m of r3.out) if (m._d && (!dd.has(key(m)) || m._d > dd.get(key(m)))) dd.set(key(m), m._d);
          const have = new Set(r1.out.map(key)), all = [...r1.out, ...r2.out.filter(m => !have.has(key(m)))].map(m => dd.has(key(m)) ? { ...m, _d: dd.get(key(m)), _w: true } : { ...m, _d: "" });
          // A new export replaces the old Letterboxd import (fixes earlier wrong matches); IMDb imports and in-app logs stay.
          { const c = active(), map = evs(c.id); let n = 0; for (const [i, e] of Object.entries(map)) if (!e.gone && e.a === me.id && e.k === "saw" && e.imp && !e.m?.im) { map[i] = { ...e, gone: "relb" + now() }; n++; } if (n) save(c.id); }
          addAll(all, "From their Letterboxd films", true);
          msg.push(`${all.length} films marked as watched.`);
        }
        status(msg.join(" "));
        return;
      }
      const rows = parseCsv(await file.text()); const head = (rows[0] || []).map(h => h.trim().toLowerCase());
      let r;
      if (head.includes("const")) r = await fromImdbRows(rows);
      else if (head.includes("letterboxd uri") || (head.includes("name") && head.includes("year"))) r = await fromLbRows(rows, /watched|diary|ratings/i.test(file.name) ? "seen" : "want");
      else { status("That file isn't an IMDb or Letterboxd export I recognise."); return; }
      report(r);
      if (r.rated) { if (r.rated.length) addAll(r.rated, "From their IMDb ratings", true); if (r.want.length) addAll(r.want, "From their IMDb watchlist"); }
      else addAll(r.out, `From their ${r.src}`, r.seenIt);
    } catch (x) { console.error(x); status("Couldn't read that file. Try exporting it again."); }
  });
  view.querySelectorAll("input.wlQ[id^=wlQ_]").forEach(q => q.addEventListener("input", e => { wlQs[e.target.id.slice(4)] = e.target.value.toLowerCase(); keepInputs(renderClub); }));
  cineEl.querySelectorAll("[data-cnv]").forEach(x => x.onclick = () => { cinePane = x.dataset.cnv; render(); });
  view.querySelectorAll("[data-mwv]").forEach(x => x.onclick = () => { mwPane = x.dataset.mwv; if (mwPane !== "wl") { mwWhen = mwPane === "hist" ? "old" : "now"; LS.set("marqueeWallWhen", mwWhen); } wlAll = false; render(); });
  view.querySelectorAll("[data-popsel]").forEach(x => x.onchange = () => { popSort = x.value; render(); });
  view.querySelectorAll("[data-soont]").forEach(x => x.onclick = () => { soonType = x.dataset.soont; LS.set("marqueeSoonType", soonType); render(); });
  view.querySelectorAll("[data-popt]").forEach(x => x.onclick = () => { if (popType === x.dataset.popt) return; popType = x.dataset.popt; LS.set("marqueePopType", popType); popList = null; render(); });
  view.querySelectorAll("[data-rtv]").forEach(x => x.onclick = () => { rtPane = x.dataset.rtv; LS.set("marqueeRtPane", rtPane); render(); });
  view.querySelectorAll("[data-cpv]").forEach(x => x.onclick = () => { clubPane = x.dataset.cpv; LS.set("marqueeClubPane", clubPane); render(); });
  view.querySelectorAll("[data-libfr]").forEach(x => x.onclick = () => { libPick = x.dataset.libfr; LS.set("marqueeLibPick", libPick); render(); });
  view.querySelectorAll("[data-wls]").forEach(x => x.onclick = () => { wlScope = x.dataset.wls; LS.set("marqueeWlScope3", wlScope); render(); });
  view.querySelectorAll("[data-lsv]").forEach(x => x.onclick = () => { lsPane = x.dataset.lsv; LS.set("marqueeLsPane", lsPane); wlAll = false; render(); });
  view.querySelectorAll("[data-arso]").forEach(x => x.onclick = () => { arSort = x.dataset.arso; LS.set("marqueeArSort2", arSort); render(); });
  view.querySelectorAll("[data-arty]").forEach(x => x.onclick = () => { arType = x.dataset.arty; render(); });
  view.querySelectorAll("[data-arsent]").forEach(x => x.onclick = () => { arSent = x.dataset.arsent === "1"; render(); });
  view.querySelectorAll("[data-argen]").forEach(x => x.onclick = () => { const g = x.dataset.argen; arGen.has(g) ? arGen.delete(g) : arGen.add(g); render(); });
  view.querySelectorAll("select.lib-sort[data-sortfor]").forEach(sel => sel.onchange = () => (sel.closest(".wl-filt") || sel.closest(".wl-tools")?.nextElementSibling)?.querySelector(`.lib-hid [${sel.dataset.sortfor}="${sel.value}"]`)?.click());
  view.querySelectorAll("[data-arsc]").forEach(x => x.onclick = () => { arScope = x.dataset.arsc; LS.set("marqueeWallScope", arScope); arWho = new Set(); render(); });
  view.querySelectorAll("[data-arfo]").forEach(x => x.onclick = () => { arFiltOpen = !arFiltOpen; render(); });
  view.querySelectorAll("[data-armin]").forEach(x => x.onclick = () => { arMin = +x.dataset.armin; render(); });
  view.querySelectorAll("[data-arwho]").forEach(x => x.onclick = () => { const id = x.dataset.arwho; if (!id) { if (arWho.size) arWho.clear(); else arWhoOpen = !arWhoOpen; } else arWho.has(id) ? arWho.delete(id) : arWho.add(id); render(); });
  { const q = $("arQ"); let qT = 0; if (q) q.oninput = () => { arQ = q.value.trim().toLowerCase(); const c = $("arList");
    if (!c) { clearTimeout(qT); qT = setTimeout(() => { render(); const q2 = $("arQ"); if (q2) { q2.focus(); try { q2.setSelectionRange(q2.value.length, q2.value.length); } catch {} } }, 300); return; } // v326: the Wall's Newest view redraws as a whole
    if (c) { c.innerHTML = archiveRows(lastState); c.querySelectorAll("[data-open]").forEach(r => r.onclick = () => openTitleByKey(lastState, r.dataset.open)); } }; }
  view.querySelectorAll("[data-wlf]").forEach(x => x.onclick = () => { const id = x.dataset.wlf; if (id === "*") wlFriends.clear(); else wlFriends.has(id) ? wlFriends.delete(id) : wlFriends.add(id); LS.set("marqueeWlFriends", [...wlFriends]); wlAll = false; render(); });
  view.querySelectorAll("details.g-sec").forEach(d => d.addEventListener("toggle", () => { d.open ? genreShut.delete(d.dataset.g) : genreShut.add(d.dataset.g); }));
  $("wlStream")?.addEventListener("click", () => { if (!myServices().size) { M.toast("Pick your streaming services in Settings first."); M.setView("settings"); return; } wlStream = !wlStream; render(); });
  view.querySelectorAll("[data-wldrop]").forEach(b => b.onclick = () => { const w = s.wl.get(b.dataset.wldrop); if (w) act("wldrop", { m: w.m }); });
  view.querySelectorAll("[data-sug]").forEach(b => b.onclick = () => openTitleByKey(s, b.dataset.sug, true));
  document.querySelectorAll("#clubView [data-open], #cineView [data-open]").forEach(b => b.onclick = e => { if (e.target.closest("a, [data-wldrop], [data-saw], [data-rx], [data-rxtalk], [data-rxtip], [data-sawold], [data-mwrate], [data-acc], [data-sugdrop], [data-rxmore], [data-wldone]")) return; openTitleByKey(s, b.dataset.open); });
  document.querySelectorAll("[data-rxmore]").forEach(b => b.onclick = e => { e.stopPropagation(); b.closest(".mw-rx").classList.toggle("open"); });
}

// ---------- face-off ----------
const vsSeen = new Set();
function faceoff(a, b, myVote) {
  const side = (x, cls) => `<div class="fo-side ${cls}">${poster(coverOf(x.m), "w185")}<b>${esc(x.m.n)}</b><small>${x.votes} vote${x.votes === 1 ? "" : "s"}</small>${seenTag(x.m.n)}
    <button class="vote${myVote === key(x.m) ? " on" : ""}" data-vote="${esc(key(x.m))}">${myVote === key(x.m) ? "✓ Voted" : "Vote"}</button></div>`;
  return `<div class="faceoff">${side(a, "l")}<div class="fo-vs"><span>VS</span></div>${side(b, "r")}</div>`;
}

// ---------- history ----------
let wrapData = null, myWrapData = null, wrapPane = "me", ldPane = LS.get("marqueeLdPane", "board");
// The wrap-up as a 1080×1350 image (posters + stats), shared with the phone's share sheet or downloaded.
async function shareWrap(kind) {
  const w = kind === "recap" ? recapData : kind === "me" ? myWrapData : wrapData; if (!w) return;
  const c = document.createElement("canvas"); c.width = 1080; c.height = 1350; const g = c.getContext("2d");
  g.fillStyle = "#ffd400"; g.fillRect(0, 0, 1080, 1350);
  const load = p => new Promise(ok => { const i = new Image(); i.crossOrigin = "anonymous"; i.onload = () => ok(i); i.onerror = () => ok(null); i.src = imgUrl(p, "w342"); });
  const imgs = await Promise.all(w.posters.slice(0, 10).map(load));
  // Posters fit a fixed band (y 300–860) so they never run into the stats below.
  const n = imgs.length, rowsN = n > 4 ? 2 : 1, cols = Math.max(1, Math.ceil(n / rowsN)), gap = 18, y0 = 300, H = 560;
  const ph = Math.min(rowsN === 1 ? 420 : (H - gap) / 2, ((940 - (cols - 1) * gap) / cols) * 1.5), pw = ph / 1.5;
  const x0 = (1080 - cols * pw - (cols - 1) * gap) / 2, yT = y0 + (H - (rowsN * ph + (rowsN - 1) * gap)) / 2;
  imgs.forEach((im, i) => { const x = x0 + (i % cols) * (pw + gap), y = yT + Math.floor(i / cols) * (ph + gap); g.fillStyle = "#111"; g.fillRect(x + 6, y + 6, pw, ph); if (im) g.drawImage(im, x, y, pw, ph); else { g.fillStyle = "#333"; g.fillRect(x, y, pw, ph); } });
  g.fillStyle = "#111"; g.textAlign = "left";
  g.font = "900 44px Impact, 'Arial Black', sans-serif"; g.fillText(w.name.toUpperCase(), 70, 110);
  g.fillStyle = "#e2231a"; g.font = "900 140px Impact, 'Arial Black', sans-serif"; g.fillText(String(w.big || w.yr), 70, 250); const bw = g.measureText(String(w.big || w.yr)).width;
  g.fillStyle = "#111"; g.font = "800 40px system-ui, sans-serif"; g.fillText(w.tag ? `${w.tag} ${w.yr}` : "WRAPPED", 70 + bw + 30, 240);
  const line = (label, val, y) => { g.font = "700 28px system-ui, sans-serif"; g.fillStyle = "#5a4a00"; g.fillText(label.toUpperCase(), 70, y); g.font = "800 40px system-ui, sans-serif"; g.fillStyle = "#111"; g.fillText(val.length > 34 ? val.slice(0, 33) + "…" : val, 70, y + 46); };
  let y = y0 + H + 50;
  for (const [l, v] of w.lines.slice(0, 4)) { line(l, v, y); y += 100; }
  let blob; try { blob = await new Promise(ok => c.toBlob(ok, "image/png")); } catch { blob = null; }
  if (!blob) { M.toast("Couldn't make the image."); return; }
  const file = new File([blob], `marquee-${w.big ? w.big.toLowerCase() + "-" : ""}${w.yr}.png`, { type: "image/png" });
  if (navigator.canShare?.({ files: [file] })) { try { await navigator.share({ files: [file], title: `${w.name} ${w.yr}` }); return; } catch {} }
  const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = file.name; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}
// ---------- Leaders (v305): only what people logged on the Wall, from November 2026 on. Imports and "seen before" never count. ----------
const LD_START = "2026-11-01";
let ldPer = LS.get("marqueeLdPer", "all");
const ldMonth = (d, n) => { const x = new Date(d.slice(0, 7) + "-01T12:00"); x.setMonth(x.getMonth() + n); return iso(x).slice(0, 7) + "-01"; };
function ldRange() {
  const now = iso(new Date()), m0 = ldMonth(now, 0), far = "9999-12-31", mName = d => new Date(d + "T12:00").toLocaleDateString("en-GB", { month: "long" });
  const opts = [["month", "This month"], ...(ldMonth(now, -1) >= LD_START ? [["last", "Last month"]] : []), ["all", "All"]];
  const per = opts.some(o => o[0] === ldPer) ? ldPer : "all";
  const r = per === "month" ? { a: m0 < LD_START ? LD_START : m0, b: far, lbl: mName(m0), short: mName(m0).slice(0, 3).toUpperCase(), yr: m0.slice(0, 4) }
    : per === "last" ? { a: ldMonth(now, -1), b: m0, lbl: mName(ldMonth(now, -1)), short: mName(ldMonth(now, -1)).slice(0, 3).toUpperCase(), yr: ldMonth(now, -1).slice(0, 4) }
    : { a: LD_START, b: far, lbl: "since November 2026", short: "ALL", yr: "since Nov 2026" };
  return { ...r, per, opts };
}
// Wall logs of one person in the period: myWatched without imports (rewatches and series seasons included).
const wallLogs = (s, id, a, b) => myWatched(s, id).filter(w => w.d >= a && w.d < b && !("at" in w && s.saw[w.sk]?.get(id)?.imp));
function leadersHtml(s) {
  const R = ldRange(), { a, b } = R, ids = [...s.members.keys()].filter(id => !id.startsWith("demo_") || hasDemo(active().id));
  const nm = id => id === me.id ? "You" : s.members.get(id)?.name || "Someone", col = id => id === me.id ? "var(--me-c)" : frCol(s, id);
  const inP = t => { const d = iso(new Date(t || 0)); return d >= a && d < b; };
  const L = {}; for (const id of ids) L[id] = wallLogs(s, id, a, b);
  const rated = id => L[id].filter(w => w.s), revs = id => L[id].filter(w => w.x).length;
  const avg = xs => xs.reduce((x, y) => x + y, 0) / xs.length;
  const tipsP = s.sugs.filter(g => inP(g.at) && s.members.has(g.a));
  const landed = {}, speed = {};
  for (const g of tipsP) for (const rid of sugTo(s, g)) { const d0 = iso(new Date(g.at)), hit = (L[rid] || []).filter(w => key(w.m) === key(g.m) && w.d >= d0).sort((x, y) => x.d.localeCompare(y.d))[0];
    if (hit) { landed[g.a] = (landed[g.a] || 0) + 1; (speed[rid] ||= []).push((Date.parse(hit.d + "T12:00") - g.at) / 864e5); } }
  const talk = {}; for (const list of Object.values(s.talk)) for (const e of list) if (inP(e.t)) talk[e.a] = (talk[e.a] || 0) + 1;
  const mon = d => { const x = new Date(d + "T12:00"); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); return iso(x); };
  const streak = id => { const wk = new Set(L[id].map(w => mon(w.d))); let best = 0; for (const w of wk) { let n = 1, d = w; while (wk.has(isoAdd(d, 7))) { n++; d = isoAdd(d, 7); } best = Math.max(best, n); } return best; };
  const bestWeek = id => { const ds = L[id].map(w => Date.parse(w.d + "T12:00Z") / 864e5).sort((x, y) => x - y); let best = 0; for (let i = 0, j = 0; i < ds.length; i++) { while (ds[i] - ds[j] > 6) j++; best = Math.max(best, i - j + 1); } return best; };
  const cats = [
    { e: "🏆", t: "Most logged", d: "Everything posted on the Wall", v: id => L[id].length, u: "logged" },
    { e: "🎬", t: "Film buff", d: "Most films", v: id => L[id].filter(w => kindOf(w.m) === "movie").length, u: "films" },
    { e: "📺", t: "Binge king", d: "Most series seasons", v: id => L[id].filter(w => isTv(w.m)).reduce((n, w) => n + (w.ss?.length || 1), 0), u: "seasons" },
    // v327: games, books and comics get their own category (only shows once someone logged one)
    { e: "🎮", t: "Gamer", d: "Most games played", v: id => L[id].filter(w => w.m.t === "game").length, u: "games" },
    { e: "📖", t: "Bookworm", d: "Most books read", v: id => L[id].filter(w => w.m.t === "book").length, u: "books" },
    { e: "💥", t: "Comic fan", d: "Most comics read", v: id => L[id].filter(w => w.m.t === "comic").length, u: "comics" },
    { e: "🎲", t: "Table king", d: "Most board games played", v: id => L[id].filter(w => w.m.t === "board").length, u: "boards" },
    { e: "✍️", t: "Critic", d: "Most reviews written", v: revs, u: "reviews" },
    { e: "⭐", t: "Star giver", d: "Most scores given", v: id => rated(id).length, u: "scores" },
    { e: "😇", t: "Softie", d: "Highest average score (3+ scores)", v: id => rated(id).length >= 3 ? +avg(rated(id).map(w => w.s)).toFixed(2) : 0, fmt: v => starStr(v) },
    { e: "😈", t: "Harshest critic", d: "Lowest average score (3+ scores)", v: id => rated(id).length >= 3 ? +avg(rated(id).map(w => w.s)).toFixed(2) : 0, low: true, fmt: v => starStr(v) },
    { e: "🔥", t: "Longest streak", d: "Weeks in a row with something logged", v: streak, u: "weeks" },
    { e: "⚡", t: "Busiest week", d: "Most logged in any 7 days", v: bestWeek, u: "in a week" },
    { e: "🎯", t: "Best tips", d: "Tips friends then watched", v: id => landed[id] || 0, u: "landed" },
    { e: "👍", t: "Top tipper", d: "Tips sent", v: id => tipsP.filter(g => g.a === id).length, u: "sent" },
    { e: "🏃", t: "Quickest to watch", d: "Fastest from tip to watched (2+)", v: id => (speed[id] || []).length >= 2 ? +Math.max(0, avg(speed[id])).toFixed(1) : 0, low: true, fmt: v => v < 1 ? "same day" : `${v.toFixed(1)} days` },
    { e: "💬", t: "Chatterbox", d: "Comments on titles", v: id => talk[id] || 0, u: "comments" },
  ];
  const unit = (c, v) => c.fmt ? c.fmt(v) : `${v}${c.u ? " " + (v === 1 && c.u.endsWith("s") ? c.u.slice(0, -1) : c.u) : ""}`;
  const wins = {}, done = [], open = [];
  for (const c of cats) {
    const rows = ids.map(id => ({ id, v: c.v(id) })).filter(r => r.v > 0).sort((x, y) => c.low ? x.v - y.v : y.v - x.v);
    if (!rows.length) { if (!["games", "books", "comics", "boards"].includes(c.u)) open.push(c); continue; }
    let rank = 0, prev = null; const rk = rows.map((r, i) => { if (r.v !== prev) { rank = i + 1; prev = r.v; } return { ...r, rank }; });
    rk.filter(r => r.rank === 1).forEach(r => (wins[r.id] ||= []).push(c.e));
    done.push(`<div class="ld-cat${rk.some(r => r.rank === 1 && r.id === me.id) ? " lead-me" : ""}"><div class="ld-ch"><span class="ld-e">${c.e}</span><span><b>${esc(c.t)}</b><small>${esc(c.d)}</small></span></div>
      <ol class="ld-list">${rk.map(r => `<li class="r${r.rank}${r.id === me.id ? " me" : ""}"><span class="ld-r">${["🥇", "🥈", "🥉"][r.rank - 1] || r.rank}</span><span class="ld-n" style="color:${col(r.id)}">${esc(nm(r.id))}</span><span class="ld-v">${esc(unit(c, r.v))}</span></li>`).join("")}</ol></div>`);
  }
  // Standings: most logged on the Wall wins; badges (first places) break ties.
  const rows = ids.map(id => ({ id, n: L[id].length, b: wins[id] || [], st: streak(id) })).filter(r => r.n || r.b.length).sort((x, y) => y.n - x.n || y.b.length - x.b.length);
  let rank = 0, prev = -1; const rk = rows.map((r, i) => { if (r.n !== prev) { rank = i + 1; prev = r.n; } return rank; });
  const pod = rows.slice(0, 3), letter = id => esc(((id === me.id ? me.name : nm(id)) || "?")[0].toUpperCase());
  const podium = pod.length ? `<div class="ld-pod">${[1, 0, 2].filter(i => pod[i]).map(i => { const r = pod[i], k = rk[i];
    return `<div class="pd p${k}${r.id === me.id ? " me" : ""}"><span class="pd-av" style="--c:${col(r.id)}">${letter(r.id)}${k === 1 ? `<i>👑</i>` : ""}</span><b style="color:${col(r.id)}">${esc(nm(r.id))}</b><small>${r.b.join("") || "&nbsp;"}</small><div class="pd-step"><span>${["🥇", "🥈", "🥉"][k - 1] || k}</span><b>${r.n}</b><small>logged</small></div></div>`; }).join("")}</div>` : "";
  const rest = rows.slice(3).map((r, j) => { const i = j + 3; return `<li class="r${rk[i]}${r.id === me.id ? " me" : ""}"><span class="ld-r">${rk[i]}</span><span class="ld-n"><b style="color:${col(r.id)}">${esc(nm(r.id))}</b>${r.b.length ? `<small class="ld-bd">${r.b.join(" ")}</small>` : ""}</span><span class="ld-v"><b>${r.n}</b><small>logged</small></span></li>`; }).join("");
  const board = `<div class="fr-card"><h4 class="ld-sec">Standings</h4>${rows.length ? podium + (rest ? `<ol class="ld-stand">${rest}</ol>` : "") + `<small class="hint">Ranked by what you log on the Wall. Every 🏅 emoji under a name is a category they lead.</small>` : `<p class="hint">Nothing logged on the Wall ${R.per === "all" ? "yet" : `in ${R.lbl}`}. Tap ＋ Log after you watch something to get on the board.</p>`}</div>
    ${done.length ? `<div class="ld-cats">${done.join("")}</div>` : ""}
    ${open.length ? `<div class="fr-card"><h4 class="ld-sec">Still up for grabs</h4><div class="ld-free">${open.map(c => `<span title="${esc(c.d)}">${c.e} ${esc(c.t)}</span>`).join("")}</div></div>` : ""}`;
  // Recaps: yours and the club's, same period, same Wall-only rule.
  const recap = (who) => {
    const Ls = who ? L[who] || [] : ids.flatMap(id => L[id].map(w => ({ ...w, id })));
    if (!Ls.length) return `<p class="hint">Nothing logged on the Wall ${R.per === "all" ? "yet" : `in ${R.lbl}`}.</p>`;
    const kc = {}; for (const w of Ls) kc[kindOf(w.m)] = (kc[kindOf(w.m)] || 0) + 1; const kLine = KIND_ORDER.filter(k => kc[k]).map(k => `${kc[k]} ${(kc[k] === 1 ? TK[k].l : TK[k].pl).toLowerCase()}`).join(" · "); const films = kc.movie || 0, series = kc.tv || 0, titles = new Set(Ls.map(w => key(w.m))).size;
    const byT = {}; for (const w of Ls) { const k = key(w.m), o = byT[k] ||= { m: w.m, ppl: new Set(), sc: [] }; if (w.id) o.ppl.add(w.id); if (w.s) o.sc.push(w.s); }
    const T = Object.values(byT), most = who ? null : T.filter(o => o.ppl.size > 1).sort((x, y) => y.ppl.size - x.ppl.size)[0];
    const best = T.filter(o => o.sc.length).map(o => ({ ...o, av: avg(o.sc) })).sort((x, y) => y.av - x.av || y.sc.length - x.sc.length)[0];
    const gc = {}; for (const w of Ls) { const g = genreOf(w.m); if (g && g !== "Other") gc[g] = (gc[g] || 0) + 1; } const genre = Object.entries(gc).sort((x, y) => y[1] - x[1])[0]?.[0];
    if (Ls.some(w => !genreCache[key(w.m)])) setTimeout(() => fillGenres(Ls.map(w => ({ m: w.m }))), 0);
    const topRev = who ? null : ids.map(id => [id, revs(id)]).filter(x => x[1]).sort((x, y) => y[1] - x[1])[0];
    const tips = tipsP.filter(g => !who || g.a === who).length, land = who ? landed[who] || 0 : Object.values(landed).reduce((x, y) => x + y, 0);
    const tiles = [["Logged", String(Ls.length), Object.keys(kc).length > 1 ? kLine : titles !== Ls.length ? `${titles} titles` : ""],
      most && ["Watched by most", most.m.n, `${most.ppl.size} of you`], best && [who ? "Favourite" : "Best rated", best.m.n, starStr(best.av)], genre && ["Top genre", genre, ""],
      topRev && ["Top reviewer", nm(topRev[0]), `${topRev[1]} review${topRev[1] === 1 ? "" : "s"}`], who && revs(who) && ["Reviews", String(revs(who)), ""],
      who && streak(who) > 1 && ["Longest streak", `${streak(who)} weeks`, "in a row"], tips && ["Tips", String(tips), land ? `${land} got watched` : ""]].filter(Boolean);
    const data = { yr: R.short === "ALL" ? "2026" : R.yr, big: R.short, tag: R.short === "ALL" ? "SINCE NOV" : "WRAPPED", name: who ? me.name : s.name || "Movie club", posters: [...new Set(Ls.map(w => w.m.p).filter(Boolean))].slice(0, 10), lines: tiles.slice(0, 4).map(([l, v, i]) => [l, i ? `${v} · ${i}` : v]) };
    if (who) myWrapData = data; else wrapData = data;
    return `<div class="wrapup"><div class="wrap-grid">${tiles.map(([l, v, i]) => `<div><small>${esc(l)}</small><b>${esc(v)}</b>${i ? `<i>${esc(i)}</i>` : ""}</div>`).join("")}</div><button class="primary" data-wrapshare="${who ? "me" : "club"}">Share as an Instagram post</button></div>`;
  };
  const wrap = `<div class="ld-recaps"><div class="fr-card"><h4 class="ld-sec">Your recap</h4>${recap(me.id)}</div><div class="fr-card"><h4 class="ld-sec">${esc(s.name || "Club")} recap</h4>${recap(null)}</div></div>`;
  return `<div class="fr-card ld-top">${pulpPick([["board", `${esc(s.name || "Movie club")} · ${esc(R.lbl)}`, "Leaderboard"], ["wrap", esc(R.lbl), "Recap"]], ldPane, "data-ldp")}
    ${comicSeg("data-ldper", R.opts, R.per)}<small class="hint">Only what's logged on the Wall counts, from November 2026 on. Imports and "seen before" don't.</small></div>
    ${ldPane === "wrap" ? wrap : board}`;
}
function bindLeaders() {
  requestAnimationFrame(fitPicks);
  lead.querySelectorAll("[data-wrapshare]").forEach(b => b.onclick = () => shareWrap(b.dataset.wrapshare));
  lead.querySelectorAll("[data-ldp]").forEach(b => b.onclick = () => { ldPane = b.dataset.ldp; LS.set("marqueeLdPane", ldPane); lead.innerHTML = leadersHtml(lastState); bindLeaders(); });
  lead.querySelectorAll("[data-ldper]").forEach(b => b.onclick = () => { ldPer = b.dataset.ldper; LS.set("marqueeLdPer", ldPer); lead.innerHTML = leadersHtml(lastState); bindLeaders(); });
}
// History: everything the club has watched (newest first) with stars and reviews, plus past cinema outings.
let leadStale = true;
function drawLeaders(s) { leadStale = false; if (lastState) s = lastState; /* v340: always the whole club; the shelf view is made here */ if (lead) { lead.innerHTML = shelfBar(s) + leadersHtml(shelfState(s)); lead.querySelectorAll("[data-shelf]").forEach(b => b.onclick = () => { setShelf(b.dataset.shelf); render(); drawLeaders(lastState || s); }); bindLeaders(); } }
document.addEventListener("marquee:view", e => { if (e.detail === "leaders" && leadStale && lastState) drawLeaders(lastState); });

// The club page is split into tabs so nothing needs a long scroll on a phone.
let clubTab = "mine"; // opening the app always lands on My wall
const navTab = () => document.querySelectorAll("#nav [data-ct]").forEach(b => b.toggleAttribute("aria-current", document.body.dataset.view === "club" && b.dataset.ct === clubTab));
document.addEventListener("marquee:view", () => setTimeout(navTab, 0));
addEventListener("marquee-auth", () => { if (view && !view.hidden && me && active() && lastState && !showStart) renderClub(); }); // not on the start screen (no club yet): that crashed and wiped what you typed
document.addEventListener("marquee:clubtab", e => { setClubTab(e.detail); render(); });
function setClubTab(t) { if (t === "lists") t = "mine"; /* v326: no Library tab */ clubTab = t; setTimeout(navTab, 0); try { sessionStorage.setItem("marqueeClubTab", t); } catch {} view.dataset.tab = t; view.querySelectorAll("[data-ct]").forEach(b => b.setAttribute("aria-selected", b.dataset.ct === t)); $("cbGear")?.classList.toggle("on", t === "set"); window.scrollTo({ top: 0 }); requestAnimationFrame(fitPicks); }
// First visit: four tips that point at the three columns (or the phone tabs) and the Log button. Shown once per device.
const TOUR = [
  { tab: "mine", a: '[data-mwv="list"]', t: "Everything you and your friends watched, with everyone's scores, reviews and tips. Search, sort and filter it all here." },
  { tab: "mine", a: '[data-mwv="wl"]', t: "Everything you want to watch, play or read next. Checklists live here too." },
  { tab: "weekly", a: '[data-rtv="pop"]', t: "See the most popular movies at the moment." },
  { tab: "weekly", a: '[data-rtv="soon"]', t: "See which films are coming to the cinema, by release date." },
  { a: "#cbFind, #cbFab", t: "Add a movie or series to Up next here, or log one you just watched." },
  { a: '#cbSet, .nav-pc[data-view="settings"]', t: "Already have a watchlist on IMDb or Letterboxd? Upload it here in Settings, under Watching." },
];
function maybeTour() {
  if (LS.get("marqueeTour3", false) || document.body.dataset.view !== "club" || !me || document.querySelector(".tour-tip")) return;
  if (welcomeDue || document.querySelector(".sheet-bg")) { setTimeout(maybeTour, 2000); return; }
  let i = 0; const wide = () => matchMedia("(min-width: 1100px)").matches;
  const veil = el(`<div class="tour-veil"></div>`), tip = el(`<div class="tour-tip" role="dialog" aria-live="polite"><p></p><div class="tour-row"><small></small><button class="link" data-tskip>Skip</button><button class="primary" data-tnext>Next</button></div><i class="tour-arr"></i></div>`);
  document.body.append(veil, tip);
  const end = () => { LS.set("marqueeTour3", true); if (!wide()) setClubTab("mine"); veil.remove(); tip.remove(); document.querySelectorAll(".tour-on").forEach(x => x.classList.remove("tour-on")); window.removeEventListener("resize", show); };
  const show = () => {
    document.querySelectorAll(".tour-on").forEach(x => x.classList.remove("tour-on"));
    if (!veil.isConnected || document.querySelector(".sheet-bg")) { veil.remove(); tip.remove(); window.removeEventListener("resize", show); setTimeout(maybeTour, 2000); return; } // something else opened: pause, pick up later
    const st = TOUR[i]; if (st.tab && !wide() && clubTab !== st.tab) setClubTab(st.tab); // phone: switch to that tab first
    const pick = q => [...document.querySelectorAll(q)].find(x => x.getClientRects().length), a = pick("#clubView " + st.a) || pick(st.a);
    if (!a) { if (++i < TOUR.length) return show(); return end(); }
    a.classList.add("tour-on"); a.scrollIntoView({ block: "nearest" });
    tip.querySelector("p").textContent = st.t; tip.querySelector("small").textContent = `${i + 1} of ${TOUR.length}`; tip.querySelector("[data-tnext]").textContent = i === TOUR.length - 1 ? "Got it" : "Next";
    const r = a.getBoundingClientRect(), tw = Math.min(300, innerWidth - 24), below = r.bottom + 170 < innerHeight;
    tip.style.width = tw + "px"; const left = Math.max(12, Math.min(innerWidth - tw - 12, r.left + r.width / 2 - tw / 2));
    tip.style.left = left + "px"; tip.style.top = (below ? r.bottom + 12 : r.top - 12 - tip.offsetHeight) + "px";
    tip.classList.toggle("up", !below); tip.querySelector(".tour-arr").style.left = Math.max(14, Math.min(tw - 28, r.left + r.width / 2 - left - 7)) + "px";
  };
  tip.querySelector("[data-tskip]").onclick = end;
  const next = () => { if (++i >= TOUR.length) end(); else show(); };
  tip.querySelector("[data-tnext]").onclick = next; veil.onclick = next;
  window.addEventListener("resize", show); show();
}
function renderClub() {
  const c = active(), s0 = derive(c.id); lastState = s0; let s = s0; // v340: s becomes the shelf view part-way through the page (shelfState)
  if (s.name !== c.name || s.day !== c.day) { const l = clubs(); const x = l.find(y => y.id === c.id); x.name = s.name || x.name; x.day = s.day; LS.set("marqueeClubs", l); }
  const cur = s.cur, movie = s.picks[cur], rd = s.round(cur), cands = tallyW(s, rd);
  const myVote = rd.votes.get(me.id) || "";
  const totalVotes = cands.reduce((a, x) => a + x.votes, 0);
  const members = [...s.members.entries()];
  const night = movie ? nightAfter(movie.at, s.day) : null;
  const seenMine = movie ? rd.seen.get(me.id) : null;
  const scores = movie ? [...rd.seen.values()].map(x => x.s).filter(Boolean) : [];
  const avg = scores.length ? scores.reduce((a, b) => a + b, 0) / scores.length : 0;
  const locked = movie && !seenMine && !peek[cur];
  const past = Object.keys(s.picks).map(Number).filter(r => r < cur).sort((a, b) => b - a);
  const vs = cands.length >= 2, vsKey = vs ? `${c.id}:${cur}:${key(cands[0].m)}:${key(cands[1].m)}` : "";
  const vsStill = !vs || vsSeen.has(vsKey) || !!myVote;
  if (vs) vsSeen.add(vsKey);
  const cineDot = outings(s).some(o => !o.ins.has(me.id) && o.at > (s.members.get(me.id)?.last || 0) - 864e5 * 7);
  view.dataset.tab = clubTab; setTimeout(navTab, 0);

  view.innerHTML = `
    <div class="fr-card">
      <div class="fr-row club-top"><div class="club-id"><h2 class="club-logo" aria-label="${esc(s.name || c.name)}"><span class="cl-badge" aria-hidden="true"><svg viewBox="0 0 48 48" width="38" height="38"><path d="M9 22a5 5 0 0 1 5-5h20a5 5 0 0 1 5 5v3H9z" fill="#ffd400" stroke="#111" stroke-width="2.5" stroke-linejoin="round"/><path d="M5 25a4 4 0 0 1 8 0v4h22v-4a4 4 0 0 1 8 0v11H5z" fill="#ffd400" stroke="#111" stroke-width="2.5" stroke-linejoin="round"/><path d="M9 36v4M39 36v4" stroke="#111" stroke-width="3" stroke-linecap="round"/><path d="M24 17v12" stroke="#111" stroke-width="2"/></svg></span><span class="cl-t">${esc(s.name || c.name)}</span></h2><div class="faces" title="${esc(members.map(([, m]) => m.name).join(", "))}">${members.map(([id, m]) => `<button class="face-b" data-person="${esc(id)}" aria-label="${esc(m.name)}'s ratings">${avatar(m.name, movie && rd.seen.has(id), id === me.id ? "var(--me-c)" : frCol(s, id))}</button>`).join("")}${members.length > 3 ? `<span class="face-more" aria-hidden="true">+${members.length - 3}</span>` : ""}</div></div>
        <div class="club-acts"><button class="cb-act has-badge" id="cbAct" aria-label="What's new" title="What's new">🔔${(n => n ? `<b class="nbadge">${n > 9 ? "9+" : n}</b>` : "")(actNew(s))}</button><button class="cb-find" id="cbFind" aria-label="Log or find a title" title="Log or find any title (press /)">＋<span> Add</span></button><button class="cb-set" id="cbSet" aria-label="Settings" title="Settings">⚙︎</button><button id="cbInvite" title="Invite friends">👥<span> Invite</span></button><button class="cb-menu has-badge" id="cbMenu" aria-label="Menu">☰${(n => n ? `<b class="nbadge">${n > 9 ? "9+" : n}</b>` : "")(actNew(s))}</button></div></div>
      <p class="hint" id="clubOffline"${online ? " hidden" : ""}>Can't reach the club right now. What you do is saved here and sent when you're back online.</p>
    </div>
    ${shelfBar(s)}
    <div class="club-tabs" role="tablist">${[["mine", "Club", sugForMe(s).some(g => sugNew(s, g))], ["weekly", "Explore", false]]
      .map(([k, l, dot]) => `<button role="tab" data-ct="${k}" aria-selected="${clubTab === k}"${dot ? ' class="dot"' : ""}>${l}</button>`).join("")}</div>
    ${(() => { s = shelfState(s); return ""; })()}<div class="ccol c0"><h2 class="col-title">Club${(n => n ? ` <small>· ${n} ${TK[shelfKinds()[0]].v.toLowerCase()} in 30 days</small>` : "")([...s.members.keys()].reduce((a, id) => a + myWatched(s, id).filter(w => w.d >= isoAdd(iso(new Date()), -30)).length, 0))}</h2>    ${(() => { const nNew = sugForMe(s).filter(g => !accAt(s, g, me.id)).length, nW = myWatched(s, me.id).filter(w => +w.d.slice(0, 4) === new Date().getFullYear()).length;
      // v275: Club = Wall + Checklists, Library = Watchlist + Archive (they share one Mine / Everyone toggle).
      // v285: Club = Wall + Ratings, Library = Watchlist + Seen + Checklists.
      // v315: Club = Wall + Checklists; Ratings merged into Seen (Library).
      // v321: Club = Wall + Watchlist, Library = History + Checklists.
      // v326: History merged into the Wall, Checklists folded into the Watchlist, Library column dropped (Club + Explore).
      if (mwPane === "ch" || rtPane === "ch") { mwPane = "wl"; wlChkOpen = true; } if (rtPane === "ch") rtPane = "pop"; if (mwPane !== "list" && mwPane !== "wl" && mwPane !== "hist") mwPane = "list"; if (mwPane !== "wl") mwPane = mwWhen === "old" ? "hist" : "list"; // v350: History is its own tile
      return `<div class="fr-card" data-tab="mine">${loginNudge() || installNudge()}${pulpPick([["list", nNew ? `👍 ${nNew}` : String(nW), "Wall", nNew], ["hist", String(beforeLogs(s, me.id).length), "History"], ["wl", String(myWlCount(s)), "Up next"]] /* v336: slim tiles, count only; v350: History tile in the middle */, mwPane, "data-mwv", true)}
      <input type="file" id="wlFile" accept=".csv,.zip,text/csv,application/zip" hidden>
      ${mwPane === "wl" ? wlPane(s, cands) : `${chalBar(s)}${myWatchedCard(s)}`}</div>`; })()}
    </div><div class="ccol c2"><h2 class="col-title">Explore${(n => n ? ` <small>· ${n} new to you</small>` : "")((popList || []).filter(m => !sawIt(s, m)).length)}</h2>
    <div class="fr-card" data-tab="weekly">${(() => { if (rtPane !== "soon") rtPane = "pop"; return ""; })()}${shelf === "read" ? pulpPick([["pop", "This week", "Popular"]], "pop", "data-rtv").replace('class="wl-pick"', 'class="wl-pick one"') : pulpPick([["pop", "This week", "Popular"], ["soon", shelf === "games" ? "Soon" : "Belgium", "Coming soon"]], rtPane, "data-rtv")}
      ${rtPane === "soon" ? soonHtml(s) : popHtml(s)}</div>
    </div>



    </div>`;

  { const sc = $("setClub"); if (sc) sc.innerHTML = `    <div class="set-club">
      <details class="more" open><summary>Club settings: ${esc(s.name || c.name)}</summary>
        <div style="display:flex;flex-direction:column;gap:10px;margin-top:10px">
          <label>Your name <input type="text" id="cbMe" maxlength="40" value="${esc(me.name)}"></label>
          <label>Club name <input type="text" id="cbRename" maxlength="40" value="${esc(s.name || c.name)}"></label>
          <button id="cbSaveSet">Save</button>
          ${canCreate() ? `<button id="cbNew">Start another club</button>` : ""}
          <small class="hint">Your other clubs are under Advanced below.</small>
        </div>
      </details>
    </div>`; }
  { const sd = $("setData"); if (sd) sd.innerHTML = `<b>Club data: ${esc(s.name || c.name)}</b><div style="display:flex;flex-direction:column;gap:10px;margin-top:8px">
            ${hasDemo(c.id) ? `<button id="cbDemoOff">Remove test friends</button>` : ""}
            ${LS.get("marqueeLastReset_" + c.id, "") ? `<button id="cbUndoReset">Undo the reset</button>` : `<button id="cbReset">Reset to just after my list imports</button>`}
            <button class="link" id="cbLeave">Leave this club</button></div>`; }
  if (cineEl) cineEl.innerHTML = `<div class="fr-card cine-card"><div id="cbCal">${cineDayHtml(s)}</div></div>`;
  { const cb = $("cineBadge"); if (cb) cb.hidden = true; } // outings are switched off, so nothing to flag
  // v264: Leaders (and the club wrap-up it uses) only render while that page is open; it fills in when you go there.
  if (document.body.dataset.view === "leaders") drawLeaders(s); else leadStale = true;
  renderLists(s);
  bind(c, s, cands, movie);
  bindCineDay(s);
  bindWl(s, cands);
  requestAnimationFrame(fitPicks);
  setTimeout(() => scheduleDigest(s, c), 0);
  setTimeout(() => restoreImportScores(s, c), 1500);
  $("sbQ")?.addEventListener("input", e => { sbQ = e.target.value.toLowerCase(); keepInputs(renderClub); });
  document.querySelectorAll("[data-mww]").forEach(b => b.onclick = () => { mwWho = b.dataset.mww; LS.set("marqueeMwWho", mwWho === "*" ? "*" : ""); mwAll = false; renderClub(); });
  document.getElementById("mwDiary")?.addEventListener("click", () => { mwDiary = !mwDiary; LS.set("marqueeMwDiary", mwDiary); renderClub(); });
  document.querySelectorAll("[data-mwy]").forEach(b => b.onclick = () => { mwYear = +b.dataset.mwy; mwAll = false; renderClub(); });
  document.querySelectorAll("[data-inst]").forEach(b => b.onclick = async () => { if (b.dataset.inst === "go") await window.MarqueeInstall?.go(); LS.set("marqueeInstallOff", true); renderClub(); });
  document.querySelectorAll("[data-nudge]").forEach(b => b.onclick = () => { if (b.dataset.nudge === "later") { LS.set("marqueeNudgeOff", Date.now() + 7 * 864e5); renderClub(); return; } M.setView("settings"); setTimeout(() => { const f = document.getElementById("acctEmail") || document.getElementById("acct"); f?.scrollIntoView({ block: "center" }); f?.focus(); }, 150); });
  document.querySelectorAll("[data-mwwsel]").forEach(x => x.onchange = () => { mwWho = x.value; LS.set("marqueeMwWho", mwWho === "*" ? "*" : ""); mwAll = false; renderClub(); });
  document.querySelectorAll("[data-mwtsel]").forEach(x => x.onchange = () => { mwType = x.value; renderClub(); });
  document.querySelectorAll("[data-mwe]").forEach(b => b.onclick = () => { mwWho = b.dataset.mwe; renderClub(); });
  // v288: tapping Tips again goes back to the filter you had before.
  // v289: Tips is an on/off switch on top of All / Films / Series.
  document.querySelectorAll("[data-mww]").forEach(b => b.onclick = () => { mwWhen = b.dataset.mww; LS.set("marqueeWallWhen", mwWhen); renderClub(); });
  miniHdr(); document.body.dataset.shelf = shelf; // v346: Cinema only on Films & series (CSS)
  document.querySelectorAll("#clubView [data-shelf]").forEach(b => b.onclick = () => { setShelf(b.dataset.shelf); renderClub(); });
  document.querySelectorAll("[data-qtog]").forEach(x => x.onclick = () => { const id = x.dataset.qtog, on = !qOpenS.has(id); on ? qOpenS.add(id) : qOpenS.delete(id); renderClub(); if (on) setTimeout(() => document.getElementById(id)?.focus(), 30); });
  document.querySelectorAll("[data-arscsel]").forEach(x => x.onchange = () => { arScope = x.value; LS.set("marqueeWallScope", arScope); arWho = new Set(); renderClub(); });
  document.querySelectorAll("[data-mww2]").forEach(x => x.onclick = () => { mwWhen = x.dataset.mww2; LS.set("marqueeWallWhen", mwWhen); renderClub(); });
  document.querySelectorAll("[data-wlssel]").forEach(x => x.onchange = () => { wlScope = x.value; LS.set("marqueeWlScope3", wlScope); renderClub(); });
  document.querySelectorAll("[data-fyline]").forEach(b => b.onclick = () => { mwTips = true; mwWhen = "now"; mwPane = "list"; LS.set("marqueeWallWhen", mwWhen); arSort = "new"; LS.set("marqueeArSort2", arSort); if (arScope !== "all") { arScope = "all"; LS.set("marqueeWallScope", arScope); } mwPane = "list"; renderClub(); document.getElementById("mwCard")?.scrollIntoView({ block: "start" }); });
  document.querySelectorAll("[data-wlchk]").forEach(b => b.onclick = () => { wlChkOnly = b.dataset.wlchk === "1"; if (wlChkOnly) wlFiltOpen = false; renderClub(); });
  { const d = document.getElementById("wlChk"); if (d) d.ontoggle = () => { if (!wlChkOnly) { wlChkOpen = d.open; LS.set("marqueeWlChk", wlChkOpen); } }; }
  document.querySelectorAll("[data-mwt]").forEach(b => b.onclick = () => { const k = b.dataset.mwt; if (k === "tips") mwTips = !mwTips; else mwType = k; renderClub(); });
  document.querySelectorAll("[data-rx]").forEach(b => b.onclick = e => { e.stopPropagation(); const sk = b.dataset.rx, m = titleBySk(lastState, sk) || findTitle(lastState, b.closest("[data-open]")?.dataset.open); if (m) react(lastState, sk, m, b.dataset.e); });
  // v300: 👀 Seen goes straight to rating it as seen (no Just watched / Seen before question; ＋ Log is for what you just watched).
  document.querySelectorAll("[data-sawold]").forEach(b => b.onclick = e => { e.stopPropagation(); openReview(lastState, b.dataset.sawold, null, { old: true }); });
  document.querySelectorAll("[data-rxtip]").forEach(b => b.onclick = e => { e.stopPropagation(); openTitleByKey(lastState, b.dataset.rxtip); setTimeout(() => document.querySelector("#tsSugOpen")?.click(), 300); });
  document.querySelectorAll("[data-rxtalk]").forEach(b => b.onclick = e => { e.stopPropagation(); openTitleByKey(lastState, b.dataset.rxtalk); setTimeout(() => { const t = document.querySelector("#tsSay"); t?.scrollIntoView({ block: "center" }); t?.focus(); }, 300); });
  document.querySelectorAll("[data-mwrate]").forEach(b => b.onclick = e => { e.stopPropagation(); const sk = b.dataset.mwrate, m = titleBySk(lastState, sk); if (m) quickRate(sk, m); });
  document.querySelectorAll("[data-mwysel]").forEach(x => x.onchange = () => { mwYear = +x.value; mwAll = false; renderClub(); });
  if (!LS.get("marqueeTour3", false)) setTimeout(maybeTour, 900);
}

function bind(c, s, cands, movie) {
  const cur = s.cur;
  view.querySelectorAll("[data-ct]").forEach(b => b.onclick = () => setClubTab(b.dataset.ct));
  $("cbSet")?.addEventListener("click", () => M.setView("settings"));
  $("cbFind")?.addEventListener("click", openFind);
  // Phone: a big round Log button right above the bottom bar, where your thumb is.
  if (!document.getElementById("cbFab")) { const f = el(`<button class="cb-fab" id="cbFab" aria-label="Log or find a title">＋<span>Add</span></button>`); f.onclick = () => openFind(); document.body.appendChild(f); }
  $("cbAct")?.addEventListener("click", openActivity);
  // v320: on the phone, What's new, Invite and Settings live in one ☰ menu.
  $("cbMenu")?.addEventListener("click", () => { const n = actNew(s), bg = el(`<div class="sheet-bg"><div class="sheet cb-menu-sheet" role="dialog" aria-label="Menu">
      <button data-mn="act">🔔 What's new${n ? ` <b class="nbadge">${n > 9 ? "9+" : n}</b>` : ""}</button><button data-mn="inv">👥 Invite friends</button><button data-mn="set">⚙︎ Settings</button><button class="link" data-x>Close</button></div></div>`);
    document.body.appendChild(bg); bg.addEventListener("click", e => { const b = e.target.closest("[data-mn]"); if (e.target === bg || e.target.closest("[data-x]") || b) bg.remove(); if (b) $({ act: "cbAct", inv: "cbInvite", set: "cbSet" }[b.dataset.mn])?.click(); }); });
  $("cbInvite").onclick = () => shareInvite({ ...c, name: s.name || c.name, day: s.day });
  $("cbFirst")?.addEventListener("click", () => openSearch("Choose the first film or series", m => act("pick", { r: 0, m }, { title: `First movie: ${m.n}`, body: `Watch it before ${nightLabel(nightAfter(now(), s.day))}.` })));
  calNominate = (initial = "") => openSearch(movie ? "Nominate what to watch next" : "Nominate the first movie", m => {
    const rd = s.round(cur);
    if (tally(rd).some(x => key(x.m) === key(m))) { M.toast(`${m.n} is already nominated.`); return; }
    act("nom", { m }, { title: `${me.name} nominated ${m.n}`, body: "Open the club to vote." });
    if (!s.round(cur).votes.get(me.id)) setTimeout(() => act("vote", { v: key(m) }), 50);
  }, initial);
  $("cbNom")?.addEventListener("click", () => calNominate());
  $("cbAskVote")?.addEventListener("click", () => {
    const list = cands.map(x => `• ${x.m.n} (${x.votes})`).join("\n");
    shareText(`Vote on the club watchlist for ${movie ? "our next" : "our first"} pick:\n${list}\nVote here:`, APP_URL + "?view=club");
  });
  $("cbLock")?.addEventListener("click", () => {
    const w = cands[0];
    if (!confirm(`Lock in ${w.m.n} as ${movie ? "the next" : "the first"} pick to watch at home?`)) return;
    act("pick", { r: cur + 1, m: w.m }, { title: `Next movie: ${w.m.n}`, body: `${w.votes} vote${w.votes === 1 ? "" : "s"}. Watch it before ${nightLabel(nightAfter(now(), s.day))}.` });
  });
  view.querySelectorAll("[data-vote]").forEach(b => b.onclick = () => act("vote", { v: s.round(cur).votes.get(me.id) === b.dataset.vote ? "" : b.dataset.vote }));
  view.querySelectorAll("[data-drop]").forEach(b => b.onclick = () => { const x = cands.find(y => key(y.m) === b.dataset.drop); if (x) act("drop", { m: x.m }); });
  $("cbPost")?.addEventListener("click", () => M.open(movie.t, movie.i, movie.n));
  $("cbShare")?.addEventListener("click", () => shareText(`Now watching in ${s.name || "our movie club"}: ${movie.n}${movie.y ? ` (${movie.y})` : ""}. Watch it before ${nightLabel(nightAfter(movie.at, s.day))}, then tell us what you thought:`, APP_URL + "?view=club"));
  $("cbPeek")?.addEventListener("click", () => { peek[cur] = true; render(); });
  $("cbUnsee")?.addEventListener("click", () => openSeen(s, movie));
  $("cbSeen")?.addEventListener("click", () => openSeen(s, movie));
  const sendSay = r => {
    const i = $("say_" + r), x = i.value.trim(); if (!x) return;
    i.value = "";
    const m = s.picks[r];
    act("say", { r, x }, { title: `${me.name} on ${m?.n || "the movie"}`, body: x.slice(0, 200) });
  };
  document.querySelectorAll("#clubView [data-say], #histView [data-say]").forEach(b => b.onclick = () => sendSay(+b.dataset.say));
  document.querySelectorAll("#clubView .say input, #histView .say input").forEach(i => i.addEventListener("keydown", e => { if (e.key === "Enter" && !e.isComposing) sendSay(+i.id.slice(4)); }));
  hist.querySelectorAll("[data-open]").forEach(b => b.onclick = e => { if (e.target.closest("a, [data-saw]")) return; openTitleByKey(s, b.dataset.open); });
  hist.querySelectorAll("details[data-past]").forEach(d => d.addEventListener("toggle", () => { const r = +d.dataset.past; d.open ? openPast.add(r) : openPast.delete(r); }));
  $("cbDemo")?.addEventListener("click", addDemo);
  $("revRead")?.addEventListener("click", () => { LS.set(revReadKey(c.id), now()); render(); });
  view.querySelectorAll("[data-demo]").forEach(b => b.onclick = () => { b.disabled = true; addDemo(); });
  $("cbDemoOff")?.addEventListener("click", removeDemo);
  $("cbReset")?.addEventListener("click", () => { if (confirm("Go back to right after your IMDb/Letterboxd imports? Test friends and everything you did after the imports (ratings, logs, suggestions, single adds) is removed. You can undo it.")) resetToImports(); });
  $("cbUndoReset")?.addEventListener("click", undoReset);
  $("cbSaveSet").onclick = () => {
    const n = $("cbMe").value.trim(), cn = $("cbRename").value.trim(), day = s.day;
    if (n && n !== me.name) ensureMe(n.slice(0, 40));
    if ((cn && cn !== s.name) || day !== s.day) act("meta", { name: cn || s.name, day });
    else render();
    M.toast("Saved.");
  };
  if ($("cbNew")) $("cbNew").onclick = () => { showStart = true; M.setView("club"); render(); };
  $("cbLeave").onclick = () => {
    if (!confirm(`Remove ${s.name || c.name} from this device? You can rejoin with the invite link.`)) return;
    leaveClub(c.id);
  };
}

// Marking something as seen asks for a quick score and review; whoever suggested it to you gets told.
function titleBySk(s, sk) {
  // Built once per state (it was rebuilt for every title, which made big walls slow).
  const ix = s._tbs ||= (() => { const byKey = new Map(), byName = new Map();
    for (const m of [...[...s.wl.values()].map(w => w.m), ...s.sugs.map(g => g.m), ...[...s.outs.values()].map(o => o.m), ...Object.values(s.picks), ...Object.values(s.mon).flatMap(mo => [mo.pick, ...mo.noms.map(n => n.m)])]) if (m) { if (!byKey.has(key(m))) byKey.set(key(m), m); const b = seenKey(m.n); if (!byName.has(b)) byName.set(b, m); }
    return { byKey, byName }; })();
  const h = String(sk).indexOf("#"); if (h > 0) { const k = sk.slice(h + 1); return [...(s.saw[sk]?.values() || [])].find(x => x.m)?.m || ix.byKey.get(k) || null; }
  return ix.byName.get(sk) || [...(s.saw[sk]?.values() || [])].find(x => x.m)?.m || null;
}
// My watched list: the date I watched it (picked in the review sheet), else the day I tapped Watched. Bulk imports without a date don't count.
// Only what you log in Marquee counts per year. Imported titles count only if you switch on "Letterboxd diary dates" (and the diary has a date).
let mwDiary = LS.get("marqueeMwDiary", false);
const watchedOn = x => x.old || x.imp || x.wd ? "" : x.d || iso(new Date(x.at0 || x.at || 0)); // v338: imports (also Letterboxd diary-dated ones) only live under History, never on Just watched
// How much two members agree: films both rated, 100% = same stars every time (needs 3+ films in common).
function agreeOf(s, a, b) {
  const ds = []; for (const [sk, mp] of Object.entries(s.saw)) { const x = mp.get(a), y = mp.get(b); if (x?.v && y?.v && x.s && y.s) ds.push({ sk, d: Math.abs(x.s - y.s), a: x.s, b: y.s }); }
  if (ds.length < 3) return null;
  const pct = Math.round(100 * (1 - ds.reduce((t, x) => t + x.d, 0) / ds.length / 4.5)), split = [...ds].sort((p, q) => q.d - p.d)[0];
  return { pct, n: ds.length, split: split.d >= 1.5 ? split : null };
}
// Weekly digest: every device queues (and refreshes) one shared notification for Sunday 19:00 with the club's week in film.
function scheduleDigest(s, c) {
  if (!window.MarqueePush || !c || hasDemo(c.id)) return;
  const k = "marqueeDigestAt_" + c.id; if (now() - LS.get(k, 0) < 3 * 3600e3) return;
  const t = new Date(), monD = new Date(t); monD.setDate(t.getDate() - ((t.getDay() + 6) % 7)); const mon = iso(monD);
  const sun = new Date(monD); sun.setDate(monD.getDate() + 6); sun.setHours(19, 0, 0, 0); if (t > sun) return;
  const ids = [...s.members.keys()].filter(id => !id.startsWith("demo_"));
  const wk = ids.flatMap(id => myWatched(s, id).filter(w => w.d >= mon).map(w => ({ ...w, id })));
  LS.set(k, now()); if (!wk.length || ids.length < 2) return;
  const nmOf = id => s.members.get(id)?.name || "Someone", per = {}; for (const w of wk) per[w.id] = (per[w.id] || 0) + 1;
  const top = [...wk].filter(w => w.s >= 4).sort((a, b) => b.s - a.s)[0], busy = Object.entries(per).sort((a, b) => b[1] - a[1])[0];
  const sugN = s.sugs.filter(g => g.d >= mon).length;
  const body = [`The club watched ${wk.length} title${wk.length === 1 ? "" : "s"} this week.`, top && `${nmOf(top.id)} loved ${top.m.n} (${starStr(top.s, true)}).`, busy && Object.keys(per).length > 1 && `${nmOf(busy[0])} watched the most (${busy[1]}).`, sugN && `${sugN} new recommendation${sugN === 1 ? "" : "s"}.`].filter(Boolean).join(" ").slice(0, 290);
  window.MarqueePush.send({ id: ("dig_" + c.id + "_" + mon).replace(/[^\w]/g, "").slice(0, 60), to: ids, at: sun.getTime(), title: `${s.name || "Movie club"}: your week in film`, body });
}
// Change your score on a title you logged, keeping everything else about the log.
function rescore(sk, m, v) {
  const x = lastState?.saw[sk]?.get(me.id); if (!x?.v) return false;
  act("saw", { sk, v: 1, ...(x.old ? { old: 1 } : x.d ? { d: x.d } : {}), s: v, ...(x.x ? { x: x.x } : {}), ...(x.ss ? { ss: x.ss } : {}), ...(x.sr ? { sr: x.sr } : {}), ...(x.imp ? { imp: 1 } : {}), m: x.m || { t: m.t, i: m.i, n: m.n, y: m.y, p: m.p } });
  return true;
}
// Quick edit from the wall: just the stars, no full sheet.
function quickRate(sk, m) {
  let v = lastState?.saw[sk]?.get(me.id)?.s || 0;
  const bg = el(`<div class="sheet-bg"><div class="sheet qr" role="dialog" aria-label="Your score"><h3>${esc(m.n)}</h3>${scoreBar()}<button class="primary" data-qrdone>Done</button></div></div>`);
  document.body.appendChild(bg); paintStars(bg, v);
  wireScore(bg, () => v, x => { v = x; rescore(sk, m, x); });
  bg.addEventListener("click", e => { if (e.target === bg || e.target.closest("[data-qrdone]")) bg.remove(); });
}
function react(s, sk, m, emo) {
  const mine = s.rx[sk]?.get(me.id), e = mine === emo ? "" : emo;
  let to = [...(s.saw[sk]?.entries() || [])].filter(([id, x]) => x.v && id !== me.id).map(([id]) => id);
  if (!to.length) to = [...new Set(s.sugs.filter(g => g.a !== me.id && key(g.m) === key(m)).map(g => g.a))]; // a tip nobody logged yet: tell whoever recommended it
  act("rx", { sk, e }, e && to.length ? { to, title: `${me.name} ${e} ${m.n}`, body: s.saw[sk]?.get(to[0])?.v ? `Reacted to your log of ${m.n}.` : `Reacted to your tip: ${m.n}.` } : null);
}
// v331/v332: "seen / played / read before" logs get a card under the Wall's Seen before toggle, on the day they were logged. Stats never count these.
function beforeLogs(s, who) { const out = [];
  for (const [sk, mp] of Object.entries(s.saw)) { const x = mp.get(who); if (!x?.v || !x.old || x.imp) continue; const m = titleBySk(s, sk) || x.m; if (!m) continue; const t = x.lt || x.at0 || x.at || 0; if (!t) continue;
    out.push({ sk, m, d: iso(new Date(t)), s: x.s, x: x.x, at: t, old: 1 }); }
  return out; }
function myWatched(s, who = me.id) { const c = (s._mw ||= new Map()); if (!c.has(who)) c.set(who, myWatched0(s, who)); return c.get(who); }
function myWatched0(s, who) {
  const out = [];
  for (const [sk, mp] of Object.entries(s.saw)) { const x = mp.get(who); if (!x?.v) continue; const m = titleBySk(s, sk) || x.m; if (!m) continue;
    const ss = ssList(x.ss);
    if (ss.length) { const byDay = {}; for (const n of ss) if (x.ss[n]) (byDay[x.ss[n]] ||= []).push(n); for (const [d, ns] of Object.entries(byDay)) { const rs = ns.map(n => x.sr?.[n]).filter(Boolean); out.push({ sk, m, d, s: rs.length ? Math.round(rs.reduce((a, b) => a + b, 0) / rs.length * 2) / 2 : x.s, x: x.x, ss: ns, at: x.at || 0 }); } continue; }
    const rw = s.rw[sk]?.get(who);
    if (rw) rw.past.forEach((p, i) => out.push({ sk, m, d: p.d, s: p.s, x: p.x, rw: i }));
    const d = watchedOn(x); if (d) out.push({ sk, m, d, s: x.s, x: x.x, rw: rw?.n || 0, at: x.lt || x.at0 || x.at || 0 }); }
  return out.sort((a, b) => b.d.localeCompare(a.d) || (b.at || 0) - (a.at || 0)); // same day: the last one logged on top
}
// ---------- Club archive (Library): every title anyone in the club ever watched, imports and "seen before" included, with everyone's score ----------
let arScope = (v => ["all", "fr", "mine"].includes(v) ? v : "all")(LS.get("marqueeWallScope", "all")) /* v326: the Wall's Everyone / Friends / Mine */, arFiltOpen = false, arWhoOpen = false, arSort = LS.get("marqueeArSort2", "new"), arType = "all", arQ = "", arWho = new Set(), arMin = 0, arGen = new Set(), arSent = false, wlGen = new Set(); // arMin: 0 = everything, 0.1 = rated only, 4 / 4.5 = at least that score. arWho: only titles these people watched (empty = everyone)
// Test hook (tests/*.js): only when localStorage has marqueeDebug.
try { if (localStorage.getItem("marqueeDebug")) window.MarqueeDebug = { derive: id => derive(id), myWatched: (s, id) => myWatched(s, id), archiveItems: s => archiveItems(s), archiveView: s => archiveView(s), ratingHist: s => ratingHist(s), ratingGroups: (s, w) => ratingGroups(s, w), key: m => key(m) }; } catch {}
function archiveItems(s) {
  if (s._arch) return s._arch;
  const by = new Map();
  for (const [sk, mp] of Object.entries(s.saw)) for (const [id, x] of mp) {
    if (!x?.v || !s.members.has(id)) continue; const m = (x.m && titleBySk(s, skOf(x.m))) || titleBySk(s, sk) || x.m; if (!m?.n) continue;
    const k = m.t && m.i != null ? key(m) : "n:" + skBase(sk); let it = by.get(k); if (!it) by.set(k, it = { k, m, sk, ppl: new Map(), last: 0 });
    // v264: a series rated per season (no overall score) shows the average of its season scores, like on the Wall.
    const srs = !x.s && x.sr ? Object.values(x.sr).map(Number).filter(v => v > 0) : [], xs = srs.length ? { ...x, s: Math.round(srs.reduce((a, b) => a + b, 0) / srs.length * 10) / 10 } : x;
    const prev = it.ppl.get(id); if (!prev || (x.at || 0) > (prev.at || 0)) it.ppl.set(id, xs);
    // Newest = when it was actually watched: re-rating keeps the original date, imports use their diary date (or sink to the bottom), seen-before has none.
    const d = x.old ? 0 : x.imp ? Date.parse(x.wd || "") || 0 : Date.parse(x.d || "") || x.at0 || x.at || 0; if (d > it.last) it.last = d;
  }
  for (const it of by.values()) { const sc = [...it.ppl.values()].map(x => x.s).filter(Boolean); it.avg = sc.length ? sc.reduce((a, b) => a + b, 0) / sc.length : 0; it.nr = sc.length; }
  return (s._arch = [...by.values()]);
}
// v264: the Club archive page shows everything that was on the Wall (dated logs) plus everything someone rated.
// Unrated imports and unrated "seen before" titles stay out of it (they still count elsewhere, e.g. who has seen a title).
function archiveView(s) {
  if (s._archV) return s._archV;
  // v284: the Library's "Seen" tile: every title anyone marked as seen (wall logs, seen before, imports), with or without a score.
  const out = [];
  for (const it of archiveItems(s)) {
    const ppl = it.ppl; if (!ppl.size) continue;
    const sc = [...ppl.values()].map(x => x.s).filter(Boolean);
    out.push({ ...it, ppl, avg: sc.length ? sc.reduce((a, b) => a + b, 0) / sc.length : 0, nr: sc.length });
  }
  return (s._archV = out);
}
// v326: titles I recommended (for the "👍 Tips I sent" filter), shared by the Wall cards and the rows.
const sentMap = s => { if (!arSent) return null; const sentK = new Map(); for (const g of s.sugs) if (g.a === me.id) { const k = key(g.m), o = sentK.get(k) || { to: new Set(), pv: true }; sugTo(s, g).forEach(id => o.to.add(id)); o.pv = o.pv && !!g.pv; sentK.set(k, o); } return sentK; };
function archiveList(s, excl) {
  const sentK = sentMap(s);
  return archiveView(s).filter(it => !(excl && excl.has(key(it.m)))).filter(it => (arType === "all" || kindOk(arType, it.m)) && genOk(arGen, it.m) && (!sentK || sentK.has(key(it.m))) && (!arQ || it.m.n.toLowerCase().includes(arQ)) && (!arWho.size || [...arWho].some(id => it.ppl.has(id))) && (!arMin || [...it.ppl.entries()].some(([id, x]) => (!arWho.size || arWho.has(id)) && (x.s || 0) >= arMin)))
    .sort(arSort === "az" ? (a, b) => a.m.n.localeCompare(b.m.n) : arSort === "avg" && arWho.size === 1 ? ((id => (a, b) => (b.ppl.get(id)?.s || 0) - (a.ppl.get(id)?.s || 0) || b.avg - a.avg || a.m.n.localeCompare(b.m.n))([...arWho][0])) : arSort === "new" ? (a, b) => b.last - a.last || a.m.n.localeCompare(b.m.n) : arSort === "div" ? ((dv => (a, b) => dv(b) - dv(a) || b.ppl.size - a.ppl.size || b.last - a.last)(it => { const xs = [...it.ppl.values()].map(x => x.s).filter(Boolean); return xs.length > 1 ? Math.max(...xs) - Math.min(...xs) : -1; })) : arSort === "most" ? (a, b) => b.ppl.size - a.ppl.size || b.avg - a.avg || a.m.n.localeCompare(b.m.n) : (a, b) => b.avg - a.avg || b.nr - a.nr || a.m.n.localeCompare(b.m.n));
}
function archiveRows(s, excl, list = archiveList(s, excl)) {
  const sentK = sentMap(s);
  if (!list.length) return excl ? "" : arQ || arWho.size || arMin || arGen.size || arSent ? `<p class="hint">Nothing in History matches${arQ ? ` “${esc(arQ)}”` : ""}${arWho.size ? ` for ${esc([...arWho].map(id => id === me.id ? "you" : s.members.get(id)?.name || "?").join(" or "))}` : ""}${arMin ? ` with ${arMin > .1 ? `${arMin}★ or more` : "a score"}` : ""}.</p>` : empty("🎞️", "Nothing watched yet.", "Everything anyone marks as seen shows up here, with everyone's score.");
  const rated = list.filter(it => it.avg); return libSum(list.map(it => it.m), rated.length ? rated.reduce((t, it) => t + it.avg, 0) / rated.length : 0) + list.map(it => { const ppl = [...it.ppl.entries()].sort((a, b) => (b[0] === me.id) - (a[0] === me.id) || (b[1].s || 0) - (a[1].s || 0));
    return `<div class="mw-i ar-i" data-open="${esc(key(it.m))}">${posterB(s, it.m)}<div class="body"><b>${esc(it.m.n)}${it.m.y ? ` <small>${esc(it.m.y)}</small>` : ""}${kindTag(it.m)}</b>
      <div class="mw-ppl">${ppl.map(([id, x]) => frRing(s, id, x.s)).join("")}</div>
      ${(o => o ? `<small class="hint">👍 You recommended it · ${[...o.to].filter(id => it.ppl.has(id)).length} of ${o.to.size} watched it</small>` : "")(sentK?.get(key(it.m)))}
      ${(r => r ? `<small class="hint rt-x"><b style="color:${r[0] === me.id ? "var(--me-c)" : frCol(s, r[0])}">${esc(whoNm(s, r[0]))}</b> “${esc(r[1].x.slice(0, 90))}${r[1].x.length > 90 ? "…" : ""}”</small>` : "")(ppl.filter(([id, x]) => x.x && (!arWho.size || arWho.has(id))).sort((a, b) => (b[1].at || 0) - (a[1].at || 0))[0])}${talkLine(s, it.m)}</div><div class="ar-avg">${it.avg ? `<b>★ ${sc10(it.avg)}</b><small>club</small>` : `<small>no score</small>`}</div></div>`; }).join("");
}
// v282: one toolbar for all three Library tabs: [Search][Filter ▾], then sort + Films/Series on one row, the Filter fold, then extras (friend faces).
const libSeg = (attr, opts, cur) => `<div class="seg">${opts.map(([k, l]) => `<button class="${k === cur ? "on" : ""}" ${attr}="${k}">${l}</button>`).join("")}</div>`;
const whoNm = (s, id) => id === me.id ? "You" : s.members.get(id)?.name || "?";
// v325: comments (title-sheet talk) on Wall cards and History rows: the latest 2, plus a "💬 N comments" link to the full talk when there are more.
const talkLine = (s, m) => { const all = talkOf(s, m).filter(e => e.x && !e.gone), last = all.slice(-2); if (!all.length) return "";
  return `<div class="mw-says">${last.map(e => `<small class="hint mw-say"><span aria-hidden="true">💬</span> <b style="color:${e.a === me.id ? "var(--me-c)" : frCol(s, e.a)}">${esc(e.a === me.id ? "You" : s.members.get(e.a)?.name || e.n || "?")}</b> ${esc(String(e.x).slice(0, 140))}${String(e.x).length > 140 ? "…" : ""}</small>`).join("")}${all.length > 2 ? `<button class="link mw-saymore" data-saymore="${esc(key(m))}">💬 ${all.length} comments →</button>` : ""}</div>`; };
document.addEventListener("click", e => { const b = e.target.closest?.("[data-saymore]"); if (!b) return; e.stopPropagation(); openTitleByKey(lastState, b.dataset.saymore); setTimeout(() => document.querySelector("#tsSay")?.scrollIntoView({ block: "center", behavior: "smooth" }), 400); }, true);
// v312: one-line toolbar [Search][Sort ▾][Filter ▾]; everything else lives in the Filter fold, and what's active shows as chips (tap = remove).
const genresOf = m => (genreCache[key(m)] || []).map(g => g.replace(/^Sci-Fi & Fantasy$/, "Science Fiction").replace(/^Action & Adventure$/, "Action")).filter(g => g && g !== "Other");
const genreCounts = ms => { const c = {}; for (const m of ms) for (const g of new Set(genresOf(m))) c[g] = (c[g] || 0) + 1; return Object.entries(c).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])); };
const genOk = (sel, m) => !sel.size || genresOf(m).some(g => sel.has(g));
const libSum = (ms, avg) => { return ""; // v313: summary line removed (user found it not useful)
  if (!ms.length) return ""; const g = genreCounts(ms)[0]; return `<p class="lib-sum">${ms.length} title${ms.length === 1 ? "" : "s"}${g ? ` · mostly ${esc(g[0])}` : ""}${avg ? ` · club average ★ ${sc10(avg)}` : ""}</p>`; };
const qOpenS = new Set(); // v336: which compact toolbars have their search box open
const cmpSel = (attr, opts, cur, lbl) => `<label class="cmp-selw"><span class="sr">${lbl}</span><select class="cmp-sel" ${attr} aria-label="${lbl}">${opts.map(([k, l]) => `<option value="${k}"${k === cur ? " selected" : ""}>${l}</option>`).join("")}</select></label>`;
const libTools = o => { const [sa, so, sc] = o.sortSel || [], chips = o.chips || [], gens = o.gen?.list || [];
  if (o.compact) { const qo = !!o.q || qOpenS.has(o.qid); // v336: one row [pre selects][🔍][⚙ Filter]; search box below it on demand; sort lives in the Filter fold
    return `<div class="wl-tools lib-tools cmp">${o.compact.pre || ""}<button class="tog lib-qb${qo ? " on" : ""}" data-qtog="${o.qid}" aria-label="Search" aria-expanded="${qo}">🔍</button>${o.fattr ? `<button class="tog wl-fbtn cmp-f${o.nf || o.open ? " on" : ""}" ${o.fattr} aria-expanded="${o.open}" aria-label="Filter and sort">⚙︎${o.nf ? `<i>${o.nf}</i>` : ""}</button>` : ""}</div>
  <div class="wl-filt">${qo ? `<input type="search" id="${o.qid}" class="wlQ lib-q1" placeholder="Search" value="${esc(o.q)}" autocomplete="off">` : ""}${sa ? `<div class="lib-hid" hidden>${libSeg(sa, so, sc)}</div>` : ""}${o.below || ""}${chips.length ? `<div class="lib-chips">${chips.map(([l, a, v]) => `<button class="lib-chip" ${a}="${esc(String(v))}">${esc(l)} <i>✕</i></button>`).join("")}</div>` : ""}
  ${o.open ? `<div class="lib-fold">${sa ? `<h5>Sort</h5><label class="lib-sortw"><span class="sr">Sort</span><select class="lib-sort" data-sortfor="${sa}" aria-label="Sort">${so.map(([k, l]) => `<option value="${k}"${k === sc ? " selected" : ""}>${l.replace(/<[^>]+>/g, "")}</option>`).join("")}</select></label>` : ""}${o.gen ? `<h5>Genre</h5>${gens.length ? `<div class="lib-gens">${gens.map(([g, n]) => `<button class="chip${o.gen.sel.has(g) ? " on" : ""}" ${o.gen.attr}="${esc(g)}" aria-pressed="${o.gen.sel.has(g)}">${esc(g)} <i>${n}</i></button>`).join("")}</div>` : `<p class="hint">Loading genres…</p>`}` : ""}${o.fold ? `<h5>${o.foldT || "Score"}</h5>${o.fold}` : ""}${o.extra ? `<h5>Friends</h5>${o.extra}` : ""}</div>` : ""}</div>`; }
  return `<div class="wl-tools lib-tools"><input type="search" id="${o.qid}" class="wlQ" placeholder="Search" value="${esc(o.q)}" autocomplete="off">${sa ? `<label class="lib-sortw"><span class="sr">Sort</span><select class="lib-sort" data-sortfor="${sa}" aria-label="Sort">${so.map(([k, l]) => `<option value="${k}"${k === sc ? " selected" : ""}>${l.replace(/<[^>]+>/g, "")}</option>`).join("")}</select></label>` : ""}${o.fattr ? `<button class="tog wl-fbtn${o.nf ? " on" : ""}" ${o.fattr} aria-expanded="${o.open}">Filter${o.nf ? ` · ${o.nf}` : ""} ${o.open ? "▴" : "▾"}</button>` : ""}</div>
  <div class="wl-filt">${sa ? `<div class="lib-hid" hidden>${libSeg(sa, so, sc)}</div>` : ""}${chips.length ? `<div class="lib-chips">${chips.map(([l, a, v]) => `<button class="lib-chip" ${a}="${esc(String(v))}">${esc(l)} <i>✕</i></button>`).join("")}</div>` : ""}
  ${o.open ? `<div class="lib-fold">${o.type ? `<h5>Type</h5><div class="wl-frow">${o.type}</div>` : ""}${o.gen ? `<h5>Genre</h5>${gens.length ? `<div class="lib-gens">${gens.map(([g, n]) => `<button class="chip${o.gen.sel.has(g) ? " on" : ""}" ${o.gen.attr}="${esc(g)}" aria-pressed="${o.gen.sel.has(g)}">${esc(g)} <i>${n}</i></button>`).join("")}</div>` : `<p class="hint">Loading genres…</p>`}` : ""}${o.fold ? `<h5>${o.foldT || "Score"}</h5>${o.fold}` : ""}${o.extra ? `<h5>Friends</h5>${o.extra}` : ""}</div>` : ""}</div>`; };
const typeLbl = { movie: "Films", tv: "Series", game: "Games", book: "Books", comic: "Comics" }, minLbl = v => v > .1 ? `★ ${v}+` : "Rated";
// v271: the big Mine / Everyone toggle on the Watchlist and the Club archive.
// v275: styled like the comic tiles above it (dotted yellow when on, grey when off), and shared by both Library tabs.
// v294: comic tile group (Wall type filter, Popular Films / Series).
const comicSeg = (attr, opts, cur) => `<div class="scope mw-type${opts.length < 3 ? " n2" : ""}" role="tablist" style="grid-template-columns:repeat(${opts.length > 4 ? Math.ceil(opts.length / 2) : opts.length},minmax(0,1fr))">${opts.map(([k, l], i) => `<button class="pulp-head sc${i % 2 ? " alt" : ""}${k === cur ? " on" : ""}" ${attr}="${k}" role="tab" aria-selected="${k === cur}"><span class="bang">${l}</span></button>`).join("")}</div>`;
// v292: Everyone on the left, Mine on the right.
const scopeToggle = (attr, cur, opts) => `<div class="scope" role="tablist">${[...opts].reverse().map(([k, ic, l, n], i) => `<button class="pulp-head sc${i ? " alt" : ""}${k === cur ? " on" : ""}" ${attr}="${k}" role="tab" aria-selected="${k === cur}"><span class="bang">${l}</span><span class="chapter">${n}</span></button>`).join("")}</div>`;
// v278: Ratings (Library): every score given in Marquee, newest first, with "was 3.5" when someone changed their score.
// Imports (flagged or a 5+ burst) aren't part of the history; a later in-app change to an imported score is.
function ratingHist(s) {
  if (s._rh) return s._rh; const c = active(); if (!c) return [];
  const E = oneId(sameNameRepair(Object.values(evs(c.id)).filter(e => !e.gone))).sort((x, y) => x.t - y.t || (x.i < y.i ? -1 : 1));
  const burst = new Set(); { const per = {}; for (const e of E) if (e.k === "saw" && e.v) (per[e.a] ||= []).push(e);
    for (const xs of Object.values(per)) for (let i = 0, j = 0; i < xs.length; i = j) { j = i + 1; while (j < xs.length && xs[j].t - xs[j - 1].t <= 5) j++; if (j - i >= 5) for (let k = i; k < j; k++) burst.add(xs[k]); } }
  const row = new Map();
  for (const e of E) { if (e.k !== "saw" || !e.sk) continue; const k = e.a + "|" + skBase(e.sk) + "|" + (e.m ? key(e.m) : "");
    if (!e.v) { row.delete(k); continue; }
    const srs = e.sr ? Object.values(e.sr).map(Number).filter(v => v > 0) : [], sc = Math.round((+e.s || (srs.length ? srs.reduce((a, b) => a + b, 0) / srs.length : 0)) * 10) / 10;
    if (!sc || !s.members.has(e.a)) continue; // v284: imported scores count too, dated by their diary date (or sinking to the bottom)
    const imp = e.imp || burst.has(e), t = imp ? Date.parse(e.wd || e.d || "") || 0 : e.t;
    const m = titleBySk(s, e.sk) || e.m; if (!m?.n) continue;
    const r = row.get(k);
    if (r) { r.s = sc; r.m = m; if (e.x) r.x = e.x; }
    else row.set(k, { a: e.a, sk: e.sk, m, s: sc, t, x: e.x || "" });
  }
  const out = [...row.values()].sort((x, y) => x.t - y.t);
  return (s._rh = out.reverse());
}
function ratingGroups(s, who) {
  const g = new Map();
  for (const r of ratingHist(s)) { const k = key(r.m); let x = g.get(k); if (!x) g.set(k, x = { m: r.m, ppl: [], t: 0, x: "" }); x.ppl.push(r); }
  const out = [];
  for (const x of g.values()) { const meR = x.ppl.find(r => r.a === me.id); if (who === "mine" && !meR) continue;
    x.ppl.sort((p, q) => (q.a === me.id) - (p.a === me.id) || p.t - q.t);
    x.t = who === "mine" ? meR.t : Math.max(...x.ppl.map(r => r.t));
    x.x = (meR?.x) || (x.ppl.slice().sort((p, q) => q.t - p.t).find(r => r.x)?.x) || ""; out.push(x); }
  return out.sort((p, q) => q.t - p.t);
}
const arMinFold = (attr = "data-armin", cur = arMin) => `<div class="wl-frow">${libSeg(attr, [[0, "Any score"], [.1, "Rated"], [4, "★ 4+"], [4.5, "★ 4.5+"]], cur)}</div>`;
// v311: Friends scope in the Library: one friend at a time, picked from their faces (shared by Watchlist and Seen Before).
function libFriends(s, nOf) { const frs = [...s.members.keys()].filter(id => id !== me.id && nOf(id)).sort((a, b) => nOf(b) - nOf(a)); if (frs.length && !frs.includes(libPick)) libPick = frs[0]; return frs; }
const libFrRow = (s, frs, nOf) => `<div class="rt-frs">${frs.map(id => `<button class="rt-fr${id === libPick ? " on" : ""}" data-libfr="${esc(id)}" style="--c:${frCol(s, id)}"><span class="rt-fa">${esc((s.members.get(id)?.name || "?")[0].toUpperCase())}</span><b>${esc(s.members.get(id)?.name || "?")}</b><small>${nOf(id)}</small></button>`).join("")}</div>`;
function arWhoRow(s, nOf, W = arWho, open = arWhoOpen, scope = arScope, attr = "data-arwho") {
  for (const id of [...W]) if (!s.members.has(id)) W.delete(id);
  const ids = [me.id, ...[...s.members.keys()].filter(id => id !== me.id).sort((a, b) => (s.members.get(a)?.name || "").localeCompare(s.members.get(b)?.name || ""))].filter(id => s.members.has(id));
  if (ids.length < 2 || scope === "mine") return "";
  const nm = id => id === me.id ? "You" : s.members.get(id)?.name || "?";
  return `<div class="ar-avs"><button class="ar-av all${W.size ? "" : " on"}" ${attr}="">${W.size ? "✕ Clear" : `Pick friends ${open ? "▴" : "▾"}`}</button>${!open && !W.size ? "" : ids.map(id => `<button class="ar-av${W.has(id) ? " on" : ""}" style="--c:${id === me.id ? "var(--me-c)" : frCol(s, id)}" ${attr}="${esc(id)}" title="${esc(nm(id))} · ${nOf(id)}" aria-label="${esc(nm(id))}, ${nOf(id)} titles">${esc(id === me.id ? "Me" : nm(id).slice(0, 2))}</button>`).join("")}</div>
    ${W.size ? `<p class="hint ar-whohint">Showing <b>${[...W].map(nm).map(esc).join(" or ")}</b></p>` : ""}`;
}
// Date labels on long walls: one formatter, cached per date (toLocaleDateString per row was the slowest part of drawing).
const fmtDay = (() => { const F = { wd: new Intl.DateTimeFormat(undefined, { weekday: "short" }), mo: new Intl.DateTimeFormat(undefined, { month: "long" }) }, c = new Map();
  return (d, k) => { const id = k + d; if (!c.has(id)) c.set(id, F[k].format(new Date(d + "T12:00"))); return c.get(id); }; })();
let mwWhen = LS.get("marqueeWallWhen", "now") === "old" ? "old" : "now"; // v332: Just watched (default) / Seen before
let mwYear = new Date().getFullYear(), mwAll = false, mwWho = "*", mwType = "all", mwTips = false; // the wall opens on Everyone
// First week of a month: last month in one card (club count, top film, busiest member), shareable as an image.
let recapData = null;
function monthRecap(s) {
  const now = new Date(); if (now.getDate() > 7) return "";
  const pm = new Date(now.getFullYear(), now.getMonth() - 1, 15), ym = iso(pm).slice(0, 7), offKey = "marqueeRecapOff_" + ym;
  if (LS.get(offKey, false)) return "";
  const all = [...s.members.keys()].flatMap(id => myWatched(s, id).filter(w => w.d.slice(0, 7) === ym).map(w => ({ ...w, who: id })));
  if (all.length < 2) return "";
  const titles = new Map(); for (const w of all) { const t = titles.get(w.sk) || titles.set(w.sk, { m: w.m, sc: [], n: 0 }).get(w.sk); t.n++; if (w.s) t.sc.push(w.s); }
  const avg = a => a.reduce((x, y) => x + y, 0) / a.length;
  const top = [...titles.values()].filter(t => t.sc.length).sort((a, b) => avg(b.sc) - avg(a.sc) || b.sc.length - a.sc.length)[0];
  const per = {}; for (const w of all) per[w.who] = (per[w.who] || 0) + 1; const busy = Object.entries(per).sort((a, b) => b[1] - a[1])[0];
  const nm = id => id === me.id ? "You" : s.members.get(id)?.name || "Someone", mon = pm.toLocaleDateString(undefined, { month: "long" });
  const mine = per[me.id] || 0;
  recapData = { yr: pm.getFullYear(), big: mon.slice(0, 3).toUpperCase(), tag: "RECAP", name: s.name || "Movie club", posters: [...new Set([...titles.values()].map(t => t.m.p).filter(Boolean))].slice(0, 10),
    lines: [["The club watched", `${titles.size} title${titles.size === 1 ? "" : "s"}`], top && ["Top rated", `${top.m.n} · ★ ${sc10(avg(top.sc))}`], busy && ["Most watched", `${busy[0] === me.id ? me.name : nm(busy[0])} · ${busy[1]}`], ["You", `${mine} watched`]].filter(Boolean) };
  return `<details class="recap-d"><summary class="recap-s">📊 <b>${esc(mon)} recap</b> · ${titles.size} logged${top ? ` · ★ ${esc(top.m.n)}` : ""} <span aria-hidden="true">→</span></summary><div class="recap"><button class="recap-x" data-recapoff="${ym}" aria-label="Hide">✕</button><small class="recap-k">${esc(mon)} recap</small>
    <div class="recap-row"><div><b>${titles.size}</b><small>logged by the club</small></div>${top ? `<div><b>★ ${sc10(avg(top.sc))}</b><small>${esc(top.m.n)}</small></div>` : ""}${busy ? `<div><b>${busy[1]}</b><small>${esc(nm(busy[0]))}${busy[0] === me.id ? "" : ""} logged most</small></div>` : ""}</div>
    <div class="recap-ps">${recapData.posters.slice(0, 6).map(p => poster(p, "w92")).join("")}</div>
    <button class="primary" data-recapshare>Share as an Instagram post</button></div></details>`;
}
// v334: ✓ Done on your own Up next row = log it as just watched / played / read straight away.
document.addEventListener("click", e => { const b = e.target.closest?.("[data-wldone]"); if (!b || !lastState) return; e.stopPropagation(); e.preventDefault();
  const m = findTitle(lastState, b.dataset.wldone); if (m) openReview(lastState, skOf(m), m, { log: true, now: true }); }, true);
// v334: on phones the club header shrinks to a slim bar (logo, club name, ☰) once you scroll down.
function miniHdr() { let h = document.getElementById("hdrMini"); const c = active(); if (!c) { h?.remove(); return; }
  if (!h) { h = el(`<div id="hdrMini" aria-hidden="true"><button class="hm-name" data-hmtop><span class="hm-badge">M</span><b></b></button><button class="hm-menu" data-hmmenu aria-label="Menu">☰</button></div>`); document.body.appendChild(h);
    h.querySelector("[data-hmtop]").onclick = () => scrollTo({ top: 0, behavior: "smooth" }); h.querySelector("[data-hmmenu]").onclick = () => document.getElementById("cbMenu")?.click(); }
  h.querySelector("b").textContent = lastState?.name || c.name || ""; }
addEventListener("scroll", () => { const on = scrollY > 140 && innerWidth <= 820 && document.body.dataset.view === "club"; document.body.classList.toggle("hdr-mini", on); const h = document.getElementById("hdrMini"); if (h) h.setAttribute("aria-hidden", String(!on)); }, { passive: true });
document.addEventListener("click", e => {
  const off = e.target.closest?.("[data-recapoff]"); if (off) { LS.set("marqueeRecapOff_" + off.dataset.recapoff, true); (off.closest(".recap-d") || off.closest(".recap"))?.remove(); return; }
  if (e.target.closest?.("[data-recapshare]") && recapData) shareWrap("recap");
});
function myWatchedCard(s) {
  const ppl = [...s.members.entries()].filter(([id]) => id !== me.id); // everyone in the club gets a button, also before they log anything
  mwWho = "*"; // the wall always shows everyone
  // v326: History merged into the Wall: Everyone / Friends / Mine, search, sort and filters live here now.
  const arAll = archiveView(s), nOfA = id => arAll.filter(it => it.ppl.has(id)).length, frsA = libFriends(s, nOfA); if (arScope === "fr" && !frsA.length) arScope = "all";
  const scopeIds = arScope === "mine" ? new Set([me.id]) : arScope === "fr" ? new Set([libPick]) : null; arWho = scopeIds ? new Set(scopeIds) : new Set();
  const wall = mwWho === "*" && ppl.length > 0; // one wall: everyone's watched titles mixed, newest first
  const who = !wall && mwWho && mwWho !== "*" ? mwWho : me.id, whoName = who !== me.id ? s.members.get(who)?.name || "" : "";
  const all = wall ? [...s.members.keys()].filter(id => !scopeIds || scopeIds.has(id)).flatMap(id => (mwWhen === "old" ? beforeLogs(s, id) : myWatched(s, id)).map(w => ({ ...w, who: id }))).sort((a, b) => b.d.localeCompare(a.d) || (b.at || 0) - (a.at || 0)) : myWatched(s, who), years = [...new Set([new Date().getFullYear(), ...all.map(w => +w.d.slice(0, 4))])].sort((a, b) => b - a);
  mwYear = new Date().getFullYear(); // stats are for this year; the list shows everything, with older logs folded away
  const wallKinds = kindOpts(all.map(w => w.m)), mixed = wallKinds.length > 1; if (!wallKinds.some(([k]) => k === mwType)) mwType = "all";
  if (!mixed) mwType = "all";
  const list = all.filter(w => mwType === "all" || kindOk(mwType, w.m)), yearList = list.filter(w => !w.old && +w.d.slice(0, 4) === mwYear);
  const diaryN = Object.values(s.saw).map(mp => mp.get(who)).filter(x => x?.v && x.imp && x.wd && +x.wd.slice(0, 4) === mwYear).length;
  const films = list.filter(w => !isTv(w.m)).length, series = list.length - films;
  // One row per title: everyone who watched it this year, with their own score (newest log per person).
  const items = []; { const g = new Map(); for (const w of list) { const id = w.who || who; let it = g.get(w.sk); if (!it) { g.set(w.sk, it = { ...w, ppl: new Map() }); items.push(it); } if (!it.ppl.has(id)) it.ppl.set(id, w); } }
  // v241: recommendations live on the wall. A friend's tip puts a 👍 badge (and ＋ Watchlist) on that title's card; a tip nobody logged yet gets its own card.
  const recBy = new Map(); for (const g of s.sugs) if (g.a !== me.id && sugTo(s, g).includes(me.id)) { const k = key(g.m); if (!recBy.has(k)) recBy.set(k, []); if (!recBy.get(k).some(x => x.a === g.a)) recBy.get(k).push(g); }
  if (!whoName && !scopeIds && mwWhen === "now") { const have = new Set(items.map(it => key(it.m)));
    for (const [k, gs] of recBy) { const g = gs[0]; if (have.has(k) || !sugOpen(s, g, me.id) || !(mwType === "all" || kindOk(mwType, g.m))) continue; items.push({ sk: skOf(g.m), m: g.m, d: g.d || iso(new Date()), at: g.at || 0, ppl: new Map(), only: 1 }); }
    items.sort((a, b) => b.d.localeCompare(a.d) || (b.at || 0) - (a.at || 0)); }
  // v260: "👍 Tips" filter shows only titles a friend recommended to you.
  if (mwTips) { if (whoName || !recBy.size || arSort !== "new" || scopeIds || mwWhen === "old") mwTips = false; else { const keep = items.filter(it => recBy.has(key(it.m)) && !sawAt(s, it.m, me.id)) /* v293: a tip you watched is done */; items.length = 0; items.push(...keep); } }
  { const sentK = sentMap(s), fOk = it => (!arQ || it.m.n.toLowerCase().includes(arQ)) && genOk(arGen, it.m) && (!sentK || sentK.has(key(it.m))) && (!arMin || [...it.ppl.values()].some(w => (w.s || 0) >= arMin));
    const keep = items.filter(fOk); items.length = 0; items.push(...keep); }
  const rated = yearList.filter(w => w.s), avg = rated.length ? rated.reduce((a, w) => a + w.s, 0) / rated.length : 0;
  if (items.some(it => !genreCache[key(it.m)])) setTimeout(() => fillGenres(items.map(it => ({ m: it.m }))), 0);
  { const cutP = isoAdd(iso(new Date()), -61); setTimeout(() => fillProv(items.filter(it => it.d >= cutP).map(it => ({ m: it.m }))), 0); } // v322: streaming mark on wall cards
  const svcW = myServices(), provMark = m => { const seen = new Set(), l = (provCache[key(m)]?.l || []).map(p => { const n = provShort(p.n); return n && !seen.has(n) && seen.add(n) ? { ...p, n } : null; }).filter(Boolean), all = l.filter(p => svcW.has(p.id)); return all.length ? `<div class="mw-provs">${all.map(pv => `<span class="mw-prov mine" title="Streaming on ${esc(pv.n)}"><img src="${M.IMG}w92${esc(pv.logo)}" alt="${esc(pv.n)}"></span>`).join("")}</div>` : ""; }; // v334: only your own services, logos only
  const gc = {}, gSeen = new Set(); for (const w of yearList) { if (gSeen.has(w.sk)) continue; gSeen.add(w.sk); const g = genreOf(w.m); if (g && g !== "Other") gc[g] = (gc[g] || 0) + 1; } // this year's titles, for whoever is shown (Everyone or Me)
  const topG = Object.entries(gc).sort((a, b) => b[1] - a[1])[0]?.[0], rwN = yearList.filter(w => w.rw).length;
  const nm = id => id === me.id ? "You" : s.members.get(id)?.name || "?";
  let lastMo = "";
  const yrPick = years.length > 1 ? `<select class="mw-yr" data-mwysel aria-label="Year">${years.map(y => `<option value="${y}"${y === mwYear ? " selected" : ""}>${y}</option>`).join("")}</select>` : String(mwYear);
  const recent = items; // v326: no 61-day cut any more, the Wall holds every log
  const rowsOf = arr => { lastMo = ""; return arr.map(it => {
    const mo = it.d.slice(0, 7), head = mo !== lastMo ? `<h5 class="mw-mo">${esc(fmtDay(it.d, "mo"))}${+mo.slice(0, 4) !== mwYear ? " " + mo.slice(0, 4) : ""}</h5>` : ""; lastMo = mo;
    // Also anyone who logged it without a date (seen before, an import) but gave it stars, and always you if you've logged it at all: a rating never goes missing from the row.
    if (wall) for (const [id, x] of sawMap(s, it.m)) if (!it.ppl.has(id) && x.v && (!x.m || key(x.m) === key(it.m)) && (x.s || id === me.id)) it.ppl.set(id, { s: x.s, x: x.x });
    const ppl = [...it.ppl.entries()].sort((a, b) => (b[0] === me.id) - (a[0] === me.id) || (b[1].s || 0) - (a[1].s || 0)), solo = !wall, barMe = sawIt(s, it.m);
    // v297: your score lives in the green bar on the poster (tap it to change), so the chips only show friends, highest score first.
    const chips = ppl.map(([id, w]) => { const lbl = `${esc(nm(id))} ${w.s ? starStr(w.s) : id === me.id ? "rate" : ""}`; if (!lbl.trim()) return "";
      return id === me.id ? `<button class="fr-btn" data-mwrate="${esc(it.sk)}" title="${w.s ? "Change your score" : "Rate it"}">${frRing(s, id, w.s, w.s ? "" : "rate")}</button>` : frRing(s, id, w.s); }).join("");
    const revs = ppl.filter(([, w]) => w.x).map(([id, w]) => `<small class="hint mw-rev">${solo ? "" : `<b style="color:${id === me.id ? "var(--me-c)" : frCol(s, id)}">${esc(nm(id))}</b> `}“${esc(w.x)}”</small>`).join("");
    const rx = s.rx[it.sk], cnt = e => [...(rx?.values() || [])].filter(x => x === e).length, myRx = rx?.get(me.id), talkN = (s.talk[it.sk] || []).length;
    // All reactions always show (the user didn't like them hidden behind ＋).
    const used = e => cnt(e) || myRx === e;
    // v298: no emoji row (too busy). Two buttons: log it (Just watched / Seen it before) and comment. Reactions people already gave show as a small tally.
    const bar = provMark(it.m); // v322: no Comment button on the Wall (user); comments live in the title sheet. Small "where to stream" mark instead.
    const gs = recBy.get(key(it.m)) || [], g0 = gs[0], onList = g0 && (gs.some(g => accAt(s, g, me.id)) || s.wl.get(key(it.m))?.adders.has(me.id));
    const recLine = g0 && it.only ? `<small class="hint">Not logged as watched yet</small>` : ""; // v305: the tip itself is the bar on top of the poster
    const recAct = !g0 || sawAt(s, it.m, me.id) ? "" : onList ? `<div class="fd-act"><i class="row-ok">✓ On your list</i></div>` : `<div class="fd-act"><button class="acc-btn" data-acc="${esc(g0.id)}">＋ Up next</button><button class="sug-x" data-sugdrop="${esc(gs.map(g => g.id).join(","))}" aria-label="Dismiss" title="Not for me">✕</button></div>`;
    if (it.only) return `${head}<div class="mw-i fd-rec" data-open="${esc(key(it.m))}">${posterB(s, it.m)}<div class="body"><b>${esc(it.m.n)}${it.m.y ? ` <small>${esc(it.m.y)}</small>` : ""}${kindTag(it.m)}</b>${recLine}${recAct}${talkLine(s, it.m)}${bar}</div></div>`;
    return `${head}<div class="mw-i${g0 ? " fd-rec" : ""}" data-open="${esc(key(it.m))}">${posterB(s, it.m)}<div class="body"><b>${esc(it.m.n)}${it.m.y ? ` <small>${esc(it.m.y)}</small>` : ""}${isTv(it.m) ? ` <span class="tv-tag k-tv">${it.ss ? esc(ssLabel(it.ss)) : "Series"}</span>` : kindTag(it.m)}${it.rw ? ` <span class="rw-tag">↻ ${it.rw === 1 ? "rewatch" : `${it.rw + 1}th watch`}</span>` : ""}</b>${chips ? `<div class="mw-ppl">${chips}</div>` : ""}${recLine}${recAct}${revs}${talkLine(s, it.m)}${bar}</div></div>`;
  }).join(""); };
  // v291: All / Films / Series is one group; 👍 Tips is a separate on/off switch next to it, styled differently.
  const segOpts = wallKinds, tipsOk = !whoName && recBy.size > 0 && arSort === "new" && !scopeIds && mwWhen === "now";
  const typeSeg = segOpts.length > 1 || mwTips ? `<div class="ty-chips" role="tablist">${segOpts.length > 1 ? segOpts.map(([k, l]) => `<button class="tyc${k === mwType ? " on" : ""}" data-mwt="${k}" role="tab" aria-selected="${k === mwType}">${l}</button>`).join("") : ""}${mwTips ? `<button class="tyc on tips" data-mwt="tips" aria-label="Stop showing only tips">👍 Tips <i>✕</i></button>` : ""}</div>` : ""; // v336: small chips; the tips line turns Tips on, this chip turns it off
  arType = mwType;
  // v332: Seen before = before logs as cards, then imported titles as rows (titles with a fresh log stay under Just watched).
  const freshK = mwWhen === "old" ? new Set([...s.members.keys()].flatMap(id => myWatched(s, id).map(w => key(w.m)))) : null;
  const oldL = arSort === "new" && mwWhen === "old" ? archiveList(s, new Set([...items.map(it => key(it.m)), ...freshK])) : [], oldN = oldL.length;
  const kw = TK[mwType === "all" ? shelfKinds()[0] : mwType] || TK.movie, whenSeg = !whoName && arSort === "new" ? scopeToggle("data-mww", mwWhen, [["old", "", "History", ""], ["now", "", kw.jn, ""]]).replace('class="scope"', 'class="scope mw-when"') : "";
  const chipsA = [...[...arGen].map(g => [g, "data-argen", g]), ...(arMin ? [[minLbl(arMin), "data-armin", 0]] : []), ...(arSent ? [["👍 Tips I sent", "data-arsent", 0]] : [])], filt = !!(arQ || chipsA.length);
  if (arFiltOpen && arAll.some(it => !genreCache[key(it.m)])) setTimeout(() => fillGenres(arAll), 0);
  const scopeSel = cmpSel("data-arscsel", [["all", "Everyone"], ...(frsA.length ? [["fr", "Friends"]] : []), ["mine", "Mine"]], arScope, "Whose titles"), whenTabs = !whoName && arSort === "new" && arAll.length ? `<div class="when-tabs" role="tablist">${[["now", kw.jn], ["old", "History"]].map(([k, l]) => `<button class="shelf${k === mwWhen ? " on" : ""}" data-mww2="${k}" role="tab" aria-selected="${k === mwWhen}">${esc(l)}</button>`).join("")}</div>` : ""; // v345: pill tabs instead of a dropdown
  const tools = !whoName && arAll.length ? `${libTools({ compact: { pre: scopeSel }, below: arScope === "fr" ? libFrRow(s, frsA, nOfA) : "", qid: "arQ", q: arQ, fattr: "data-arfo", nf: chipsA.length, open: arFiltOpen, chips: chipsA,
      sortSel: ["data-arso", [["new", "Newest"], ["avg", "Club favourites"], ["div", "Most divided"], ["most", "Most seen"], ["az", "A–Z"]], arSort],
      gen: { attr: "data-argen", sel: arGen, list: genreCounts(arAll.map(it => it.m)) }, fold: arMinFold() + `<div class="ar-who ar-min"><button class="chip${arSent ? " on" : ""}" data-arsent="${arSent ? 0 : 1}" aria-pressed="${arSent}">👍 Tips I sent</button></div>` })}` : "";
  return `<div id="mwCard">${monthRecap(s)}${location.hash === "#demo" && !hasDemo(active().id) ? `<button class="fy-demo" data-demo="1">Add test friends</button>` : ""}${tools}
    ${(() => { if (!whoName) return ""; const ag = agreeOf(s, me.id, mwWho); if (!ag) return `<p class="hint mw-ag">🤝 Rate 3 films you've both seen to see how much you and ${esc(whoName)} agree.</p>`;
      const sp = ag.split, sm = sp && titleBySk(s, sp.sk);
      return `<p class="hint mw-ag">🤝 You and ${esc(whoName)} agree <b>${ag.pct}%</b> on ${ag.n} films.${sm ? ` Biggest split: <b>${esc(sm.n)}</b> (you ${starStr(sp.a)}, ${esc(whoName)} ${starStr(sp.b)}).` : ""}</p>`; })()}
    ${filt || items.length || oldN || arSort !== "new" ? "" : mwWhen === "old" ? empty("↺", "Nothing here yet.", "Titles you log as seen before, and imports, show up here.") : `${empty({ screen: "🛋️", games: "🎮", read: "📚" }[shelf] || "🛋️", { screen: "The couch is empty.", games: "No games here yet.", read: "No books or comics here yet." }[shelf] || "The couch is empty.", `Tap ＋ Add to log what you ${TK[shelfKinds()[0]].v.toLowerCase()}.`)}`}
    ${typeSeg ? `<div class="mw-ctl">${typeSeg}</div>` : ""}${forYouCard(s, "tips")}${busyLine(s)}
    ${arSort !== "new" ? `<div class="mw-list" id="arList">${archiveRows(s)}</div>` : `<div class="mw-list">${recent.length ? rowsOf(recent) : filt ? `<p class="hint">Nothing on the Wall matches.</p>` : ""}</div>
    ${oldN ? `<h5 class="mw-mo">Imported</h5><div class="mw-list" id="mwOld">${archiveRows(s, null, oldL)}</div>` : ""}`}
  </div>`;
}
function openReview(s, sk, m0, opts = {}) {
  if (lastState) s = lastState; // the freshest state, so a score you just changed on the title sheet shows here
  const m = m0 || titleBySk(s, sk) || null, name = m?.n || "it", today = iso(new Date());
  const prev = s.saw[sk]?.get(me.id)?.v ? s.saw[sk].get(me.id) : null, tvish = !!m && isTv(m);
  let score = prev?.s || 0; const picked = new Set(ssList(prev?.ss));
  let bg = el(`<div class="sheet-bg"><div class="sheet" role="dialog" aria-label="Rate it">
    <h3>${prev && !opts.log ? `Update ${esc(name)}` : esc(name)}</h3>
    ${(o => `<div class="rev-btns rev-pick">${o ? `<button class="primary" data-when="old">${K(m).sb}</button><button data-when="now">${K(m).jn}</button>` : `<button class="primary" data-when="now">${K(m).jn}</button><button data-when="old">${K(m).sb}</button>`}<small class="hint rev-why">"Just watched" puts it on today's wall. Rating something from a while ago? Pick "Seen it before".</small></div>`)(tvish && !opts.now)}
    <p class="rev-mode" hidden><b></b> <button class="link" id="revMode">change</button></p>
    <div class="rev-step2" hidden>
    ${scoreBar()}
    
    <input type="text" id="revX" maxlength="300" placeholder="Quick review (optional)" enterkeyhint="done" value="${esc(prev?.x || "")}">
    ${tvish ? `<div class="rev-ss"><small class="hint">Seasons you've watched</small><div class="ss-grid"><small class="hint">Loading seasons…</small></div></div>` : ""}
    <label class="rev-d">${K(m).on} <input type="date" id="revD" value="${opts.log ? today : prev?.d || today}" max="${today}"></label>
    ${prev && !tvish ? `<small class="hint rev-rw"${opts.log || prev.old ? "" : " hidden"}>↻ You've logged this before, so this counts as a rewatch. Your earlier watch stays on your wall.</small>` : ""}
    ${m && s.members.size > 1 && !prev ? `<div class="rev-rec"><small class="hint">👍 Recommend it to the club?</small><div class="wl-views rec-to"><button class="chip${opts.rec ? "" : " on"}" data-rec="">No</button><button class="chip${opts.rec ? " on" : ""}" data-rec="*">Yes, recommend</button></div><small class="hint">📨 Or send it to just one friend:</small><div class="wl-views rec-to">${[...s.members.entries()].filter(([id]) => id !== me.id).map(([id, x]) => `<button class="chip" data-recsend="${esc(id)}">${esc(x.name)}</button>`).join("")}</div></div>` : ""}
    <button class="primary" id="revSave">Save</button></div>${prev && !opts.log && !tvish ? `<button class="link" id="revAgain">↻ ${K(m).again}</button>` : ""}${prev ? `<button class="link" id="revUn">Mark as not ${K(m).v.toLowerCase()}</button>` : ""}</div></div>`);
  // Opened from a title sheet: it takes that window's place, so there is no second window popping up.
  if (opts.host?.isConnected) { const sh = bg.querySelector(".sheet"); sh.classList.add("swap-in"); opts.host.querySelector(".sheet").replaceWith(sh); bg = opts.host; } else document.body.appendChild(bg);
  if (tvish) M.tm(`/tv/${m.i}`).then(j => {
    const list = (j.seasons || []).map(x => x.season_number).filter(n => n > 0);
    const n = list.length ? list : Array.from({ length: j.number_of_seasons || 0 }, (_, i) => i + 1);
    const grid = bg.querySelector(".ss-grid"); if (!grid) return;
    grid.innerHTML = n.length ? n.map(k => `<button class="ss${picked.has(k) ? " on" : ""}" data-ss="${k}">S${k}</button>`).join("") + (n.length > 1 ? `<button class="link" data-ssall>all</button>` : "") : `<small class="hint">No season list for this one.</small>`;
    grid.querySelectorAll("[data-ss]").forEach(b => b.onclick = () => { const k = +b.dataset.ss; picked.has(k) ? picked.delete(k) : picked.add(k); b.classList.toggle("on", picked.has(k)); });
    grid.querySelector("[data-ssall]")?.addEventListener("click", () => { n.forEach(k => picked.add(k)); grid.querySelectorAll("[data-ss]").forEach(b => b.classList.add("on")); });
  }).catch(() => { const g = bg.querySelector(".ss-grid"); if (g) g.innerHTML = `<small class="hint">Couldn't load the seasons.</small>`; });
  // Step 1: when did you watch it? Step 2 (stars, review, seasons, recommend) only shows after that choice.
  let old = false, again = !!opts.log; const recTo = new Set(opts.rec ? ["*"] : []), recSend = new Set();
  bg.querySelectorAll("[data-recsend]").forEach(b => b.onclick = () => { const id = b.dataset.recsend; recSend.has(id) ? recSend.delete(id) : recSend.add(id); b.classList.toggle("on", recSend.has(id)); });
  bg.querySelectorAll("[data-rec]").forEach(b => b.onclick = () => { const id = b.dataset.rec;
    if (!id) recTo.clear(); else if (id === "*") { recTo.clear(); recTo.add("*"); } else { recTo.delete("*"); recTo.has(id) ? recTo.delete(id) : recTo.add(id); }
    bg.querySelectorAll("[data-rec]").forEach(c => c.classList.toggle("on", c.dataset.rec === "" ? !recTo.size : recTo.has(c.dataset.rec))); });
  const step = o => {
    old = o; bg.querySelector(".rev-pick").hidden = true; bg.querySelector(".rev-step2").hidden = false;
    const md = bg.querySelector(".rev-mode"); md.hidden = false; md.querySelector("b").textContent = old ? K(m).sb : K(m).jn;
    bg.querySelector(".rev-d").hidden = old; const rwl = bg.querySelector(".rev-rw"); if (rwl) rwl.hidden = old || !(again || prev?.old);
    
  };
  bg.querySelectorAll("[data-when]").forEach(b => b.onclick = () => step(b.dataset.when === "old"));
  bg.querySelector("#revMode").onclick = () => { bg.querySelector(".rev-pick").hidden = false; bg.querySelector(".rev-step2").hidden = true; bg.querySelector(".rev-mode").hidden = true; };
  bg.querySelector("#revSave").onclick = () => save(true);
  bg.querySelector("#revAgain")?.addEventListener("click", e => { again = true; e.currentTarget.remove(); bg.querySelector("h3").textContent = name; bg.querySelector("#revD").value = today; bg.querySelector("#revX").value = ""; score = 0; paintStars(bg, 0); step(false); });
  if (opts.now) step(false); else if (opts.old && !prev) step(true); else if (prev) step(opts.log ? false : !!prev.old);
  bg.querySelector("#revUn")?.addEventListener("click", () => { bg.remove(); act("saw", { sk, v: 0 }); });
  const save = (withReview) => {
    const x = withReview ? bg.querySelector("#revX").value.trim().slice(0, 300) : "", sc = withReview ? score : 0;
    const rec = recTo.size > 0, d = bg.querySelector("#revD").value || today, rw = !old && !!prev && !tvish && (again || !!prev.old);
    bg.remove();
    const from = prev || old ? [] : s.sugs.filter(g => skOf(g.m) === sk && g.a !== me.id && sugTo(s, g).includes(me.id));
    const ss = {}; for (const k of picked) ss[k] = prev?.ss && k in prev.ss ? prev.ss[k] : old ? "" : d;
    const news = from.length ? { to: [...new Set(from.map(g => g.a))], title: `${me.name} ${K(m || {}).v.toLowerCase()} ${name}${sc ? " " + starStr(sc, true) : ""}`, body: x || `Your recommendation${from.length > 1 ? "s" : ""} worked.` } : null;
    const sr = {}; for (const k of picked) if (prev?.sr?.[k]) sr[k] = prev.sr[k];
    const keepUndated = prev && !again && !old && !prev.d && !prev.old && d === today;
    act("saw", { sk, v: 1, ...(Object.keys(sr).length ? { sr } : {}), ...(rw ? { rw: 1 } : {}), ...(old ? { old: 1 } : keepUndated ? (prev.imp ? { imp: 1 } : {}) : prev?.imp && !again && d === prev.d ? { d, imp: 1, ...(prev.wd ? { wd: 1 } : {}) } : { d }), ...(picked.size ? { ss } : {}), ...(sc ? { s: sc } : {}), ...(x ? { x } : {}), ...(m ? { m: { t: m.t, i: m.i, n: m.n, y: m.y, p: m.p } } : {}) }, news);
    // Cancel my "Still on for…?" nudges for this title: an empty recipient list makes the sender drop it.
    for (const g of s.sugs.filter(g => skOf(g.m) === sk && accAt(s, g, me.id))) window.MarqueePush?.send({ to: [], id: `acc_${g.id}_${me.id}`.replace(/[^\w]/g, "").slice(0, 60), title: "-", body: "" });
    // Recommend: it goes to the whole club, as a 👍 tip on everyone's wall.
    if (rec && m) {
      const s2 = derive(active().id), to = ["*"];
      const others = realIds(s2).filter(id => id !== me.id && !s2.saw[sk]?.get(id)?.v);
      act("sug", { m, to, d: iso(new Date()), wk: 0 }, others.length ? { to: others, title: `${me.name} recommends ${m.n}${sc ? " " + starStr(sc, true) : ""}`, body: x || "Watched it and says you should too." } : null);
      M.toast(`Recommended ${m.n} to the club.`);
    }
    if (recSend.size && m) { const to = [...recSend];
      act("sug", { m, to, pv: 1, d: iso(new Date()), wk: 0 }, { to: to.filter(id => !id.startsWith("demo_")), title: `${me.name} sent you ${m.n}${sc ? " " + starStr(sc, true) : ""}`, body: x || "Just for you." });
      if (!rec) M.toast(`Sent ${m.n} to ${to.map(id => s.members.get(id)?.name).join(", ")}.`); }
    if (m && (sc || x) && !old) {
      const t = el(`<div class="post-offer"><span>Saved. Share it on Instagram?</span><button class="primary">Make a post</button><button class="link" aria-label="No thanks">✕</button></div>`);
      document.body.appendChild(t); const bye = () => t.remove(); setTimeout(bye, 9000);
      t.querySelector(".link").onclick = bye;
      t.querySelector(".primary").onclick = () => { bye(); titleSheet?.remove(); M.open(m.t, m.i, m.n, { rating: sc ? sc * 2 : null, take: x }); };
    }
  };
  wireScore(bg, () => score, v => { score = v; });
  bg.querySelector("#revX").addEventListener("keydown", e => { if (e.key === "Enter" && !e.isComposing) save(true); });
  bg.addEventListener("click", e => { if (e.target === bg) bg.remove(); });
  if (score) paintStars(bg, score);
}
// Titles on your Personal watchlist that are also marked as seen: one of the two is wrong, so let the person pick per title.
const seenClash = s => [...s.wl.values()].filter(w => w.adders.has(me.id) && !Object.values(s.picks).some(p => key(p) === key(w.m)) && (x => !!x?.v && (!x.m || key(x.m) === key(w.m)))(sawMap(s, w.m)?.get(me.id))).sort((a, b) => a.m.n.localeCompare(b.m.n));
function openSeenClash() {
  const draw = () => {
    const s = derive(active().id), list = seenClash(s);
    if (!list.length) { bg.remove(); M.toast("All sorted. Up next only has titles you haven't seen."); render(); return; }
    bg.querySelector(".clash-list").innerHTML = list.map(w => { const x = sawMap(s, w.m).get(me.id), how = x.imp ? "imported" : x.old ? "marked seen before" : x.d ? `logged ${x.d}` : "marked watched";
      return `<div class="clash-i">${poster(coverOf(w.m), "w92")}<div class="body"><b>${esc(w.m.n)}${w.m.y ? ` <small>${esc(w.m.y)}</small>` : ""}</b><small class="hint">${esc(how)}${x.s ? ` · ${starStr(x.s, true)}` : ""}${x.x ? ` · “${esc(x.x.slice(0, 40))}”` : ""}</small>
        <div class="clash-b"><button class="primary" data-cnot="${esc(key(w.m))}">Never seen it</button><button data-cseen="${esc(key(w.m))}">I've seen it</button></div></div></div>`; }).join("");
    bg.querySelector(".clash-n").textContent = `${list.length} to check`;
    bg.querySelectorAll("[data-cnot]").forEach(b => b.onclick = () => { const w = list.find(w => key(w.m) === b.dataset.cnot); act("saw", { sk: skOf(w.m), v: 0, m: w.m }); setTimeout(draw, 60); });
    bg.querySelectorAll("[data-cseen]").forEach(b => b.onclick = () => { const w = list.find(w => key(w.m) === b.dataset.cseen); act("wldrop", { m: w.m }); setTimeout(draw, 60); });
  };
  const bg = el(`<div class="sheet-bg"><div class="sheet" role="dialog" aria-label="Check Up next">
    <h3>Seen or not?</h3><small class="hint">These are on Up next but also marked as seen. <b>Never seen it</b> removes the seen mark and keeps it on your list. <b>I've seen it</b> takes it off your list and keeps it in Seen before. <span class="clash-n"></span></small>
    <div class="clash-list"></div><button data-x>Close</button></div></div>`);
  document.body.appendChild(bg); bg.addEventListener("click", e => { if (e.target === bg || e.target.closest("[data-x]")) bg.remove(); }); draw();
}
document.addEventListener("click", e => { if (e.target.closest?.("[data-clash]")) openSeenClash(); });
// After ticking a poster as seen in a list: a few seconds to undo an accidental tap.
function undoOffer(text, undo) {
  document.querySelectorAll(".undo-offer").forEach(x => x.remove());
  const t = el(`<div class="post-offer undo-offer"><span>${esc(text)}</span><button class="primary">Undo</button></div>`);
  document.body.appendChild(t); const bye = () => t.remove(); setTimeout(bye, 6000);
  t.querySelector(".primary").onclick = () => { bye(); undo(); };
}
// Hover card (PC): more about a title when the mouse rests on a row in Watched or Seen before.
(() => {
  if (!matchMedia("(hover: hover) and (pointer: fine)").matches) return;
  let card = null, timer = 0, cur = null;
  const hide = () => { clearTimeout(timer); cur = null; card?.remove(); card = null; };
  const place = (row) => { if (!card) return; const r = row.getBoundingClientRect(), w = card.offsetWidth, h = card.offsetHeight;
    let x = r.right + 12; if (x + w > innerWidth - 8) x = Math.max(8, r.left - w - 12);
    const y = Math.min(Math.max(8, r.top + r.height / 2 - h / 2), innerHeight - h - 8); card.style.left = x + "px"; card.style.top = y + "px"; };
  document.addEventListener("mouseover", e => {
    const row = e.target.closest?.(".mw-i[data-open], .wl-row[data-open]"); if (row === cur) return; hide(); if (!row || !lastState) return; cur = row;
    timer = setTimeout(() => {
      const m = findTitle(lastState, row.dataset.open); if (!m || cur !== row) return;
      card = el(`<div class="hov-card" role="tooltip">${m.p ? `<img src="${esc(imgUrl(m.p, "w342"))}" alt="">` : ""}<div class="hov-b"><b>${esc(m.n)}${m.y ? ` <small>${esc(m.y)}</small>` : ""}</b><small class="hint hov-f">${K(m).l}</small><small class="hint">Loading…</small></div></div>`);
      document.body.appendChild(card); place(row);
      titleInfo(m).then(i => { if (!card || cur !== row || !i) return; const b = card.querySelector(".hov-b");
        b.innerHTML = `<b>${esc(m.n)}${m.y ? ` <small>${esc(m.y)}</small>` : ""}</b>
          <small class="hint hov-f">${[K(m).l, i.genres, i.len].filter(Boolean).map(esc).join(" · ")}</small>
          ${i.rate ? `<span class="hov-r">${rateRing(+i.rate)} <small class="hint">on ${esc(i.src || "TMDB")}</small></span>` : ""}
          ${i.by ? `<small>${K(m).by} <b>${esc(i.by)}</b></small>` : ""}
          ${i.cast ? `<small class="hint">${i.castL || "With"} ${esc(i.cast)}</small>` : ""}
          ${i.plot ? `<p class="hov-p">${esc(i.plot)}</p>` : ""}`; place(row); });
    }, 300);
  });
  document.addEventListener("scroll", hide, true);
})();
// Reviews of my suggestions that I haven't looked at yet.
const revReadKey = id => "marqueeRevRead_" + id;
function newReviews(s) {
  const since = LS.get(revReadKey(active().id), 0), out = [];
  for (const g of s.sugs.filter(g => g.a === me.id)) for (const id of sugTo(s, g)) {
    const x = sawMap(s, g.m)?.get(id);
    if (x?.v && x.at > since && x.at > g.at && !out.some(o => o.id === id && o.m.n === g.m.n)) out.push({ id, name: x.name, m: g.m, s: x.s, x: x.x, at: x.at });
  }
  return out.sort((a, b) => b.at - a.at);
}

function openSeen(s, movie) {
  let score = s.round(s.cur).seen.get(me.id)?.s || 0;
  const bg = el(`<div class="sheet-bg"><div class="sheet" role="dialog" aria-label="Rate it">
    <h3>How was ${esc(movie.n)}?</h3>
    ${scoreBar()}
    <input type="text" id="seenSay" maxlength="600" placeholder="First thoughts for the group (optional)">
    <button class="primary" id="seenGo">Done</button><button id="seenCancel">Cancel</button></div></div>`);
  document.body.appendChild(bg);
  const close = () => bg.remove();
  bg.addEventListener("click", e => { if (e.target === bg) close(); });
  bg.querySelector("#seenCancel").onclick = close;
  wireScore(bg, () => score, v => { score = v; });
  bg.querySelector("#seenGo").onclick = async () => {
    const x = bg.querySelector("#seenSay").value.trim(); close();
    await act("seen", { s: score });
    if (x) act("say", { x }, { title: `${me.name} on ${movie.n}`, body: x.slice(0, 200) });
  };
}

// ---------- start ----------
async function refresh() { const c = active(); if (!me || !c) return; const fresh = await pull(c.id); if (fresh.length) render(); }
render();
live();
refresh();
loadCine(); loadKp();
// Take back one of my own suggestions (For you › You suggested, and the title sheet).
document.addEventListener("click", e => {
  const b = e.target.closest("[data-sugdrop]"); if (!b || !lastState) return;
  e.stopPropagation(); const ids = b.dataset.sugdrop.split(","), gs = lastState.sugs.filter(x => ids.includes(x.id)), g = gs[0]; if (!g) return;
  if (g.a !== me.id) { actMany(gs.map(x => ["sugdrop", { sg: x.id }]), null); M.toast(`Removed ${g.m.n} from your recommendations.`); return; } // only hides it for me
  act("sugdrop", { sg: g.id }); M.toast(`Took back your recommendation of ${g.m.n}.`);
  if (titleSheet && b.closest(".title-sheet")) { titleSheet.remove(); setTimeout(() => openTitle(derive(active().id), g.m), 60); }
}, true);
// Accept buttons (For you rows and the title sheet).
document.addEventListener("click", e => {
  const b = e.target.closest("[data-acc]"); if (!b || !lastState) return;
  e.stopPropagation(); const g = lastState.sugs.find(x => x.id === b.dataset.acc); if (!g) return;
  acceptSug(lastState, g); if (titleSheet && b.closest(".title-sheet")) { titleSheet.remove(); setTimeout(() => openTitle(derive(active().id), g.m), 60); }
}, true);
// One tap handler for every "Seen it?" tag, wherever it is drawn.
document.addEventListener("click", e => {
  const b = e.target.closest("[data-saw]"); if (!b || !lastState) return;
  e.stopPropagation();
  const mine = !!lastState.saw[b.dataset.saw]?.get(me.id)?.v;
  if (mine && !isTv(titleBySk(lastState, b.dataset.saw) || {})) act("saw", { sk: b.dataset.saw, v: 0 }); else openReview(lastState, b.dataset.saw);
}, true);
// Quietly keep the other clubs topped up too.
clubs().filter(c => c.id !== active()?.id).forEach(c => pull(c.id));
setInterval(() => { if (document.visibilityState === "visible") refresh(); }, 120000);
document.addEventListener("visibilitychange", () => { live(); if (document.visibilityState === "visible") refresh(); });
// The account sync wrote newer data (another device's clubs, list, history): fold it in and redraw.
addEventListener("marquee-synced", e => {
  const keys = e.detail || [];
  if (keys.includes("marqueeClubMe")) me = LS.get("marqueeClubMe", me);
  if (keys.includes("marqueeClubActive") || !active()) activeId = LS.get("marqueeClubActive", activeId);
  for (const k of keys) if (k.startsWith("marqueeClubEv_")) { foldIn(store[k.slice(evKey("").length)] ||= {}, LS.get(k, {})); }
  live(); render();
});
$("nav").addEventListener("click", e => { if (e.target.closest("[data-view=club], [data-view=cine]")) { markRead(); render(); } });

// While a sheet is open the page behind it is frozen where it was, so a sheet (and its search box) always opens at the top, not scrolled down with the page.
(() => {
  let y = 0, locked = false;
  const sync = () => {
    const open = !!document.querySelector("body > .sheet-bg");
    if (open && !locked) { y = window.scrollY; locked = true; Object.assign(document.body.style, { position: "fixed", top: `-${y}px`, left: "0", right: "0" }); }
    else if (!open && locked) { locked = false; Object.assign(document.body.style, { position: "", top: "", left: "", right: "" }); window.scrollTo(0, y); }
  };
  new MutationObserver(recs => { // a sheet that replaces another one at once (a list redrawing after a tick) appears without sliding in again
    if (recs.some(r => [...r.removedNodes].some(n => n.classList?.contains("sheet-bg")))) recs.forEach(r => r.addedNodes.forEach(n => n.classList?.contains("sheet-bg") && n.classList.add("still")));
    sync(); }).observe(document.body, { childList: true });
})();
