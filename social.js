"use strict";
/* Accounts, syncing, other people's walls and recommendations. Loaded after app.js. */

const CLOUD = { url: (window.CRATE_CLOUD?.url || "").trim().replace(/\/+$/, ""), key: (window.CRATE_CLOUD?.key || "").trim() };
const online = !!(CLOUD.url && CLOUD.key);
const readJSON = (k) => { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } };
const SESSION = "crate-session", SYNC = "crate-sync";

let session = online ? readJSON(SESSION) : null; // { access, refresh, expires, id, profile }
let sync = readJSON(SYNC) || { user: null, rev: 0, dirty: false };
const signedIn = () => !!session?.profile;
const guest = () => online && !session;

function setSession(s) {
  session = s;
  if (s) localStorage.setItem(SESSION, JSON.stringify(s)); else localStorage.removeItem(SESSION);
}
const setSync = (s) => { sync = s; localStorage.setItem(SYNC, JSON.stringify(s)); };

/* ---------- talking to Supabase ---------- */

async function request(path, { method = "GET", body, headers = {}, token } = {}) {
  const res = await fetch(CLOUD.url + path, {
    method,
    headers: { apikey: CLOUD.key, ...(token && { Authorization: `Bearer ${token}` }), ...(body !== undefined && { "Content-Type": "application/json" }), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { /* not JSON */ }
  if (!res.ok) throw Object.assign(new Error(data?.msg || data?.message || data?.error_description || `Error ${res.status}`), { status: res.status, code: data?.error_code || data?.code });
  return data;
}

const fromAuth = (r, profile = null) => ({ access: r.access_token, refresh: r.refresh_token, expires: Date.now() + r.expires_in * 1000, id: r.user.id, profile });

// Only one refresh at a time, also across tabs, because each refresh token works once.
let refreshing = null;
function freshToken() {
  if (!session) return null;
  if (session.expires - Date.now() > 60000) return session.access;
  const run = async () => {
    const stored = readJSON(SESSION);
    if (stored && stored.id === session?.id && stored.expires - Date.now() > 60000) { session = stored; return session.access; }
    try {
      const r = await request("/auth/v1/token?grant_type=refresh_token", { method: "POST", body: { refresh_token: session.refresh } });
      setSession(fromAuth(r, session.profile));
      return session.access;
    } catch (e) {
      if (e.status >= 400 && e.status < 500 && e.status !== 429) { setSession(null); toast("You've been logged out. Log in again to keep syncing"); }
      throw e;
    }
  };
  refreshing ||= (navigator.locks ? navigator.locks.request("crate-refresh", run) : run()).finally(() => { refreshing = null; });
  return refreshing;
}

const api = async (path, options = {}) => request(path, { ...options, token: await freshToken() });
const table = (path) => api("/rest/v1/" + path);
const call = (fn, body = {}) => api("/rest/v1/rpc/" + fn, { method: "POST", body });
const PERSON = "id,username,name,bio,photo";

/* ---------- syncing ---------- */

const okCover = (c) => /^https:\/\/[a-z0-9-]+\.dzcdn\.net\//.test(c) || (/^data:image\/jpeg;base64,/.test(c) && c.length <= 300000) ? c : "";
const albumFacts = (a) => ({ deezer_id: a.deezerId, artist_id: a.artistId, title: a.title.slice(0, 300), artist: a.artist.slice(0, 300), cover: okCover(a.cover) });
// What other people can see of an album. Anything switched to private is left out here, so it never reaches the public table.
function publicAlbum(a) {
  const s = state.share || { review: true }, cut = (v, on) => (on ? v.slice(0, 300) : "");
  const details = !state.share ? {} : { found: cut(a.foundVia, s.found), before: a.heardBefore, listens: sorted(a).slice(-500).map((l) => ({
    rating: l.rating, thinking: l.thinking, date: cut(l.date, s.when), time: cut(l.time, s.when),
    playedOn: cut(l.playedOn, s.gear), format: cut(l.format, s.gear), place: cut(l.place, s.place), doing: cut(l.doing, s.doing) })) };
  return { id: a.id, ...albumFacts(a), year: a.year.slice(0, 10), rating: rating(a), thinking: !!undecided(a), review: s.review ? a.review.slice(0, 5000) : "", listens: a.listens.length, details };
}
const shown = () => state.albums.filter((a) => !a.hidden);
// The arrangement lists album ids, so albums kept private have to come out of it too.
function publicLayouts() {
  const ids = new Set(shown().map((a) => a.id));
  if (state.layouts.order) return { order: state.layouts.order.filter((id) => ids.has(id)) };
  return Object.fromEntries(Object.entries(state.layouts).map(([mode, l]) => [mode, { u: l.u,
    spots: Object.fromEntries(Object.entries(l.spots).filter(([id]) => ids.has(id))),
    packed: l.packed.split(",").filter((p) => ids.has(p.slice(0, p.lastIndexOf(":")))).join() }]));
}

// Combines two versions of a log. Nothing logged in either one is lost.
function combine(base, extra) {
  const out = clean(JSON.parse(JSON.stringify(base)));
  for (const b of extra.albums) {
    const a = out.albums.find((x) => x.id === b.id || (x.deezerId && x.deezerId === b.deezerId) || sameKey(x) === sameKey(b));
    if (!a) { out.albums.push(b); continue; }
    a.listens = [...a.listens.filter((l) => !b.listens.some((m) => m.id === l.id)), ...b.listens];
    a.review = b.review || a.review;
    a.foundVia = b.foundVia || a.foundVia;
    a.heardBefore = a.heardBefore && b.heardBefore;
    a.hidden = a.hidden || b.hidden;
    a.recs = names([...a.recs, ...b.recs].join(","));
  }
  out.dismissed = [...new Set([...out.dismissed, ...extra.dismissed])];
  // If two devices disagree, the more private choice wins.
  out.share = out.share && extra.share ? Object.fromEntries(Object.keys(out.share).map((k) => [k, out.share[k] && extra.share[k]])) : out.share || extra.share;
  out.layouts = out.layouts.order ? out.layouts : extra.layouts.order ? extra.layouts : { ...extra.layouts, ...out.layouts };
  if (!out.profile.name) out.profile = extra.profile;
  return out;
}

// Never swap the log out from under someone who is typing, dragging or has a form open.
const busy = () => dialog.open || !!drag || !!document.activeElement?.matches("textarea, input");
function adopt(next) {
  state = clean(next) || blank();
  localStorage.setItem(KEY, JSON.stringify(state));
  if (!busy()) route();
}

let pushTimer = 0, working = false;
function saved() { // called by save() in app.js
  if (!online || !session || sync.user !== session.id) return;
  if (!sync.dirty) setSync({ ...sync, dirty: true });
  clearTimeout(pushTimer);
  pushTimer = setTimeout(syncNow, 1500);
}

async function syncNow() {
  if (!signedIn() || working) return;
  working = true;
  clearTimeout(pushTimer);
  try {
    for (let tries = 0; tries < 4; tries++) {
      if (sync.user !== session.id || !sync.dirty || tries) if (!(await pull())) { pushTimer = setTimeout(syncNow, 3000); return; }
      if (!sync.dirty) return;
      setSync({ ...sync, dirty: false });
      let rev;
      try { rev = await call("save_log", { p_data: state, p_base: sync.rev, p_albums: shown().map(publicAlbum), p_layouts: publicLayouts() }); }
      catch (e) { setSync({ ...sync, dirty: true }); throw e; }
      if (rev !== -1) { setSync({ ...sync, rev }); if (!sync.dirty) return; } else setSync({ ...sync, dirty: true });
    }
  } catch (e) {
    console.warn("Sync failed", e.message);
    if (e.status === 400 || e.status === 413) toast("Your last change couldn't be saved to your account. It's still in this browser");
    else pushTimer = setTimeout(syncNow, 30000);
  } finally { working = false; }
}

// Brings in what the account has. Returns false if it has to wait.
async function pull() {
  const [row] = await table(`vaults?select=data,rev&user_id=eq.${session.id}`);
  const rev = row?.rev || 0, theirs = row && clean(row.data);
  if (sync.user === session.id) {
    if (rev === sync.rev || !theirs) { if (rev !== sync.rev) setSync({ ...sync, rev, dirty: true }); return true; }
    if (busy()) return false;
    adopt(sync.dirty ? combine(theirs, state) : theirs);
    setSync({ ...sync, rev });
    return true;
  }
  // First time this account is used in this browser. Keep a copy of what was here, just in case.
  if (busy()) return false;
  if (state.albums.length) try { localStorage.setItem("crate-before-account", JSON.stringify(state)); } catch { /* no room for a copy */ }
  const mine = sync.user === null ? state : blank(); // someone else's leftovers don't join your log
  const joined = theirs ? combine(theirs, mine) : combine(mine, blank());
  const { name, bio, photo } = session.profile;
  joined.profile = { name, bio, photo };
  setSync({ user: session.id, rev, dirty: true });
  adopt(joined);
  return true;
}

/* ---------- accounts ---------- */

const field = (id, label, props) => { const input = h("input", { id, class: "text", ...props }); return { input, el: h("fieldset", {}, h("label", { class: "lab", htmlFor: id }, label), input) }; };
// A password box with a way to check what you typed.
function passField(label, autocomplete) {
  const f = field("ap", label, { type: "password", autocomplete });
  const show = h("button", { class: "link", type: "button", onclick: () => { const on = f.input.type === "password"; f.input.type = on ? "text" : "password"; show.textContent = on ? "Hide password" : "Show password"; } }, "Show password");
  f.el.append(h("p", { class: "small", style: { marginTop: ".4rem" } }, show));
  return f;
}
const tidyName = (v) => v.trim().replace(/^@+/, "").toLowerCase();
const USERNAME = /^[a-z0-9_]{3,20}$/;
const usernameField = () => field("au", "Username (letters, numbers and _)", { type: "text", maxLength: 21, autocomplete: "username", autocapitalize: "none", spellcheck: false });

function explain(e) {
  return {
    user_already_exists: "That email already has an account. Log in instead.",
    email_exists: "That email already has an account. Log in instead.",
    invalid_credentials: "That email and password don't match.",
    weak_password: "Pick a stronger password, at least 8 characters.",
    email_address_invalid: "That email address doesn't look right.",
    validation_failed: "That email address doesn't look right.",
    email_not_confirmed: "Open the link in the email we sent you first, then log in.",
    same_password: "That's already your password. Pick a different one.",
    reauthentication_needed: "Log out and in again first, then change it.",
    email_address_not_authorized: "Password emails don't reach everyone yet. Ask Ivana to help you get back in.",
    over_request_rate_limit: "Too many tries. Wait a few minutes.",
    over_email_send_rate_limit: "Too many emails right now. Try again in an hour.",
    23505: "That username is taken.",
  }[e.code] || (e instanceof TypeError ? "Couldn't reach Heard. Check your connection." : e.message);
}

// A form that shows errors and can't be sent twice.
function form(button, fields, submit, ...after) {
  const err = h("p", { class: "err", role: "alert" }), go = h("button", { class: "btn" }, button);
  return h("form", { noValidate: true, onsubmit: async (e) => {
    e.preventDefault();
    err.textContent = ""; go.disabled = true;
    try { err.textContent = (await submit()) || ""; } catch (x) { err.textContent = explain(x); }
    go.disabled = false;
  } }, fields.map((f) => f.el), after, err, go);
}

function openSignup() {
  const user = usernameField(), name = field("an", "Name", { type: "text", maxLength: 40, value: state.profile.name, autocomplete: "name" });
  const email = field("ae", "Email (never shown)", { type: "email", autocomplete: "email" }), pass = passField("Password (at least 8 characters)", "new-password");
  sheet("Create your account", form("Create account", [user, name, email, pass], async () => {
    const username = tidyName(user.input.value);
    if (!USERNAME.test(username)) return "Usernames are 3 to 20 letters, numbers or _.";
    if (!name.input.value.trim()) return "Add your name.";
    if (pass.input.value.length < 8) return "Use at least 8 characters for your password.";
    if ((await table(`profiles?select=id&username=eq.${username}`)).length) return "That username is taken.";
    const r = await request("/auth/v1/signup", { method: "POST", body: { email: email.input.value.trim(), password: pass.input.value } });
    if (!r.access_token) return "Almost there: open the link we emailed you, then log in.";
    state.share = Object.fromEntries(Object.keys(shareKinds()).map((k) => [k, true]));
    save();
    setSession(fromAuth(r));
    await makeProfile(username, name.input.value.trim());
    await enter();
    if (!state.profile.photo) openProfile("Add a photo");
  }, h("p", { class: "note" }, "Anyone can see your profile and everything you log, including when and where you listened. You can switch things to private in your profile, or keep single albums to yourself. Who you recommend albums to is always private.")),
  h("p", { class: "swap" }, "Have an account? ", h("button", { class: "link", type: "button", onclick: openLogin }, "Log in")));
  user.input.focus();
}

function openLogin() {
  const email = field("ae", "Email", { type: "email", autocomplete: "email" }), pass = passField("Password", "current-password");
  sheet("Log in", form("Log in", [email, pass], async () => {
    setSession(fromAuth(await request("/auth/v1/token?grant_type=password", { method: "POST", body: { email: email.input.value.trim(), password: pass.input.value } })));
    await enter();
  }), h("p", { class: "swap" }, h("button", { class: "link", type: "button", onclick: () => openForgot(email.input.value) }, "Forgot password?")),
  h("p", { class: "swap" }, "New here? ", h("button", { class: "link", type: "button", onclick: openSignup }, "Create an account")));
  email.input.focus();
}

function openForgot(known = "") {
  const email = field("ae", "Email", { type: "email", autocomplete: "email", value: known });
  sheet("Forgot password", form("Email me a link", [email], async () => {
    const to = email.input.value.trim();
    if (!to) return "Add the email you signed up with.";
    await request("/auth/v1/recover?redirect_to=" + encodeURIComponent(location.origin + location.pathname), { method: "POST", body: { email: to } });
    sheet("Check your email", h("p", { class: "note" }, `If ${to} has an account, a link to pick a new password is on its way. Look in spam too, and open the newest email.`));
  }, h("p", { class: "note" }, "We'll send a link to pick a new password. Your albums stay as they are.")),
  h("p", { class: "swap" }, h("button", { class: "link", type: "button", onclick: openLogin }, "Back to log in")));
  email.input.focus();
}

// Used from the emailed link (back holds its tokens) and from the profile page.
function openNewPassword(back, email) {
  const pass = passField("New password (at least 8 characters)", "new-password");
  sheet(back ? "Pick a new password" : "Change password", form("Save password", [pass], async () => {
    if (pass.input.value.length < 8) return "Use at least 8 characters for your password.";
    const user = await request("/auth/v1/user", { method: "PUT", body: { password: pass.input.value }, token: back ? back.access : await freshToken() });
    if (!back) { dialog.close(); toast("Password changed"); return; }
    setSession({ ...back, id: user.id, profile: null });
    await enter();
  }, email && h("p", { class: "note" }, "For ", h("strong", {}, email))));
  pass.input.focus();
}

// Someone arriving from a password email: the link puts its tokens, or what went wrong, after the #.
async function fromEmail() {
  const p = new URLSearchParams(location.hash.slice(1));
  if (!p.has("access_token") && !p.has("error_code")) return;
  history.replaceState(null, "", location.pathname + location.search + "#/"); // keep the tokens out of the address bar and history
  const expired = () => { openForgot(); dialog.querySelector(".err").textContent = "That link has expired or was already used. Get a new one."; };
  if (p.get("type") !== "recovery") { if (p.has("error_code")) expired(); return; }
  const back = { access: p.get("access_token"), refresh: p.get("refresh_token"), expires: Date.now() + (Number(p.get("expires_in")) || 3600) * 1000 };
  try { openNewPassword(back, (await request("/auth/v1/user", { token: back.access })).email); }
  catch (e) { if (e instanceof TypeError) toast(explain(e)); else expired(); }
}

async function makeProfile(username, name) {
  const profile = { id: session.id, username, name, bio: state.profile.bio.slice(0, 140), photo: state.profile.photo };
  await api("/rest/v1/profiles", { method: "POST", body: profile, headers: { Prefer: "return=minimal" } });
  setSession({ ...session, profile });
}

async function loadMe() {
  const [profile] = await table(`profiles?select=${PERSON}&id=eq.${session.id}`);
  setSession({ ...session, profile: profile || null });
  return profile;
}

async function enter() {
  if (!session.profile && !(await loadMe())) return openUsername();
  dialog.close();
  document.activeElement?.blur();
  await syncNow();
  route();
  toast(`Hi ${session.profile.name}`);
  refreshInbox();
  askShare();
}

function openUsername() { // signed up, but the username step never finished
  const user = usernameField(), name = field("an", "Name", { type: "text", maxLength: 40, value: state.profile.name });
  sheet("Pick a username", form("Save", [user, name], async () => {
    const username = tidyName(user.input.value);
    if (!USERNAME.test(username)) return "Usernames are 3 to 20 letters, numbers or _.";
    if (!name.input.value.trim()) return "Add your name.";
    await makeProfile(username, name.input.value.trim());
    await enter();
  }));
  user.input.focus();
}

function forget() {
  setSession(null);
  setSync({ user: null, rev: 0, dirty: false });
  localStorage.removeItem(KEY); localStorage.removeItem("crate-before-account"); localStorage.removeItem(GUEST);
  state = blank(); inbox = []; badge();
  location.hash = "#/"; route();
}

async function logOut() {
  await syncNow();
  if (sync.dirty && !confirm("Your latest changes haven't reached your account yet. Log out and lose them?")) return;
  request("/auth/v1/logout?scope=local", { method: "POST", token: session?.access }).catch(() => {});
  forget();
  toast("Logged out");
}

async function deleteAccount() {
  if (prompt(`This deletes your account, your wall and every listen, for good. Type ${session.profile.username} to confirm.`) !== session.profile.username) return;
  try { await call("delete_account"); forget(); toast("Your account is deleted"); } catch (e) { toast(explain(e)); }
}

async function profileSaved() { // called after "Edit profile"
  if (!signedIn()) return;
  const { name, bio, photo } = state.profile;
  try {
    await api(`/rest/v1/profiles?id=eq.${session.id}`, { method: "PATCH", body: { name, bio, photo }, headers: { Prefer: "return=minimal" } });
    setSession({ ...session, profile: { ...session.profile, name, bio, photo } });
  } catch (e) { toast("Your public profile didn't update. " + explain(e)); }
}

const accountButtons = () => [h("button", { class: "btn", type: "button", onclick: openSignup }, "Create account"), h("button", { class: "btn quiet", type: "button", onclick: openLogin }, "Log in")];

// The top of the profile page for someone without an account. The account is the profile.
function guestIntro() {
  const n = state.albums.length;
  return h("div", {}, h("h1", {}, "Create your account"),
    h("p", { class: "lead" }, "Your account is your profile: your name, your photo and your wall. Friends can find you and you can send each other albums."),
    n > 0 && h("p", { class: "note", style: { marginTop: "1rem" } }, `The ${n === 1 ? "album" : `${n} albums`} you've logged will come with you.`),
    h("div", { class: "row", style: { marginTop: "1.5rem" } }, accountButtons()));
}

// After a guest's first album. Asked once.
const GUEST = "crate-guest";
function askGuest() {
  if (!guest() || localStorage.getItem(GUEST)) return;
  localStorage.setItem(GUEST, "1");
  sheet("Keep your albums safe", h("p", { class: "note" }, "Right now they're only saved in this browser. If you clear it or switch devices, they're gone."),
    h("h3", {}, "With an account"), h("p", { class: "note" }, "Your albums are saved for you, on any device. Friends can see your wall and send you albums."),
    h("div", { class: "row" }, accountButtons()),
    h("h3", {}, "As a guest"), h("p", { class: "note" }, "Keep logging in this browser, and download a backup now and then. The link is always at the bottom of your wall."),
    h("div", { class: "row" }, h("button", { class: "btn quiet", type: "button", onclick: () => dialog.close() }, "Continue as guest"),
      h("button", { class: "link", type: "button", onclick: downloadBackup }, "Download backup")));
}

function accountSection() {
  if (!online) return [];
  if (!session) return []; // guestIntro covers it
  if (!session.profile) return [h("h2", {}, "Account"), h("button", { class: "btn", type: "button", onclick: openUsername }, "Pick a username")];
  const link = `${location.origin === "null" ? "file://" : location.origin}${location.pathname}#/u/${session.profile.username}`;
  return [h("h2", {}, "Account"), h("p", {}, "You're ", h("strong", {}, "@" + session.profile.username), ". Changes save to your account by themselves."),
    h("div", { class: "row", style: { marginTop: "1rem" } },
      h("a", { class: "btn quiet", href: "#/u/" + session.profile.username }, "See your public wall"),
      h("button", { class: "btn quiet", type: "button", onclick: async () => { try { await navigator.clipboard.writeText(link); toast("Link copied"); } catch { prompt("Copy this link:", link); } } }, "Copy link"),
      h("button", { class: "btn quiet", type: "button", onclick: () => openNewPassword() }, "Change password"),
      h("button", { class: "btn quiet", type: "button", onclick: logOut }, "Log out"),
      h("button", { class: "link", type: "button", onclick: deleteAccount }, "Delete account"))];
}

function shareBoxes(share, onchange) {
  return h("ul", { class: "switches" }, Object.entries(shareKinds()).map(([k, label]) => h("li", {}, h("label", {},
    h("input", { type: "checkbox", checked: share[k], onchange: (e) => { share[k] = e.target.checked; onchange?.(); } }), label))));
}

// On your profile: what other people can see.
function shareSection() {
  if (!signedIn()) return [];
  const share = state.share || cleanShare({ review: true }), hidden = state.albums.filter((a) => a.hidden);
  return [h("h2", {}, "What people can see"),
    h("p", {}, "Tick what anyone can see. Your ratings always show, and who you recommend albums to never does."),
    shareBoxes(share, () => { state.share = { ...share }; if (save()) toast("Saved"); }),
    hidden.length > 0 && h("p", { class: "note" }, "Albums only you can see: ", hidden.flatMap((a, i) => [i ? ", " : "", h("a", { href: "#/album/" + a.id }, a.title)]))].filter(Boolean);
}

// On your album page: keep one album to yourself.
function hideSection(a) {
  return signedIn() && h("label", { class: "hide" }, h("input", { type: "checkbox", checked: a.hidden, onchange: (e) => {
    a.hidden = e.target.checked;
    if (save()) toast(a.hidden ? "Only you can see this album" : "Anyone can see this album");
  } }), "Only I can see this album");
}

// Accounts from before listens could be shared choose for themselves. Until they do, nothing more is shown.
function askShare() {
  if (!signedIn() || state.share || sync.user !== session.id || busy() || localStorage.getItem("crate-asked") === session.id) return;
  localStorage.setItem("crate-asked", session.id);
  const share = cleanShare(Object.fromEntries(Object.keys(shareKinds()).map((k) => [k, true])));
  sheet("Share your whole log?", h("p", { class: "note" }, "Until now, people only saw your ratings and reviews. Untick anything you'd rather keep private. You can change this in your profile whenever you like."),
    shareBoxes(share), h("div", { class: "row" },
      h("button", { class: "btn", type: "button", onclick: () => { state.share = share; save(); dialog.close(); route(); toast("Saved"); } }, "Share what's ticked"),
      h("button", { class: "btn quiet", type: "button", onclick: () => dialog.close() }, "Not now")));
}

/* ---------- people ---------- */

// Fills a box once the data arrives, unless the page has changed by then.
function later(load, show, failed = "Couldn't load this. Check your connection.") {
  const box = h("div", {}, h("p", { class: "msg", role: "status" }, "Loading..."));
  const run = () => load().then((d) => box.replaceChildren(...[show(d)].flat(3).filter(Boolean)),
    (e) => { console.warn(e.message); box.replaceChildren(h("p", { class: "msg" }, failed), h("button", { class: "btn quiet", type: "button", onclick: run }, "Try again")); });
  run();
  return box;
}
const safePhoto = (p) => (/^data:image\/png;base64,/.test(p || "") ? p : "");
const personRow = (p) => h("li", {}, h("a", { href: "#/u/" + p.username }, portrait(safePhoto(p.photo)), h("div", {}, h("strong", {}, p.name), h("p", { class: "meta" }, "@" + p.username), p.bio && h("p", {}, p.bio))));

function peoplePage() {
  const input = h("input", { type: "search", id: "pq", placeholder: "Name or @username", autocomplete: "off" });
  const list = h("div"), show = (people) => people.length ? h("ul", { class: "people" }, people.map(personRow)) : h("p", { class: "msg" }, "Nobody by that name yet.");
  let timer, turn = 0;
  const run = async () => {
    const mine = ++turn, q = tidyName(input.value).replace(/[^\p{L}\p{N}_ -]/gu, "");
    const find = q ? `&or=${encodeURIComponent(`(username.ilike.*${q.replace(/_/g, "\\_")}*,name.ilike."*${q.replace(/_/g, "\\_")}*")`)}` : "";
    const box = later(() => table(`profiles?select=${PERSON}${find}&order=created_at.desc&limit=40`), show);
    if (mine === turn) list.replaceChildren(box);
  };
  input.addEventListener("input", () => { clearTimeout(timer); timer = setTimeout(run, 300); });
  run();
  return [h("h1", {}, "People"), h("div", { class: "find" }, h("label", { class: "lab", htmlFor: "pq" }, "Find someone"), input), list];
}

// Someone else's album in the shape the rest of the site expects.
function asAlbum(r) {
  const d = r.details || {}, listens = Array.isArray(d.listens) ? d.listens.filter(Boolean).map((l, i) => ({ ...l, id: "x" + i, created: i })) : [];
  return { id: r.id, deezerId: r.deezer_id, artistId: r.artist_id, title: r.title, artist: r.artist, year: r.year, cover: okCover(r.cover), review: r.review,
    foundVia: d.found, heardBefore: d.before, listens: listens.length ? listens : [{ id: "x", rating: r.rating, thinking: r.thinking, created: 0 }] };
}

function personPage(username) {
  username = tidyName(decodeURIComponent(username || ""));
  return [later(async () => {
    if (!USERNAME.test(username)) return null;
    const [person] = await table(`profiles?select=${PERSON},layouts&username=eq.${username}`);
    if (!person) return null;
    const [rows, blocked] = await Promise.all([table(`albums?select=*&user_id=eq.${person.id}`), signedIn() ? table(`blocks?select=blocked_id&blocked_id=eq.${person.id}`) : []]);
    return { person, rows, blocked: blocked.length > 0 };
  }, (d) => {
    if (!d) return [h("h1", {}, "Nobody here"), h("p", { class: "lead" }, `There's no @${username} on Heard.`)];
    const { person, rows } = d, them = clean({ albums: rows.map(asAlbum), layouts: person.layouts });
    const heard = rows.reduce((n, r) => n + r.listens, 0), many = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`, mine = person.id === session?.id;
    document.title = `${person.name} | Heard`;
    const block = h("button", { class: "link", type: "button", onclick: async () => {
      if (!d.blocked && !confirm(`Block ${person.name}? Their recommendations won't reach you, and they won't be told.`)) return;
      try {
        if (d.blocked) await api(`/rest/v1/blocks?blocked_id=eq.${person.id}`, { method: "DELETE" });
        else await api("/rest/v1/blocks", { method: "POST", body: { blocked_id: person.id }, headers: { Prefer: "return=minimal" } });
        d.blocked = !d.blocked; block.textContent = d.blocked ? "Unblock" : "Block"; refreshInbox();
      } catch (e) { toast(explain(e)); }
    } }, d.blocked ? "Unblock" : "Block");
    const reviews = them.albums.filter((a) => a.review.trim());
    const latest = them.albums.flatMap((a) => a.listens.filter((l) => l.date).map((l) => ({ a, l }))).sort((x, y) => toDate(y.l) - toDate(x.l)).slice(0, 10);
    return [
      h("div", { class: "person" }, portrait(safePhoto(person.photo), `Photo of ${person.name}`), h("div", {}, h("h1", {}, person.name),
        h("p", { class: "meta" }, "@" + person.username), person.bio && h("p", { class: "lead" }, person.bio),
        h("p", { class: "facts" }, `${many(rows.length, "album")}, ${many(heard, "listen")}`), mine ? h("a", { class: "btn quiet", href: "#/profile" }, "Edit profile") : signedIn() && block)),
      them.albums.length ? theirWall(them, person) : h("p", { class: "msg" }, "Nothing on this wall yet."),
      latest.length > 0 && h("h2", {}, "Latest listens"),
      latest.length > 0 && h("ul", { class: "reviews" }, latest.map(({ a, l }) => h("li", {}, cover(a, 96),
        h("div", {}, h("strong", {}, a.title), a.artist && ` by ${a.artist}`, h("p", {}, when(l)), details(l) && h("p", { class: "meta" }, details(l))), number(l.rating, l.thinking)))),
      reviews.length > 0 && h("h2", {}, "Reviews"),
      reviews.length > 0 && h("ul", { class: "reviews" }, reviews.map((a) => h("li", {}, cover(a, 96),
        h("div", {}, h("strong", {}, a.title), a.artist && ` by ${a.artist}`, h("p", {}, a.review)), number(rating(a), undecided(a))))),
    ];
  })];
}

function theirWall(them, person) {
  const wall = h("div", { class: "their-wall" }), set = new Map();
  const albums = inOrder(them.albums, them.layouts);
  for (const { a, r } of albums) {
    const el = h("button", { class: "tile", type: "button", "aria-label": `${a.title} by ${a.artist || "unknown artist"}, ${r == null ? "not rated" : "rated " + r}`, onclick: () => openTheirs(a, person) }, cover(a, 500));
    if (undecided(a)) el.classList.add("undecided");
    el.album = a;
    set.set(a.id, el); wall.append(el);
  }
  let width = 0;
  new ResizeObserver(() => {
    const W = wall.clientWidth;
    if (!W || W === width) return;
    width = W;
    const { height, spots } = arrange(albums.map((x) => span(x.r)), W, Math.max(360, innerHeight - 200));
    wall.style.height = height + "px";
    albums.forEach(({ a, r }, i) => { const el = set.get(a.id); place(el, spots[i]); el.spot = spots[i]; el.style.zIndex = el.rest = 14 - span(r); });
  }).observe(wall);
  dockZoom(wall, set);
  return wall;
}

function openTheirs(a, person) {
  const mine = findLogged(a), { review, listens, ...bare } = a;
  const rows = sorted(a).map((l, i) => ({ l, i })).filter(({ l }) => listens.length > 1 || l.date || details(l));
  sheet(a.title, h("p", { class: "meta", style: { margin: "-1rem 0 1.25rem" } }, [a.artist, a.year].filter(Boolean).join(", ")),
    h("div", { class: "theirs" }, cover(a, 300), h("div", {},
      h("p", { class: "lab" }, person.name), number(rating(a), undecided(a)), review && h("p", { class: "said" }, review),
      rows.length > 0 && h("ul", { class: "heard" }, rows.map(({ l, i }) => h("li", {}, h("strong", {}, `${listenName(a, i)}: ${l.rating ?? noRating(l.thinking)}`),
        l.date && h("p", {}, when(l)), details(l) && h("p", { class: "meta" }, details(l))))),
      a.foundVia && h("p", { class: "said" }, `Heard about it from: ${a.foundVia}`),
      mine && h("p", { class: "lab" }, "You"), mine && number(rating(mine), undecided(mine)),
      h("div", { class: "row" }, mine
        ? h("a", { class: "btn", href: "#/album/" + mine.id, onclick: () => dialog.close() }, "Open on your wall")
        : h("button", { class: "btn", type: "button", onclick: () => openLog({ ...bare, id: a.deezerId ? "dz" + a.deezerId : "my" + uid(), heardBefore: false, review: "", foundVia: "@" + person.username, recs: [], listens: [] }) }, "I've heard it"),
      a.deezerId && h("a", { class: "btn quiet", href: `https://www.deezer.com/album/${a.deezerId}`, target: "_blank", rel: "noopener" }, "Listen on Deezer")))));
}

// On your album page: how other people rated the same album.
function othersSection(a) {
  if (!online || !a.deezerId) return null;
  const box = h("div");
  (async () => {
    const rows = await table(`albums?select=user_id,rating,thinking,review&deezer_id=eq.${a.deezerId}${session ? `&user_id=neq.${session.id}` : ""}&limit=30`);
    if (!rows.length) return;
    const people = await table(`profiles?select=${PERSON}&id=in.(${rows.map((r) => r.user_id).join()})`);
    box.replaceChildren(h("h2", {}, "What others think"), h("ul", { class: "people" }, rows.map((r) => {
      const p = people.find((x) => x.id === r.user_id);
      return p && h("li", {}, h("a", { href: "#/u/" + p.username }, portrait(safePhoto(p.photo)), h("div", {}, h("strong", {}, p.name), r.review && h("p", {}, r.review)), number(r.rating, r.thinking)));
    })));
  })().catch((e) => console.warn(e.message));
  return box;
}

/* ---------- recommendations between people ---------- */

async function sendRec(a, name) {
  const username = tidyName(name);
  if (!USERNAME.test(username)) return "nobody";
  return call("send_rec", { p_username: username, p_album: albumFacts(a) });
}
const REC_SAYS = { sent: (n) => `Sent to @${n}`, already: (n) => `You already sent this to @${n}`, nobody: (n) => `@${n} isn't on Heard yet. You can copy a message instead`,
  self: () => "That's you", limit: () => "That's 50 today. Send more tomorrow" };

async function deliver(a, list) { // returns the names it reached
  const reached = [], says = [];
  for (const n of list) {
    try { const r = await sendRec(a, n); says.push(REC_SAYS[r](n)); if (r === "sent" || r === "already") reached.push(n.toLowerCase()); }
    catch (e) { says.push(explain(e)); }
  }
  if (says.length) toast([...new Set(says)].join(". "));
  return reached;
}

async function sentTo(a) {
  const f = albumFacts(a);
  const rows = await table(`recs?select=to_id&title=eq.${encodeURIComponent(f.title)}&artist=eq.${encodeURIComponent(f.artist)}`);
  return rows.length ? (await table(`profiles?select=username&id=in.(${rows.map((r) => r.to_id).join()})`)).map((p) => p.username) : [];
}

// Suggests real usernames while typing after an @.
function suggestNames(input) {
  if (!signedIn()) return null;
  const list = h("datalist", { id: "who" + uid() });
  input.setAttribute("list", list.id);
  let timer;
  input.addEventListener("input", () => {
    clearTimeout(timer);
    const at = input.value.lastIndexOf(",") + 1, lead = input.value.slice(0, at), q = tidyName(input.value.slice(at));
    if (!/^[a-z0-9_]{2,20}$/.test(q)) return;
    timer = setTimeout(async () => {
      try { list.replaceChildren(...(await table(`profiles?select=username,name&username=ilike.${encodeURIComponent(q.replace(/_/g, "\\_") + "*")}&limit=6`)).map((p) => h("option", { value: `${lead}${lead ? " " : ""}@${p.username}` }, p.name))); } catch { /* only a convenience */ }
    }, 250);
  });
  return list;
}

let inbox = [];
function badge() {
  const n = inbox.filter((r) => !r.seen).length, el = $("#badge");
  el.hidden = !n; el.textContent = n; el.setAttribute("aria-label", `${n} new`);
}
async function refreshInbox() {
  if (!signedIn()) return;
  try { inbox = await call("inbox"); badge(); } catch (e) { console.warn(e.message); }
}

function inboxSection() {
  if (!signedIn()) return null;
  const box = h("div"), draw = () => box.replaceChildren(...(inbox.length ? [h("h2", {}, "Sent to you"), h("div", { class: "picks" }, inbox.map((r) => {
    const a = asAlbum({ ...r, id: r.deezer_id ? "dz" + r.deezer_id : "my" + uid(), year: "", review: "", rating: null, thinking: false }), mine = findLogged(a);
    return h("article", { class: "pick" }, cover(a, 250), h("strong", {}, a.title), h("span", {}, a.artist),
      h("p", { class: "why" }, h("a", { href: "#/u/" + r.username }, r.name), " thinks you might love this"),
      h("div", { class: "row" },
        mine ? h("a", { class: "link", href: "#/album/" + mine.id }, `On your wall: ${rating(mine) ?? "not rated"}`)
          : h("button", { class: "link", type: "button", "aria-label": `Log ${a.title}`, onclick: () => openLog({ ...a, heardBefore: false, foundVia: "@" + r.username, recs: [], listens: [] }) }, "I've heard it"),
        a.deezerId && h("a", { class: "link", href: `https://www.deezer.com/album/${a.deezerId}`, target: "_blank", rel: "noopener" }, "Listen"),
        h("button", { class: "link", type: "button", "aria-label": `Hide ${a.title}`, onclick: async () => {
          try { await call("hide_rec", { p_id: r.id }); inbox = inbox.filter((x) => x !== r); draw(); } catch (e) { toast(explain(e)); }
        } }, "Hide")));
  }))] : []));
  draw();
  refreshInbox().then(async () => {
    draw();
    if (inbox.some((r) => !r.seen)) { await call("inbox_seen"); inbox.forEach((r) => { r.seen = true; }); badge(); }
  }).catch((e) => console.warn(e.message));
  return box;
}

/* ---------- start ---------- */

$("#people-link").hidden = !online;
if (online) { fromEmail(); addEventListener("hashchange", fromEmail); }
route();
if (online) {
  const wake = async () => {
    if (!session || document.hidden) return;
    try { if (!session.profile && !(await loadMe())) return; } catch { return; }
    if (sync.user === session.id && !sync.dirty && !working) { try { await pull(); } catch (e) { console.warn(e.message); } } else await syncNow();
    refreshInbox();
    askShare();
  };
  wake();
  let last = Date.now();
  document.addEventListener("visibilitychange", () => { if (document.hidden) { if (sync.dirty) syncNow(); } else if (Date.now() - last > 20000) { last = Date.now(); wake(); } });
  addEventListener("online", wake);
  setInterval(wake, 120000);
  addEventListener("storage", (e) => { if (e.key === SESSION) { session = readJSON(SESSION); if (!busy()) route(); } if (e.key === SYNC) sync = readJSON(SYNC) || sync; });
}
