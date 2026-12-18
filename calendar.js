// The calendar of everything that is scheduled: visits Carol books, activities added here, courier deliveries and
// follow-ups. Data: fn_crm_calendar. Changes: fn_crm_activity. Dates and times are Dubai time, kept as text.

const KINDS = { carpet_trial: "Carpet home trial", curtains: "Curtain measurement", wrapping: "Wrapping visit", mattress: "Mattress visit",
  furniture: "Furniture visit", wallpaper: "Wallpaper visit", other: "Other visit", delivery: "Our delivery", pickup: "Pick-up",
  installation: "Installation", call: "Call", meeting: "Meeting", task: "Task", blocked: "Blocked time" };
const VISITS = ["carpet_trial", "curtains", "wrapping", "mattress", "furniture", "wallpaper", "other"];
const STATUS = { confirmed: "Confirmed", held: "Not confirmed yet", to_schedule: "Waiting for a time", done: "Done", no_show: "No show", cancelled: "Cancelled" };
const DURATIONS = [[30, "30 min"], [60, "1 hour"], [90, "1½ hours"], [120, "2 hours"], [180, "3 hours"], [240, "4 hours"], [480, "8 hours"]];
const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

const stamp = (d) => Date.parse(d + "T00:00:00Z");
const addDays = (d, n) => new Date(stamp(d) + n * 864e5).toISOString().slice(0, 10);
const weekday = (d) => (new Date(stamp(d)).getUTCDay() + 6) % 7;            // Monday = 0
const monday = (d) => addDays(d, -weekday(d));
const nice = (d, o) => new Date(stamp(d)).toLocaleDateString("en-GB", { timeZone: "UTC", ...o });
const today = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Dubai" });
const clock = (t) => { const [h, m] = t.split(":").map(Number); return `${h % 12 || 12}${m ? ":" + String(m).padStart(2, "0") : ""} ${h < 12 ? "am" : "pm"}`; };

export function createCalendar({ api, esc, errMsg, toast, root, openChat }) {
  const state = { view: "week", day: today(), data: null, loadedAt: 0, dragging: null, busy: false, show: { visits: true, deliveries: true, followups: true } };
  const $ = (s) => root.querySelector(s);
  const label = (e) => e.title || e.name || (e.phone ? "+" + e.phone : KINDS[e.kind] || "Activity");

  root.innerHTML = `
    <div class="bbar">
      <div class="seg"><button class="btn small" data-go="-1" aria-label="Earlier">‹</button><button class="btn small" data-go="0">Today</button><button class="btn small" data-go="1" aria-label="Later">›</button></div>
      <b data-title></b>
      <div class="seg"><button class="btn small" data-view="week">Week</button><button class="btn small" data-view="month">Month</button></div>
      <button class="btn small primary" data-add>Add activity</button>
      <label class="check"><input type="checkbox" data-show="visits" checked> Visits and tasks</label>
      <label class="check"><input type="checkbox" data-show="deliveries" checked> Courier deliveries</label>
      <label class="check"><input type="checkbox" data-show="followups" checked> Follow-ups</label>
      <button class="btn small" data-rules>Booking rules</button>
    </div>
    <div class="cal-wrap"><aside class="cal-tray"></aside><div class="cal-main"></div></div>
    <dialog class="editDlg"><form method="dialog">
      <h3 data-head></h3>
      <div class="grid2">
        <label>Type <select name="kind">${Object.entries(KINDS).map(([k, l]) => `<option value="${k}">${l}</option>`).join("")}</select></label>
        <label>Status <select name="status">${["confirmed", "held", "done", "no_show"].map((k) => `<option value="${k}">${STATUS[k]}</option>`).join("")}</select></label>
        <label class="wide">Title <input name="title" maxlength="200" placeholder="Optional"></label>
        <label>Date <input name="date" type="date"></label>
        <label>Time <input name="time" type="time" step="900"></label>
        <label>Length <select name="duration">${DURATIONS.map(([v, l]) => `<option value="${v}">${l}</option>`).join("")}</select></label>
        <label>Emirate <input name="emirate" list="emirates" maxlength="60"><datalist id="emirates">${["Dubai", "Abu Dhabi", "Sharjah", "Ajman", "Ras Al Khaimah", "Fujairah", "Umm Al Quwain", "Al Ain"].map((x) => `<option value="${x}">`).join("")}</datalist></label>
        <label>Customer <input name="name" maxlength="120"></label>
        <label>Phone <input name="phone" inputmode="tel" maxlength="20"></label>
        <label class="wide">Address <input name="address" maxlength="400"></label>
        <label class="wide">Take or measure <textarea name="items" rows="2" maxlength="1000"></textarea></label>
        <label class="wide">Note <textarea name="note" rows="2" maxlength="1000"></textarea></label>
      </div>
      <label class="check"><input type="checkbox" name="blocks"> Keeps the team busy (Carol will not book over it)</label>
      <label class="check"><input type="checkbox" name="tell"> Tell the customer on WhatsApp</label>
      <p class="muted small" data-by></p>
      <div class="row wrap"><button class="btn primary" value="save">Save</button><button class="btn" value="">Close</button>
        <button class="btn" value="chat">Open chat</button><button class="btn danger" value="drop">Cancel this activity</button></div>
    </form></dialog>
    <dialog class="rulesDlg"><form method="dialog">
      <h3>Booking rules for Carol</h3>
      <div class="grid2"><label>First slot starts <select name="h1">${Array.from({ length: 16 }, (_, i) => `<option value="${i + 7}">${clock(`${i + 7}:00`)}</option>`).join("")}</select></label>
        <label>Last visit ends <select name="h2">${Array.from({ length: 16 }, (_, i) => `<option value="${i + 8}">${clock(`${i + 8}:00`)}</option>`).join("")}</select></label></div>
      <p class="small">Days to group visits on when the week is quiet</p>
      <div class="row wrap">${WEEKDAYS.map((d, i) => `<label class="check"><input type="checkbox" name="day" value="${i + 1}"> ${d}</label>`).join("")}</div>
      <p class="muted small">Customers can still ask for any day. To keep a time free, add "Blocked time" on the calendar.</p>
      <div class="row wrap"><button class="btn primary" value="save">Save</button><button class="btn" value="">Close</button></div>
    </form></dialog>`;

  const range = () => {
    if (state.view === "week") { const from = monday(state.day); return [from, addDays(from, 6)]; }
    const from = monday(state.day.slice(0, 8) + "01");
    return [from, addDays(from, 41)];
  };

  // everything on one day, earliest first
  function itemsOn(date) {
    const d = state.data, out = [];
    if (state.show.visits) d.events.filter((e) => e.date === date).forEach((e) => out.push({ type: "event", time: e.time, e }));
    if (state.show.deliveries) d.deliveries.filter((x) => x.date === date).forEach((x) => out.push({ type: "delivery", time: x.from || "", x }));
    if (state.show.followups) d.followups.filter((x) => x.date === date).forEach((x) => out.push({ type: "followup", time: "", x }));
    return out.sort((a, b) => a.time.localeCompare(b.time));
  }

  function chip(item, short) {
    if (item.type === "delivery") {
      const x = item.x;
      return `<div class="ev ev-courier" title="Courier delivery (from Elite; change it with Elite)"><b>${x.from ? esc(clock(x.from)) + " " : ""}Courier</b> ${esc(x.order)}${short ? "" : `<span>${esc([x.name, x.city].filter(Boolean).join(", "))}</span>`}</div>`;
    }
    if (item.type === "followup") {
      const x = item.x;
      return `<div class="ev ev-follow" draggable="true" data-follow="${esc(x.chat_id)}" title="Follow-up: drag to another day"><b>Follow up</b> ${esc(x.name)}${short || !x.interest ? "" : `<span>${esc(x.interest)}</span>`}</div>`;
    }
    const e = item.e;
    return `<div class="ev k-${e.kind} st-${e.status}" draggable="true" tabindex="0" data-ev="${e.id}">
      <b>${e.time ? esc(clock(e.time)) + " " : ""}${esc(label(e))}</b>${short ? "" : `<span>${esc(KINDS[e.kind] || e.kind)}${e.zone && VISITS.includes(e.kind) ? " · " + esc(e.zone) : ""}${e.duration && e.duration !== 60 ? " · " + e.duration / 60 + " h" : ""}</span>`}${e.status === "confirmed" ? "" : `<span class="st">${STATUS[e.status]}</span>`}</div>`;
  }

  function render() {
    if (!state.data) return;
    const [from, to] = range(), now = today(), main = $(".cal-main");
    const [h1, h2] = state.data.rules.hours.split("-").map(Number);
    root.querySelectorAll("[data-view]").forEach((b) => b.classList.toggle("on", b.dataset.view === state.view));
    $("[data-title]").textContent = state.view === "month" ? nice(state.day, { month: "long", year: "numeric" })
      : `${nice(from, { day: "numeric", month: "short" })} – ${nice(to, { day: "numeric", month: "short", year: "numeric" })}`;
    const keep = main.scrollTop;
    if (state.view === "week") {
      const days = Array.from({ length: 7 }, (_, i) => addDays(from, i));
      const all = days.map(itemsOn);
      const hours = all.flat().filter((i) => i.time).map((i) => Number(i.time.slice(0, 2)));
      const first = Math.min(9, h1, ...hours), last = Math.max(20, h2 - 1, ...hours);
      let html = '<div class="week"><div class="wh"></div>' + days.map((d) => `<button class="wh${d === now ? " now" : ""}" data-day="${d}">${nice(d, { weekday: "short", day: "numeric" })}</button>`).join("");
      html += '<div class="hr">Any time</div>' + days.map((d, i) => `<div class="slot any" data-date="${d}">${all[i].filter((x) => !x.time).map((x) => chip(x)).join("")}</div>`).join("");
      for (let h = first; h <= last; h++) {
        const hh = String(h).padStart(2, "0");
        html += `<div class="hr">${clock(hh + ":00")}</div>` + days.map((d, i) => `<div class="slot${h < h1 || h >= h2 ? " off" : ""}" data-date="${d}" data-time="${hh}:00">${all[i].filter((x) => x.time.slice(0, 2) === hh).map((x) => chip(x)).join("")}</div>`).join("");
      }
      main.innerHTML = html + "</div>";
    } else {
      const month = state.day.slice(0, 7);
      main.innerHTML = '<div class="month">' + WEEKDAYS.map((d) => `<div class="wh">${d}</div>`).join("")
        + Array.from({ length: 42 }, (_, i) => addDays(from, i)).map((d) => `
          <div class="cell${d.startsWith(month) ? "" : " other"}${d === now ? " now" : ""}" data-date="${d}">
            <button class="num" data-day="${d}">${Number(d.slice(8))}</button>${itemsOn(d).map((x) => chip(x, true)).join("")}
          </div>`).join("") + "</div>";
    }
    main.scrollTop = keep;
    const waiting = state.data.unscheduled;
    $(".cal-tray").innerHTML = `<div class="bcol-head"><span>Waiting for a time</span><span class="count">${waiting.length}</span></div>
      <div class="bcol-body">${waiting.map((e) => chip({ type: "event", e: { ...e, time: "" } })).join("") || '<div class="muted small empty">Nothing waiting</div>'}</div>
      <p class="muted small pad">Drag onto a day and time. Drag back here to take the time off.</p>`;
  }

  async function load(quiet) {
    const [from, to] = range();
    try {
      const data = await api.calendar(from, to);
      if (state.dragging || state.busy || root.querySelector("dialog[open]") && quiet) return true;
      if (range()[0] !== from) return true;          // moved on while loading
      state.data = data; state.loadedAt = Date.now(); render();
      return true;
    } catch (e) { if (!quiet) toast("Could not load the calendar: " + errMsg(e), 5000); return false; }
  }

  async function send(action, p, done) {
    state.busy = true;
    try {
      const r = await api.activity(action, p);
      toast(r?.clash ? `Saved. Note: this overlaps ${r.clash}.` : r?.told ? "Saved. The customer is being told." : done || "Saved", r?.clash ? 6000 : 3000);
      return true;
    } catch (e) { toast(errMsg(e), 5000); return false; }
    finally { state.busy = false; await load(true); }
  }

  const find = (id) => state.data.events.find((e) => e.id === id) || state.data.unscheduled.find((e) => e.id === id);

  function edit(e, preset = {}) {
    const dlg = $(".editDlg"), f = dlg.querySelector("form");
    const v = { kind: "carpet_trial", status: "confirmed", duration: 60, ...e, ...preset };
    if (v.status === "to_schedule") v.status = "confirmed";
    for (const k of ["kind", "status", "title", "date", "time", "emirate", "name", "phone", "address", "items", "note"]) f.elements[k].value = v[k] ?? "";
    if (!DURATIONS.some(([d]) => d === v.duration)) f.elements.duration.add(new Option(v.duration + " min", v.duration));
    f.elements.duration.value = v.duration;
    f.elements.blocks.checked = v.blocks ?? !["call", "task"].includes(v.kind);
    f.elements.tell.checked = false;
    dlg.querySelector("[data-head]").textContent = e ? label(e) : "New activity";
    dlg.querySelector("[data-by]").textContent = e?.by ? `Last changed by ${e.by}` : "";
    dlg.querySelector('[value="chat"]').hidden = !e?.chat_id;
    dlg.querySelector('[value="drop"]').hidden = !e;
    const tellRow = () => (f.elements.tell.closest("label").hidden = !VISITS.includes(f.elements.kind.value) || !f.elements.phone.value.trim());
    f.elements.kind.onchange = () => { f.elements.blocks.checked = !["call", "task"].includes(f.elements.kind.value); tellRow(); };
    f.elements.phone.oninput = tellRow; tellRow();
    dlg.returnValue = "";
    dlg.onclose = async () => {
      const what = dlg.returnValue;
      if (what === "chat") return openChat(e.chat_id);
      if (what === "drop") {
        if (!confirm(`Cancel "${label(e)}"? It leaves the calendar but stays in the records.`)) return;
        return send("save", { id: e.id, status: "cancelled", tell: f.elements.tell.checked }, "Cancelled");
      }
      if (what !== "save") return;
      const p = Object.fromEntries(["kind", "status", "title", "date", "time", "emirate", "name", "phone", "address", "items", "note"].map((k) => [k, f.elements[k].value.trim()]));
      p.duration = Number(f.elements.duration.value); p.blocks = f.elements.blocks.checked;
      p.tell = f.elements.tell.checked && !f.elements.tell.closest("label").hidden;
      if (e) p.id = e.id;
      if (!p.date !== !p.time) return toast("Give both a date and a time, or neither.", 4000);
      send("save", p);
    };
    dlg.showModal();
  }

  function rules() {
    const dlg = $(".rulesDlg"), f = dlg.querySelector("form");
    const [h1, h2] = state.data.rules.hours.split("-"), days = state.data.rules.days.split(",");
    f.elements.h1.value = h1; f.elements.h2.value = h2;
    f.querySelectorAll('[name="day"]').forEach((c) => (c.checked = days.includes(c.value)));
    dlg.returnValue = "";
    dlg.onclose = () => {
      if (dlg.returnValue !== "save") return;
      const picked = [...f.querySelectorAll('[name="day"]:checked')].map((c) => c.value);
      if (Number(f.elements.h1.value) >= Number(f.elements.h2.value) || !picked.length) return toast("Choose an end later than the start, and at least one day.", 4000);
      send("rules", { hours: `${f.elements.h1.value}-${f.elements.h2.value}`, days: picked.join(",") });
    };
    dlg.showModal();
  }

  root.addEventListener("click", (ev) => {
    const t = ev.target;
    if (t.closest("dialog") || !state.data) return;
    const go = t.closest("[data-go]"), view = t.closest("[data-view]"), day = t.closest("[data-day]"), card = t.closest("[data-ev]");
    if (go) {
      const n = Number(go.dataset.go);
      if (!n) state.day = today();
      else if (state.view === "week") state.day = addDays(state.day, 7 * n);
      else { const d = new Date(stamp(state.day.slice(0, 8) + "01")); d.setUTCMonth(d.getUTCMonth() + n); state.day = d.toISOString().slice(0, 10); }
      return load();
    }
    if (view) { state.view = view.dataset.view; return load(); }
    if (t.closest("[data-add]")) return edit(null, { date: state.day, time: `${state.data.rules.hours.split("-")[0].padStart(2, "0")}:00` });
    if (t.closest("[data-rules]")) return rules();
    if (card) return edit(find(Number(card.dataset.ev)));
    const follow = t.closest("[data-follow]");
    if (follow) return openChat(follow.dataset.follow);
    if (day) { state.day = day.dataset.day; state.view = "week"; return load(); }
    const slot = t.closest("[data-date]");
    if (slot) edit(null, { date: slot.dataset.date, time: slot.dataset.time || "" });
  });
  root.addEventListener("keydown", (ev) => { if (ev.key === "Enter" && ev.target.matches?.("[data-ev]")) edit(find(Number(ev.target.dataset.ev))); });
  root.addEventListener("change", (ev) => { const s = ev.target.closest("[data-show]"); if (s) { state.show[s.dataset.show] = s.checked; render(); } });

  root.addEventListener("dragstart", (ev) => {
    const el = ev.target.closest?.("[data-ev],[data-follow]");
    if (!el) return;
    state.dragging = el.dataset.ev ? { id: Number(el.dataset.ev) } : { chat: el.dataset.follow };
    ev.dataTransfer.setData("text/plain", el.dataset.ev || el.dataset.follow);
    ev.dataTransfer.effectAllowed = "move";
  });
  const unmark = () => root.querySelectorAll(".over").forEach((c) => c.classList.remove("over"));
  root.addEventListener("dragend", () => { state.dragging = null; unmark(); });
  root.addEventListener("dragover", (ev) => {
    const target = ev.target.closest("[data-date], .cal-tray");
    if (!target || !state.dragging || (state.dragging.chat && !target.dataset.date)) return;
    ev.preventDefault(); unmark(); target.classList.add("over");
  });
  root.addEventListener("drop", (ev) => {
    const target = ev.target.closest("[data-date], .cal-tray"), what = state.dragging;
    if (!target || !what) return;
    ev.preventDefault(); state.dragging = null; unmark();
    const date = target.dataset.date;
    if (what.chat) return date && send("followup", { chat_id: what.chat, date }, "Follow-up moved");
    const e = find(what.id);
    if (!e) return;
    if (!date) return e.date && send("save", { id: e.id, date: "", time: "", status: "to_schedule" }, "Time removed");
    const time = target.dataset.time || e.time;
    if (!time) return edit(e, { date, time: "" });             // a day without an hour: ask for the time
    if (date === e.date && time.slice(0, 2) === e.time?.slice(0, 2)) return;
    // a visit the customer knows about: ask whether to tell them about the new time
    const tell = VISITS.includes(e.kind) && !!e.chat_id && confirm(`Moved to ${nice(date, { weekday: "long", day: "numeric", month: "long" })}, ${clock(time)}. Tell ${label(e)} on WhatsApp?\n\nOK = send the new time. Cancel = move without a message.`);
    send("save", { id: e.id, date, time, tell }, "Moved");
  });

  return { load, stale: () => Date.now() - state.loadedAt > 55000 };
}
