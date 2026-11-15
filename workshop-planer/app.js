"use strict";
/* ---------- helpers ---------- */
const PROPS = new Set(["value","checked","disabled","readOnly","selected","type","id","title","placeholder","rows","href"]);
function h(tag, attrs, ...kids){
  const el = document.createElement(tag);
  if (attrs) for (const k in attrs){
    const v = attrs[k];
    if (v == null || v === false) continue;
    if (k === "class") el.className = v;
    else if (k === "text") el.textContent = v;
    else if (k === "color") el.style.setProperty("--c", safeColor(v));
    else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (PROPS.has(k)) el[k] = v;
    else el.setAttribute(k, v === true ? "" : v);
  }
  for (const c of kids.flat(3)){
    if (c == null || c === false) continue;
    el.append(c.nodeType ? c : document.createTextNode(String(c)));
  }
  return el;
}
const ABC = "abcdefghijklmnopqrstuvwxyz0123456789";
const rid = n => { const a = new Uint8Array(n || 20); crypto.getRandomValues(a); return Array.from(a, x => ABC[x % 36]).join(""); };
const pad = n => String(n).padStart(2, "0");
const str = (v, max) => (typeof v === "string" ? v : "").slice(0, max || 20000);
const safeColor = c => /^#[0-9a-fA-F]{6}$/.test(c || "") ? c : "#9aa3ad";
const okId = v => typeof v === "string" && /^[A-Za-z0-9]{1,40}$/.test(v);
function toMin(t){ const m = /^(\d{1,2}):(\d{2})$/.exec(t || ""); return m ? Math.min(23, +m[1]) * 60 + Math.min(59, +m[2]) : 540; }
function fmtTime(m){ m = ((m % 1440) + 1440) % 1440; return pad(Math.floor(m / 60)) + ":" + pad(m % 60); }
function fmtDur(m){ return m < 60 ? m + "m" : Math.floor(m / 60) + "h " + pad(m % 60) + "m"; }
const clampDur = n => Math.max(0, Math.min(1440, Math.round(n)));
function parseDur(s){
  s = String(s).trim().toLowerCase().replace(",", ".");
  let m;
  if ((m = /^(\d+)\s*(m|min|min\.)?$/.exec(s))) return clampDur(+m[1]);
  if ((m = /^(\d+):(\d{1,2})$/.exec(s))) return clampDur(+m[1] * 60 + +m[2]);
  if ((m = /^(\d+(?:\.\d+)?)\s*(h|std|std\.)$/.exec(s))) return clampDur(Math.round(+m[1] * 60));
  if ((m = /^(\d+)\s*(?:h|std|std\.)\s*(\d+)\s*(m|min|min\.)?$/.exec(s))) return clampDur(+m[1] * 60 + +m[2]);
  return null;
}
const fmtDate = ms => ms ? new Date(ms).toLocaleDateString("de-DE", {day:"2-digit", month:"2-digit", year:"numeric"}) : "";

const DEFAULT_CATS = () => [
  {id:"c1", name:"Input / Theorie", color:"#4a90d9", fill:false},
  {id:"c2", name:"Übung", color:"#4fae68", fill:false},
  {id:"c3", name:"Pause", color:"#e6c63a", fill:true},
  {id:"c4", name:"Diskussion / Debriefing", color:"#e0562f", fill:false},
  {id:"c5", name:"Energizer / Icebreaker", color:"#7b5ba9", fill:false},
];
const PALETTE = ["#4a90d9","#2aa7a0","#4fae68","#9bbf3b","#e6c63a","#e89a2e","#e0562f","#d6457f","#7b5ba9","#8a94a0"];

/* ---------- state ---------- */
const S = {
  db:null, sessions:new Map(), seen:new Set(), known:[], subs:new Map(),
  route:null, day:null, blocks:[], blocksLoaded:false, unsub:null, slow:false,
  dragging:false, focusId:null, sig:"", notesOpen:false, lockMsg:"", lockBusy:false,
};
const draft = new Map();   // field key -> value typed but not yet confirmed
const deb = new Map();     // field key -> {t, run}
const Q = new Map();       // doc path -> promise chain (one write at a time per document)

function write(ref, fn){
  const p = (Q.get(ref.path) || Promise.resolve()).then(fn).then(() => true, e => { writeError(e); return false; });
  Q.set(ref.path, p);
  return p;
}
function writeError(e){
  const code = e && e.code;
  if (code === "permission-denied") toast("Firebase lehnt den Zugriff ab. Prüfe die Firestore-Regeln (README, Schritt 3).");
  else if (code === "not-found") toast("Dieser Eintrag wurde inzwischen von jemandem gelöscht.");
  else if (code === "resource-exhausted") toast("Das kostenlose Firebase-Kontingent ist für heute aufgebraucht.");
  else toast("Die Änderung wurde nicht gespeichert. Prüfe deine Internetverbindung und versuche es noch einmal.");
}
function later(key, run){
  const o = deb.get(key); if (o) clearTimeout(o.t);
  deb.set(key, {run, t:setTimeout(() => { deb.delete(key); run(); }, 600)});
}
function flush(){ for (const [, o] of deb){ clearTimeout(o.t); o.run(); } deb.clear(); }
const val = (key, model) => draft.has(key) ? draft.get(key) : model;
function typed(key, value, ref, makePatch){
  draft.set(key, value);
  later(key, () => {
    const v = draft.get(key);
    const patch = makePatch(v);
    if (!patch) { draft.delete(key); return; }
    write(ref, () => ref.update(patch)).then(() => { if (draft.get(key) === v) draft.delete(key); });
  });
}

/* ---------- my list of sessions (kept in this browser) ---------- */
const LS = "workshop-planer.sessions";
// Each entry: {id, pw, key}. id is in the link, pw is the session password,
// key is derived from both and is the name of the document in the database.
function loadKnown(){
  try { const a = JSON.parse(localStorage.getItem(LS) || "[]");
    return Array.isArray(a) ? a.filter(e => e && okId(e.id) && typeof e.pw === "string" && /^[0-9a-f]{40}$/.test(e.key)).map(e => ({id:e.id, pw:e.pw, key:e.key})) : [];
  } catch (_){ return []; }
}
function saveKnown(){ try { localStorage.setItem(LS, JSON.stringify(S.known)); } catch (_){} }
const entry = id => S.known.find(e => e.id === id) || null;
function unwatch(id){ const u = S.subs.get(id); if (u){ u(); S.subs.delete(id); } S.sessions.delete(id); S.seen.delete(id); }
function know(e){ unwatch(e.id); S.known = S.known.filter(x => x.id !== e.id).concat(e); saveKnown(); watch(e.id); }
function forget(id){
  flush();
  unwatch(id);
  if (S.route === id && S.unsub){ S.unsub(); S.unsub = null; }
  S.known = S.known.filter(x => x.id !== id); saveKnown();
  render(true);
}
const PW_ABC = "abcdefghjkmnpqrstuvwxyz23456789";
function genPassword(){
  const out = [], buf = new Uint8Array(1);
  while (out.length < 12){ crypto.getRandomValues(buf); if (buf[0] < 248) out.push(PW_ABC[buf[0] % 31]); }
  return out.slice(0, 4).join("") + "-" + out.slice(4, 8).join("") + "-" + out.slice(8).join("");
}
const normPw = v => String(v || "").trim().toLowerCase().replace(/\s+/g, "");
async function deriveKey(id, pw){
  const enc = new TextEncoder();
  const base = await crypto.subtle.importKey("raw", enc.encode(normPw(pw)), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({name:"PBKDF2", hash:"SHA-256", salt:enc.encode("workshop-planer:" + id), iterations:150000}, base, 160);
  return Array.from(new Uint8Array(bits), b => b.toString(16).padStart(2, "0")).join("");
}
function watch(id){
  if (S.subs.has(id) || !entry(id)) return;
  S.subs.set(id, sessRef(id).onSnapshot(snap => {
    if (snap.exists){
      S.sessions.set(id, snap.data()); S.seen.add(id);
    } else {
      S.sessions.delete(id);
      if (!snap.metadata.fromCache) S.seen.add(id);
    }
    render();
  }, () => { S.seen.add(id); render(true); }));
}

/* ---------- data access ---------- */
const sessRef = id => S.db.collection("sessions").doc(entry(id).key);
const blocksCol = id => sessRef(id).collection("blocks");
const stamp = () => ({updated:Date.now()});
const linkFor = id => location.origin + location.pathname + "#s-" + id;

function normSession(x){
  if (!x || typeof x !== "object") return null;
  let days = Array.isArray(x.days) ? x.days.filter(d => d && okId(d.id)).map(d => ({id:d.id, name:str(d.name, 200), start:/^\d{1,2}:\d{2}$/.test(d.start) ? d.start : "09:00"})) : [];
  if (!days.length) days = [{id:"d1", name:"Tag 1", start:"09:00"}];
  const cats = Array.isArray(x.cats) ? x.cats.filter(c => c && okId(c.id)).map(c => ({id:c.id, name:str(c.name, 100), color:safeColor(c.color), fill:!!c.fill})) : [];
  return {title:str(x.title, 300), notes:str(x.notes), days, cats, updated:+x.updated || 0};
}
function normBlock(id, x){
  x = x || {};
  return {id, day:str(x.day, 40), pos:Number.isFinite(+x.pos) ? +x.pos : 0, kind:x.kind === "section" ? "section" : "block",
    title:str(x.title, 500), desc:str(x.desc), dur:clampDur(+x.dur || 0), cat:str(x.cat, 40)};
}
const blockBody = b => ({day:b.day, pos:b.pos, kind:b.kind, title:b.title, desc:b.desc, dur:b.dur, cat:b.cat});
function cur(){
  const id = S.route; if (!id || !entry(id)) return null;
  const sess = normSession(S.sessions.get(id)); if (!sess) return null;
  return {id, sess, ref:sessRef(id), blocks:blocksCol(id)};
}
function dayBlocks(dayId, sess){
  const valid = new Set(sess.days.map(d => d.id)), first = sess.days[0].id;
  return S.blocks.filter(b => (valid.has(b.day) ? b.day : first) === dayId)
    .sort((a, b) => a.pos - b.pos || (a.id < b.id ? -1 : 1));
}
const dayOf = (c, b) => c.sess.days.some(d => d.id === b.day) ? b.day : c.sess.days[0].id;
const dayTotal = (d, sess) => dayBlocks(d.id, sess).reduce((n, b) => n + (b.kind === "block" ? b.dur : 0), 0);
async function batch(items, fn, n){ n = n || 8; for (let i = 0; i < items.length; i += n) await Promise.all(items.slice(i, i + n).map(fn)); }

/* ---------- toasts, menus, dialogs ---------- */
function toast(msg, opt){
  opt = opt || {};
  const el = h("div", {class:"toast", role:"status"}, h("span", {text:msg}));
  if (opt.action) el.append(h("button", {type:"button", text:opt.action.label, onclick:() => { el.remove(); opt.action.run(); }}));
  document.getElementById("toasts").append(el);
  if (!opt.sticky) setTimeout(() => el.remove(), opt.action ? 7000 : 4500);
  return el;
}
let menuEl = null, menuOff = null;
function closeMenu(){ if (menuEl){ menuEl.remove(); menuEl = null; } if (menuOff){ menuOff(); menuOff = null; } }
function openMenu(anchor, items, cls){
  closeMenu();
  const m = h("div", {class:"menu " + (cls || ""), role:"menu"});
  for (const it of items){
    if (!it) continue;
    if (it === "-") { m.append(h("hr")); continue; }
    m.append(h("button", {type:"button", role:"menuitem", class:it.danger ? "danger" : "", text:it.label || "", color:it.color, title:it.title,
      "aria-label":it.title, onclick:() => { closeMenu(); it.run(); }}));
  }
  document.body.append(m);
  const r = anchor.getBoundingClientRect();
  let left = r.right + scrollX - m.offsetWidth; if (left < 8) left = 8;
  let top = r.bottom + scrollY + 4;
  if (r.bottom + m.offsetHeight + 8 > innerHeight && r.top - m.offsetHeight - 4 > 0) top = r.top + scrollY - m.offsetHeight - 4;
  m.style.left = left + "px"; m.style.top = top + "px";
  menuEl = m;
  const out = e => { if (!m.contains(e.target)) closeMenu(); };
  const key = e => { if (e.key === "Escape"){ closeMenu(); if (anchor.isConnected) anchor.focus(); } };
  setTimeout(() => { document.addEventListener("pointerdown", out, true); document.addEventListener("keydown", key); }, 0);
  menuOff = () => { document.removeEventListener("pointerdown", out, true); document.removeEventListener("keydown", key); };
  const first = m.querySelector("button"); if (first) first.focus();
}
function modal(title, body, actions){
  const back = h("div", {class:"modal-back"});
  const close = () => back.remove();
  back.append(h("div", {class:"modal", role:"dialog", "aria-modal":"true", "aria-label":title},
    h("h3", {text:title}), body,
    h("div", {class:"modal-actions"}, actions.map(a => h("button", {type:"button", class:"btn " + (a.kind || ""), text:a.label,
      onclick:() => { if (a.run && a.run() === false) return; close(); }})))));
  back.addEventListener("pointerdown", e => { if (e.target === back) close(); });
  back.addEventListener("keydown", e => { if (e.key === "Escape") close(); });
  document.body.append(back);
  const f = back.querySelector("input,textarea,.modal-actions .btn:last-child"); if (f) f.focus();
  return back;
}
function confirmBox(title, text, label, run){
  modal(title, h("p", {text}), [{label:"Abbrechen"}, {label, kind:"primary", run}]);
}
function copyText(text, done){
  try { navigator.clipboard.writeText(text).then(() => toast(done), () => toast("Kopieren hat nicht geklappt. Markiere den Text und kopiere ihn von Hand.")); }
  catch (_){ toast("Kopieren hat nicht geklappt. Markiere den Text und kopiere ihn von Hand."); }
}

/* ---------- session actions ---------- */
function shareSession(id){
  const e = entry(id); if (!e) return;
  const url = linkFor(id);
  const pwInp = h("input", {type:"text", class:"share-url", id:"share-pw", readOnly:true, value:e.pw, "aria-label":"Passwort der Session", onfocus:ev => ev.target.select()});
  const renew = h("button", {type:"button", class:"btn", id:"share-renew", text:"Neues Passwort generieren", onclick:() => {
    confirmBox("Neues Passwort generieren?", "Das bisherige Passwort gilt danach nicht mehr. Alle, die weiter mitarbeiten sollen, brauchen das neue Passwort von dir.", "Neu generieren", () => {
      renew.disabled = true;
      rotatePassword(id).then(pw => { renew.disabled = false; if (pw){ pwInp.value = pw; toast("Neues Passwort gesetzt. Das alte gilt nicht mehr."); } });
    });
  }});
  modal("Session teilen", h("div", null,
    h("p", {text:"Zum Mitarbeiten braucht man beides: den Link und das Passwort dieser Session. Am sichersten verschickst du sie auf getrennten Wegen, zum Beispiel den Link per E-Mail und das Passwort per Messenger."}),
    h("label", {class:"share-label", for:"share-url", text:"Link"}),
    h("div", {class:"share-row"},
      h("input", {type:"text", class:"share-url", id:"share-url", readOnly:true, value:url, "aria-label":"Link zur Session", onfocus:ev => ev.target.select()}),
      h("button", {type:"button", class:"btn primary", id:"copy-url", text:"Link kopieren", onclick:() => copyText(url, "Link kopiert.")})),
    h("label", {class:"share-label", for:"share-pw", text:"Passwort"}),
    h("div", {class:"share-row"}, pwInp,
      h("button", {type:"button", class:"btn primary", id:"copy-pw", text:"Passwort kopieren", onclick:() => copyText(pwInp.value, "Passwort kopiert.")})),
    renew),
    [{label:"Schließen"}]);
}
async function rotatePassword(id){
  flush();
  const old = entry(id), raw = S.sessions.get(id); if (!old || !raw) return null;
  try {
    await Promise.all(Array.from(Q.values()));
    const blocks = await loadBlocks(id);
    const oldRef = sessRef(id), pw = genPassword(), key = await deriveKey(id, pw);
    const ref = S.db.collection("sessions").doc(key);
    await ref.set(Object.assign({}, raw, stamp()));
    await batch(blocks, b => ref.collection("blocks").doc(b.id).set(blockBody(b)));
    know({id, pw, key});
    if (S.route === id) attachBlocks(id);
    await batch(blocks, b => oldRef.collection("blocks").doc(b.id).delete());
    await oldRef.delete();
    return pw;
  } catch (e){ writeError(e); return null; }
}
async function unlock(id){
  const pw = normPw(draft.get("pw"));
  if (!pw || S.lockBusy) return;
  S.lockBusy = true; S.lockMsg = ""; render(true);
  try {
    const key = await deriveKey(id, pw);
    const snap = await S.db.collection("sessions").doc(key).get();
    if (!snap.exists) S.lockMsg = "Das Passwort passt nicht zu dieser Session. Prüfe auch, ob der Link vollständig ist.";
    else { draft.delete("pw"); know({id, pw, key}); if (S.route === id) attachBlocks(id); }
  } catch (e){ S.lockMsg = "Die Prüfung hat nicht geklappt. Prüfe deine Internetverbindung und versuche es noch einmal."; }
  S.lockBusy = false; S.focusId = "pw-input"; render(true);
}
async function createSession(){
  const id = rid(), pw = genPassword(), now = Date.now();
  know({id, pw, key:await deriveKey(id, pw)});
  const ref = sessRef(id);
  const ok = await write(ref, () => ref.set({title:"Neue Session", notes:"", days:[{id:"d1", name:"Tag 1", start:"09:00"}],
    cats:DEFAULT_CATS(), created:now, updated:now}));
  if (ok) location.hash = "#s-" + id; else forget(id);
}
async function loadBlocks(id){
  if (S.route === id && S.blocksLoaded) return S.blocks.slice();
  const snap = await blocksCol(id).get();
  return snap.docs.map(d => normBlock(d.id, d.data()));
}
async function copyInto(src, blocks, title){
  const nid = rid(), pw = genPassword(), key = await deriveKey(nid, pw), now = Date.now();
  const ref = S.db.collection("sessions").doc(key);
  await ref.set({title, notes:src.notes, days:src.days, cats:src.cats, created:now, updated:now});
  await batch(blocks, b => ref.collection("blocks").doc(rid(12)).set(blockBody(b)));
  know({id:nid, pw, key});
  return nid;
}
async function dupSession(id){
  flush();
  const src = normSession(S.sessions.get(id)); if (!src) return;
  const t = toast("Session wird dupliziert …", {sticky:true});
  try {
    const nid = await copyInto(src, await loadBlocks(id), (src.title || "Ohne Titel") + " (Kopie)");
    t.remove();
    toast("Kopie angelegt. Sie hat einen eigenen Link und ein eigenes Passwort.", {action:{label:"Öffnen", run:() => { location.hash = "#s-" + nid; }}});
  } catch (e){ t.remove(); writeError(e); }
}
async function loadExample(){
  const t = toast("Beispiel wird angelegt …", {sticky:true});
  try {
    const res = await fetch("beispiel-session.json"); if (!res.ok) throw new Error("fetch");
    const data = await res.json();
    const src = normSession(data.session);
    const nid = await copyInto(src, (data.blocks || []).map((b, i) => normBlock("x" + i, b)), src.title);
    t.remove(); location.hash = "#s-" + nid;
  } catch (e){ t.remove(); if (e && e.code) writeError(e); else toast("Die Beispiel-Datei beispiel-session.json wurde nicht gefunden."); }
}
function deleteSession(id){
  const s = normSession(S.sessions.get(id)); if (!s) return;
  confirmBox("Session für alle löschen?", "„" + (s.title || "Ohne Titel") + "“ wird mit allen Tagen und Blöcken gelöscht, auch für alle, mit denen du sie geteilt hast. Das lässt sich nicht rückgängig machen.", "Löschen", () => {
    (async () => {
      try {
        const blocks = await loadBlocks(id);
        const ref = sessRef(id);
        if (S.route === id) location.hash = "";
        forget(id);
        await batch(blocks, b => ref.collection("blocks").doc(b.id).delete());
        await ref.delete();
        toast("Session gelöscht.");
      } catch (e){ writeError(e); }
    })();
  });
}
function sessionMenu(anchor, id, inEditor){
  openMenu(anchor, [
    !inEditor && {label:"Öffnen", run:() => { location.hash = "#s-" + id; }},
    {label:"Teilen: Link und Passwort", run:() => shareSession(id)},
    {label:"Duplizieren", run:() => dupSession(id)},
    "-",
    {label:"Aus meiner Liste entfernen", run:() => { if (S.route === id) location.hash = ""; forget(id); toast("Aus deiner Liste entfernt. Mit Link und Passwort bleibt die Session erreichbar."); }},
    {label:"Session für alle löschen", danger:true, run:() => deleteSession(id)},
  ]);
}

/* ---------- day actions ---------- */
function saveDays(c, days){ return write(c.ref, () => c.ref.update(Object.assign({days}, stamp()))); }
function addDay(){
  const c = cur(); if (!c) return;
  const last = c.sess.days[c.sess.days.length - 1], nd = {id:rid(8), name:"Tag " + (c.sess.days.length + 1), start:last ? last.start : "09:00"};
  S.day = nd.id;
  saveDays(c, c.sess.days.concat(nd));
}
function moveDay(dayId, dir){
  const c = cur(); if (!c) return;
  const days = c.sess.days.slice(), i = days.findIndex(d => d.id === dayId), j = i + dir;
  if (i < 0 || j < 0 || j >= days.length) return;
  [days[i], days[j]] = [days[j], days[i]];
  saveDays(c, days);
}
async function dupDay(dayId){
  const c = cur(); if (!c) return;
  const i = c.sess.days.findIndex(d => d.id === dayId); if (i < 0) return;
  const nd = {id:rid(8), name:c.sess.days[i].name + " (Kopie)", start:c.sess.days[i].start};
  const days = c.sess.days.slice(); days.splice(i + 1, 0, nd);
  const list = dayBlocks(dayId, c.sess);
  S.day = nd.id;
  await saveDays(c, days);
  try { await batch(list, b => c.blocks.doc(rid(12)).set(Object.assign(blockBody(b), {day:nd.id}))); } catch (e){ writeError(e); }
}
function deleteDay(dayId){
  const c = cur(); if (!c || c.sess.days.length < 2) return;
  const d = c.sess.days.find(x => x.id === dayId), list = dayBlocks(dayId, c.sess);
  const go = async () => {
    try { await batch(list, b => c.blocks.doc(b.id).delete()); } catch (e){ writeError(e); return; }
    saveDays(c, c.sess.days.filter(x => x.id !== dayId));
  };
  if (!list.length) go();
  else confirmBox("Tag löschen?", "„" + (d.name || "Tag") + "“ wird mit " + list.length + " Einträgen gelöscht.", "Löschen", () => { go(); });
}

/* ---------- block actions ---------- */
function posFor(c, dayId, index, excludeId){
  const list = dayBlocks(dayId, c.sess).filter(b => b.id !== excludeId);
  const a = list[index - 1], b = list[index];
  if (!a && !b) return {pos:1000};
  if (!a) return {pos:b.pos - 1000};
  if (!b) return {pos:a.pos + 1000};
  if (b.pos - a.pos < 1e-6) return {renumber:list};
  return {pos:(a.pos + b.pos) / 2};
}
function place(c, id, dayId, index, body){
  const p = posFor(c, dayId, index, id);
  const ref = c.blocks.doc(id);
  const put = pos => body ? write(ref, () => ref.set(Object.assign({}, body, {day:dayId, pos})))
                          : write(ref, () => ref.update({day:dayId, pos}));
  if (p.renumber){
    const ids = p.renumber.map(b => b.id); ids.splice(index, 0, id);
    ids.forEach((bid, i) => {
      if (bid === id) put((i + 1) * 1000);
      else { const r = c.blocks.doc(bid); write(r, () => r.update({pos:(i + 1) * 1000})); }
    });
  } else put(p.pos);
  touch();
}
function sendToDay(b, dayId, atStart){
  const c = cur(); if (!c) return;
  const d = c.sess.days.find(x => x.id === dayId); if (!d) return;
  place(c, b.id, dayId, atStart ? 0 : dayBlocks(dayId, c.sess).length);
  toast("Nach „" + (d.name || "Tag") + "“ verschoben.", {action:{label:"Anzeigen", run:() => { S.day = dayId; S.focusId = "h-" + b.id; render(true); }}});
}
function addBlock(dayId, afterId, kind){
  const c = cur(); if (!c) return;
  const list = dayBlocks(dayId, c.sess);
  const index = afterId ? list.findIndex(b => b.id === afterId) + 1 : list.length;
  const id = rid(12);
  S.focusId = "t-" + id;
  place(c, id, dayId, index, {kind, title:"", desc:"", dur:kind === "section" ? 0 : 15, cat:""});
}
function dupBlock(b){
  const c = cur(); if (!c) return;
  const day = dayOf(c, b), list = dayBlocks(day, c.sess);
  place(c, rid(12), day, list.findIndex(x => x.id === b.id) + 1, blockBody(b));
}
function delBlock(b){
  const c = cur(); if (!c) return;
  const ref = c.blocks.doc(b.id), body = blockBody(b);
  write(ref, () => ref.delete());
  toast(b.kind === "section" ? "Überschrift gelöscht." : "Block gelöscht.", {action:{label:"Rückgängig", run:() => write(ref, () => ref.set(body))}});
  touch();
}
function setBlock(b, patch){
  const c = cur(); if (!c) return;
  const ref = c.blocks.doc(b.id);
  write(ref, () => ref.update(patch)); touch();
}
function nudge(b, dir){
  const c = cur(); if (!c) return;
  const days = c.sess.days, day = dayOf(c, b), di = days.findIndex(d => d.id === day);
  const list = dayBlocks(day, c.sess), i = list.findIndex(x => x.id === b.id), ni = i + dir;
  if (ni >= 0 && ni < list.length) place(c, b.id, day, ni);
  else if (days[di + dir]) sendToDay(b, days[di + dir].id, dir > 0);
}
let lastTouch = 0;
function touch(){
  if (Date.now() - lastTouch < 120000) return;
  lastTouch = Date.now();
  const c = cur(); if (c) write(c.ref, () => c.ref.update(stamp()));
}

/* ---------- drag and drop ---------- */
function startDrag(e, b){
  if (e.button != null && e.button !== 0) return;
  e.preventDefault(); flush(); closeMenu();
  const handle = e.currentTarget, row = handle.closest(".row"), list = row.parentNode;
  try { handle.setPointerCapture(e.pointerId); } catch (_){}
  S.dragging = true; row.classList.add("dragging"); document.body.classList.add("is-dragging");
  const ind = h("div", {class:"drop-ind"});
  let px = e.clientX, py = e.clientY, target = null, raf = 0, moved = false, hot = null;
  const locate = () => {
    const under = document.elementFromPoint(px, py), tab = under && under.closest ? under.closest(".day-tab[data-day]") : null;
    if (hot && hot !== tab){ hot.classList.remove("drop"); hot = null; }
    if (tab && tab.dataset.day !== list.dataset.day){
      hot = tab; tab.classList.add("drop"); ind.remove(); target = {day:tab.dataset.day, tab:true}; return;
    }
    const rows = Array.from(list.children).filter(r => r.classList.contains("row") && r !== row);
    let idx = rows.length;
    for (let i = 0; i < rows.length; i++){ const r = rows[i].getBoundingClientRect(); if (py < r.top + r.height / 2){ idx = i; break; } }
    if (idx < rows.length) list.insertBefore(ind, rows[idx]); else list.append(ind);
    target = {day:list.dataset.day, idx};
  };
  const tick = () => {
    const tabs = document.querySelector(".day-tabs"), edge = tabs ? tabs.getBoundingClientRect().bottom : 0;
    if (py > edge && py < edge + 60) scrollBy(0, -14); else if (py > innerHeight - 70) scrollBy(0, 14);
    if (moved) locate();
    raf = requestAnimationFrame(tick);
  };
  const move = ev => { if (Math.abs(ev.clientY - e.clientY) > 4) moved = true; px = ev.clientX; py = ev.clientY; };
  const end = ev => {
    cancelAnimationFrame(raf);
    handle.removeEventListener("pointermove", move); handle.removeEventListener("pointerup", end); handle.removeEventListener("pointercancel", end);
    ind.remove(); if (hot) hot.classList.remove("drop");
    row.classList.remove("dragging"); document.body.classList.remove("is-dragging");
    S.dragging = false;
    const c = cur();
    if (ev.type === "pointerup" && moved && target && c){
      if (target.tab) sendToDay(b, target.day, false); else place(c, b.id, target.day, target.idx);
    }
    render(true);
  };
  handle.addEventListener("pointermove", move); handle.addEventListener("pointerup", end); handle.addEventListener("pointercancel", end);
  raf = requestAnimationFrame(tick);
}

/* ---------- categories dialog ---------- */
function editCats(){
  const c = cur(); if (!c) return;
  const cats = c.sess.cats.map(x => Object.assign({}, x));
  const list = h("div");
  const drawCats = () => {
    list.replaceChildren(...cats.map((cat, i) => h("div", {class:"cat-row"},
      h("button", {type:"button", class:"sw", color:cat.color, title:"Farbe wählen", "aria-label":"Farbe wählen",
        onclick:e => openMenu(e.currentTarget, PALETTE.map(col => ({color:col, title:col, run:() => { cat.color = col; drawCats(); }})), "palette")}),
      h("input", {type:"text", id:"cat-name-" + cat.id, value:cat.name, placeholder:"Name der Kategorie", "aria-label":"Name", oninput:e => { cat.name = e.target.value; }}),
      h("label", null, h("input", {type:"checkbox", id:"cat-fill-" + cat.id, checked:cat.fill, onchange:e => { cat.fill = e.target.checked; }}), "Zeile einfärben"),
      h("button", {type:"button", class:"icon", text:"×", title:"Kategorie entfernen", "aria-label":"Kategorie entfernen", onclick:() => { cats.splice(i, 1); drawCats(); }}))),
      h("div", {style:"margin-top:8px"}, h("button", {type:"button", class:"btn", text:"+ Kategorie",
        onclick:() => { cats.push({id:rid(8), name:"", color:PALETTE[cats.length % PALETTE.length], fill:false}); drawCats(); const ins = list.querySelectorAll("input[type=text]"); ins[ins.length - 1].focus(); }})));
  };
  drawCats();
  modal("Kategorien", h("div", null, h("p", {class:"note", text:"Kategorien gelten für diese Session. Jeder Block kann einer Kategorie zugeordnet werden."}), list), [
    {label:"Abbrechen"},
    {label:"Speichern", kind:"primary", run:() => {
      const clean = cats.map(x => ({id:x.id, name:x.name.trim() || "Ohne Namen", color:safeColor(x.color), fill:!!x.fill}));
      write(c.ref, () => c.ref.update(Object.assign({cats:clean}, stamp())));
    }},
  ]);
}

/* ---------- copy as text ---------- */
function agendaText(c){
  const s = c.sess, out = [s.title || "Ohne Titel"];
  if (s.notes.trim()) out.push("", s.notes.trim());
  for (const d of s.days){
    let t = toMin(d.start); const start = t, lines = [];
    for (const b of dayBlocks(d.id, s)){
      if (b.kind === "section"){ lines.push("", "== " + b.title + " =="); continue; }
      const cat = s.cats.find(x => x.id === b.cat);
      lines.push(fmtTime(t) + "  " + fmtDur(b.dur).padEnd(7) + (b.title || "(ohne Titel)") + (cat ? "  [" + cat.name + "]" : ""));
      if (b.desc.trim()) b.desc.trim().split("\n").forEach(l => lines.push("                " + l));
      t += b.dur;
    }
    out.push("", "", (d.name || "Tag") + "  ·  " + fmtTime(start) + "–" + fmtTime(t) + "  ·  " + fmtDur(t - start), "-".repeat(48), ...lines);
  }
  return out.join("\n");
}
function copyAgenda(){ flush(); const c = cur(); if (c) copyText(agendaText(c), "Ablauf in die Zwischenablage kopiert."); }

/* ---------- rendering ---------- */
function fit(el){ el.style.height = "auto"; el.style.height = el.scrollHeight + "px"; }
let queued = false;
function render(force){
  if (force) S.sig = "";
  if (queued) return;
  queued = true;
  queueMicrotask(() => { queued = false; draw(); });
}
function draw(){
  if (S.dragging || !S.db) return;
  const id = S.route;
  const sig = JSON.stringify([id, S.day, S.slow, S.blocksLoaded, S.notesOpen, S.lockMsg, S.lockBusy, id ? [S.sessions.get(id) || null, S.seen.has(id), !!entry(id), S.blocks] : [S.known.map(e => e.key), Array.from(S.sessions), Array.from(S.seen)]]);
  if (sig === S.sig && !S.focusId) return;
  S.sig = sig;
  const view = document.getElementById("view");
  const act = document.activeElement, keep = act && act.id && view.contains(act) ? {id:act.id, a:act.selectionStart, b:act.selectionEnd} : null;
  view.style.minHeight = view.offsetHeight + "px";
  drawTop();
  view.replaceChildren(...(id ? editorView() : homeView()).filter(Boolean));
  view.querySelectorAll("textarea").forEach(fit);
  view.style.minHeight = "";
  const fid = S.focusId || (keep && keep.id); S.focusId = null;
  if (fid){
    const el = document.getElementById(fid);
    if (el){ el.focus({preventScroll:!!keep}); if (keep && keep.id === fid && keep.a != null) try { el.setSelectionRange(keep.a, keep.b); } catch (_){} }
  }
}
function drawTop(){
  document.getElementById("top").replaceChildren(...[
    h("a", {class:"brand", href:"#"}, "Workshop", h("i", {text:"·"}), "Planer"),
    S.route ? h("a", {class:"back", href:"#", text:"← Meine Sessions"}) : null].filter(Boolean));
}
const loadingNote = () => h("p", {class:"note", text:S.slow ? "Die Daten sind gerade nicht erreichbar. Die Seite versucht es weiter." : "Lädt …"});
function homeView(){
  const items = S.known.map(e => e.id).map(id => ({id, s:normSession(S.sessions.get(id)), seen:S.seen.has(id)}))
    .sort((a, b) => (b.s ? b.s.updated : 0) - (a.s ? a.s.updated : 0));
  return [
    h("div", {class:"home-head"}, h("h1", {text:"Meine Sessions"}),
      h("button", {type:"button", class:"btn primary", id:"new-session", text:"Neue Session", onclick:createSession})),
    h("p", {class:"note lead", text:"Hier stehen die Sessions, die du in diesem Browser angelegt oder mit Link und Passwort geöffnet hast. Jede Session hat einen eigenen Link und ein eigenes Passwort."}),
    !items.length ? h("div", {class:"empty"}, h("p", {text:"Noch keine Session. Lege eine neue an oder starte mit dem Beispiel."}),
      h("button", {type:"button", class:"btn", id:"load-example", text:"Beispiel-Session anlegen", onclick:loadExample})) :
    h("div", {class:"cards"}, items.map(({id, s, seen}) => !s ? h("div", {class:"card"},
        h(seen ? "button" : "div", {class:"card-main", type:seen ? "button" : null, onclick:seen ? () => { location.hash = "#s-" + id; } : null},
          h("span", {class:"card-title muted", text:seen ? "Nicht mehr erreichbar" : "Lädt …"}),
          h("span", {class:"card-meta", text:seen ? "Passwort geändert oder Session gelöscht. Öffnen, um das neue Passwort einzugeben." : (S.slow ? "Gerade nicht erreichbar." : "")})),
        seen ? h("button", {type:"button", class:"icon", text:"×", title:"Aus meiner Liste entfernen", "aria-label":"Aus meiner Liste entfernen", onclick:() => forget(id)}) : null) :
      h("div", {class:"card"},
        h("button", {type:"button", class:"card-main", id:"open-" + id, onclick:() => { location.hash = "#s-" + id; }},
          h("span", {class:"card-title", text:s.title || "Ohne Titel"}),
          h("span", {class:"card-meta", text:s.days.length + (s.days.length === 1 ? " Tag" : " Tage") + (s.updated ? " · geändert " + fmtDate(s.updated) : "")})),
        h("button", {type:"button", class:"icon", id:"sm-" + id, text:"⋯", title:"Teilen, duplizieren, löschen", "aria-label":"Aktionen für " + (s.title || "Session"), onclick:e => sessionMenu(e.currentTarget, id)})))),
  ];
}
function editorView(){
  const c = cur();
  if (!c){
    if (!entry(S.route)) return lockView(false);
    if (!S.seen.has(S.route)) return [loadingNote()];
    return lockView(true);
  }
  const s = c.sess, out = [];
  if (!s.days.some(d => d.id === S.day)) S.day = s.days[0].id;
  out.push(h("div", {class:"ed-head"},
    h("textarea", {class:"ed-title field", id:"s-title", rows:1, placeholder:"Titel der Session", "aria-label":"Titel der Session", value:val("s:title", s.title),
      onkeydown:e => { if (e.key === "Enter") e.preventDefault(); },
      oninput:e => { e.target.value = e.target.value.replace(/\n/g, " "); fit(e.target); typed("s:title", e.target.value, c.ref, v => Object.assign({title:v}, stamp())); }}),
    h("div", {class:"ed-actions"},
      h("button", {type:"button", class:"btn primary", id:"s-share", text:"Teilen", onclick:() => shareSession(c.id)}),
      h("button", {type:"button", class:"btn", id:"s-cats", text:"Kategorien", onclick:editCats}),
      h("button", {type:"button", class:"btn", id:"s-copy", text:"Als Text kopieren", onclick:copyAgenda}),
      h("button", {type:"button", class:"icon", id:"s-menu", text:"⋯", title:"Duplizieren, löschen", "aria-label":"Weitere Aktionen", onclick:e => sessionMenu(e.currentTarget, c.id, true)}))));
  const notes = val("s:notes", s.notes), longNotes = notes.length > 320 || notes.split("\n").length > 5;
  out.push(h("div", {class:"notes-box" + (longNotes && !S.notesOpen ? " clamp" : "")}, h("label", {for:"s-notes", text:"Ziele, Kontext, Notizen"}),
    h("textarea", {class:"field", id:"s-notes", rows:2, placeholder:"Wofür ist der Workshop? Was sollen die Teilnehmenden mitnehmen?", value:notes,
      onfocus:() => { if (longNotes && !S.notesOpen){ S.notesOpen = true; render(true); } },
      oninput:e => { fit(e.target); typed("s:notes", e.target.value, c.ref, v => Object.assign({notes:v}, stamp())); }}),
    longNotes ? h("button", {type:"button", class:"btn ghost more", id:"s-notes-more", text:S.notesOpen ? "Einklappen" : "Alles zeigen",
      onclick:() => { S.notesOpen = !S.notesOpen; render(true); }}) : null));
  if (!S.blocksLoaded) { out.push(h("div", {class:"day"}, loadingNote())); return out; }

  out.push(h("nav", {class:"day-tabs", "aria-label":"Tage dieser Session"},
    s.days.map(d => h("button", {type:"button", class:"day-tab" + (d.id === S.day ? " on" : ""), id:"tab-" + d.id, "data-day":d.id,
      "aria-current":d.id === S.day ? "true" : null, onclick:() => { flush(); S.day = d.id; render(true); }},
      h("span", {text:val("d:" + d.id, d.name) || "Tag"}), h("small", {text:fmtDur(dayTotal(d, s))}))),
    h("button", {type:"button", class:"day-tab add", id:"tab-add", text:"+ Tag", onclick:addDay})));

  const d = s.days.find(x => x.id === S.day), di = s.days.indexOf(d);
  const list = dayBlocks(d.id, s);
  let t = toMin(d.start); const start = t;
  const rows = list.map(b => { const el = rowEl(c, b, t); if (b.kind === "block") t += b.dur; return el; });
  const used = s.cats.filter(cat => list.some(b => b.kind === "block" && b.cat === cat.id));
  out.push(h("section", {class:"day"},
    h("div", {class:"day-head"},
      h("input", {class:"day-name field", id:"dn-" + d.id, placeholder:"Name des Tages", "aria-label":"Name des Tages", value:val("d:" + d.id, d.name),
        oninput:e => { const tab = document.querySelector("#tab-" + d.id + " span"); if (tab) tab.textContent = e.target.value || "Tag";
          typed("d:" + d.id, e.target.value, c.ref, v => { const x = cur(); return x ? Object.assign({days:x.sess.days.map(y => y.id === d.id ? Object.assign({}, y, {name:v}) : y)}, stamp()) : null; }); }}),
      h("label", {class:"day-start"}, "Beginn", h("input", {type:"time", id:"ds-" + d.id, value:fmtTime(toMin(d.start)),
        onchange:e => { if (/^\d{2}:\d{2}$/.test(e.target.value)) saveDays(c, s.days.map(y => y.id === d.id ? Object.assign({}, y, {start:e.target.value}) : y)); }})),
      h("span", {class:"day-sum"}, fmtTime(start) + "–" + fmtTime(t) + " · ", h("b", {text:fmtDur(t - start)})),
      h("span", {class:"spacer"}),
      h("button", {type:"button", class:"icon", id:"dm-" + d.id, text:"⋯", title:"Tag verschieben, duplizieren, löschen", "aria-label":"Aktionen für " + (d.name || "Tag"),
        onclick:e => openMenu(e.currentTarget, [
          di > 0 && {label:"Tag nach vorne", run:() => moveDay(d.id, -1)},
          di < s.days.length - 1 && {label:"Tag nach hinten", run:() => moveDay(d.id, 1)},
          {label:"Tag duplizieren", run:() => dupDay(d.id)},
          s.days.length > 1 && "-",
          s.days.length > 1 && {label:"Tag löschen", danger:true, run:() => deleteDay(d.id)}])})),
    used.length ? h("div", {class:"legend"}, used.map(cat => h("span", {color:cat.color, text:cat.name}))) : null,
    h("div", {class:"day-list", "data-day":d.id}, rows.length ? rows : h("div", {class:"list-empty", text:"Noch keine Blöcke an diesem Tag."})),
    h("div", {class:"day-add"},
      h("button", {type:"button", class:"btn", id:"add-block", text:"+ Block", onclick:() => addBlock(d.id, null, "block")}),
      h("button", {type:"button", class:"btn ghost", id:"add-section", text:"+ Überschrift", onclick:() => addBlock(d.id, null, "section")}))));
  return out;
}
function lockView(changed){
  const id = S.route;
  return [h("form", {class:"notice lock", onsubmit:e => { e.preventDefault(); unlock(id); }},
    h("h1", {text:changed ? "Passwort erneut eingeben" : "Diese Session ist geschützt"}),
    h("p", {text:changed ? "Mit dem gespeicherten Passwort ist die Session nicht mehr erreichbar. Wurde das Passwort neu generiert, gib das neue ein. Sonst wurde die Session gelöscht."
      : "Gib das Passwort ein, das du zu diesem Link bekommen hast."}),
    h("label", {class:"share-label", for:"pw-input", text:"Passwort"}),
    h("div", {class:"share-row"},
      h("input", {type:"text", class:"share-url", id:"pw-input", value:val("pw", ""), placeholder:"xxxx-xxxx-xxxx", autocomplete:"off", autocapitalize:"none", spellcheck:"false",
        oninput:e => draft.set("pw", e.target.value)}),
      h("button", {type:"submit", class:"btn primary", id:"pw-open", disabled:!!S.lockBusy, text:S.lockBusy ? "Prüfe …" : "Session öffnen"})),
    S.lockMsg ? h("p", {class:"lock-msg", role:"alert", text:S.lockMsg}) : null,
    changed ? h("button", {type:"button", class:"btn ghost", text:"Aus meiner Liste entfernen", onclick:() => { location.hash = ""; forget(id); }}) : null)];
}
function rowEl(c, b, t){
  const s = c.sess, ref = c.blocks.doc(b.id), day = dayOf(c, b);
  const handle = h("button", {type:"button", class:"handle", id:"h-" + b.id, text:"⋮⋮", title:"Ziehen zum Verschieben, auch auf einen anderen Tag oben. Oder Pfeiltasten.", "aria-label":"Verschieben: " + (b.title || "Eintrag"),
    onpointerdown:e => startDrag(e, b),
    onkeydown:e => { if (e.key === "ArrowUp" || e.key === "ArrowDown"){ e.preventDefault(); nudge(b, e.key === "ArrowUp" ? -1 : 1); } }});
  const others = s.days.filter(d => d.id !== day);
  const menu = h("button", {type:"button", class:"icon", id:"m-" + b.id, text:"⋯", title:"Duplizieren, einfügen, verschieben, löschen", "aria-label":"Aktionen für " + (b.title || "Eintrag"),
    onclick:e => openMenu(e.currentTarget, [
      {label:"Duplizieren", run:() => dupBlock(b)},
      {label:"Block darunter einfügen", run:() => addBlock(day, b.id, "block")},
      {label:"Überschrift darunter einfügen", run:() => addBlock(day, b.id, "section")},
      others.length ? "-" : null,
      ...others.map(d => ({label:"Verschieben nach „" + (d.name || "Tag") + "“", run:() => sendToDay(b, d.id, false)})),
      "-",
      {label:"Löschen", danger:true, run:() => delBlock(b)}])});
  const titleKey = "b:" + b.id + ":title";
  if (b.kind === "section"){
    return h("div", {class:"row section", "data-id":b.id}, handle,
      h("input", {class:"sec-title field", id:"t-" + b.id, placeholder:"Überschrift", "aria-label":"Überschrift", value:val(titleKey, b.title),
        oninput:e => { typed(titleKey, e.target.value, ref, v => ({title:v})); touch(); }}),
      menu);
  }
  const cat = s.cats.find(x => x.id === b.cat);
  const sel = h("select", {id:"c-" + b.id, "aria-label":"Kategorie", onchange:e => setBlock(b, {cat:e.target.value})},
    h("option", {value:"", text:"Ohne Kategorie"}), s.cats.map(x => h("option", {value:x.id, text:x.name})));
  sel.value = cat ? cat.id : "";
  const descKey = "b:" + b.id + ":desc";
  return h("div", {class:"row" + (cat && cat.fill ? " fill" : ""), "data-id":b.id, color:cat ? cat.color : null},
    handle,
    h("div", {class:"when"}, h("time", {text:fmtTime(t)}),
      h("input", {class:"dur", id:"u-" + b.id, value:fmtDur(b.dur), title:"Dauer, zum Beispiel 45, 1h 30m oder 1:30", "aria-label":"Dauer",
        onfocus:e => e.target.select(),
        onkeydown:e => { if (e.key === "Enter") e.target.blur(); },
        onchange:e => { const m = parseDur(e.target.value); if (m == null || m === b.dur){ e.target.value = fmtDur(b.dur); return; } setBlock(b, {dur:m}); }})),
    h("div", {class:"stripe"}),
    h("div", {class:"content"},
      h("div", null,
        h("textarea", {class:"b-title field", id:"t-" + b.id, rows:1, placeholder:"Titel", "aria-label":"Titel", value:val(titleKey, b.title),
          onkeydown:e => { if (e.key === "Enter"){ e.preventDefault(); const n = document.getElementById("x-" + b.id); if (n) n.focus(); } },
          oninput:e => { e.target.value = e.target.value.replace(/\n/g, " "); fit(e.target); typed(titleKey, e.target.value, ref, v => ({title:v})); touch(); }}),
        h("span", {class:"cat"}, sel)),
      h("textarea", {class:"b-desc field", id:"x-" + b.id, rows:1, placeholder:"Beschreibung, Methode, Material …", "aria-label":"Beschreibung", value:val(descKey, b.desc),
        oninput:e => { fit(e.target); typed(descKey, e.target.value, ref, v => ({desc:v})); touch(); }})),
    menu);
}

/* ---------- routing and boot ---------- */
function parseHash(){ const m = /^#s-([A-Za-z0-9]{1,40})$/.exec(location.hash); return m ? m[1] : null; }
function attachBlocks(id){
  if (S.unsub){ S.unsub(); S.unsub = null; }
  S.blocks = []; S.blocksLoaded = false;
  const col = blocksCol(id), key = entry(id).key;
  S.unsub = col.onSnapshot(snap => {
    if (S.route !== id || !entry(id) || entry(id).key !== key) return;
    S.blocks = snap.docs.map(d => normBlock(d.id, d.data()));
    if (!snap.metadata.fromCache || snap.size) S.blocksLoaded = true;
    render();
  }, () => { if (S.route === id){ S.blocksLoaded = true; render(true); } });
  setTimeout(() => { if (S.route === id && entry(id) && entry(id).key === key && (!S.blocksLoaded || !S.seen.has(id))){ S.slow = true; S.blocksLoaded = true; render(true); } }, 10000);
}
function onRoute(){
  flush(); closeMenu();
  const id = parseHash();
  if (id !== S.route){
    if (S.unsub){ S.unsub(); S.unsub = null; }
    draft.clear();
    S.blocks = []; S.blocksLoaded = false; S.route = id; S.day = null; S.notesOpen = false; S.lockMsg = ""; S.lockBusy = false;
    if (id && entry(id)){ watch(id); attachBlocks(id); }
    if (id && !entry(id)) S.focusId = "pw-input";
    scrollTo(0, 0);
  }
  render(true);
}
function boot(){
  const view = document.getElementById("view"), cfg = window.FIREBASE_CONFIG;
  drawTop();
  if (!window.firebase || !cfg || !cfg.projectId || /^DEIN/i.test(cfg.projectId)){
    view.replaceChildren(h("div", {class:"notice"},
      h("p", null, h("b", {text:"Der Planer ist noch nicht mit Firebase verbunden."})),
      h("p", {text:"Trage die Zugangsdaten deines Firebase-Projekts in die Datei firebase-config.js ein. Die Schritte stehen in der README.md."})));
    return;
  }
  if (!window.crypto || !crypto.subtle){
    view.replaceChildren(h("div", {class:"notice"}, h("p", {text:"Der Passwortschutz braucht eine sichere Verbindung. Öffne die Seite über https, zum Beispiel über GitHub Pages."})));
    return;
  }
  try { firebase.initializeApp(cfg); S.db = firebase.firestore(); }
  catch (e){ view.replaceChildren(h("div", {class:"notice"}, h("p", {text:"Firebase konnte nicht gestartet werden. Prüfe die Angaben in firebase-config.js."}))); return; }
  S.known = loadKnown();
  S.known.forEach(e => watch(e.id));
  setTimeout(() => { if (S.known.some(e => !S.seen.has(e.id))){ S.slow = true; render(true); } }, 10000);
  window.addEventListener("hashchange", onRoute);
  window.addEventListener("pagehide", flush);
  window.addEventListener("storage", e => { if (e.key === LS){ S.known = loadKnown(); S.known.forEach(x => watch(x.id)); render(true); } });
  document.addEventListener("focusout", e => { if (e.target && e.target.classList && e.target.classList.contains("field")) flush(); });
  window.addEventListener("resize", () => document.querySelectorAll("#view textarea").forEach(fit));
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => document.querySelectorAll("#view textarea").forEach(fit));
  onRoute();
}
boot();
