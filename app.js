"use strict";
/* Heard: an album log. Data lives in this browser (localStorage); album info comes from Deezer. */

const KEY = "sleeves-v1"; // the old name, kept so albums already logged still load
const PLAYED_ON = ["Speakers", "Headphones", "Earbuds", "Studio monitors", "Car stereo", "Phone or laptop"];
const FORMATS = ["Vinyl", "CD", "Cassette", "Streaming", "Digital files", "Radio"];
const PLACES = ["Home", "Work", "Car", "Train or bus", "Outside", "Friend's place"];
const DOING = ["Just listening", "Working", "Cooking", "Cleaning", "Walking", "Driving", "Exercising", "With friends", "Falling asleep"];
const FOUND = ["Friend", "Family", "Streaming app", "Social media", "Review or article", "Radio", "Live show", "Film or TV", "Record shop", "Already a fan"];
const ORDINALS = ["First", "Second", "Third", "Fourth", "Fifth", "Sixth", "Seventh", "Eighth", "Ninth", "Tenth"];

const $ = (s) => document.querySelector(s);
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));

function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (k === "style") Object.assign(el.style, v);
    else if (k === "class") el.className = v;
    else if (k in el && k !== "list") el[k] = v;
    else el.setAttribute(k, v);
  }
  el.append(...kids.flat().filter((k) => k != null && k !== false));
  return el;
}

/* ---------- data ---------- */

let state = load();

function blank() { return { version: 1, albums: [], dismissed: [], profile: { name: "", bio: "", photo: "" }, layouts: {}, share: null }; }

// What other people can see of a log, once there's an account. null means not decided yet, which shares only reviews.
function shareKinds() {
  return { when: "Dates and times", place: "Where you listened", doing: "What you were doing", gear: "What you played it on", found: "How you heard about it", review: "Your reviews" };
}
function cleanShare(raw) {
  return raw && typeof raw === "object" ? Object.fromEntries(Object.keys(shareKinds()).map((k) => [k, raw[k] === true])) : null;
}

function load() {
  try { return clean(JSON.parse(localStorage.getItem(KEY))) || blank(); }
  catch { return blank(); }
}

// Keeps only the fields we know, so an edited or damaged backup can't break the page.
function clean(raw) {
  if (!raw || !Array.isArray(raw.albums)) return null;
  const str = (v) => (typeof v === "string" ? v : "");
  const albums = raw.albums.filter((a) => a && a.title && Array.isArray(a.listens)).map((a) => ({
    id: /^[\w-]+$/.test(a.id) ? String(a.id) : uid(),
    deezerId: Number(a.deezerId) || null,
    artistId: Number(a.artistId) || null,
    title: String(a.title), artist: str(a.artist), year: str(a.year),
    cover: /^(https:\/\/|data:image\/)/.test(a.cover) ? a.cover : "",
    heardBefore: !!a.heardBefore,
    hidden: !!a.hidden, // only you can see it
    review: str(a.review),
    foundVia: str(a.foundVia),
    recs: Array.isArray(a.recs) ? names(a.recs.filter((n) => typeof n === "string").join(",")) : [],
    listens: a.listens.filter(Boolean).map((l) => ({
      id: str(l.id) || uid(),
      rating: l.rating == null ? null : clamp(Number(l.rating) || 1, 1, 10), // null: saved without a rating
      thinking: l.rating == null && !!l.thinking, // means to rate it later
      date: /^\d{4}-\d\d-\d\d$/.test(l.date) ? l.date : "",
      time: /^\d\d:\d\d$/.test(l.time) ? l.time : "",
      playedOn: str(l.playedOn), format: str(l.format), place: str(l.place), doing: str(l.doing),
      created: Number(l.created) || 0,
    })),
  })).filter((a) => a.listens.length);
  const p = raw.profile || {};
  const profile = { name: str(p.name), bio: str(p.bio), photo: /^data:image\/png;base64,/.test(p.photo) ? p.photo : "" };
  return { version: 1, albums, dismissed: Array.isArray(raw.dismissed) ? raw.dismissed.map(String) : [], profile, layouts: cleanLayouts(raw.layouts, albums), share: cleanShare(raw.share) };
}

// Hand-made arrangements, one for wide screens and one for phones. u is the grid unit as a share of
// the wall's width; spots holds each cover's centre in those units, so it all scales together.
function cleanLayouts(raw, albums) {
  const out = {};
  for (const mode of ["wide", "narrow"]) {
    const l = raw?.[mode];
    if (!l || !(l.u > .005 && l.u < .1) || !l.spots) continue;
    out[mode] = { u: l.u, spots: {}, packed: typeof l.packed === "string" ? l.packed : "" };
    for (const { id } of albums) {
      const p = l.spots[id];
      if (Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1])) out[mode].spots[id] = [p[0], p[1]];
    }
  }
  return out;
}

function save() {
  try { localStorage.setItem(KEY, JSON.stringify(state)); saved(); return true; }
  catch { toast("Your browser is out of space, so that wasn't saved. Download a backup and remove some uploaded covers."); return false; }
}

// Oldest first. Listens with no date are assumed to come before the dated ones.
function sorted(album) {
  const key = (l) => (l.date ? l.date + "T" + (l.time || "12:00") : "");
  return [...album.listens].sort((a, b) => (key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : a.created - b.created));
}
// The wall uses how you feel about it now: the rating from the latest listen that has one, or null.
const rating = (album) => sorted(album).filter((l) => l.rating != null).at(-1)?.rating ?? null;
// The latest listen, if its rating is still being decided.
const undecided = (album) => { const l = sorted(album).at(-1); return l.thinking ? l : null; };
const noRating = (thinking) => (thinking ? "Still thinking" : "Not rated");
const byId = (id) => state.albums.find((a) => a.id === id);

function listenName(album, i) {
  if (album.heardBefore) return `Logged listen ${i + 1}`;
  return (ORDINALS[i] || `${i + 1}th`) + " listen";
}

// "@ana, @leo" or "ana, leo" or "@ana @leo" -> ["ana", "leo"]. A function declaration, since load() needs it early.
function names(text) {
  const seen = new Set();
  return text.split(/,|\s+(?=@)/).map((n) => n.trim().replace(/^@+/, "").trim().slice(0, 40))
    .filter((n) => n && !seen.has(n.toLowerCase()) && seen.add(n.toLowerCase())).slice(0, 30);
}

const norm = (s) => s.toLowerCase()
  .replace(/[([][^)\]]*(deluxe|remaster|edition|expanded|explicit|anniversary|bonus|version)[^)\]]*[)\]]/g, "")
  .normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const sameKey = (a) => norm(a.title) + "|" + norm(a.artist);
const findLogged = (a) => state.albums.find((b) => (a.deezerId && b.deezerId === a.deezerId) || sameKey(a) === sameKey(b));

/* ---------- dates ---------- */

const pad = (n) => String(n).padStart(2, "0");
const today = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const nowTime = (d = new Date()) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
function toDate(l) {
  const [y, m, d] = l.date.split("-").map(Number);
  const [hh, mm] = (l.time || "12:00").split(":").map(Number);
  return new Date(y, m - 1, d, hh, mm);
}
function when(l, opts = { weekday: "short", day: "numeric", month: "short", year: "numeric" }) {
  if (!l.date) return "Date forgotten";
  const d = toDate(l);
  return d.toLocaleDateString(undefined, opts) + (l.time ? ", " + d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" }) : "");
}
const details = (l) => [l.format, l.playedOn, l.place, l.doing].filter(Boolean).join(", ");

/* ---------- Deezer (JSONP, because its API sends no CORS headers) ---------- */

let jsonpN = 0;
function deezer(path, params = {}) {
  return new Promise((resolve, reject) => {
    const cb = `__dz${++jsonpN}`;
    const s = document.createElement("script");
    const done = (fn, v) => { clearTimeout(t); s.remove(); window[cb] = () => {}; fn(v); };
    const t = setTimeout(() => done(reject, new Error("timeout")), 10000);
    window[cb] = (r) => (r && !r.error ? done(resolve, r) : done(reject, new Error("deezer")));
    s.onerror = () => done(reject, new Error("network"));
    s.src = `https://api.deezer.com/${path}?${new URLSearchParams({ ...params, output: "jsonp", callback: cb })}`;
    document.head.append(s);
  });
}
const fromDeezer = (d, artist = d.artist) => ({
  id: "dz" + d.id, deezerId: d.id, artistId: artist?.id || null, title: d.title, artist: artist?.name || "",
  year: (d.release_date || "").slice(0, 4), cover: d.cover_big || "", heardBefore: false, review: "", listens: [],
});

/* ---------- covers ---------- */

function cover(album, px = 250) {
  if (!album.cover) return h("div", { class: "cover" }, h("span", {}, album.title));
  const size = px * Math.min(devicePixelRatio || 1, 2) > 260 ? "500x500" : "250x250";
  const img = h("img", { class: "cover", alt: "", src: album.cover.replace("/500x500-", `/${size}-`), draggable: false });
  img.addEventListener("error", () => img.replaceWith(cover({ title: album.title })), { once: true });
  return img;
}

/* ---------- discs: 1-bit records and CDs, drawn pixel by pixel ---------- */

const BAYER = [0, 32, 8, 40, 2, 34, 10, 42, 48, 16, 56, 24, 50, 18, 58, 26, 12, 44, 4, 36, 14, 46, 6, 38, 60, 28, 52, 20, 62, 30, 54, 22,
  3, 35, 11, 43, 1, 33, 9, 41, 51, 19, 59, 27, 49, 17, 57, 25, 15, 47, 7, 39, 13, 45, 5, 37, 63, 31, 55, 23, 61, 29, 53, 21];
const calm = matchMedia("(prefers-reduced-motion: reduce)");

// spin: rotation of the disc. light: angle of the reflection. tx, ty: tilt in radians.
function drawDisc(canvas, kind, { spin = 0, light = -.9, tx = 0, ty = 0 } = {}) {
  const n = canvas.width, g = canvas.getContext("2d"), img = g.createImageData(n, n), px = img.data;
  const cx = Math.cos(tx), cy = Math.cos(ty);
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const x = ((i + .5) / n * 2 - 1) / cy, y = ((j + .5) / n * 2 - 1) / cx, d = Math.hypot(x, y);
    if (d > 1) continue;
    const a = Math.atan2(y, x), own = a - spin, glare = Math.abs(Math.cos(a - light));
    let v;
    if (kind === "cd") {
      if (d < .13) continue;
      const ring = d > .97 || d < .16 || (d > .33 && d < .35);
      if (ring) v = 0;
      else if (d < .33) v = d > .22 && d < .28 && Math.sin(own * 26) > .1 && Math.cos(own) > -.3 ? 0 : 1;
      else v = .93 - .75 * glare ** 5 * (.5 + .5 * Math.cos((a - light) * 9 + d * 3)) - .25 * Math.abs(Math.sin(a - light)) ** 24;
    } else {
      if (d < .035) continue;
      if (d < .34) v = d > .32 ? 0 : d < .07 ? 0 : Math.sin(own) > 0 ? 1 : (d > .15 && d < .25 ? 1 : 0);
      else {
        const gap = [.46, .59, .7, .84].some((t) => Math.abs(d - t) < .007);
        const groove = .75 + .25 * Math.sin(d * 150);
        v = .04 + (.95 * glare ** 22 + .3 * Math.abs(Math.cos(a - light - .5)) ** 40) * groove + (gap ? .22 : 0) + .03 * Math.sin(own * 2 + d * 9);
        if (d > .985) v = 1;
      }
    }
    const k = (j * n + i) * 4, on = v > (BAYER[(j % 8) * 8 + i % 8] + .5) / 64 ? 255 : 0;
    px[k] = px[k + 1] = px[k + 2] = on; px[k + 3] = 255;
  }
  g.putImageData(img, 0, 0);
}

function spinningDisc(kind, n, tilts) {
  const c = h("canvas", { class: "disc", width: n, height: n, "aria-hidden": "true" });
  let mx = 0, my = 0, tx = tilts ? .5 : 0, ty = 0, light = -.9, last = 0;
  const frame = (t = 0) => drawDisc(c, kind, { spin: t / 900, light, tx, ty });
  frame();
  if (calm.matches) return c;
  const move = (e) => { mx = e.clientX / innerWidth * 2 - 1; my = e.clientY / innerHeight * 2 - 1; };
  addEventListener("pointermove", move);
  requestAnimationFrame(function tick(t) {
    if (!c.isConnected) return removeEventListener("pointermove", move);
    requestAnimationFrame(tick);
    if (t - last < 40) return;
    last = t;
    if (tilts) { tx += (.45 - my * .55 - tx) * .12; ty += (mx * .6 - ty) * .12; }
    light += (-.9 + mx * .8 - light) * .12;
    frame(t);
  });
  return c;
}

const lastFormat = (a) => sorted(a).at(-1).format;
const discKind = (a) => (lastFormat(a) === "CD" ? "cd" : "vinyl");

/* ---------- black on white, or the other way round ---------- */

const LOOK = "sleeves-look";
const look = (() => { try { return JSON.parse(localStorage.getItem(LOOK)) || {}; } catch { return {}; } })();
function applyLook() {
  for (const k of ["invert", "mono"]) {
    document.documentElement.toggleAttribute("data-" + k, !!look[k]);
    $("#" + k).setAttribute("aria-pressed", String(!!look[k]));
  }
}
for (const k of ["invert", "mono"]) $("#" + k).addEventListener("click", () => {
  look[k] = !look[k]; applyLook();
  try { localStorage.setItem(LOOK, JSON.stringify(look)); } catch { /* just won't be remembered */ }
});
applyLook();

/* ---------- the wall ---------- */

// Side length in grid units: a 1 is 2 units, a 10 is 13.
const MAX = 13;
// Unrated albums get a modest fixed size.
const span = (r) => r == null ? 5 : Math.round(2 + 11 * ((r - 1) / 9) ** 1.2);

// Biggest first. Each cover takes the free spot closest to the centre, or on narrow
// screens (no room either side of a big cover) the highest free spot.
function pack(sizes, cols, aspect, fromTop) {
  const area = sizes.reduce((n, s) => n + s * s, 0);
  const rows = Math.ceil((area / cols) * 2.5 + MAX * 4);
  const taken = new Uint8Array(cols * rows), cx = cols / 2, cy = rows / 2, out = [];
  const free = (x, y, s) => {
    if (taken[y * cols + x] || taken[(y + s - 1) * cols + x + s - 1]) return false;
    for (let j = y; j < y + s; j++) for (let i = x; i < x + s; i++) if (taken[j * cols + i]) return false;
    return true;
  };
  for (const s of sizes) {
    let best = null, bd = Infinity;
    for (let y = 0; y <= rows - s; y++) for (let x = 0; x <= cols - s; x++) {
      const d = fromTop ? y * cols + x : ((x + s / 2 - cx) / aspect) ** 2 + (y + s / 2 - cy) ** 2;
      if (d < bd && free(x, y, s)) { bd = d; best = { x, y, s }; }
    }
    for (let j = best.y; j < best.y + s; j++) taken.fill(1, j * cols + best.x, j * cols + best.x + s);
    out.push(best);
  }
  return out;
}

function arrange(sizes, W, H) {
  const area = sizes.reduce((n, s) => n + s * s, 0);
  const min = W < 720 ? 13 : 18;
  const u = clamp(Math.sqrt((W * H * .7) / Math.max(area, 1)), min, Math.min(W / MAX, H / MAX, 34));
  const unit = Math.max(u, Math.min(min, W / MAX));
  const cols = Math.max(MAX, Math.floor(W / unit));
  const spots = pack(sizes, cols, clamp(W / H, .6, 2), W < 720);
  const top = Math.min(...spots.map((p) => p.y)), bottom = Math.max(...spots.map((p) => p.y + p.s));
  const left = Math.min(...spots.map((p) => p.x)), right = Math.max(...spots.map((p) => p.x + p.s));
  const dx = (W - (right - left) * unit) / 2;
  return { height: (bottom - top) * unit, spots: spots.map((p) => ({ left: dx + (p.x - left) * unit, top: (p.y - top) * unit, size: p.s * unit })) };
}

const tiles = new Map();
const layoutMode = (W) => (W < 720 ? "narrow" : "wide");
const place = (el, p) => Object.assign(el.style, { left: p.left + "px", top: p.top + "px", width: p.size + "px", height: p.size + "px" });

// Rects are { x, y, s }. Touching is fine; overlapping by more than a hair is not.
const hits = (a, b, eps) => a.x < b.x + b.s - eps && b.x < a.x + a.s - eps && a.y < b.y + b.s - eps && b.y < a.y + a.s - eps;

// The free position closest to where a cover already is. It always lies against some other cover's edge.
// Looks close by first: only covers within reach can block or bound a move that short.
function nearestGap(me, all, width, eps) {
  for (const reach of [me.s, me.s * 3, me.s * 9]) {
    const close = all.filter((o) => hits({ x: me.x - reach, y: me.y - reach, s: me.s + reach * 2 }, o, 0));
    const spot = gapAmong(me, close, width, eps, reach ** 2);
    if (spot) return spot;
  }
  return gapAmong(me, all, width, eps, Infinity);
}
function gapAmong(me, others, width, eps, bd) {
  const near = (home, list, max) => [...new Set([home, ...list])].filter((v) => v >= 0 && v <= max).sort((a, b) => Math.abs(a - home) - Math.abs(b - home));
  const xs = near(me.x, others.flatMap((o) => [o.x - me.s, o.x + o.s, o.x, o.x + o.s - me.s]), width - me.s + 1e-6);
  const ys = near(me.y, others.flatMap((o) => [o.y - me.s, o.y + o.s, o.y, o.y + o.s - me.s]), Infinity);
  let best = null;
  for (const x of xs) {
    const dx = (x - me.x) ** 2;
    if (dx >= bd) break;
    for (const y of ys) {
      const d = dx + (y - me.y) ** 2;
      if (d >= bd) break;
      if (!others.some((o) => hits({ x, y, s: me.s }, o, eps))) { bd = d; best = { x, y, s: me.s }; }
    }
  }
  return best;
}

// Keeps one cover still and works outwards from it, nudging each cover that is in the way.
function makeRoom(rects, held, width) {
  const eps = width * .0004, mid = (t) => [t.x + t.s / 2, t.y + t.s / 2], [hx, hy] = mid(rects[held]);
  const away = (t) => { const [x, y] = mid(t); return Math.hypot(x - hx, y - hy) - t.s / 2; };
  const out = [...rects], settled = [rects[held]];
  rects.map((_, i) => i).filter((i) => i !== held).sort((a, b) => away(rects[a]) - away(rects[b])).forEach((i) => {
    if (settled.some((o) => hits(rects[i], o, eps))) out[i] = nearestGap(rects[i], settled, width, eps);
    settled.push(out[i]);
  });
  return out;
}

// Makes room for the held cover, then pulls everything towards the middle until it all touches.
// Covers only ever slide closer to the centre, so your arrangement keeps its shape.
function cluster(rects, held, width) {
  const eps = width * .0004, all = makeRoom(rects, Math.max(0, held), width).map((t) => ({ ...t }));
  const rest = all.length > 1 && held >= 0 ? all.filter((_, i) => i !== held) : all;
  const mass = rest.reduce((n, t) => n + t.s ** 2, 0);
  const to = { x: width / 2, y: rest.reduce((n, t) => n + (t.y + t.s / 2) * t.s ** 2, 0) / mass };
  const far = (t) => Math.hypot(t.x + t.s / 2 - to.x, t.y + t.s / 2 - to.y);
  for (let pass = 0, moved = true; moved && pass < 60; pass++) {
    moved = false;
    for (const t of [...all].sort((a, b) => far(a) - far(b))) for (const [k, side] of [["y", "x"], ["x", "y"]]) {
      const gap = to[k] - t[k] - t.s / 2;
      let room = Math.abs(gap);
      for (const o of all) {
        if (o === t || t[side] >= o[side] + o.s - eps || o[side] >= t[side] + t.s - eps) continue;
        const between = gap > 0 ? o[k] - t[k] - t.s : t[k] - o[k] - o.s;
        if (between > -t.s / 2 - o.s / 2) room = Math.min(room, Math.max(0, between));
      }
      if (room > eps) { t[k] += Math.sign(gap) * room; moved = true; }
    }
  }
  const top = Math.min(...all.map((t) => t.y));
  for (const t of all) t.y -= top;
  return all;
}
let anchor = null; // id of the cover that just moved or changed size, so the others give way to it

// Covers go where they were put. Albums logged since then take the nearest gap.
function arrangeByHand(albums, layout, W, own = true) {
  const unit = layout.u * W, cols = Math.floor(1 / layout.u + .001), taken = [];
  const known = albums.filter(({ a }) => layout.spots[a.id]);
  const width = 1 / layout.u;
  for (const { a, r } of known) {
    const [x, y] = layout.spots[a.id], s = span(r);
    taken.push({ x: clamp(x - s / 2, 0, Math.max(0, width - s)), y: Math.max(0, y - s / 2), s });
  }
  const bottom = () => taken.reduce((n, t) => Math.max(n, t.y + t.s), 0);
  for (const { a, r } of albums) {
    if (layout.spots[a.id]) continue;
    const s = span(r), end = Math.ceil(bottom()), cx = cols / 2, cy = end / 2;
    let best = { x: 0, y: end }, bd = Infinity;
    for (let y = 0; y <= end; y++) for (let x = 0; x <= cols - s; x++) {
      const d = (x + s / 2 - cx) ** 2 + (y + s / 2 - cy) ** 2;
      if (d < bd && !taken.some((t) => x < t.x + t.s - .05 && t.x < x + s - .05 && y < t.y + t.s - .05 && t.y < y + s - .05)) { bd = d; best = { x, y }; }
    }
    taken.push({ ...best, s });
    known.push({ a, r });
  }
  // Close up again whenever a cover was moved, added, removed or resized.
  const packed = albums.map(({ a, r }) => a.id + ":" + span(r)).sort().join();
  if (layout.packed !== packed) {
    layout.spots = {};
    cluster(taken, known.findIndex(({ a }) => a.id === anchor), width).forEach((t, i) => { layout.spots[known[i].a.id] = [t.x + t.s / 2, t.y + t.s / 2]; });
    layout.packed = packed;
    if (own) save();
  }
  if (own) anchor = null;
  const spots = albums.map(({ a, r }) => {
    const [x, y] = layout.spots[a.id], size = span(r) * unit;
    return { left: clamp(x * unit - size / 2, 0, Math.max(0, W - size)), top: Math.max(0, y * unit - size / 2), size };
  });
  return { spots, height: Math.max(...spots.map((p) => p.top + p.size)) };
}

/* Searching the wall: only the matching covers stay, closed up together. The saved arrangement isn't touched. */
let query = "";
const plain = (t) => t.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
const matches = (a) => { const text = plain(`${a.title} ${a.artist}`); return plain(query).split(/\s+/).every((w) => text.includes(w)); };
const shownAlbums = () => (query ? state.albums.filter(matches) : state.albums);
function search(text) {
  query = text.trim();
  if ($("#find-q").value.trim() !== query) $("#find-q").value = query;
  sweeping = 0; clearTimeout(restTimer); zoomOut(); peek(null);
  drawWall();
  const n = shownAlbums().length;
  $("#find-n").textContent = !query ? "" : n ? `${n} album${n === 1 ? "" : "s"}` : "Nothing on your wall matches";
}
$("#find-q").addEventListener("input", (e) => search(e.target.value));
$("#find").addEventListener("submit", (e) => { e.preventDefault(); $("#find-q").blur(); }); // puts a phone's keyboard away
const wallRoom = () => Math.max(360, innerHeight - 160 - $("#find").offsetHeight);

function drawWall(still = false) {
  const wall = $("#wall"), none = !state.albums.length;
  wall.hidden = none;
  $("#empty").hidden = !none;
  for (const [id, el] of tiles) if (!byId(id)) { el.remove(); tiles.delete(id); }
  $("#rack").hidden = $("#mono").hidden = $("#find").hidden = none;
  $("#wall-view").classList.toggle("none", none);
  $("#export").hidden = none;
  if (none) return drawEmpty();
  $("#empty").replaceChildren();
  drawStack();

  const albums = shownAlbums().map((a) => ({ a, r: rating(a) })).sort((x, y) => y.r - x.r);
  const W = wall.clientWidth, H = wallRoom();
  const kept = new Set(albums.map(({ a }) => a.id));
  for (const [id, el] of tiles) { el.hidden = !kept.has(id); if (el.hidden) { el.spot = null; el.style.transform = ""; } }
  if (!albums.length) { wall.style.height = "0px"; wall.style.marginTop = ""; $("#tidy").hidden = true; return; }
  const byHand = !query && state.layouts[layoutMode(W)];
  let plan = null;
  if (byHand) try { plan = arrangeByHand(albums, byHand, W); } catch (e) { console.error(e); } // never leave the wall blank
  const { height, spots } = plan || arrange(albums.map((x) => span(x.r)), W, H);
  $("#tidy").hidden = !byHand;
  wall.classList.toggle("still", still);
  wall.style.height = Math.max(height, 0) + "px";
  const before = wall.getBoundingClientRect().top;
  wall.style.marginTop = H - height > 48 ? (H - height) / 2 + "px" : "";
  const jump = before - wall.getBoundingClientRect().top;
  if (jump && !still) { // the wall itself moved, so hold the covers in place on screen and let them glide
    wall.classList.add("still");
    for (const el of tiles.values()) if (el.spot) el.style.top = el.spot.top + jump + "px";
    wall.offsetWidth;
    wall.classList.remove("still");
  }
  albums.forEach(({ a, r }, i) => {
    const p = spots[i];
    let el = tiles.get(a.id);
    if (!el) {
      el = h("a", { class: "tile" + (still ? "" : " new"), draggable: false, href: "#/album/" + a.id });
      tiles.set(a.id, el);
      place(el, p);
    }
    const px = p.size > 130 ? 500 : 130;
    if (el.dataset.px !== String(px)) { el.replaceChildren(cover(a, px)); el.dataset.px = px; }
    el.setAttribute("aria-label", `${a.title} by ${a.artist || "unknown artist"}, ${r == null ? "not rated" : "rated " + r}${undecided(a) ? ", still thinking about the rating" : ""}`);
    el.dataset.id = a.id;
    el.album = a;
    el.classList.toggle("undecided", !!undecided(a));
    wall.append(el); // keeps keyboard order the same as rating order
  });
  // Moving a node cancels its transition, so settle at the old positions first, then move.
  wall.offsetWidth;
  albums.forEach(({ a }, i) => { const el = tiles.get(a.id); el.classList.remove("new"); place(el, spots[i]); el.spot = spots[i]; el.style.zIndex = el.rest = 14 - span(albums[i].r); }); // small covers rest on top of big ones
  if (zoom.on) zoom.frame ||= requestAnimationFrame(zoomStep);
}

function drawEmpty() {
  $("#empty").replaceChildren(h("div", { class: "blank" },
    h("div", {},
      h("h2", {}, "Your wall is empty"),
      h("button", { class: "btn", type: "button", onclick: () => openSearch() }, "Log your first album")),
    spinningDisc("vinyl", 240, true)));
}

// Every album as a spine, most recently played on top. Each sits a little off, like a real pile.
function drawStack() {
  const latest = (a) => { const l = sorted(a).at(-1); return l.date ? l.date + (l.time || "12:00") : ""; };
  const pile = [...shownAlbums()].sort((a, b) => (latest(a) < latest(b) ? 1 : latest(a) > latest(b) ? -1 : 0));
  $("#stack").replaceChildren(...pile.map((a) => {
    const kind = lastFormat(a) === "Vinyl" ? "vinyl" : "case";
    const nudge = [...a.id].reduce((n, c) => (n * 31 + c.charCodeAt(0)) % 997, 7) % 13 - 6;
    const el = h("a", { class: "spine " + kind, href: "#/album/" + a.id }, h("span", {}, a.title), h("span", { class: "who" }, a.artist));
    el.dataset.id = a.id;
    el.style.setProperty("--nudge", nudge + "px");
    return h("li", {}, el);
  }));
  lcd();
}

function lcd(a) {
  const all = shownAlbums(), listens = all.reduce((n, x) => n + x.listens.length, 0), many = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;
  $("#lcd").replaceChildren(...(a
    ? [h("b", {}, String(rating(a) ?? noRating(undecided(a)))), h("span", {}, a.title), h("span", {}, a.artist)]
    : [h("b", {}, String(all.length)), h("span", {}, all.length === 1 ? "album" : "albums"), h("span", {}, many(listens, "listen"))]));
}

// Like the Mac Dock: covers swell as the cursor nears them and their neighbours make room.
// Worked out from resting positions, so the growing covers can't make each other jitter.
const zoom = { x: 0, y: 0, toX: 0, toY: 0, on: 0, toOn: 0, frame: 0, tiles, narrow: 0 };

function zoomTo(x, y, set = tiles) {
  if (calm.matches) return;
  if (zoom.tiles !== set) { for (const el of zoom.tiles.values()) { el.style.transform = ""; el.style.zIndex = el.rest; } zoom.tiles = set; zoom.on = 0; }
  if (zoom.on < .02) { zoom.x = x; zoom.y = y; }
  zoom.toX = x; zoom.toY = y; zoom.toOn = 1;
  zoom.frame ||= requestAnimationFrame(zoomStep);
}
function zoomOut() {
  zoom.toOn = 0;
  if (zoom.on) zoom.frame ||= requestAnimationFrame(zoomStep);
}
const zoomToTile = (t) => t?.spot && zoomTo(t.spot.left + t.spot.size / 2, t.spot.top + t.spot.size / 2);

function zoomStep() {
  zoom.x += (zoom.toX - zoom.x) * .28; zoom.y += (zoom.toY - zoom.y) * .28;
  zoom.on += (zoom.toOn - zoom.on) * .16;
  const settled = Math.abs(zoom.toX - zoom.x) + Math.abs(zoom.toY - zoom.y) < .3 && Math.abs(zoom.toOn - zoom.on) < .004;
  if (settled) { zoom.x = zoom.toX; zoom.y = zoom.toY; zoom.on = zoom.toOn; }
  for (const el of zoom.tiles.values()) {
    if (!el.spot || el === drag?.el) continue;
    const { left, top, size } = el.spot, dx = left + size / 2 - zoom.x, dy = top + size / 2 - zoom.y, d = Math.hypot(dx, dy);
    const near = d / (size / 2 + (zoom.narrow ? 52 : 70)), wide = d / (size / 2 + 170);
    if (wide >= 1 || !zoom.on) { if (el.style.transform) { el.style.transform = ""; el.style.zIndex = el.rest; } continue; }
    const swell = near < 1 ? (1 + Math.cos(Math.PI * near)) / 2 * zoom.on : 0;
    const push = 24 * Math.sin(Math.PI * wide) * zoom.on / (d || 1);
    const most = zoom.narrow ? clamp(220 / size, 1.25, 4.5) : clamp(190 / size, 1.16, 3), scale = 1 + (most - 1) * swell; // small covers grow the most, enough to see them
    let moveX = dx * push;
    if (zoom.narrow) { // on a phone, covers lean in from the edge instead of being cut off
      const half = size * scale / 2, mid = left + size / 2, W = zoom.narrow;
      moveX = (half * 2 > W ? W / 2 : clamp(mid + moveX, half, W - half)) - mid;
    }
    el.style.transform = `translate(${moveX.toFixed(2)}px, ${(dy * push).toFixed(2)}px) scale(${scale.toFixed(4)})`;
    el.style.zIndex = Math.round(swell * 100) + el.rest;
  }
  zoom.frame = settled ? 0 : requestAnimationFrame(zoomStep);
}
function dockZoom(wall, set) {
  wall.addEventListener("pointermove", (e) => {
    if (e.pointerType === "touch" || drag) return;
    const box = wall.getBoundingClientRect();
    zoom.narrow = 0;
    zoomTo(e.clientX - box.left, e.clientY - box.top, set);
  });
  wall.addEventListener("pointerleave", (e) => { if (e.pointerType !== "touch") zoomOut(); });
  touchZoom(wall, set);
}

/* The same zoom for phones, where nothing can hover. Sliding a finger sideways moves it around the wall, and
   scrolling makes it travel down the wall. Up and down still scrolls, a tap still opens, holding still drags. */
let glide = null, restTimer, sweeping = 0;
const SLID = "heard-slid";
const coarse = matchMedia("(hover: none)");

function peek(el) {
  const tip = $("#peek"), a = el?.album;
  tip.classList.toggle("on", !!a);
  if (!a || tip.album === a) return;
  tip.album = a;
  tip.replaceChildren(h("b", {}, String(rating(a) ?? (undecided(a) ? "?" : "–"))), h("span", {}, h("strong", {}, a.title), h("span", {}, a.artist)));
}
function rest(wait) {
  clearTimeout(restTimer);
  restTimer = setTimeout(() => { zoomOut(); peek(null); }, wait);
}
function lens(wall, set, x, y) {
  clearTimeout(restTimer);
  zoom.narrow = wall.clientWidth;
  zoomTo(x, y, set);
}
function touchZoom(wall, set) {
  const at = (e) => { const box = wall.getBoundingClientRect(); return [e.clientX - box.left, e.clientY - box.top]; };
  const under = (x, y) => [...set.values()].find((t) => t.spot && x >= t.spot.left && x < t.spot.left + t.spot.size && y >= t.spot.top && y < t.spot.top + t.spot.size);
  wall.addEventListener("pointerdown", (e) => {
    if (e.pointerType !== "touch" || !e.isPrimary || drag) return;
    sweeping = 0;
    glide = { id: e.pointerId, wall, x: e.clientX, y: e.clientY, on: false };
    lens(wall, set, ...at(e));
  });
  wall.addEventListener("pointermove", (e) => {
    if (!glide || glide.wall !== wall || e.pointerId !== glide.id || drag) return;
    if (!glide.on) {
      const across = Math.abs(e.clientX - glide.x), down = Math.abs(e.clientY - glide.y);
      if (Math.hypot(across, down) < 8) return;
      if (across < down * 1.5) { glide = null; rest(350); return; } // not clearly sideways: leave it to scrolling
      glide.on = true; try { localStorage.setItem(SLID, "1"); } catch { /* the tip may show again */ } }
    const [x, y] = at(e), el = under(x, y);
    lens(wall, set, x, y);
    if (el && el !== glide.el) { glide.el = el; peek(el); navigator.vibrate?.(4); }
  });
  // Stays a moment after letting go, so what was under the finger can be seen and tapped.
  const end = (e) => {
    if (!glide || glide.wall !== wall || e.pointerId !== glide.id) return;
    rest(e.type === "pointerup" && glide.on ? 1800 : 350);
    glide = null;
  };
  wall.addEventListener("pointerup", end);
  wall.addEventListener("pointercancel", end);
  wall.addEventListener("touchmove", (e) => { if (glide?.on && e.cancelable) e.preventDefault(); }, { passive: false });
  let last = scrollY;
  const scrolled = () => {
    if (!wall.isConnected) return removeEventListener("scroll", scrolled);
    const moved = Math.abs(scrollY - last);
    last = scrollY;
    if (!coarse.matches || !moved || drag || glide?.on || dialog.open || !wall.clientWidth) return;
    const box = wall.getBoundingClientRect(), end = box.top + scrollY + box.height - innerHeight / 2;
    if (box.bottom < 0 || end <= 0) return;
    sweeping = 0;
    lens(wall, set, ...path(wall, clamp(scrollY / end, 0, 1)));
    peek(null);
    rest(450);
  };
  addEventListener("scroll", scrolled, { passive: true });
}
// Down the wall, swaying from side to side so the outer covers get their turn.
const path = (wall, p) => {
  const y = p * wall.clientHeight;
  return [wall.clientWidth * (.5 + .34 * Math.sin(y / 150)), y];
};
// The first time a phone shows the wall, the zoom runs over it once by itself.
let swept = false;
function sweep() {
  const wall = $("#wall");
  if (swept || !coarse.matches || calm.matches || tiles.size < 3) return;
  swept = true;
  const start = performance.now() + 700, me = sweeping = start, long = 1900;
  requestAnimationFrame(function step(now) {
    if (sweeping !== me || drag || dialog.open || !wall.clientWidth) { if (sweeping === me) { sweeping = 0; rest(0); } return; }
    const p = (now - start) / long, seen = Math.min(1, (innerHeight - wall.getBoundingClientRect().top) / wall.clientHeight);
    if (p >= 0) lens(wall, tiles, ...path(wall, clamp(p, 0, 1) * seen));
    if (p < 1) return requestAnimationFrame(step);
    sweeping = 0;
    rest(250);
    let slid = false;
    try { slid = localStorage.getItem(SLID); } catch { /* show it */ }
    if (!slid) toast("Slide sideways across the covers");
  });
}
dockZoom($("#wall"), tiles);

/* Dragging covers. A mouse drags after moving a little; a finger holds first, so swiping still scrolls. */
let drag = null, press = null, dropped = false;

// The first drag turns the automatic wall into one arranged by hand, exactly as it looks now.
function takeOver() {
  const wall = $("#wall"), W = wall.clientWidth, mode = layoutMode(W);
  if (state.layouts[mode]) return state.layouts[mode];
  const [any] = tiles, unit = any[1].spot.size / span(rating(byId(any[0]))), layout = { u: unit / W, spots: {}, packed: "" };
  for (const [id, el] of tiles) {
    layout.spots[id] = [(el.spot.left + el.spot.size / 2) / unit, (el.spot.top + el.spot.size / 2) / unit];
  }
  $("#tidy").hidden = false;
  return (state.layouts[mode] = layout);
}

// Within a few pixels of a neighbour, line up with its edges.
function snap(p, el, homes) {
  const pull = 10, reach = 40;
  let dx = pull, dy = pull;
  for (const [t, o] of homes) {
    if (t === el) continue;
    const end = o.size - p.size;
    if (p.top < o.top + o.size + reach && o.top < p.top + p.size + reach)
      for (const x of [o.left, o.left + o.size, o.left - p.size, o.left + end]) if (Math.abs(x - p.left) < Math.abs(dx)) dx = x - p.left;
    if (p.left < o.left + o.size + reach && o.left < p.left + p.size + reach)
      for (const y of [o.top, o.top + o.size, o.top - p.size, o.top + end]) if (Math.abs(y - p.top) < Math.abs(dy)) dy = y - p.top;
  }
  return { ...p, left: p.left + (Math.abs(dx) < pull ? dx : 0), top: p.top + (Math.abs(dy) < pull ? dy : 0) };
}

function startDrag() {
  const { el, x, y } = press, wall = $("#wall"), layout = takeOver(), box = wall.getBoundingClientRect();
  drag = { el, layout, x: press.nowX, y: press.nowY, offX: x - box.left - el.spot.left, offY: y - box.top - el.spot.top,
    homes: new Map([...tiles.values()].map((t) => [t, t.spot])), stillX: x, stillY: y, stillAt: 0, previewed: false };
  press = null;
  glide = null; clearTimeout(restTimer); peek(null);
  zoomOut();
  el.classList.add("held");
  el.style.transform = "scale(1.06)";
  el.style.zIndex = 999;
  document.documentElement.classList.add("dragging");
  requestAnimationFrame(dragStep);
}

function dragStep() {
  if (!drag) return;
  const { el } = drag, wall = $("#wall"), edge = 60;
  if (drag.y > innerHeight - edge) scrollBy(0, 9); else if (drag.y < edge) scrollBy(0, -9);
  const box = wall.getBoundingClientRect(), size = el.spot.size;
  const p = snap({ size, left: drag.x - box.left - drag.offX, top: drag.y - box.top - drag.offY }, el, drag.homes);
  p.left = clamp(p.left, 0, Math.max(0, wall.clientWidth - size));
  p.top = Math.max(-size, p.top);
  el.spot = p; place(el, p);
  // Once the cursor pauses, show the others making room.
  const now = performance.now();
  if (Math.hypot(drag.x - drag.stillX, drag.y - drag.stillY) > 4) { drag.stillX = drag.x; drag.stillY = drag.y; drag.stillAt = now; drag.previewed = false; }
  else if (!drag.previewed && now - drag.stillAt > 110) { drag.previewed = true; previewRoom(); }
  // Always leave empty wall below to drag into.
  let bottom = 0;
  for (const t of tiles.values()) bottom = Math.max(bottom, t.spot.top + t.spot.size);
  wall.style.height = bottom + 260 + "px";
  requestAnimationFrame(dragStep);
}

function previewRoom() {
  const all = [...drag.homes.keys()], at = (t) => (t === drag.el ? t.spot : drag.homes.get(t));
  const low = Math.min(0, drag.el.spot.top), rects = all.map((t) => ({ x: at(t).left, y: at(t).top - low, s: at(t).size }));
  const next = cluster(rects, all.indexOf(drag.el), $("#wall").clientWidth), height = Math.max(...next.map((q) => q.y + q.s));
  // Where the closed-up wall will sit once dropped, seen from where the wall is now.
  const H = wallRoom(), now = parseFloat(getComputedStyle($("#wall")).marginTop);
  const shift = (H - height > 48 ? (H - height) / 2 : parseFloat(getComputedStyle($("#wall")).marginLeft) * (innerWidth <= 860 ? 1.5 : 1)) - now;
  next.forEach((q, i) => {
    if (all[i] === drag.el) return;
    all[i].spot = { left: q.x, top: q.y + shift, size: q.s };
    place(all[i], all[i].spot);
  });
}

function keep(el, layout) {
  anchor = el.dataset.id;
  const unit = layout.u * $("#wall").clientWidth, { left, top, size } = el.spot;
  layout.spots[el.dataset.id] = [(left + size / 2) / unit, (top + size / 2) / unit];
  if (top < 0) for (const spot of Object.values(layout.spots)) spot[1] -= top / unit; // dropped above the top row: move everything down
  layout.packed = "";
  save();
  drawWall();
}

function endDrag() {
  clearTimeout(press?.timer);
  press = null;
  if (!drag) return;
  const { el, layout } = drag;
  drag = null;
  dropped = true;
  setTimeout(() => { dropped = false; }, 50);
  document.documentElement.classList.remove("dragging");
  el.classList.remove("held");
  el.style.transform = "";
  keep(el, layout);
}

$("#wall").addEventListener("pointerdown", (e) => {
  const el = e.target.closest(".tile");
  if (!el || e.button || drag || !e.isPrimary || query) return; // no rearranging search results
  press = { el, id: e.pointerId, x: e.clientX, y: e.clientY, nowX: e.clientX, nowY: e.clientY, touch: e.pointerType === "touch" };
  if (press.touch) press.timer = setTimeout(() => { if (press) { navigator.vibrate?.(15); startDrag(); } }, 500);
});
addEventListener("pointermove", (e) => {
  if (drag) { if (e.isPrimary) { drag.x = e.clientX; drag.y = e.clientY; } return; }
  if (!press || e.pointerId !== press.id) return;
  press.nowX = e.clientX; press.nowY = e.clientY;
  if (Math.hypot(e.clientX - press.x, e.clientY - press.y) < 6) return;
  if (press.touch) { clearTimeout(press.timer); press = null; } else startDrag();
});
addEventListener("pointerup", endDrag);
addEventListener("pointercancel", endDrag);
addEventListener("blur", endDrag);
addEventListener("touchmove", (e) => { if (drag) e.preventDefault(); }, { passive: false });
$("#wall").addEventListener("contextmenu", (e) => { if (drag || press?.touch) e.preventDefault(); });
$("#wall").addEventListener("dragstart", (e) => e.preventDefault());
$("#wall").addEventListener("click", (e) => { if (dropped) { e.preventDefault(); e.stopPropagation(); } }, true);
// Shift and an arrow key moves the focused cover.
$("#wall").addEventListener("keydown", (e) => {
  const by = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key], el = e.target.closest(".tile");
  if (!by || !e.shiftKey || !el || query) return;
  e.preventDefault();
  const layout = takeOver(), W = $("#wall").clientWidth, step = layout.u * W;
  el.spot = { ...el.spot, left: clamp(el.spot.left + by[0] * step, 0, W - el.spot.size), top: el.spot.top + by[1] * step };
  keep(el, layout);
  el.focus();
  zoomToTile(el);
});
$("#tidy").addEventListener("click", () => {
  if (!confirm("Put every cover back in the automatic layout? Your own arrangement will be lost.")) return;
  delete state.layouts[layoutMode($("#wall").clientWidth)];
  save(); drawWall();
});

// Pointing at a cover or a spine shows it on the display; a spine also picks its cover out of the wall.
function point(e) {
  if (drag) return;
  const el = e.target.closest?.(".tile, .spine"), a = el && byId(el.dataset.id), spine = !!a && el.classList.contains("spine");
  lcd(a);
  $("#wall").classList.toggle("dim", spine);
  tiles.forEach((t, id) => t.classList.toggle("lit", spine && id === a.id));
  if (spine) zoomToTile(tiles.get(a.id));
  else if (!a) { if (e.target === document.body) zoomOut(); }
  else if (e.type === "focusin" && el.matches(":focus-visible")) zoomToTile(el);
}
const unpoint = () => point({ target: document.body });
for (const box of [$("#wall"), $("#stack")]) {
  box.addEventListener("pointerover", point);
  box.addEventListener("focusin", point);
  box.addEventListener("pointerleave", unpoint);
  box.addEventListener("focusout", unpoint);
}

/* ---------- small shared pieces ---------- */

const sized = (album, r, max) => h("div", { class: "sized", style: { width: (span(r) / MAX) * max + "px" } }, cover(album, max));
const number = (r, thinking) => r == null ? h("div", { class: "num" }, h("span", { class: "none" }, noRating(thinking))) : h("div", { class: "num", style: { fontWeight: 400 + r * 50 }, "aria-label": `Rated ${r} out of 10` }, String(r));

let toastTimer;
function toast(text) {
  const t = $("#toast");
  t.textContent = text; t.classList.add("on");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove("on"), 4500);
}

/* ---------- recommending ---------- */

const canShare = typeof navigator.share === "function";

async function recommend(a) {
  const me = state.profile.name, what = a.title + (a.artist ? ` by ${a.artist}` : "");
  const text = `${me ? `${me} thinks you might love` : "I think you might love"} ${what}` + (a.deezerId ? `\nhttps://www.deezer.com/album/${a.deezerId}` : "");
  if (canShare) {
    try { return await navigator.share({ text }); }
    catch (e) { if (e.name === "AbortError") return; }
  }
  try { await navigator.clipboard.writeText(text); toast("Message copied. Paste it to them"); }
  catch { prompt("Copy this message:", text); }
}

function recommendSection(a) {
  const box = h("div"), sent = new Set();
  const send = async (list) => { for (const n of await deliver(a, list)) sent.add(n); draw(); };
  const draw = (focus) => {
    const input = h("input", { type: "text", placeholder: "@name", "aria-label": "Who would love this?", maxLength: 200, autocomplete: "off" });
    box.replaceChildren(
      a.recs.length ? h("ul", { class: "recs" }, a.recs.map((n) => h("li", {}, h("strong", {}, "@" + n),
        signedIn() && (sent.has(n.toLowerCase()) ? h("span", { class: "meta" }, "Sent") : h("button", { class: "link", type: "button", "aria-label": `Send to ${n}`, onclick: () => send([n]) }, "Send")),
        !sent.has(n.toLowerCase()) && h("button", { class: "link", type: "button", "aria-label": `${canShare ? "Share" : "Copy message"} for ${n}`, onclick: () => recommend(a) }, canShare ? "Share" : "Copy message"),
        h("button", { class: "link", type: "button", "aria-label": `Remove ${n}`, onclick: () => { a.recs = a.recs.filter((x) => x !== n); save(); draw(true); } }, "Remove")))) : "",
      h("form", { class: "add", onsubmit: (e) => {
        e.preventDefault();
        const next = names([...a.recs, input.value].join(",")).filter((n) => !signedIn() || n.toLowerCase() !== session.profile.username), fresh = next.slice(a.recs.length);
        if (!fresh.length) return;
        a.recs = next; save(); draw(true);
        if (signedIn()) send(fresh);
      } }, input, suggestNames(input) || "", h("button", { class: "btn" }, signedIn() ? "Send" : "Add")));
    if (focus) input.focus();
  };
  draw();
  if (signedIn() && a.recs.length) sentTo(a).then((list) => { list.forEach((n) => sent.add(n)); if (!box.contains(document.activeElement)) draw(); }, () => {});
  return [h("h2", {}, "Do you or did you recommend this to anyone?"), box];
}

/* ---------- album page ---------- */

function albumPage(a) {
  const all = sorted(a), saved = h("p", { class: "meta small", role: "status" });
  const review = h("textarea", { id: "review", value: a.review, placeholder: "What stayed with you? Favourite track, a bad mix, who you were with.",
    oninput: (e) => { a.review = e.target.value; if (save()) saved.textContent = "Saved"; } });
  return [
    h("div", { class: "album" }, h("div", { class: "object" }, spinningDisc(discKind(a), 150), cover(a, 500)),
      h("div", {}, number(rating(a), undecided(a)), h("h1", {}, a.title),
        h("p", { class: "by" }, [a.artist, a.year].filter(Boolean).join(", ")),
        h("div", { class: "row" },
          undecided(a) && h("button", { class: "btn", type: "button", onclick: () => openLog(a, undecided(a)) }, "Rate it now"),
          h("button", { class: undecided(a) ? "btn quiet" : "btn", type: "button", onclick: () => openLog(a) }, "Log another listen"),
          h("button", { class: "btn quiet", type: "button", onclick: () => {
            if (!confirm(`Remove ${a.title} and all its listens from your wall? This can't be undone.`)) return;
            state.albums = state.albums.filter((b) => b !== a); save(); location.hash = "#/"; toast(`${a.title} removed`);
          } }, "Remove album")),
        hideSection(a))),
    h("div", { class: "cols" },
      h("section", {}, h("h2", {}, "Listens"),
        h("ol", { class: "listens" },
          a.heardBefore && h("li", {}, h("span"), h("div", {}, h("strong", {}, "First listen"),
            h("p", { class: "meta" }, "You heard this before, but don't remember when"),
            h("p", { class: "small" }, h("button", { class: "link", type: "button", onclick: () => openLog(a, null, true) }, "I remember now")))),
          all.map((l, i) => h("li", {}, sized(a, l.rating, innerWidth < 720 ? 88 : 144),
            h("div", {}, number(l.rating, l.thinking), h("strong", {}, listenName(a, i)), h("p", {}, when(l)),
              details(l) && h("p", { class: "meta" }, details(l)),
              h("p", { class: "small" },
                h("button", { class: "link", type: "button", "aria-label": `Edit ${listenName(a, i)}`, onclick: () => openLog(a, l) }, "Edit"),
                all.length > 1 && h("button", { class: "link", type: "button", "aria-label": `Delete ${listenName(a, i)}`, onclick: () => {
                  if (!confirm("Delete this listen? This can't be undone.")) return;
                  a.listens = a.listens.filter((x) => x !== l); save(); route();
                } }, "Delete"))))))),
      h("section", {}, h("h2", {}, h("label", { htmlFor: "review" }, "Your review")), review, saved,
        recommendSection(a),
        othersSection(a),
        h("h2", {}, "How you heard about it"),
        h("p", {}, a.foundVia || "Not filled in yet"),
        h("p", { class: "small" }, h("button", { class: "link", type: "button", "aria-label": `${a.foundVia ? "Edit" : "Add"} how you heard about it`, onclick: () => openFound(a) }, a.foundVia ? "Edit" : "Add")))),
  ];
}

/* ---------- diary ---------- */

function diaryPage() {
  const rows = state.albums.flatMap((a) => sorted(a).map((l, i) => ({ a, l, i })));
  if (!rows.length) return [h("h1", {}, "Diary"), h("p", { class: "lead" }, "Every listen you log will show up here by date.")];
  const key = ({ l }) => (l.date ? l.date + (l.time || "12:00") : "");
  rows.sort((x, y) => (key(x) < key(y) ? 1 : key(x) > key(y) ? -1 : y.l.created - x.l.created));
  const groups = new Map();
  for (const r of rows) {
    const g = r.l.date ? toDate(r.l).toLocaleDateString(undefined, { month: "long", year: "numeric" }) : "Date forgotten";
    groups.set(g, [...(groups.get(g) || []), r]);
  }
  return [h("h1", {}, "Diary"), [...groups].map(([g, list]) => h("section", {}, h("h2", {}, g),
    h("ul", { class: "diary" }, list.map(({ a, l, i }) => h("li", {}, h("a", { href: "#/album/" + a.id },
      h("time", { class: "meta" }, l.date ? `${toDate(l).toLocaleDateString(undefined, { weekday: "short" })} ${when(l, { day: "numeric" })}` : ""),
      sized(a, l.rating, innerWidth < 720 ? 72 : 88),
      h("div", {}, h("strong", {}, a.title), a.artist && ` by ${a.artist}`,
        h("p", { class: "meta" }, [listenName(a, i), details(l)].filter(Boolean).join(". "))),
      number(l.rating, l.thinking)))))))];
}

/* ---------- suggestions ---------- */

let suggestCache = { key: "", promise: null };

async function findSuggestions() {
  // Seeds: up to 6 artists, from the albums you rate highest.
  const seeds = [], seen = new Set();
  for (const a of [...state.albums].sort((x, y) => rating(y) - rating(x))) {
    if (!a.artistId || seen.has(a.artistId) || rating(a) < 5) continue;
    seen.add(a.artistId); seeds.push(a);
    if (seeds.length === 6) break;
  }
  if (!seeds.length) return null;
  let failures = 0, calls = 0;
  const list = (path, params) => { calls++; return deezer(path, params).then((r) => r.data || [], () => { failures++; return []; }); };
  const popular = (albums) => albums.filter((d) => d.record_type === "album" && !/greatest hits|best of|hits collection/i.test(d.title)).sort((x, y) => (y.fans || 0) - (x.fans || 0));
  const more = [], near = [], used = new Set();
  const add = (into, d, artist, why, turn, seed) => {
    const s = fromDeezer(d, artist), k = sameKey(s);
    if (used.has(k)) return false;
    used.add(k); into.push({ album: s, why, turn, seed: seeds.indexOf(seed) }); return true;
  };
  const relatedSeen = new Set(seen);
  await Promise.all(seeds.map(async (seed) => {
    const [own, related] = await Promise.all([
      list(`artist/${seed.artistId}/albums`, { limit: 50 }),
      list(`artist/${seed.artistId}/related`, { limit: 10 }),
    ]);
    let n = 0;
    for (const d of popular(own)) {
      if (n === 4) break;
      if (!findLogged(fromDeezer(d, { id: seed.artistId, name: seed.artist })) && add(more, d, { id: seed.artistId, name: seed.artist }, `Because you rated ${seed.title} ${rating(seed)}`, n, seed)) n++;
    }
    const picks = related.filter((r) => !relatedSeen.has(r.id)).slice(0, 3);
    picks.forEach((r) => relatedSeen.add(r.id));
    await Promise.all(picks.map(async (r, i) => {
      const d = popular(await list(`artist/${r.id}/albums`, { limit: 50 })).find((x) => !findLogged(fromDeezer(x, r)));
      if (d) add(near, d, r, `Close to ${seed.artist}`, i, seed);
    }));
  }));
  if (failures === calls) throw new Error("offline");
  // Take turns between artists, highest rated first.
  for (const l of [more, near]) l.sort((a, b) => a.turn - b.turn || a.seed - b.seed);
  return { more, near };
}

function suggestionsPage() {
  const body = h("div", {}, h("p", { class: "msg", role: "status" }, "Looking through artists you like..."));
  const key = state.albums.map((a) => a.id + rating(a)).join();
  if (!suggestCache.promise || suggestCache.key !== key) suggestCache = { key, promise: findSuggestions() };
  const mine = suggestCache;
  const show = (r) => {
    if (!r) return body.replaceChildren(h("p", { class: "msg" }, state.albums.length
      ? "Suggestions start from albums you found by search and rated 5 or more. Log one and come back."
      : "Log an album you like and suggestions will start from there."),
      h("button", { class: "btn", type: "button", onclick: () => openSearch() }, "Log an album"));
    const card = ({ album: a, why }) => {
      const el = h("article", { class: "pick" }, cover(a, 250), h("strong", {}, a.title), h("span", {}, a.artist), h("p", { class: "why meta" }, why),
        h("div", { class: "row" },
          h("button", { class: "link", type: "button", "aria-label": `Log ${a.title}`, onclick: () => openLog({ ...a, foundVia: "A suggestion on Heard" }) }, "I've heard it"),
          h("button", { class: "link", type: "button", "aria-label": `Hide ${a.title}`, onclick: () => { state.dismissed.push(sameKey(a)); save(); show(r); } }, "Hide")));
      return el;
    };
    const group = (title, items) => {
      const left = items.filter((i) => !state.dismissed.includes(sameKey(i.album)) && !findLogged(i.album));
      return left.length ? h("section", {}, h("h2", {}, title), h("div", { class: "picks" }, left.map(card))) : null;
    };
    const groups = [group("More from artists on your wall", r.more), group("From similar artists", r.near)].filter(Boolean);
    body.replaceChildren(...(groups.length ? groups : [h("p", { class: "msg" }, "Nothing new right now. Log more albums to get more suggestions.")]));
  };
  mine.promise.then(show, () => {
    if (suggestCache === mine) suggestCache = { key: "", promise: null };
    body.replaceChildren(h("p", { class: "msg" }, "Couldn't reach Deezer, where suggestions come from. Check your connection."),
      h("button", { class: "btn", type: "button", onclick: route }, "Try again"));
  });
  return [h("h1", {}, "Heard any of these?"), h("p", { class: "lead" }, "Picked from the albums you've rated highest."), inboxSection(), body].filter(Boolean);
}

/* ---------- profile ---------- */

const PHOTO = 120; // pixels across

// Square, small and grey, exposed for the middle of the frame (where the face is) and with
// local contrast raised, so features survive in any skin tone or light.
async function readPhoto(file) {
  const bmp = await createImageBitmap(file), side = Math.min(bmp.width, bmp.height);
  const c = h("canvas", { width: PHOTO, height: PHOTO }), g = c.getContext("2d");
  g.fillStyle = "#fff"; g.fillRect(0, 0, PHOTO, PHOTO);
  g.imageSmoothingQuality = "high";
  g.drawImage(bmp, (bmp.width - side) / 2, (bmp.height - side) / 2, side, side, 0, 0, PHOTO, PHOTO);
  const px = g.getImageData(0, 0, PHOTO, PHOTO).data, grey = new Float32Array(PHOTO * PHOTO);
  for (let i = 0; i < grey.length; i++) grey[i] = (px[i * 4] * .299 + px[i * 4 + 1] * .587 + px[i * 4 + 2] * .114) / 255;
  const order = Float32Array.from(grey).sort(), lo = order[Math.floor(order.length * .02)], hi = order[Math.floor(order.length * .98)];
  const n = PHOTO, v = grey.map((x) => clamp((x - lo) / Math.max(hi - lo, .05), 0, 1));
  const middle = [];
  for (let y = n * .22 | 0; y < n * .68; y++) for (let x = n * .32 | 0; x < n * .68; x++) middle.push(v[y * n + x]);
  middle.sort((a, b) => a - b);
  const gamma = clamp(Math.log(.5) / Math.log(clamp(middle[middle.length >> 1], .02, .98)), .35, 1.7);
  for (let i = 0; i < v.length; i++) v[i] **= gamma;
  const R = 9; // compare each pixel with its neighbourhood
  return v.map((x, i) => {
    const px = i % n, py = (i / n) | 0;
    let sum = 0, count = 0;
    for (let y = Math.max(0, py - R); y <= Math.min(n - 1, py + R); y += 2) for (let q = Math.max(0, px - R); q <= Math.min(n - 1, px + R); q += 2) { sum += v[y * n + q]; count++; }
    return clamp(x + (x - sum / count) * .7, 0, 1);
  });
}

// Atkinson dithering, the one early Macs used: every pixel ends up black or white. light: -1 to 1.
function pixelPhoto(grey, light) {
  const n = PHOTO, v = grey.map((x) => x ** (2 ** -light)), c = h("canvas", { width: n, height: n });
  const g = c.getContext("2d"), img = g.createImageData(n, n);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const i = y * n + x, on = v[i] > .5 ? 1 : 0, err = (v[i] - on) / 8;
    for (const [dx, dy] of [[1, 0], [2, 0], [-1, 1], [0, 1], [1, 1], [0, 2]]) {
      if (x + dx >= 0 && x + dx < n && y + dy < n) v[i + dy * n + dx] += err;
    }
    img.data.fill(on * 255, i * 4, i * 4 + 3); img.data[i * 4 + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  return c.toDataURL("image/png");
}

const portrait = (src, alt = "") => src ? h("img", { class: "portrait", src, alt }) : h("div", { class: "portrait" });

function profilePage() {
  const me = state.profile, visiting = guest();
  if (!me.name && !visiting) return [h("h1", {}, "Your profile"),
    h("p", { class: "lead" }, "Add a name and a photo. The photo turns into black and white pixels by itself."),
    h("p", { style: { marginTop: "1.5rem" } }, h("button", { class: "btn", type: "button", onclick: openProfile }, "Make your profile"))];
  const many = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;
  const scored = state.albums.filter((a) => rating(a) != null).sort((a, b) => rating(b) - rating(a));
  const mean = scored.reduce((n, a) => n + rating(a), 0) / scored.length;
  const reviews = state.albums.filter((a) => a.review.trim());
  return [
    visiting ? guestIntro() : h("div", { class: "person" }, portrait(me.photo, `Photo of ${me.name}`),
      h("div", {}, h("h1", {}, me.name), me.bio && h("p", { class: "lead" }, me.bio),
        h("p", { class: "facts" }, [many(state.albums.length, "album"), many(state.albums.reduce((n, a) => n + a.listens.length, 0), "listen"),
          scored.length && `${mean.toFixed(1)} average rating`].filter(Boolean).join(", ")),
        h("button", { class: "btn quiet", type: "button", onclick: openProfile }, "Edit profile"))),
    (!visiting || scored.length > 0) && h("h2", {}, "Highest rated"),
    visiting && !scored.length ? null : scored.length ? h("div", { class: "picks" }, scored.slice(0, 10).map((a) => h("a", { class: "pick", href: "#/album/" + a.id },
      cover(a, 250), h("strong", {}, a.title), h("span", {}, a.artist), number(rating(a))))) : h("p", {}, "Albums you rate will show up here."),
    reviews.length > 0 && h("h2", {}, "Reviews"),
    reviews.length > 0 && h("ul", { class: "reviews" }, reviews.reverse().map((a) => h("li", {},
      h("a", { href: "#/album/" + a.id, "aria-label": a.title }, cover(a, 96)),
      h("div", {}, h("strong", {}, a.title), a.artist && ` by ${a.artist}`, h("p", {}, a.review)), number(rating(a), undecided(a))))),
  ].filter(Boolean);
}

function openProfile(title) { // a click passes its event here, so only text counts as a title
  const me = state.profile;
  let photo = me.photo, grey = null, turn = 0;
  const frame = h("div", {}, portrait(photo));
  const name = h("input", { type: "text", id: "pn", value: me.name, maxLength: 40, autocomplete: "name" });
  const bio = h("input", { type: "text", id: "pb", value: me.bio, maxLength: 140 });
  const err = h("p", { class: "err", role: "alert" });
  const light = h("input", { type: "range", id: "pl", min: -1, max: 1, step: .1, value: 0, oninput: () => draw() });
  const lightBox = h("div", { hidden: true }, h("label", { class: "lab", htmlFor: "pl" }, "Darker or lighter"), light);
  const remove = h("button", { class: "link", type: "button", hidden: !photo, onclick: () => { photo = ""; grey = null; turn++; show(); } }, "Remove photo");
  const show = () => { frame.replaceChildren(portrait(photo)); remove.hidden = !photo; lightBox.hidden = !grey; };
  const draw = () => { photo = pixelPhoto(grey, Number(light.value)); show(); };
  const file = h("input", { type: "file", accept: "image/*", hidden: true, onchange: async () => {
    const f = file.files[0], mine = ++turn;
    file.value = "";
    if (!f) return;
    err.textContent = "";
    try {
      const next = await readPhoto(f);
      if (mine !== turn) return;
      grey = next; light.value = 0; draw();
    } catch { err.textContent = "That photo couldn't be opened. Try a JPG or PNG."; }
  } });
  sheet(typeof title === "string" ? title : me.name ? "Edit profile" : "Make your profile", h("form", { class: "logger", noValidate: true, onsubmit: (e) => {
    e.preventDefault();
    if (!name.value.trim()) { err.textContent = "Add your name."; name.focus(); return; }
    const old = state.profile;
    state.profile = { name: name.value.trim(), bio: bio.value.trim(), photo };
    if (!save()) { state.profile = old; return; }
    profileSaved();
    dialog.close(); route();
  } },
    h("div", { class: "photo" }, frame, h("div", {}, h("p", { class: "lab" }, "Photo (optional)"), lightBox, h("div", { class: "row" },
      h("button", { class: "btn quiet", type: "button", onclick: () => file.click() }, "Choose a photo"), remove), file)),
    h("div", {}, h("fieldset", {}, h("label", { class: "lab", htmlFor: "pn" }, "Name"), name),
      h("fieldset", {}, h("label", { class: "lab", htmlFor: "pb" }, "About you (optional)"), bio),
      err, h("button", { class: "btn" }, "Save profile"))));
  name.focus();
}

/* ---------- dialogs ---------- */

const dialog = $("#dialog");
function sheet(title, ...content) {
  dialog.replaceChildren(h("div", { class: "sheet" },
    h("header", {}, h("h2", { id: "dialog-title" }, title), h("button", { class: "link", type: "button", onclick: () => dialog.close() }, "Close")), ...content));
  if (!dialog.open) dialog.showModal();
  dialog.scrollTop = 0;
}

function openSearch() {
  let timer, turn = 0;
  const found = h("ul", { class: "found" }), msg = h("p", { class: "msg", role: "status" }, "");
  const input = h("input", { type: "search", id: "q", placeholder: "Album or artist", autocomplete: "off", oninput: () => { clearTimeout(timer); timer = setTimeout(run, 300); } });
  async function run() {
    const q = input.value.trim(), mine = ++turn;
    if (!q) { found.replaceChildren(); msg.textContent = ""; return; }
    msg.textContent = "Searching...";
    try {
      const { data } = await deezer("search/album", { q, limit: 30 });
      if (mine !== turn) return;
      const rank = (d) => (d.record_type === "single" ? 1 : 0);
      const list = [...data].sort((a, b) => rank(a) - rank(b)).slice(0, 20);
      msg.textContent = list.length ? "" : `No albums found for "${q}". You can add it yourself below.`;
      found.replaceChildren(...list.map((d) => {
        const a = fromDeezer(d), have = findLogged(a), kind = { ep: "EP", single: "Single" }[d.record_type];
        return h("li", {}, h("button", { type: "button", onclick: () => openLog(have || a) }, cover(a, 56),
          h("span", {}, h("strong", {}, a.title), h("span", { class: "meta" }, a.artist + (kind ? ` (${kind})` : ""))),
          h("span", { class: "meta small" }, have ? `On your wall: ${rating(have) ?? "not rated"}` : "")));
      }));
    } catch {
      if (mine !== turn) return;
      found.replaceChildren();
      msg.textContent = "Couldn't reach the album search. Check your connection, or add the album yourself below.";
    }
  }
  sheet("What did you listen to?", h("label", { class: "lab", htmlFor: "q" }, "Search"), input, msg, found,
    h("button", { class: "link", type: "button", onclick: () => openManual(input.value.trim()) }, "Can't find it? Add it yourself"));
  input.focus();
}

function openManual(title) {
  const t = h("input", { type: "text", id: "mt", value: title, required: true }), ar = h("input", { type: "text", id: "ma", required: true }), y = h("input", { type: "text", id: "my", inputMode: "numeric", maxLength: 4 });
  const file = h("input", { type: "file", id: "mc", accept: "image/*" }), err = h("p", { class: "err", role: "alert" });
  const field = (label, el) => h("fieldset", {}, h("label", { class: "lab", htmlFor: el.id }, label), el);
  sheet("Add an album yourself", h("form", { onsubmit: async (e) => {
    e.preventDefault();
    err.textContent = "";
    if (!t.value.trim() || !ar.value.trim()) { err.textContent = "Add a title and an artist."; return; }
    let img = "";
    if (file.files[0]) {
      try { img = await shrink(file.files[0]); } catch { err.textContent = "That image couldn't be opened. Try a JPG or PNG."; return; }
    }
    const a = { id: "my" + uid(), deezerId: null, artistId: null, title: t.value.trim(), artist: ar.value.trim(), year: y.value.trim(), cover: img, heardBefore: false, review: "", listens: [] };
    openLog(findLogged(a) || a);
  } }, field("Album title", t), field("Artist", ar), field("Year (optional)", y), field("Cover image (optional)", file), err,
    h("div", { class: "row" }, h("button", { class: "btn" }, "Continue"), h("button", { class: "btn quiet", type: "button", onclick: openSearch }, "Back to search"))));
  t.focus();
}

async function shrink(file) {
  const bmp = await createImageBitmap(file), side = Math.min(bmp.width, bmp.height), n = Math.min(500, side);
  const c = h("canvas", { width: n, height: n });
  c.getContext("2d").drawImage(bmp, (bmp.width - side) / 2, (bmp.height - side) / 2, side, side, 0, 0, n, n);
  return c.toDataURL("image/jpeg", .82);
}

function radios(name, legend, options, value, onchange) {
  return h("fieldset", {}, h("legend", {}, `${legend} (optional)`), h("div", { class: "chips" }, options.map(([v, label]) =>
    h("label", {}, h("input", { type: "radio", name, value: v, checked: v === value, onchange: () => onchange?.(v) }), h("span", {}, label)))));
}

// Pick one (click again to clear) or type your own. Things you've typed before become options.
function choice(name, legend, base, field, value, hint = "Something else") {
  const past = [...new Set(state.albums.flatMap((a) => [a[field], ...a.listens.map((l) => l[field])]))].filter((v) => v && !base.includes(v)).slice(0, 8);
  const options = [...base, ...past];
  const other = h("input", { type: "text", class: "other", maxLength: 80, placeholder: hint, "aria-label": `${legend} ${hint}`, value: options.includes(value) ? "" : value || "" });
  const boxes = options.map((v) => h("input", { type: "checkbox", name, value: v, checked: v === value, onchange: (e) => {
    if (!e.target.checked) return;
    boxes.forEach((b) => { if (b !== e.target) b.checked = false; }); other.value = "";
  } }));
  other.addEventListener("input", () => { if (other.value.trim()) boxes.forEach((b) => (b.checked = false)); });
  const el = h("fieldset", {}, h("legend", {}, `${legend} (optional)`), h("div", { class: "chips" }, boxes.map((b) => h("label", {}, b, h("span", {}, b.value)))), other);
  return { el, get: () => boxes.find((b) => b.checked)?.value || other.value.trim() };
}

const foundChoice = (album) => choice("found", "How did you hear about it?", FOUND, "foundVia", album.foundVia, "Someone or somewhere else");

function openFound(album) {
  const found = foundChoice(album);
  sheet(album.title, h("form", { onsubmit: (e) => {
    e.preventDefault();
    album.foundVia = found.get();
    if (save()) { dialog.close(); route(); }
  } }, found.el, h("button", { class: "btn" }, "Save")));
}

// album: on the wall or brand new. listen: set when editing. remembering: adding the forgotten first listen.
function openLog(album, listen = null, remembering = false) {
  const isNew = !byId(album.id), old = isNew ? null : rating(album);
  let r = listen ? listen.rating : isNew ? 6 : old;
  let mode = listen ? (listen.date ? "then" : "forgot") : remembering ? "then" : "now";
  let before = false;

  const box = h("div", {}, cover(album, 272)), num = h("div", { class: "num", "aria-hidden": "true" });
  const slider = h("input", { type: "range", id: "rate", min: 1, max: 10, step: .5, value: r ?? 6, oninput: () => { r = Number(slider.value); skip.checked = later.checked = false; drawRating(); } });
  // Two ways to leave the rating out. Ticking one unticks the other; moving the fader unticks both.
  const without = (on, other) => { if (on.checked) other.checked = false; r = on.checked ? null : Number(slider.value); drawRating(); };
  const skip = h("input", { type: "checkbox", checked: r == null && !listen?.thinking, onchange: () => without(skip, later) });
  const later = h("input", { type: "checkbox", checked: !!listen?.thinking, onchange: () => without(later, skip) });
  function drawRating() {
    box.style.width = (span(r) / MAX) * 100 + "%";
    num.replaceChildren(r == null ? h("span", { class: "none" }, noRating(later.checked)) : String(r));
    num.style.fontWeight = 400 + (r ?? 0) * 50;
    slider.classList.toggle("off", r == null);
    slider.setAttribute("aria-valuetext", r == null ? noRating(later.checked) : `${r} out of 10`);
  }
  drawRating();

  const date = h("input", { type: "date", id: "ld", max: today(), value: listen ? listen.date : remembering ? "" : today() });
  const time = h("input", { type: "time", id: "lt", value: listen?.time || "" });
  const exact = h("div", { class: "two" }, h("div", {}, h("label", { class: "lab", htmlFor: "ld" }, "Date"), date), h("div", {}, h("label", { class: "lab", htmlFor: "lt" }, "Time (optional)"), time));
  const setMode = (m) => { mode = m; exact.hidden = m !== "then"; };
  setMode(mode);
  const whenField = radios("when", "When did you listen?", [...(listen ? [] : [["now", "Just now"]]), ["then", "Pick a date"], ["forgot", "I don't remember"]], mode, setMode);
  whenField.append(exact);

  const playedOn = choice("on", "What did you hear it on?", PLAYED_ON, "playedOn", listen?.playedOn);
  const format = choice("fmt", "What format?", FORMATS, "format", listen?.format);
  const place = choice("where", "Where were you?", PLACES, "place", listen?.place);
  const doing = choice("doing", "Doing anything else?", DOING, "doing", listen?.doing);
  const found = isNew ? foundChoice(album) : null;
  const review = h("textarea", { id: "lr", value: album.review, style: { minHeight: "7rem" } });
  const recs = h("input", { type: "text", id: "lrec", placeholder: "@name, @name", maxLength: 400, autocomplete: "off", value: (album.recs || []).map((n) => "@" + n).join(", ") });
  const err = h("p", { class: "err", role: "alert" });

  const submit = (e) => {
    e.preventDefault();
    err.textContent = "";
    if (mode === "then" && date.value > today()) {
      err.textContent = "That date is in the future.";
      date.focus(); return;
    }
    const entry = {
      id: listen?.id || uid(), created: listen?.created || Date.now(), rating: r, thinking: later.checked,
      date: mode === "now" ? today() : mode === "then" ? date.value : "",
      time: mode === "now" ? nowTime() : mode === "then" && date.value ? time.value : "",
      playedOn: playedOn.get(), format: format.get(), place: place.get(), doing: doing.get(),
    };
    const undo = JSON.stringify(state);
    // A suggestion or search result may have been logged since this form opened.
    const target = byId(album.id) || { ...album, listens: [], heardBefore: before };
    if (!byId(album.id)) state.albums.push(target);
    target.review = review.value;
    anchor = target.id;
    const told = (target.recs || []).map((n) => n.toLowerCase());
    target.recs = names(recs.value);
    const fresh = target.recs.filter((n) => !told.includes(n.toLowerCase()));
    if (found) target.foundVia = found.get();
    if (remembering) target.heardBefore = false;
    target.listens = listen ? target.listens.map((l) => (l.id === listen.id ? entry : l)) : [...target.listens, entry];
    if (!save()) { state = JSON.parse(undo); return; }
    dialog.close();
    if (query && !matches(target)) { query = $("#find-q").value = ""; $("#find-n").textContent = ""; } // don't hide what was just logged
    if (isNew && target.deezerId && !target.year) deezer(`album/${target.deezerId}`).then((d) => { target.year = (d.release_date || "").slice(0, 4); save(); }, () => {});
    if (listen && signedIn() && fresh.length) deliver(target, fresh);
    if (listen) { route(); toast(listen.thinking && r != null ? `${target.title} is now rated ${rating(target)}` : "Listen updated"); return; }
    const now = rating(target);
    toast(entry.thinking ? `${target.title} saved. Rate it when you're ready` : isNew ? `${target.title} is on your wall` : old == null && now != null ? `${target.title} is now rated ${now}` : now > old ? `${target.title} grew from ${old} to ${now}` : now < old ? `${target.title} shrank from ${old} to ${now}` : `Listen added to ${target.title}`);
    if (signedIn() && fresh.length) deliver(target, fresh);
    if (location.hash === "#/" || !location.hash) route(); else location.hash = "#/";
    if (isNew) askGuest();
  };

  sheet(listen ? "Edit this listen" : remembering ? "Your first listen" : album.title,
    h("p", { class: "meta", style: { margin: "-1rem 0 1.25rem" } }, listen || remembering ? `${album.title} by ${album.artist}` : album.artist),
    h("form", { class: "logger", noValidate: true, onsubmit: submit },
      h("div", { class: "stage" }, h("div", { class: "frame" }, box), h("div", {}, num, h("label", { htmlFor: "rate" }, listen || remembering ? "Rating for this listen" : "How much did you love it?"), slider,
        h("div", { class: "chips" }, h("label", {}, skip, h("span", {}, "Just save it to wall")), h("label", {}, later, h("span", {}, "Listened, still thinking about the rating"))))),
      h("div", {},
        isNew && radios("first", "Was this your first listen?", [["yes", "Yes, first time"], ["no", "No, but I don't remember the first time"]], "yes", (v) => { before = v === "no"; }),
        whenField, found?.el, format.el, playedOn.el, place.el, doing.el,
        h("fieldset", {}, h("label", { class: "lab", htmlFor: "lr" }, "Your review of the album (optional)"), review),
        h("fieldset", {}, h("label", { class: "lab", htmlFor: "lrec" }, "Do you or did you recommend this to anyone? (optional)"), recs, suggestNames(recs)),
        err, h("button", { class: "btn" }, listen ? "Save changes" : isNew ? "Put it on the wall" : "Add listen"))));
  slider.focus({ preventScroll: true });
}

/* ---------- backup ---------- */

$("#export").addEventListener("click", downloadBackup);
function downloadBackup() {
  const url = URL.createObjectURL(new Blob([JSON.stringify(state, null, 2)], { type: "application/json" }));
  h("a", { href: url, download: `heard-${today()}.json` }).click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
$("#import").addEventListener("click", () => $("#import-file").click());
$("#import-file").addEventListener("change", async (e) => {
  const file = e.target.files[0];
  e.target.value = "";
  if (!file) return;
  let next = null;
  try { next = clean(JSON.parse(await file.text())); } catch { /* handled below */ }
  if (!next) return toast("That file isn't a Heard backup.");
  if ((state.albums.length || state.profile.name) && !confirm(`Replace your profile and the ${state.albums.length} albums on your wall with this backup (${next.albums.length} albums)?`)) return;
  const old = state;
  next.share ||= old.share;
  state = next;
  if (!save()) { state = old; return; }
  tiles.forEach((t) => t.remove()); tiles.clear();
  route();
});

/* ---------- routing ---------- */

let lastHash = null;
function route() {
  const hash = location.hash || "#/", [, view = "", id] = hash.split("/");
  const moved = hash !== lastHash;
  lastHash = hash;
  const pages = { diary: diaryPage, suggestions: suggestionsPage, profile: () => [...profilePage(), ...accountSection(), ...shareSection()], people: () => (online ? peoplePage() : null), u: () => (online ? personPage(id) : null), album: () => byId(id) && albumPage(byId(id)) };
  const content = pages[view]?.();
  $("#wall-view").hidden = !!content;
  $("#page").hidden = !content;
  $("#page").replaceChildren(...(content || []).flat());
  const current = !content ? "wall" : view === "u" ? "people" : view;
  document.querySelectorAll("[data-nav]").forEach((a) => a.dataset.nav === current ? a.setAttribute("aria-current", "page") : a.removeAttribute("aria-current"));
  $("#me-link").textContent = guest() ? "Sign up" : "Profile";
  const name = { diary: "Diary", suggestions: "Suggestions", profile: guest() ? "Sign up" : "Profile", people: "People", u: "@" + id, album: byId(id)?.title }[content ? view : ""];
  document.title = name ? `${name} | Heard` : "Heard";
  if (moved) scrollTo(0, 0);
  if (!content) { $("#wall").offsetWidth; drawWall(!tiles.size && state.albums.length > 1); sweep(); } else { clearTimeout(restTimer); zoomOut(); peek(null); }
}

addEventListener("hashchange", route);
$("#open-log").addEventListener("click", () => openSearch());
let resizeTimer;
addEventListener("resize", () => { clearTimeout(resizeTimer); resizeTimer = setTimeout(() => { if (!$("#wall-view").hidden && !drag) drawWall(true); }, 120); });
addEventListener("storage", (e) => { if (e.key === KEY && !dialog.open) { state = load(); route(); } }); // another tab changed something
// social.js calls route() once everything is loaded.
