// The communication plan: one line per customer with the situation the planner put them in, what happens next,
// and whether something is holding it back right now. Read only: data from fn_crm_comm_plan.

const SCENARIOS = {
  stopped: "Asked us to stop", staff: "Team number", team_has_chat: "Your team has the chat", customer_wrote: "Waiting for a reply",
  person_needed: "Needs a person", order_on_way: "Order with the courier", visit: "Visit or home trial", delivered: "Delivered, review not asked",
  asked_date: "Asked us to get back on a date", outreach: "Outreach greeting waiting", went_quiet: "Went quiet, follow-ups", recontact: "Not interested, one message later",
  none: "Nothing planned" };
const ORDER = Object.keys(SCENARIOS);

export function createPlan({ api, esc, errMsg, toast, root, openChat }) {
  const state = { rows: [], q: "", scenario: "", held: "", loadedAt: 0 };
  const $ = (s) => root.querySelector(s);

  root.innerHTML = `
    <div class="bbar">
      <input type="search" data-f="q" placeholder="Search name, number or reason" aria-label="Search customers">
      <label>Situation <select data-f="scenario"><option value="">All</option>${ORDER.map((k) => `<option value="${k}">${SCENARIOS[k]}</option>`).join("")}</select></label>
      <label>Status <select data-f="held"><option value="">All</option><option value="free">Can go when its turn comes</option><option value="wait">Waiting for hours or the daily limit</option><option value="postpone">Postponed</option><option value="drop">Will not be sent</option></select></label>
      <span class="muted small" data-count></span>
    </div>
    <div class="plan-body">
      <p class="muted small pad">One planner decides for every customer. The highest situation in the list below wins, so a customer is never in two pipelines. Messages that we start go out between 10 am and 6 pm, at most 20 new conversations a day, 12 minutes apart.</p>
      <div data-summary class="plan-sum"></div>
      <div data-list></div>
    </div>`;

  const STARTS = ["delivered", "asked_date", "outreach", "went_quiet", "recontact"];   // situations where we start a message
  const kind = (r) => !r.held_by ? "free" : r.held_by.split(":")[0];
  const status = (r) => !STARTS.includes(r.scenario) ? '<span class="muted small">No message from us</span>' :
    !r.held_by ? '<span class="tag p-high">Ready</span>'
    : `<span class="tag p-medium">${{ wait: "Waiting", postpone: "Postponed", drop: "Will not be sent" }[kind(r)] || "Held"}</span> <span class="muted small">${esc(r.held_by.split(":").slice(1).join(":"))}</span>`;

  function render() {
    const q = state.q.trim().toLowerCase();
    const rows = state.rows.filter((r) => (!state.scenario || r.scenario === state.scenario)
      && (!state.held || (STARTS.includes(r.scenario) && kind(r) === state.held))
      && (!q || [r.name, r.chat_id, r.why, r.next_action].join(" ").toLowerCase().includes(q)));
    $("[data-count]").textContent = `${rows.length} of ${state.rows.length} customers`;
    const counts = {};
    state.rows.forEach((r) => (counts[r.scenario] = (counts[r.scenario] || 0) + 1));
    $("[data-summary]").innerHTML = ORDER.filter((k) => counts[k]).map((k) =>
      `<button class="btn small ${state.scenario === k ? "on" : ""}" data-pick="${k}">${esc(SCENARIOS[k])} <b>${counts[k]}</b></button>`).join(" ");
    $("[data-list]").innerHTML = rows.length ? `<table class="plan-table"><thead><tr><th>Customer</th><th>Situation</th><th>Why</th><th>What happens next</th><th>Status</th></tr></thead><tbody>${
      rows.map((r) => `<tr data-id="${esc(r.chat_id)}" tabindex="0"><td dir="auto"><b>${esc(r.name)}</b><div class="muted small">+${esc(String(r.chat_id).split("@")[0])}</div></td>
        <td>${esc(SCENARIOS[r.scenario] || r.scenario)}</td><td class="small" dir="auto">${esc(r.why || "")}</td><td>${esc(r.next_action || "")}</td><td>${status(r)}</td></tr>`).join("")
    }</tbody></table>` : '<p class="muted pad">No customers match.</p>';
  }

  async function load(quiet) {
    if (!quiet && !state.rows.length) $("[data-list]").innerHTML = '<p class="muted pad">Loading…</p>';
    try { state.rows = await api.plan(); state.loadedAt = Date.now(); render(); return true; }
    catch (e) { if (!quiet) toast("Could not load the plan: " + errMsg(e), 5000); return false; }
  }

  root.addEventListener("input", (e) => { const f = e.target.dataset.f; if (f) { state[f] = e.target.value; render(); } });
  root.addEventListener("click", (e) => {
    const p = e.target.closest("[data-pick]");
    if (p) { state.scenario = state.scenario === p.dataset.pick ? "" : p.dataset.pick; $('[data-f="scenario"]').value = state.scenario; render(); return; }
    const tr = e.target.closest("tr[data-id]");
    if (tr) openChat(tr.dataset.id);
  });
  return { load, stale: () => Date.now() - state.loadedAt > 55000 };
}
