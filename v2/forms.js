// Everything that writes: sign in, add and edit spots, photos, reports, suggestions, admin. app.js passes in its own helpers.
import { localRequest, profile } from "/v2/local.js";
import { check, upload } from "/v2/upload.js";

export const api = localRequest;

// ---------- Places: coordinates or a Google Maps link go straight to the point, anything else is a name ----------
const MONACO = [[43.722, 7.403], [43.754, 7.442]];
export const inMonaco = (lat, lng) => lat >= MONACO[0][0] && lat <= MONACO[1][0] && lng >= MONACO[0][1] && lng <= MONACO[1][1];
export function coords(t) {
  const m = t.match(/!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)/) ?? t.match(/(-?\d{1,2}\.\d+)\s*,\s*(-?\d{1,3}\.\d+)/);
  if (m) return [+m[1], +m[2]];
  const d = t.match(/(\d+)°\s*(\d+)['′]\s*([\d.]+)["″]?\s*([NS])[\s,]+(\d+)°\s*(\d+)['′]\s*([\d.]+)["″]?\s*([EOW])/i);
  if (!d) return null;
  const g = (a, b, c, s) => (+a + b / 60 + c / 3600) * (/[SW]/i.test(s) ? -1 : 1);
  return [g(d[1], d[2], d[3], d[4]), g(d[5], d[6], d[7], d[8])];
}
// ponytail: free OpenStreetMap search, about one request a second; only on request, never while typing
export async function findPlace(q) {
  const p = coords(q);
  if (p) { if (!inMonaco(...p)) throw new Error("That point is outside Monaco."); return [{ lat: p[0], lng: p[1], name: "Your point", where: q.length < 40 ? q : "From the link" }]; }
  if (/goo\.gl/.test(q)) throw new Error("Short links don’t contain the position. In Google Maps, hold your finger on the spot and copy the numbers.");
  const [[s, w], [n, e]] = MONACO;
  const r = await fetch(`https://nominatim.openstreetmap.org/search?format=jsonv2&limit=6&bounded=1&accept-language=en&viewbox=${w},${n},${e},${s}&q=${encodeURIComponent(q)}`).then((x) => x.json()).catch(() => { throw new Error("The place search isn’t answering. Try again in a minute."); });
  if (!r.length) throw new Error(`No place called “${q}” in Monaco.`);
  return r.map((x) => ({ lat: +x.lat, lng: +x.lon, name: x.name || x.display_name.split(",")[0], where: x.display_name.split(",").slice(1, 3).join(",").trim() }));
}

const WHY = { sparita: "I checked: this car isn’t there anymore", targa: "Readable license plate", persone: "Recognizable people", luogo: "Private or dangerous place", falso: "False or outdated info", altro: "Other" };

export function forms({ S, html, head, spot, day, nice, ICON, TIPI, radios, crown, toast, go, load, refreshUser, $ }) {
  const community = (id, m) => page("Live community", `spot/${id}`, html`<p class="lead">Reports and suggestions go to the live map, not this browser’s copy.</p><a class="btn go" target="_blank" rel="noopener noreferrer" href="https://monaco-spotter.vercel.app/#${m ? `photo/${id}/${m}` : `spot/${id}`}">Open on the live map</a>`);
  const page = (title, back, ...rest) => html`<div class="page">${head(title, back)}${rest}</div>`;
  const form = (does, button, ...rest) => html`<form data-do="${does}">${rest}<p class="err" role="alert"></p><button class="btn go" type="submit">${button}</button></form>`;
  const field = (label, input, hint) => html`<label class="field"><span>${label}</span>${input}${hint && html`<small>${hint}</small>`}</label>`;
  const plates = html`<p class="note">${ICON.warn}<span>Make sure plates aren’t readable and nobody can be recognised. Videos: 30 seconds and 50 MB at most. Car photos are deleted 90 days after their date.</span></p>`;
  const lost = () => page(S.spots.length ? "Spot not found" : "Loading…", "", S.spots.length > 0 && html`<p>It may have been deleted.</p>`);
  const signIn = html`<button class="btn go" data-go="signin">Sign in</button>`;
  // Pages that need an account, and most of them a spot
  const mine = (f) => (id, m) => (S.user === undefined ? page("Loading…", "") : !S.user ? page("Sign in first", id && spot(+id) ? `spot/${id}` : "", html`<p class="lead">You need an account for this. It’s free.</p>`, signIn) : f(id, m));
  const onSpot = (f) => mine((id, m) => { const a = spot(+id); return a ? f(a, m) : lost(); });
  const fields = (a) => html`${radios("tipo", "What is it?", Object.entries(TIPI), a?.tipo ?? "auto")}
    ${radios("accesso", "Access", [["pubblico", "Public"], ["privato", "Private"], ["", "Not sure"]], a?.accesso ?? "")}
    ${field("Name", html`<input name="auto" required minlength="2" maxlength="80" value="${a?.auto}" placeholder="Parking des Moulins">`)}
    ${field(a ? "First seen" : "Seen on", html`<input name="visto_il" type="date" required max="${day()}" value="${a?.visto_il ?? day()}">`)}
    ${field("Cars here (optional)", html`<input name="macchine" maxlength="500" value="${a?.macchine}" placeholder="Pagani Huayra, Ferrari Enzo">`, "Separate them with commas.")}
    ${field("Tips (optional)", html`<textarea name="come_arrivare" maxlength="1000" rows="3" placeholder="Which level, floor colour, best time to go">${a?.come_arrivare}</textarea>`)}
    ${field("Video links (optional)", html`<textarea name="link" rows="2" inputmode="url" placeholder="https://www.tiktok.com/…">${a?.link}</textarea>`, "One per line.")}`;
  const files = (name, label, accept, hint, must) => field(label, html`<input name="${name}" type="file" accept="${accept}" multiple${must && html` required`}>`, hint);

  const PAGES = {
    signin: () => S.user ? page("You’re signed in", "", html`<p>Hi ${S.user.name}.</p>`) : page("Sign in", "", html`<p class="lead">This copy uses a local profile. Your spots, saves and photos stay in this browser, separate from the live map.</p>`,
      form("signin", profile() ? `Continue as ${profile().name}` : "Create local profile", profile() ? html`<input type="hidden" name="name" value="${profile().name}">` : field("Username", html`<input name="name" required minlength="2" maxlength="40" autocomplete="off">`)),
      html`<div class="links"><a href="/regole/index.html" target="_blank" rel="noopener">Rules and privacy</a></div>`),
    goodbye: mine(() => page("Delete local profile", "account", html`<p class="lead">Delete your profile, spots, saved list and media from this browser? This can’t be undone.</p>`, form("goodbye", "Delete my local profile"))),
    users: mine(() => (!S.admin ? page("Users", "account", html`<p>This page is for the admin.</p>`) : page(`Users (${S.users.length})`, "admin", S.users.map((u) => html`<article class="case"><strong>${u.nome}${u.bloccato && " (blocked)"}</strong>
      <p class="muted">${u.email}<br>Since ${nice(u.dal)}. ${u.spot} spots, ${u.file} files</p>${S.link?.id === u.id && field("Send this link to them", html`<input readonly value="${S.link.url}">`, "It works once, for 24 hours.")}
      <div class="menu"><button data-act="newpass" data-n="${u.id}">${ICON.lock}New-password link</button>${u.id !== S.user.id && html`<button data-act="block" data-n="${u.id}">${ICON.shield}${u.bloccato ? "Unblock" : "Block"}</button><button class="bad" data-act="unuser" data-n="${u.id}">${ICON.trash}Delete user and content</button>`}</div></article>`)))),
    signup: () => PAGES.signin(),
    new: mine((at) => page("New spot", "add", form(`new`, "Add spot", html`<input type="hidden" name="at" value="${at}">`, fields(),
      files("posto", "Photos of the place (optional)", "image/*", "The entrance or a map of the parking, up to 5. These stay."), files("file", "Car photos or videos (optional)", "image/*,video/*"), plates))),
    edit: onSpot((a) => page("Edit spot", `spot/${a.id}`, form("edit", "Save changes", html`<input type="hidden" name="id" value="${a.id}">`, fields(a)))),
    photos: onSpot((a) => page("Add car photos", `spot/${a.id}`, html`<p class="lead">${a.auto}</p>`, form("photos", "Upload", html`<input type="hidden" name="id" value="${a.id}">`,
      files("file", "Photos or videos", "image/*,video/*", "On a computer you can also paste with Ctrl+V.", true),
      field("When did you see the cars?", html`<input name="visto_il" type="date" required min="${day(89)}" max="${day()}" value="${day()}">`),
      html`<p class="muted">Saved in this browser only. Contest entries require the live map.</p>`, plates))),
    place: onSpot((a) => page("Photos of the place", `spot/${a.id}`, html`<p class="lead">The entrance, a map of the parking: whatever helps to find ${a.auto}. These photos stay.</p>`, form("place", "Upload", html`<input type="hidden" name="id" value="${a.id}">`,
      files("posto", "Photos", "image/*", "Up to 5 for each spot. On a computer you can also paste with Ctrl+V.", true)))),
    suggest: community,
    report: community,
    photo(id, mid) {
      const a = spot(+id), m = a?.media.find((x) => x.id === +mid);
      if (!m) return a ? page("Photo not found", `spot/${id}`, html`<p>It may have been deleted.</p>`) : lost();
      const l = a.media.filter((x) => x.luogo === m.luogo), i = l.indexOf(m), step = (n, word) => html`<button class="btn quiet" ${l[i + n] ? html`data-go="photo/${id}/${l[i + n].id}"` : html`disabled`}>${word}</button>`;
      return html`<div class="page viewer">${head(a.auto, `spot/${id}`)}
        ${m.tipo === "image" ? html`<a href="${m.url}" target="_blank" rel="noopener"><img src="${m.url}" alt="${m.luogo ? "The place" : `Seen ${nice(m.visto_il)}`}"></a>` : html`<video src="${m.url}" poster="${m.anteprima}" controls playsinline></video>`}
        <p class="muted">${m.luogo ? (m.copertina ? "The place. Locked as cover" : "The place") : `Seen ${nice(m.visto_il)}`}, by ${crown(m.autore)}</p>
        ${l.length > 1 && html`<div class="pair">${step(-1, "Previous")}${step(1, "Next")}</div>`}
        <div class="menu">${S.admin && m.luogo && html`<button data-act="cover" data-n="${m.id}">${m.copertina ? ICON.unlockcover : ICON.lockcover}${m.copertina ? "Unlock cover" : "Lock as cover"}</button>`}
          ${m.id < 1000000 && html`<button class="bad" data-go="report/${id}/${m.id}">${ICON.flag}Report this ${m.tipo === "image" ? "photo" : "video"}</button>`}
          ${m.modificabile && html`<button class="bad" data-act="unphoto" data-n="${m.id}" data-spot="${id}">${ICON.trash}Delete this ${m.tipo === "image" ? "photo" : "video"}</button>`}</div></div>`;
    },
    suggestions: mine(() => page("Suggestions", "account", html`<p class="lead">Cars other spotters want to add to ${S.admin ? "any spot" : "your spots"}.</p>`, S.proposals.length ? S.proposals.map((p) => html`<article class="case"><strong>${p.testo}</strong>
      <p class="muted">For ${p.auto}, from ${p.da} on ${p.creato_il}</p><div class="menu"><button data-act="accept" data-n="${p.id}">Add to the spot</button><button data-go="spot/${p.avvistamento_id}">View spot</button><button class="bad" data-act="refuse" data-n="${p.id}">Reject</button></div></article>`)
      : html`<p>Nothing waiting.</p>`)),
    admin: mine(() => (!S.admin ? page("Admin", "account", html`<p>This page is for the admin.</p>`) : page("Admin", "account", html`<div class="menu"><button data-go="users">${ICON.account}Users<em>${S.users.length}</em></button></div>`,
      html`<section class="block"><h3>Contest photos to review</h3><p class="muted">Supercar 1, rare or limited 3, hypercar 5. Reject other cars, photos from the internet and readable plates.</p>
      ${S.contest?.coda?.length ? S.contest.coda.map((c) => html`<article class="case"><a href="${c.url}" target="_blank" rel="noopener"><img src="${c.anteprima.replace("w_160,h_120", "w_480,h_320")}" alt="Contest photo"></a><strong>${c.auto}</strong>
        <p class="muted">By ${c.autore}, seen ${nice(c.visto_il)}</p>${c.gia > 0 && html`<p class="new">${c.gia} from this spot already scored this week. Same car: reject.</p>`}
        <div class="marks">${[1, 3, 5].map((p) => html`<button data-act="mark" data-n="${c.id}" data-p="${p}">${p} pt${p > 1 && "s"}</button>`)}<button class="bad" data-act="mark" data-n="${c.id}" data-p="0">Reject</button></div></article>`) : html`<p>Nothing to review.</p>`}</section>`,
      html`<section class="block"><h3>Reports</h3>${S.reports.length ? S.reports.map((r) => html`<article class="case">${r.media && html`<a href="${r.media.url}" target="_blank" rel="noopener"><img src="${r.media.anteprima.replace("w_160,h_120", "w_480,h_320")}" alt="Reported file"></a>`}
        <strong>${WHY[r.motivo]}</strong><p class="muted">${r.media_id ? "A file" : "The spot"} at ${r.auto}, by ${r.autore_contenuto}. Reported by ${r.da} on ${r.creato_il}</p>${r.nota && html`<p>“${r.nota}”</p>`}
        <div class="menu"><button data-go="spot/${r.avvistamento_id}">View spot</button><button data-act="dismiss" data-n="${r.id}">Dismiss report</button>
        ${r.media_id && html`<button class="bad" data-act="badfile" data-n="${r.id}" data-m="${r.media_id}">${ICON.trash}Delete the file</button>`}<button class="bad" data-act="unspot" data-n="${r.avvistamento_id}">${ICON.trash}Delete the spot</button></div></article>`) : html`<p>No open reports.</p>`}</section>`))),
  };

  // ---------- What the forms do. A thrown message is shown above the button; `to` leaves only if the person is still on this page ----------
  const picked = (d, name) => d.getAll(name).filter((f) => f.size > 0);
  const DO = {
    async signin(d) { await api("/profile", "POST", { name: d.get("name") }); return enter(); },
    async goodbye() { await api("/api/auth/delete-user", "POST"); await Promise.all([refreshUser(), load()]); toast("Local profile deleted"); return ""; },
    async new(d, say) {
      const [lat, lng] = d.get("at").split(",").map(Number), car = picked(d, "file"), place = picked(d, "posto"), date = d.get("visto_il");
      if (place.length > 5) throw new Error("Choose up to 5 photos of the place.");
      if (car.length && date < day(89)) throw new Error("Car photos must be less than 90 days old. Change the date or remove them.");
      await check([...place, ...car]);
      const a = await api("/api/avvistamenti", "POST", { ...text(d), lat, lng });
      try { await upload(a.id, place, { date: day(), place: true, say }); await upload(a.id, car, { date, say }); toast("Spot added"); }
      catch (e) { toast(`The spot is saved, but not all photos. ${e.message}`); }
      await load();
      return `spot/${a.id}`;
    },
    async edit(d) { await api(`/api/avvistamenti/${d.get("id")}`, "PUT", text(d)); toast("Changes saved"); await load(); return `spot/${d.get("id")}`; },
    async photos(d, say) {
      const l = picked(d, "file"), date = d.get("visto_il");
      await check(l);
      try { await upload(+d.get("id"), l, { date, say }); } finally { await Promise.all([load(), refreshUser()]); }
      toast("Saved in this browser");
      return `spot/${d.get("id")}`;
    },
    async place(d, say) { const l = picked(d, "posto"); await check(l); try { await upload(+d.get("id"), l, { date: day(), place: true, say }); } finally { await load(); } toast("Uploaded"); return `spot/${d.get("id")}`; },
    async suggest(d) { await api("/api/proposte", "POST", { avvistamento_id: +d.get("id"), testo: d.get("testo") }); toast("Suggestion sent"); return `spot/${d.get("id")}`; },
    async report(d) { await api("/api/segnalazioni", "POST", { avvistamento_id: +d.get("id"), media_id: d.get("media") ? +d.get("media") : null, motivo: d.get("motivo"), nota: d.get("nota") }); toast("Thanks. The admin will take a look."); await refreshUser(); return `spot/${d.get("id")}`; },
  };
  const text = (d) => Object.fromEntries([...d].filter(([k, v]) => typeof v === "string" && !["at", "id"].includes(k)));
  async function enter() { await Promise.all([refreshUser(), load()]); toast(`Hi ${S.user?.name ?? ""}`); return S.back || "account"; }

  // ---------- Single buttons ----------
  const sure = (q) => confirm(`${q} This can’t be undone.`);
  const patch = (u, b) => api(u, "PATCH", b);
  const ACT = {
    async signout() { await api("/api/auth/sign-out", "POST", {}); await Promise.all([refreshUser(), load()]); toast("Signed out"); },
    async unspot({ n }) { const a = spot(+n); if (!sure(`Delete “${a?.auto}” with all its photos and videos?`)) return; await api(`/api/avvistamenti/${n}`, "DELETE"); await Promise.all([load(), refreshUser()]); toast("Spot deleted"); if (!location.hash.startsWith("#admin")) go(""); },
    async unphoto({ n, spot: s }) { if (!sure("Delete this file?")) return; await api(`/api/media/${n}`, "DELETE"); go(`spot/${s}`); await Promise.all([load(), refreshUser()]); toast("Deleted"); },
    async cover({ n }) { await patch(`/api/media/${n}`); await load(); toast("Cover changed"); },
    async accept({ n }) { await patch(`/api/proposte/${n}`, { approva: true }); await Promise.all([load(), refreshUser()]); toast("Added to the spot"); },
    async refuse({ n }) { await patch(`/api/proposte/${n}`, { approva: false }); await refreshUser(); toast("Rejected"); },
    async mark({ n, p }) { await patch("/api/gara", { id: +n, punti: +p }); await refreshUser(); toast(+p ? `${p} point${+p > 1 ? "s" : ""} given` : "Rejected"); },
    async dismiss({ n }) { await patch(`/api/segnalazioni/${n}`); await refreshUser(); toast("Report closed"); },
    async newpass({ n }) { const { token } = await api("/api/utenti", "POST", { id: n }); S.link = { id: n, url: `${location.origin}/#reset/${token}` }; await refreshUser(); },
    async block({ n }) { const u = S.users.find((x) => x.id === n); if (!u.bloccato && !confirm(`Block ${u.nome}? They’re signed out and can’t sign in again. Their spots and photos stay.`)) return; await patch("/api/utenti", { id: n, bloccato: !u.bloccato }); await refreshUser(); toast(u.bloccato ? "Unblocked" : "Blocked"); },
    async unuser({ n }) { const u = S.users.find((x) => x.id === n); if (!sure(`Delete ${u.nome}, their ${u.spot} spots with every photo in them, and their ${u.file} files?`)) return; await api(`/api/utenti?id=${encodeURIComponent(n)}`, "DELETE"); await Promise.all([refreshUser(), load()]); toast("User deleted"); },
    async badfile({ n, m }) { if (!sure("Delete this file?")) return; await api(`/api/media/${m}`, "DELETE"); await patch(`/api/segnalazioni/${n}`).catch(() => {}); await Promise.all([load(), refreshUser()]); toast("Deleted"); },
  };
  async function act(b) {
    b.disabled = true;
    try { await ACT[b.dataset.act](b.dataset); } catch (e) { toast(e.message); }
    b.disabled = false;
  }
  $("#sheet").addEventListener("submit", async (e) => {
    e.preventDefault();
    const f = e.target, b = f.querySelector("[type=submit]"), err = f.querySelector(".err"), word = b.textContent, here = location.hash;
    if (b.disabled) return;
    b.disabled = true; b.textContent = "One moment…"; err.textContent = "";
    try { const to = await DO[f.dataset.do](new FormData(f), (t) => (b.textContent = t)); if (location.hash === here) go(to, true); } // a sent form is not a page to come back to
    catch (x) { err.textContent = x.message; err.scrollIntoView({ block: "nearest" }); }
    b.disabled = false; b.textContent = word;
  });
  // Ctrl+V a screenshot while a form with photos is open
  addEventListener("paste", (e) => {
    const box = $("#sheet input[type=file]"), got = [...(e.clipboardData?.files ?? [])].filter((x) => x.type.startsWith("image/"));
    if (!box || $("#sheet").hidden || !got.length) return;
    e.preventDefault();
    const all = new DataTransfer();
    for (const x of [...box.files, ...got]) all.items.add(x);
    box.files = all.files;
  });
  return { PAGES, act };
}
