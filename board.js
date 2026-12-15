// The pipeline board: every stage is a column, a customer is dragged from one to another.
// Data: fn_crm_board (WhatsApp chats and history contacts, with their order and visit). Moving: fn_crm_move.

export const STAGES = { new: "New", qualified: "Qualified", needs_human: "Needs us", scheduled: "Visit / home trial", ordered: "Order taken",
  dispatched: "Dispatched", out_for_delivery: "Out for delivery", delayed: "Delayed", rescheduled: "Rescheduled", trial_out: "Trial with customer",
  delivered_unpaid: "Delivered, unpaid", delivered_paid: "Delivered, paid", review: "Review asked", delivered: "Cross-sell",
  nurture: "Later (CRM program)", returned: "Returned", cancelled: "Cancelled", no_reply: "Never replied", rejected: "Not interested",
  seller: "Supplier", jobseeker: "Job seeker", non_customer: "Not a customer" };
// stages that are also a stage of the order on the OMS board
const ORDER_STAGES = ["dispatched", "out_for_delivery", "delayed", "rescheduled", "trial_out", "delivered_unpaid", "delivered_paid", "returned", "cancelled"];
const CATEGORY = { carpets: "Carpets", wrapping: "Wrapping", mattress: "Mattress", poufs: "Poufs", furniture: "Furniture", curtains: "Curtains", wallpaper: "Wallpaper", general: "Not known" };
const LEVEL = { high: "High", medium: "Medium", low: "Low" };
const DAY = 864e5;

export function createBoard({ api, esc, errMsg, toast, root, openChat }) {
  const state = { cards: [], q: "", category: "", level: "", recency: "", waiting: false, sort: "newest", hideEmpty: false, loadedAt: 0, dragging: null, busy: false };
  const $ = (s) => root.querySelector(s);
  const who = (c) => c.name || "+" + c.phone;
  const time = (c) => (c.last_at ? new Date(c.last_at).getTime() : 0);
  const age = (c) => {
    if (!c.last_at) return "";
    const d = Math.floor((Date.now() - time(c)) / DAY);
    return d < 1 ? "today" : d < 30 ? `${d}d ago` : d < 365 ? `${Math.floor(d / 30)} mo ago` : `${Math.floor(d / 365)} y ago`;
  };

  root.innerHTML = `
    <div class="bbar">
      <input type="search" data-f="q" placeholder="Search name, number, note" aria-label="Search customers">
      <label>Product <select data-f="category"><option value="">All</option>${Object.entries(CATEGORY).map(([k, l]) => `<option value="${k}">${l}</option>`).join("")}</select></label>
      <label>Likely to buy <select data-f="level"><option value="">All</option>${Object.entries(LEVEL).map(([k, l]) => `<option value="${k}">${l}</option>`).join("")}</select></label>
      <label>Last message <select data-f="recency"><option value="">Any time</option><option value="1">Last 24 hours</option><option value="7">Last 7 days</option><option value="30">Last 30 days</option><option value="old">Older than 30 days</option></select></label>
      <label>Sort by <select data-f="sort"><option value="newest">Newest message</option><option value="oldest">Oldest message</option><option value="score">Likely to buy</option><option value="name">Name</option></select></label>
      <label class="check"><input type="checkbox" data-f="waiting"> Waiting for our reply</label>
      <label class="check"><input type="checkbox" data-f="hideEmpty"> Hide empty stages</label>
      <span class="muted small" data-count></span>
    </div>
    <div class="cols"></div>
    <dialog class="moveDlg"><form method="dialog">
      <p data-text></p>
      <div class="row wrap"><button class="btn primary" value="order">Move order and card</button><button class="btn" value="card">Card only</button><button class="btn" value="">Cancel</button></div>
    </form></dialog>`;

  function visible() {
    const q = state.q.trim().toLowerCase(), now = Date.now();
    const list = state.cards.filter((c) => (!state.category || c.category === state.category) && (!state.level || c.level === state.level)
      && (!state.waiting || c.last_direction === "in")
      && (!state.recency || (state.recency === "old" ? now - time(c) > 30 * DAY : now - time(c) <= Number(state.recency) * DAY))
      && (!q || [c.name, c.phone, c.note, c.interest, c.last_text, c.order?.name].join(" ").toLowerCase().includes(q)));
    const by = { newest: (a, b) => time(b) - time(a), oldest: (a, b) => time(a) - time(b), score: (a, b) => b.score - a.score || time(b) - time(a),
      name: (a, b) => who(a).localeCompare(who(b)) }[state.sort];
    return list.sort(by);
  }

  function cardHtml(c) {
    const o = c.order, last = c.last_text || (c.last_kind && c.last_kind !== "text" ? `[${c.last_kind}]` : "");
    return `<article class="lead l-${c.level}" draggable="true" data-id="${esc(c.chat_id)}">
      <div class="row between"><b dir="auto">${esc(who(c))}</b><span class="muted small">${esc(age(c))}</span></div>
      <div class="muted small">+${esc(c.phone)}</div>
      ${last ? `<div class="last" dir="auto">${c.last_direction === "out" ? "You: " : ""}${esc(last)}</div>` : ""}
      ${c.note ? `<div class="small note-line" dir="auto">${esc(c.note)}</div>` : ""}
      <div class="tags">
        <span class="tag">${esc(CATEGORY[c.category] || c.category)}</span>
        <span class="tag p-${c.level}" title="Likelihood to buy, from recent messages, stage and history">${LEVEL[c.level]} ${c.score}</span>
        ${o ? `<span class="tag order">${esc(o.name)}${Number(o.cod) > 0 ? ` · COD ${esc(Math.round(o.cod))}` : ""}</span>` : ""}
        ${c.visit ? `<span class="tag draft">${esc(c.visit.time || "Visit to book")}</span>` : ""}
        ${c.needs_human ? '<span class="tag needs">Needs you</span>' : ""}
        ${c.opted_out || c.segment === "S" || c.segment === "X" ? '<span class="tag">Do not message</span>' : ""}
      </div>
      <div class="row between">
        ${c.has_chat ? '<button class="btn small" data-open>Open chat</button>' : `<a class="small" href="https://wa.me/${esc(c.phone)}" target="_blank" rel="noopener">Open in WhatsApp</a>`}
        <select data-move aria-label="Move ${esc(who(c))} to another stage">${Object.entries(STAGES).map(([k, l]) => `<option value="${k}"${c.stage === k ? " selected" : ""}>${l}</option>`).join("")}</select>
      </div>
    </article>`;
  }

  function render() {
    const cols = $(".cols"), list = visible();
    const left = cols.scrollLeft, tops = Object.fromEntries([...cols.querySelectorAll(".bcol")].map((c) => [c.dataset.stage, c.querySelector(".bcol-body").scrollTop]));
    const by = Object.fromEntries(Object.keys(STAGES).map((s) => [s, []]));
    list.forEach((c) => (by[c.stage] || by.new).push(c));
    cols.innerHTML = Object.entries(STAGES).filter(([s]) => !state.hideEmpty || by[s].length).map(([s, l]) => `
      <section class="bcol s-${s}" data-stage="${s}">
        <div class="bcol-head"><span>${l}</span><span class="count">${by[s].length}</span></div>
        <div class="bcol-body">${by[s].map(cardHtml).join("") || '<div class="muted small empty">Drop a customer here</div>'}</div>
      </section>`).join("");
    cols.querySelectorAll(".bcol").forEach((c) => (c.querySelector(".bcol-body").scrollTop = tops[c.dataset.stage] || 0));
    cols.scrollLeft = left;
    $("[data-count]").textContent = `${list.length} of ${state.cards.length} customers`;
  }

  async function load(quiet) {
    if (!quiet && !state.cards.length) $(".cols").innerHTML = '<p class="muted pad">Loading…</p>';
    try {
      const cards = await api.board();
      if (state.dragging || state.busy) return true;   // never redraw under a card that is being moved
      state.cards = cards; state.loadedAt = Date.now(); render();
      return true;
    } catch (e) { if (!quiet) toast("Could not load the board: " + errMsg(e), 5000); return false; }
  }

  // ask whether the order on the OMS board should move too
  function ask(c, stage) {
    const dlg = root.querySelector(".moveDlg");
    dlg.querySelector("[data-text]").textContent = `Move ${who(c)} to "${STAGES[stage]}". Their order ${c.order.name} is "${STAGES[c.order.status] || c.order.status}" on the OMS board. Move the order as well?`
      + (stage === "cancelled" ? " A courier booking is not cancelled by this." : "");
    dlg.returnValue = "";
    return new Promise((done) => { dlg.onclose = () => done(dlg.returnValue); dlg.showModal(); });
  }

  async function move(id, stage) {
    const c = state.cards.find((x) => x.chat_id === id);
    if (!c || c.stage === stage || state.busy) return render();
    let withOrder = false;
    if (c.order && ORDER_STAGES.includes(stage) && c.order.status !== stage) {
      const answer = await ask(c, stage);
      if (!answer) return render();
      withOrder = answer === "order";
    }
    const was = c.stage;
    c.stage = stage; state.busy = true; render();
    try {
      await api.move(id, stage, withOrder);
      toast(withOrder ? `${who(c)} and order ${c.order.name}: ${STAGES[stage]}`
        : c.has_chat && ["new", "qualified"].includes(stage) && !["new", "qualified"].includes(was) ? `${who(c)}: ${STAGES[stage]}. Automatic follow-ups are off for this chat.`
        : `${who(c)}: ${STAGES[stage]}`, 4000);
      state.busy = false;
      await load(true);
    } catch (e) { state.busy = false; c.stage = was; render(); toast(errMsg(e), 5000); }
  }

  const bar = $(".bbar");
  const filter = (e) => {
    const el = e.target.closest("[data-f]");
    if (!el) return;
    state[el.dataset.f] = el.type === "checkbox" ? el.checked : el.value;
    render();
  };
  bar.addEventListener("input", filter);
  bar.addEventListener("change", filter);

  const cols = $(".cols");
  cols.addEventListener("click", (e) => { if (e.target.closest("[data-open]")) openChat(e.target.closest("[data-id]").dataset.id); });
  cols.addEventListener("change", (e) => { if (e.target.matches("[data-move]")) move(e.target.closest("[data-id]").dataset.id, e.target.value); });
  cols.addEventListener("dragstart", (e) => {
    const card = e.target.closest?.("[data-id]");
    if (!card) return;
    state.dragging = card.dataset.id;
    e.dataTransfer.setData("text/plain", card.dataset.id);
    e.dataTransfer.effectAllowed = "move";
    card.classList.add("dragging");
  });
  cols.addEventListener("dragend", (e) => { state.dragging = null; e.target.closest?.("[data-id]")?.classList.remove("dragging"); cols.querySelectorAll(".over").forEach((c) => c.classList.remove("over")); });
  cols.addEventListener("dragover", (e) => {
    const col = e.target.closest(".bcol");
    if (!col || !state.dragging) return;
    e.preventDefault();
    cols.querySelectorAll(".over").forEach((c) => c !== col && c.classList.remove("over"));
    col.classList.add("over");
    // scroll sideways when the card is held near an edge
    const r = cols.getBoundingClientRect();
    if (e.clientX > r.right - 70) cols.scrollLeft += 25;
    else if (e.clientX < r.left + 70) cols.scrollLeft -= 25;
  });
  cols.addEventListener("drop", (e) => {
    const col = e.target.closest(".bcol");
    if (!col || !state.dragging) return;
    e.preventDefault();
    const id = state.dragging;
    state.dragging = null;
    move(id, col.dataset.stage);
  });

  return { load, stale: () => Date.now() - state.loadedAt > 55000, move };
}
