// HF CRM, phase 1: the Handpicked WhatsApp inbox with AI drafts that a person approves.
// Data lives in Supabase (schema hf), reached only through the fn_crm_* functions, which allow
// Handpicked staff only (hf_admin, hf_ops). ?demo=1 runs with sample chats; nothing is sent or saved.
import { createClient } from "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/+esm";
import { createBoard, STAGES } from "./board.js?v=5";
import { createCalendar } from "./calendar.js?v=5";
import { createPlan } from "./plan.js?v=8";

const SUPABASE_URL = "https://jrevqijbzzwdcwxcnwfa.supabase.co";
const SUPABASE_KEY = "sb_publishable_I4J8srUWlXVnkI-9qGpPQg_XblXWZ8r"; // publishable key: safe in the browser
const DEMO = new URLSearchParams(location.search).has("demo");
const LINK_TYPE = new URLSearchParams(location.hash.slice(1)).get("type");
const sb = DEMO ? null : createClient(SUPABASE_URL, SUPABASE_KEY, { auth: { persistSession: true, autoRefreshToken: true } });

const FILTERS = [["all", "All"], ["needs", "Needs you"], ["draft", "Draft ready"], ["unread", "Unread"], ["team", "Team handling"], ["orders", "Orders"]];
const FOLLOW = { follow1: "Follow-up 1 (1 day after the chat)", follow2: "Follow-up 2 (3 days later, with photos)", follow3: "Follow-up 3 (10% off today)",
  requested: "Follow-up on the day the customer asked for", recontact: "New collection (3 months after 'not interested')" };

const $ = (s, el = document) => el.querySelector(s);
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const state = { me: null, ai: {}, chats: [], filter: "all", q: "", open: null, thread: null, typed: {}, timer: null, showDetails: false,
  view: "chats", fb: {}, practice: [], practiceText: "", thinking: false, training: null, ruleText: {}, oms: {} };

async function call(fn, args) { const { data, error } = await sb.rpc(fn, args); if (error) throw error; return data; }
const api = DEMO ? demoApi() : {
  inbox: () => call("fn_crm_inbox"),
  board: () => call("fn_crm_board"),
  plan: () => call("fn_crm_comm_plan"),
  move: (id, stage, order) => call("fn_crm_move", { p_chat: id, p_stage: stage, p_order: order }),
  calendar: (from, to) => call("fn_crm_calendar", { p_from: from, p_to: to }),
  activity: (action, p) => call("fn_crm_activity", { p_action: action, p }),
  chat: (id) => call("fn_crm_chat", { p_chat: id }),
  send: (id, text, draft) => call("fn_crm_send", { p_chat: id, p_text: text, p_draft: draft }),
  discard: (draft) => call("fn_crm_discard", { p_draft: draft }),
  redraft: (id) => call("fn_crm_redraft", { p_chat: id }),
  update: (id, patch) => call("fn_crm_update", { p_chat: id, p_patch: patch }),
  takeover: (id, take) => call("fn_crm_takeover", { p_chat: id, p_take: take }),
  waOrder: (id, status) => call("fn_crm_wa_order", { p_id: id, p_status: status }),
  omsConfirm: (id, p) => call("fn_crm_wa_order_confirm", { p_id: id, p }),
  aiMode: (mode) => call("fn_crm_ai_mode", { p_mode: mode }),
  feedback: (p) => call("fn_crm_feedback", { p }),
  training: () => call("fn_crm_training"),
  rule: (p) => call("fn_crm_rule", { p }),
  feedbackDone: (id) => call("fn_crm_feedback_done", { p_id: id }),
  practice: (messages) => agent({ action: "practice", messages }),
  suggestRule: (f) => agent({ action: "suggest_rule", customer_text: f.customer_text, reply: f.reply, comment: f.comment }),
};

// the AI itself (hf-wa-agent), for the practice chat and rule wording; it checks the staff sign-in
async function agent(body) {
  const { data, error } = await sb.functions.invoke("hf-wa-agent", { body });
  if (error) throw new Error((await error.context?.json?.().catch(() => null))?.error || error.message);
  return data;
}

// ---------------------------------------------------------------- helpers
function toast(msg, ms = 2800) { const t = $("#toast"); t.textContent = msg; t.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => (t.hidden = true), ms); }
const errMsg = (e) => (e?.message || String(e)).replace(/^.*?ERROR:\s*/, "");
const TZ = "Asia/Dubai";
function when(iso) {
  if (!iso) return "";
  const d = new Date(iso), today = new Date().toLocaleDateString("en-GB", { timeZone: TZ });
  return d.toLocaleDateString("en-GB", { timeZone: TZ }) === today
    ? d.toLocaleTimeString("en-GB", { timeZone: TZ, hour: "2-digit", minute: "2-digit" })
    : d.toLocaleDateString("en-GB", { timeZone: TZ, day: "2-digit", month: "short" });
}
const stamp = (iso) => new Date(iso).toLocaleString("en-GB", { timeZone: TZ, day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });
const KIND = { voice: "Voice note", audio: "Audio", image: "Photo", video: "Video", document: "File", location: "Location", sticker: "Sticker", contact: "Contact" };
const preview = (c) => (c.last_kind && c.last_kind !== "text" ? `[${KIND[c.last_kind] || c.last_kind}] ` : "") + (c.last_text || "");
const who = (c) => c.name || "+" + c.phone;
const day = (iso) => new Date(iso).toLocaleDateString("en-GB", { timeZone: TZ, day: "numeric", month: "short", year: "numeric" });
const photos = (list) => (list || []).length ? `<div class="photos">${list.map((p) => `<a href="${esc(p.url)}" target="_blank" rel="noopener"><img src="${esc(p.url)}" alt="${esc(String(p.caption || "").split("\n")[0])}" loading="lazy"></a>`).join("")}</div>` : "";

// ---------------------------------------------------------------- chat list
function visible() {
  const q = state.q.trim().toLowerCase();
  return state.chats.filter((c) => (state.filter === "all" || (state.filter === "needs" && c.needs_human)
      || (state.filter === "draft" && c.draft_status === "draft") || (state.filter === "unread" && c.unread > 0)
      || (state.filter === "team" && c.ai_paused) || (state.filter === "orders" && c.new_orders > 0))
    && (!q || [c.name, c.phone, c.last_text].join(" ").toLowerCase().includes(q)));
}
function renderList() {
  const count = { all: state.chats.length, needs: state.chats.filter((c) => c.needs_human).length,
    draft: state.chats.filter((c) => c.draft_status === "draft").length, unread: state.chats.filter((c) => c.unread > 0).length,
    team: state.chats.filter((c) => c.ai_paused).length, orders: state.chats.filter((c) => c.new_orders > 0).length };
  $("#filters").innerHTML = FILTERS.map(([k, l]) => `<button data-filter="${k}" class="f-${k}${state.filter === k ? " on" : ""}" aria-pressed="${state.filter === k}">${l} <b>${count[k]}</b></button>`).join("");
  $("#chatList").innerHTML = visible().map((c) => `<li><button class="chat${state.open === c.chat_id ? " on" : ""}${c.needs_human ? " needs" : ""}" data-chat="${esc(c.chat_id)}">
      <span class="row between"><b>${esc(who(c))}</b><span class="muted small">${esc(when(c.last_at))}</span></span>
      <span class="last">${c.last_direction === "out" ? "You: " : ""}${esc(preview(c))}</span>
      <span class="tags">${c.unread ? `<span class="tag unread">${c.unread} new</span>` : ""}${c.needs_human ? '<span class="tag needs">Needs you</span>' : ""}
        ${c.new_orders ? '<span class="tag order">Order to create</span>' : ""}
        ${c.draft_status === "draft" ? `<span class="tag draft">${c.draft_kind && c.draft_kind !== "reply" ? "Follow-up ready" : "Draft ready"}</span>` : c.draft_status === "failed" ? '<span class="tag fail">Not sent</span>' : ["queued", "sending"].includes(c.draft_status) ? '<span class="tag">Sending</span>' : ""}
        <span class="tag stage s-${esc(c.stage)}">${esc(STAGES[c.stage] || c.stage)}</span>${c.ai_paused ? `<span class="tag team">${c.taken_by ? "With " + esc(c.taken_by) : "Team handling"}</span>` : ""}</span>
    </button></li>`).join("") || `<li class="muted pad">${state.chats.length ? "No chats here." : "No chats yet. New WhatsApp messages appear here."}</li>`;
  // the AI switch for the whole inbox: one tap for an admin to stop everything (replies, drafts and follow-ups)
  const b = $("#banner"), mode = state.ai.mode, admin = state.me?.role === "hf_admin";
  const tests = String(state.ai.test_numbers || "").split(/[,; ]+/).filter(Boolean).length;
  const text = !state.ai.key_saved ? "AI drafts are waiting for the Gemini key. You can still read and reply here."
    : mode === "off" ? "The AI is switched OFF: no drafts, no automatic replies and no follow-ups."
    : mode === "auto" ? "Automatic replies are ON: the AI and the follow-ups send by themselves unless a chat needs you."
    : `AI drafts are on. Replies and follow-ups go out by themselves only to ${tests} test number${tests === 1 ? "" : "s"}; everyone else gets a draft for you to send.`;
  b.hidden = !(admin || !state.ai.key_saved || mode !== "draft");
  b.className = "banner" + (mode === "off" ? " off" : "");
  b.innerHTML = `<span>${esc(text)}</span>${admin && state.ai.key_saved ? (mode === "off"
    ? '<button class="btn small" data-aimode="draft">Switch the AI on (drafts)</button>'
    : '<button class="btn small danger" data-aimode="off">Stop the AI</button>') : ""}`;
}

// ---------------------------------------------------------------- conversation
function renderThread() {
  const t = state.thread, box = $("#thread");
  if (!state.open || !t) { box.innerHTML = '<p class="muted pad">Choose a chat.</p>'; $("#details").innerHTML = ""; return; }
  const c = t.chat, d = t.draft, typed = state.typed[c.chat_id];
  const old = $("#msgs"), atBottom = !old || old.dataset.chat !== c.chat_id || old.scrollHeight - old.scrollTop - old.clientHeight < 60;
  const keepScroll = old?.scrollTop, focus = keepFocus(box);
  const sending = d && ["queued", "sending"].includes(d.status);
  const open = d && d.status === "draft";
  // what the person typed always wins over a newer draft; they are told the conversation changed
  const moved = typed && typed.draft !== (d?.id ?? null);
  const text = typed ? typed.text : open || d?.status === "failed" ? d.body : "";
  box.innerHTML = `
    <header class="thread-head">
      <button class="btn small back" data-back>Back</button>
      <div class="grow"><b>${esc(who(c))}</b><div class="muted small">+${esc(c.phone)}</div></div>
      <button class="btn small details-btn" data-details>${state.showDetails ? "Chat" : "Customer"}</button>
    </header>
    ${c.ai_paused
      ? `<div class="hand-bar team"><span><b>${esc(c.taken_by || "Your team")}</b> is handling this chat. The AI stays quiet here and sends no follow-ups.</span><button class="btn small primary" data-handback>Hand back to AI</button></div>`
      : `<div class="hand-bar"><span>The AI is handling this chat${state.ai.mode === "off" ? " (but the AI is switched off)" : ""}. You can jump in at any time.</span><button class="btn small primary" data-takeover>Take over</button></div>`}
    ${c.needs_human ? `<div class="needs-bar"><span><b>Needs you.</b> ${esc(c.human_reason || "")}</span><button class="btn small" data-done>Handled</button></div>` : ""}
    <div id="msgs" class="msgs" data-chat="${esc(c.chat_id)}">${t.messages.map((m) => `<div class="bubble ${m.direction} src-${m.source}">
        ${m.kind !== "text" ? `<span class="kind">${esc(KIND[m.kind] || m.kind)}</span>` : ""}<span dir="auto">${esc(m.body || (m.kind !== "text" ? "Open on the phone to see it" : ""))}</span>
        <span class="meta">${m.direction === "out" ? esc(m.source === "ai" ? "AI · " : m.source === "phone" ? "Phone · " : (m.sent_by || "CRM") + " · ") : ""}${esc(stamp(m.at))}</span></div>${m.source === "ai" ? rating("m" + m.id, (t.ratings || []).find((r) => r.message_id === m.id)) : ""}`).join("")}</div>
    <div class="composer">
      ${sending ? `<p class="muted">Sending: ${esc(d.body)}</p>` : `
      ${open ? `<p class="draft-label"><span class="tag draft">${d.kind && d.kind !== "reply" ? esc(FOLLOW[d.kind] || "Follow-up") : "AI draft"}</span> Check it, edit if needed, then send.${d.needs_human && d.reason ? ` <span class="muted">${esc(d.reason)}</span>` : ""}</p>
        ${(d.media || []).length ? `${photos(d.media)}<p class="muted small">These photos are sent after the message.</p>` : ""}
        ${rating("d" + d.id, (t.ratings || []).find((r) => r.draft_id === d.id))}` : ""}
      ${d?.status === "error" ? `<p class="note">${esc(d.error)}</p>` : ""}
      ${d?.status === "failed" ? `<p class="note fail">Not sent: ${esc(d.error || "unknown reason")}</p>` : ""}
      ${moved ? '<p class="note">The conversation changed while you were typing. Read it again before sending.</p>' : ""}
      ${!c.ai_paused && !open ? '<p class="muted small">Sending your own message takes this chat over from the AI.</p>' : ""}
      <textarea id="reply" rows="${open || text.length > 90 ? 4 : 2}" dir="auto" placeholder="Write a reply" maxlength="4000">${esc(text)}</textarea>
      <div class="row wrap">
        <button class="btn primary" data-send>Send on WhatsApp</button>
        ${open || d?.status === "error" || (!d && t.messages.at(-1)?.direction === "in") ? `<button class="btn" data-redraft${state.ai.key_saved ? "" : " disabled"}>${d ? "Write another draft" : "Draft with AI"}</button>` : ""}
        ${d && ["draft", "failed", "error"].includes(d.status) ? '<button class="btn" data-discard>Discard</button>' : ""}
      </div>`}
    </div>`;
  const msgs = $("#msgs");
  msgs.scrollTop = atBottom ? msgs.scrollHeight : keepScroll;
  focus();
  renderDetails();
}

// ---------------------------------------------------------------- WhatsApp orders: a person checks them and sends them to OMS
// The order router picks a sent order up within 5 minutes, checks Al Sharqi stock and weight, the Elite robot books the
// airway bill for courier orders and the order appears on the OMS board. Nothing is written to Shopify.
const WA_STATUS = { new: "To check", confirmed: "Sent to OMS", in_oms: "In OMS", done: "Created in the shop", cancelled: "Cancelled" };
const EMIRATES = ["Dubai", "Abu Dhabi", "Al Ain", "Sharjah", "Ajman", "Umm Al Quwain", "Ras Al Khaimah", "Fujairah"];
function omsStart(o, c) {
  const d = o.details || {}, onDelivery = !d.payment || /deliver|cash|cod/i.test(d.payment);
  const items = (d.items || []).map((i) => ({ title: [i.name, i.size].filter(Boolean).join(" "), sku: i.sku || "", qty: i.qty || 1 }));
  return { customer_name: d.customer_name || c.name || "", phone: d.phone || c.phone || "", city: EMIRATES.find((e) => new RegExp(e, "i").test(d.emirate || "")) || d.emirate || "",
    address: d.address || "", items: items.length ? items : [{ title: "", sku: "", qty: 1 }], paid: !onDelivery, total: d.total_aed || "",
    paid_by: /link/i.test(d.payment || "") ? "payment link" : /card/i.test(d.payment || "") ? "card" : "bank transfer", note: d.notes || "" };
}
function omsRead(form) {
  const g = (n) => form.querySelector(`[name="${n}"]`)?.value ?? "";
  return { customer_name: g("customer_name"), phone: g("phone"), city: g("city"), address: g("address"), note: g("note"), total: g("total"), paid_by: g("paid_by"),
    paid: form.querySelector('[name="pay"]:checked')?.value === "paid",
    items: [...form.querySelectorAll("[data-item]")].map((r) => ({ title: r.querySelector('[name="title"]').value, sku: r.querySelector('[name="sku"]').value, qty: r.querySelector('[name="qty"]').value })) };
}
function omsForm(id) {
  const f = state.oms[id];
  return `<form class="omsform" data-omsform="${id}" onsubmit="return false">
    <label>Name <input name="customer_name" value="${esc(f.customer_name)}" maxlength="120"></label>
    <label>Delivery phone <input name="phone" value="${esc(f.phone)}" maxlength="20" inputmode="tel"></label>
    <label>Emirate <input name="city" value="${esc(f.city)}" list="emirates" maxlength="40"></label>
    <datalist id="emirates">${EMIRATES.map((e) => `<option value="${e}">`).join("")}</datalist>
    <label>Full address <textarea name="address" rows="2" maxlength="400">${esc(f.address)}</textarea></label>
    <div class="small muted">Items: the website SKU of the exact size</div>
    ${f.items.map((i, n) => `<div class="itemrow" data-item="${n}"><input name="title" value="${esc(i.title)}" placeholder="Item and size" maxlength="200">
      <input name="sku" class="sku" value="${esc(i.sku)}" placeholder="SKU" maxlength="40"><input name="qty" class="qty" type="number" min="1" max="999" value="${esc(i.qty)}" aria-label="Quantity"></div>`).join("")}
    <button type="button" class="btn link small" data-additem="${id}">+ Add an item</button>
    <label>Order total, AED <input name="total" type="number" min="0" step="0.01" value="${esc(f.total)}"></label>
    <label class="check"><input type="radio" name="pay" value="cod"${f.paid ? "" : " checked"}> Collect the total on delivery (cash or card)</label>
    <label class="check"><input type="radio" name="pay" value="paid"${f.paid ? " checked" : ""}> Paid in full: I saw the money arrive</label>
    <label>Paid by <select name="paid_by">${["bank transfer", "payment link", "card"].map((p) => `<option${f.paid_by === p ? " selected" : ""}>${p}</option>`).join("")}</select></label>
    <label>Note for the warehouse <input name="note" value="${esc(f.note)}" maxlength="500"></label>
    <div class="row wrap"><button type="button" class="btn small primary" data-omssend="${id}">Send to OMS</button><button type="button" class="btn small" data-omsclose="${id}">Close</button></div>
    <div class="muted small">Within 5 minutes the order router checks Al Sharqi stock; a courier order gets its Elite airway bill and appears on the OMS board.</div>
  </form>`;
}
function waOrderItem(o, c) {
  const head = `<span class="tag${o.status === "new" ? " order" : ""}">${WA_STATUS[o.status] || esc(o.status)}</span>${o.order_name ? ` <b>${esc(o.order_name)}</b>` : ""}`;
  if (o.status === "confirmed" || o.status === "in_oms") {
    const x = o.oms || {}, reasons = Array.isArray(o.reasons) ? o.reasons.join("; ") : o.reasons || "";
    const where = o.router_status ? [o.route, o.router_status, o.oms_status].filter(Boolean).map((s) => String(s).replace(/_/g, " ")).join(" · ") : "Waiting for the order router (runs every 5 minutes)";
    return `<li>${head}
      <div class="small">${(x.items || []).map((i) => `${esc(i.qty)} × ${esc(i.title || i.sku)} <span class="muted">${esc(i.sku)}</span>`).join("<br>")}</div>
      <div class="small">${esc(where)}${o.awb_number ? " · AWB " + esc(o.awb_number) : ""}</div>
      ${reasons ? `<div class="note small">${esc(reasons)}</div>` : ""}
      <div class="muted small">${esc([x.payment, x.cod_amount > 0 ? `collect AED ${x.cod_amount}` : ""].filter(Boolean).join(" · "))}</div>
      <div class="muted small">Sent by ${esc(o.confirmed_by || "")}</div></li>`;
  }
  return `<li>${head}
      <div class="small">${esc(o.summary || "")}</div>
      <div class="muted small">${esc([o.details?.address, o.details?.phone, o.details?.notes].filter(Boolean).join(" · "))}</div>
      <div class="muted small">${esc(stamp(o.created_at))}${o.updated_by && o.status !== "new" ? " · " + esc(o.updated_by) : ""}</div>
      ${o.status !== "new" ? "" : state.oms[o.id] ? omsForm(o.id) : `<div class="row wrap"><button class="btn small primary" data-omsopen="${o.id}">Check and send to OMS</button>
        <button class="btn small" data-worder="${o.id}" data-status="done">Created in the shop</button><button class="btn small" data-worder="${o.id}" data-status="cancelled">Cancel</button></div>`}</li>`;
}

function renderDetails(force = false) {
  const t = state.thread, c = t.chat, box = $("#details");
  if (!force && box.contains(document.activeElement) && box.dataset.chat === c.chat_id) return; // do not redraw while typing a note
  box.dataset.chat = c.chat_id;
  const orders = t.orders.map((o) => `<li><b>${esc(o.order_name)}</b> <span class="tag">${esc(o.status || "received")}</span>
      <div class="small">${(o.items || []).map((i) => `${esc(i.item)} × ${esc(i.qty)}`).join("<br>")}</div>
      <div class="muted small">${o.total ? "AED " + esc(Math.round(o.total)) : ""}${o.awb_number ? " · AWB " + esc(o.awb_number) : ""}${o.courier_status ? " · " + esc(o.courier_status) : ""}</div></li>`).join("");
  const trials = t.home_trials.map((h) => `<li><b>${esc(h.trial_id)}</b> <span class="tag">${esc(h.status)}</span>
      <div class="small">${(h.items || []).map((i) => esc([i.title, i.size].filter(Boolean).join(", "))).join("<br>")}</div></li>`).join("");
  const taken = (t.chat_orders || []).map((o) => waOrderItem(o, c)).join("");
  const follow = c.opted_out ? "Wrote STOP: no follow-ups or marketing."
    : c.no_follow ? `No follow-ups.${c.recontact_at ? ` New-collection message around ${day(c.recontact_at)}.` : ""}`
    : c.follow_on ? `The customer asked to hear back on ${day(c.follow_on)}.`
    : ["None sent yet.", "1 of 3 sent.", "2 of 3 sent.", "All 3 sent."][Math.min(c.follow_step || 0, 3)];
  box.innerHTML = `
    <div class="section"><label>Stage <select id="stage">${Object.entries(STAGES).map(([k, l]) => `<option value="${k}"${c.stage === k ? " selected" : ""}>${l}</option>`).join("")}</select></label>
      <label class="check"><input type="checkbox" id="needs"${c.needs_human ? " checked" : ""}> Needs a person</label></div>
    <div class="section"><h4>Looking for</h4><div>${c.interest ? esc(c.interest) : '<span class="muted">Not known yet.</span>'}</div>
      ${c.offer_pct && (!c.offer_until || new Date(c.offer_until) > new Date()) ? `<div class="note">Offered ${esc(c.offer_pct)}% off${c.offer_until ? " until " + esc(stamp(c.offer_until)) : ""}</div>` : ""}</div>
    <div class="section"><h4>Automatic follow-ups</h4><div class="small">${esc(follow)}</div>
      <label class="check"><input type="checkbox" id="noFollow"${c.no_follow ? " checked" : ""}${c.opted_out ? " disabled" : ""}> No automatic follow-ups for this chat</label></div>
    <div class="section"><h4>Orders taken on WhatsApp</h4><ul class="records">${taken || '<li class="muted">None.</li>'}</ul></div>
    <div class="section"><h4>Note (only your team sees it)</h4><textarea id="note" rows="3" maxlength="1000">${esc(c.note || "")}</textarea><button class="btn small" data-note>Save note</button></div>
    <div class="section"><h4>Orders on this number</h4><ul class="records">${orders || '<li class="muted">None found.</li>'}</ul></div>
    <div class="section"><h4>Home trials</h4><ul class="records">${trials || '<li class="muted">None found.</li>'}</ul></div>`;
}

// ---------------------------------------------------------------- redraws keep the cursor where it was
function keepFocus(box) {
  const el = document.activeElement;
  if (!el?.id || !box.contains(el) || el.tagName !== "TEXTAREA") return () => {};
  const { id, selectionStart: a, selectionEnd: b } = el;
  return () => { const n = document.getElementById(id); if (n) { n.focus(); n.setSelectionRange(a, b); } };
}

// ---------------------------------------------------------------- feedback on one AI reply
function rating(key, saved) {
  const f = state.fb[key] || {}, value = f.rating ?? saved?.rating, comment = f.text ?? saved?.comment ?? "";
  return `<div class="rate" data-key="${key}">
    <div class="row"><button class="thumb${value === 1 ? " on" : ""}" data-rate="1" aria-label="Good reply" aria-pressed="${value === 1}">👍</button>
      <button class="thumb${value === -1 ? " on bad" : ""}" data-rate="-1" aria-label="Bad reply" aria-pressed="${value === -1}">👎</button>
      ${value && !f.open ? `<button class="btn link small" data-fbopen>${saved?.comment || f.saved ? "Edit comment" : "Add a comment"}</button>` : ""}
      ${f.open ? "" : saved?.comment ? `<span class="muted small">${esc(saved.comment)}</span>` : ""}</div>
    ${f.open ? `<textarea id="fb-${key}" data-fbtext rows="2" maxlength="1000" dir="auto" placeholder="What should it have said, or done?">${esc(comment)}</textarea>
      <div class="row"><button class="btn small primary" data-fbsave>Save comment</button><button class="btn small" data-fbclose>Close</button></div>` : ""}
  </div>`;
}

// what the rating is about: a sent message, the open draft, or a practice reply
function ratingTarget(key) {
  const id = Number(key.slice(1));
  if (key[0] === "p") {
    const m = state.practice[id];
    return { saved: m, payload: { practice: true, feedback_id: m.feedback_id, reply: m.text || "(no reply sent)",
      customer_text: state.practice.slice(0, id).filter((x) => x.from === "customer").slice(-3).map((x) => x.text).join("\n") } };
  }
  const field = key[0] === "m" ? "message_id" : "draft_id";
  return { saved: (state.thread.ratings || []).find((r) => r[field] === id), payload: { chat_id: state.thread.chat.chat_id, [field]: id } };
}

async function rateClick(e, redraw) {
  const box = e.target.closest(".rate"), b = e.target.closest("button");
  if (!box || !b) return false;
  const key = box.dataset.key, { saved, payload } = ratingTarget(key);
  const f = (state.fb[key] ||= {});
  if (b.hasAttribute("data-fbopen")) { f.open = true; redraw(); $("#fb-" + key)?.focus(); return true; }
  if (b.hasAttribute("data-fbclose")) { f.open = false; delete f.text; redraw(); return true; }
  const value = b.dataset.rate ? Number(b.dataset.rate) : f.rating ?? saved?.rating;
  const comment = f.text ?? saved?.comment ?? "";
  try {
    const r = await api.feedback({ ...payload, rating: value, comment });
    f.rating = value;
    f.saved = !!comment.trim();
    if (b.dataset.rate) f.open = value === -1 || f.open; else f.open = false;
    if (saved) Object.assign(saved, key[0] === "p" ? { rating: value, comment, feedback_id: r.id } : { rating: value, comment });
    else state.thread.ratings = [...(state.thread.ratings || []), { id: r.id, [key[0] === "m" ? "message_id" : "draft_id"]: Number(key.slice(1)), rating: value, comment }];
    if (key[0] === "p") saved.feedback_id = r.id;
    toast("Feedback saved");
  } catch (x) { toast(errMsg(x), 5000); }
  redraw();
  if (b.dataset.rate && value === -1) $("#fb-" + key)?.focus();
  return true;
}
const rateInput = (e) => {
  if (!e.target.matches("[data-fbtext]")) return false;
  (state.fb[e.target.closest(".rate").dataset.key] ||= {}).text = e.target.value;
  return true;
};

// ---------------------------------------------------------------- practice chat (nothing is sent on WhatsApp)
function renderPractice() {
  const box = $("#practice"), focus = keepFocus(box);
  box.innerHTML = `<div class="page-inner practice">
    <div class="row between wrap"><p class="muted">Write as a customer would. Nothing is sent on WhatsApp and no customer records are used.</p>
      <button class="btn small" data-reset${state.practice.length && !state.thinking ? "" : " disabled"}>Start again</button></div>
    <div id="pmsgs" class="msgs">${state.practice.map((m, i) => m.from === "customer"
      ? `<div class="bubble in"><span dir="auto">${esc(m.text)}</span></div>`
      : `<div class="bubble out src-ai"><span dir="auto">${esc(m.gets || "No reply would be sent.")}</span></div>
         ${photos(m.photos)}
         ${m.notes?.length ? `<p class="muted small why">${esc(m.notes.join(" · "))}</p>` : ""}
         ${m.held ? `<p class="note">The safety check held the AI's reply. The AI had written: ${esc(m.text)}</p>` : ""}
         ${m.needs_human ? `<p class="muted small why">Would be passed to your team${m.reason ? ": " + esc(m.reason) : ""}</p>` : ""}
         ${rating("p" + i, m)}`).join("")}${state.thinking ? '<p class="muted">Writing a reply…</p>' : ""}</div>
    <div class="composer"><textarea id="ptext" rows="2" dir="auto" maxlength="1000" placeholder="Write as the customer">${esc(state.practiceText)}</textarea>
      <div class="row"><button class="btn primary" data-ask${state.thinking ? " disabled" : ""}>Send to the AI</button></div></div>
  </div>`;
  focus();
  const list = $("#pmsgs"); list.scrollTop = list.scrollHeight;
}
async function askAI() {
  const text = state.practiceText.trim();
  if (!text || state.thinking) return;
  state.practice.push({ from: "customer", text });
  state.practiceText = ""; state.thinking = true; renderPractice();
  try {
    const r = await api.practice(state.practice.map((m) => ({ from: m.from, text: m.from === "ai" ? m.gets : m.text })));
    state.practice.push({ from: "ai", text: r.message, gets: r.customer_gets && r.message ? r.customer_gets : "", held: r.held, needs_human: r.needs_human, reason: r.reason, photos: r.photos || [], notes: r.notes || [] });
  } catch (x) {
    state.practice.pop(); state.practiceText = text;
    toast("No reply: " + errMsg(x), 6000);
  }
  state.thinking = false; renderPractice(); $("#ptext")?.focus();
}

// ---------------------------------------------------------------- AI rules: feedback to act on, and what the AI follows
const RULE_GROUPS = [["proposed", "Waiting for approval"], ["active", "In use"], ["off", "Switched off"]];
function renderRules() {
  const box = $("#rules"), t = state.training, focus = keepFocus(box);
  if (!t) { box.innerHTML = '<p class="muted pad">Loading…</p>'; return; }
  const save = (admin) => `${admin ? '<button class="btn small primary" data-save="active">Use this rule</button>' : ""}<button class="btn small" data-save="proposed">Save for approval</button>`;
  const editor = (key, label) => `<textarea id="rule-${key}" data-ruletext rows="2" maxlength="400" aria-label="${label}" placeholder="${label}">${esc(state.ruleText[key] ?? "")}</textarea>`;
  const feedback = t.feedback.map((f) => `<li class="card" data-key="f${f.id}">
      <div class="muted small">${esc(f.by_name)} · ${f.source === "practice" ? "Practice" : "Customer chat"} · ${esc(stamp(f.updated_at))} ${f.rating === 1 ? "👍" : "👎"}</div>
      ${f.customer_text ? `<div class="quote"><b>Customer</b> <span dir="auto">${esc(f.customer_text)}</span></div>` : ""}
      <div class="quote"><b>AI</b> <span dir="auto">${esc(f.reply)}</span></div>
      <div><b>Comment:</b> ${f.comment ? esc(f.comment) : '<span class="muted">none</span>'}</div>
      ${state.ruleText["f" + f.id] !== undefined ? `${editor("f" + f.id, "The rule the AI should follow")}<div class="row wrap">${save(t.admin)}<button class="btn small" data-cancel>Cancel</button></div>`
        : `<div class="row wrap"><button class="btn small" data-make>Turn into a rule</button><button class="btn small" data-dismiss>Dismiss</button></div>`}
    </li>`).join("");
  const rules = RULE_GROUPS.map(([status, title]) => {
    const list = t.rules.filter((r) => r.status === status);
    if (!list.length && status !== "active") return "";
    return `<h3>${title} <span class="muted">${list.length}</span></h3><ul class="cards">${list.map((r) => {
      const key = "r" + r.id, editing = state.ruleText[key] !== undefined, may = t.admin || status === "proposed";
      return `<li class="card" data-key="${key}" data-status="${status}">
        ${editing ? editor(key, "Rule") : `<div>${esc(r.rule)}</div><div class="muted small">${esc(r.created_by)}</div>`}
        ${may ? `<div class="row wrap">${editing ? '<button class="btn small primary" data-save="keep">Save</button><button class="btn small" data-cancel>Cancel</button>'
          : `${t.admin && status !== "active" ? '<button class="btn small primary" data-set="active">Use</button>' : ""}
             ${t.admin && status !== "off" ? `<button class="btn small" data-set="off">${status === "active" ? "Stop using" : "Reject"}</button>` : ""}
             <button class="btn small" data-edit>Edit</button>`}</div>` : ""}
      </li>`; }).join("") || '<li class="muted">No rules yet. The AI follows only its built-in instructions.</li>'}</ul>`;
  }).join("");
  box.innerHTML = `<div class="page-inner">
    <p class="muted">Last 30 days: ${t.counts.up} 👍 and ${t.counts.down} 👎. The AI follows only the rules in use. Rules cannot unlock discounts or other prices: the safety check still applies.</p>
    <h3>Feedback to act on <span class="muted">${t.feedback.length}</span></h3>
    <ul class="cards">${feedback || '<li class="muted">Nothing waiting.</li>'}</ul>
    <h3>Add a rule</h3>
    <div class="card" data-key="new">${editor("new", "Write a rule in plain words")}<div class="row wrap">${save(t.admin)}</div></div>
    ${rules}
  </div>`;
  focus();
}
async function loadRules() {
  try { state.training = await api.training(); renderRules(); }
  catch (e) { toast("Could not load the rules: " + errMsg(e), 5000); }
}
async function rulesClick(e) {
  const b = e.target.closest("button"), card = e.target.closest("[data-key]");
  if (!b || !card || b.disabled) return;
  const key = card.dataset.key, id = Number(key.slice(1)), t = state.training;
  const rule = t.rules.find((r) => r.id === id), item = t.feedback.find((f) => f.id === id);
  const run = async (fn, ok) => {
    b.disabled = true;
    try { await fn(); delete state.ruleText[key]; toast(ok); await loadRules(); }
    catch (x) { b.disabled = false; toast(errMsg(x), 5000); }
  };
  if (b.hasAttribute("data-make")) {
    b.disabled = true; b.textContent = "Wording it…";
    let text = item.comment || "";
    if (item.comment) { try { text = (await api.suggestRule(item)).rule; } catch (x) { toast("Write it yourself: " + errMsg(x), 5000); } }
    state.ruleText[key] = text; renderRules();
  } else if (b.hasAttribute("data-edit")) { state.ruleText[key] = rule.rule; renderRules(); }
  else if (b.hasAttribute("data-cancel")) { delete state.ruleText[key]; renderRules(); }
  else if (b.hasAttribute("data-dismiss")) await run(() => api.feedbackDone(id), "Dismissed");
  else if (b.dataset.set) await run(() => api.rule({ id, rule: rule.rule, status: b.dataset.set }), b.dataset.set === "active" ? "The AI now follows this rule" : "Rule switched off");
  else if (b.dataset.save) {
    const text = (state.ruleText[key] || "").trim();
    if (text.length < 5) return toast("Write the rule first.");
    const status = b.dataset.save === "keep" ? card.dataset.status : b.dataset.save;
    await run(() => api.rule({ rule: text, status, id: key[0] === "r" ? id : undefined, feedback_id: key[0] === "f" ? id : undefined }),
      status === "active" ? "The AI now follows this rule" : "Saved");
  }
}

// ---------------------------------------------------------------- pipeline board
const board = createBoard({ api, esc, errMsg, toast, root: $("#board"),
  openChat: (id) => { showView("chats"); state.showDetails = false; $("#panes").classList.remove("details"); openChat(id).catch((x) => toast(errMsg(x))); } });
const calendar = createCalendar({ api, esc, errMsg, toast, root: $("#calendar"),
  openChat: (id) => { showView("chats"); state.showDetails = false; $("#panes").classList.remove("details"); openChat(id).catch((x) => toast(errMsg(x))); } });

const plan = createPlan({ api, esc, errMsg, toast, root: $("#plan"),
  openChat: (id) => { showView("chats"); state.showDetails = false; $("#panes").classList.remove("details"); openChat(id).catch((x) => toast(errMsg(x))); } });

function showView(view) {
  state.view = view;
  $("#plan").hidden = view !== "plan";
  $("#panes").hidden = view !== "chats"; $("#practice").hidden = view !== "practice"; $("#rules").hidden = view !== "rules"; $("#board").hidden = view !== "board"; $("#calendar").hidden = view !== "calendar";
  $("#views").querySelectorAll("button").forEach((b) => b.classList.toggle("on", b.dataset.view === view));
  if (view === "practice") { renderPractice(); $("#ptext").focus(); }
  else if (view === "rules") { renderRules(); loadRules(); }
  else if (view === "board") board.load();
  else if (view === "calendar") calendar.load();
  else if (view === "plan") plan.load();
  else load(true);
}

// ---------------------------------------------------------------- loading and actions
async function load(quiet) {
  try {
    const d = await api.inbox();
    state.chats = d.chats; state.ai = d.ai || {};
    renderList();
    if (state.open && state.view === "chats") await openChat(state.open);
    if (state.view === "board" && board.stale()) await board.load(true);
    if (state.view === "calendar" && calendar.stale()) await calendar.load(true);
    if (state.view === "plan" && plan.stale()) await plan.load(true);
    return true;
  } catch (e) { if (!quiet) toast("Could not load chats: " + errMsg(e), 4500); return false; }
}
async function openChat(id) {
  state.open = id;
  const t = await api.chat(id);
  if (state.open !== id) return;
  state.thread = t;
  const row = state.chats.find((c) => c.chat_id === id);
  if (row) row.unread = 0;
  $("#panes").classList.add("opened");
  renderList(); renderThread();
}
async function act(fn, ok) {
  try { await fn(); if (ok) toast(ok); await load(true); return true; }
  catch (e) { toast(errMsg(e), 5000); await load(true); return false; }
}

$("#filters").onclick = (e) => { const b = e.target.closest("[data-filter]"); if (b) { state.filter = b.dataset.filter; renderList(); } };
$("#search").oninput = (e) => { state.q = e.target.value; renderList(); };
$("#chatList").onclick = (e) => { const b = e.target.closest("[data-chat]"); if (b) { state.showDetails = false; $("#panes").classList.remove("details"); openChat(b.dataset.chat).catch((x) => toast(errMsg(x))); } };
$("#views").onclick = (e) => { const b = e.target.closest("[data-view]"); if (b) showView(b.dataset.view); };
$("#practice").addEventListener("input", (e) => { if (!rateInput(e) && e.target.id === "ptext") state.practiceText = e.target.value; });
$("#practice").addEventListener("keydown", (e) => { if (e.target.id === "ptext" && e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); askAI(); } });
$("#practice").onclick = async (e) => {
  if (await rateClick(e, renderPractice)) return;
  if (e.target.closest("[data-ask]")) askAI();
  else if (e.target.closest("[data-reset]")) { state.practice = []; Object.keys(state.fb).forEach((k) => k[0] === "p" && delete state.fb[k]); renderPractice(); }
};
$("#rules").addEventListener("input", (e) => { if (e.target.matches("[data-ruletext]")) state.ruleText[e.target.closest("[data-key]").dataset.key] = e.target.value; });
$("#rules").onclick = rulesClick;
$("#thread").addEventListener("input", (e) => {
  if (rateInput(e) || e.target.id !== "reply") return;
  const id = state.open;
  state.typed[id] = { text: e.target.value, draft: state.typed[id]?.draft ?? state.thread.draft?.id ?? null };
});
$("#thread").onclick = async (e) => {
  if (await rateClick(e, renderThread)) return;
  const b = e.target.closest("button");
  if (!b || b.disabled) return;
  const id = state.open, d = state.thread?.draft;
  if (b.hasAttribute("data-back")) { state.open = null; state.thread = null; $("#panes").classList.remove("opened", "details"); renderList(); renderThread(); }
  else if (b.hasAttribute("data-details")) { state.showDetails = !state.showDetails; $("#panes").classList.toggle("details", state.showDetails); renderThread(); }
  else if (b.hasAttribute("data-done")) await act(() => api.update(id, { needs_human: false }), "Marked as handled");
  else if (b.hasAttribute("data-takeover")) { b.disabled = true; await act(() => api.takeover(id, true), "You are handling this chat. The AI stays quiet here."); }
  else if (b.hasAttribute("data-handback")) { b.disabled = true; await act(() => api.takeover(id, false), "Handed back to the AI"); }
  else if (b.hasAttribute("data-send")) {
    const text = $("#reply").value.trim();
    if (!text) return toast("Write a message first.");
    b.disabled = true;
    const use = d && ["draft", "failed"].includes(d.status) ? d.id : null;
    // keep the words until the send is accepted
    state.typed[id] = { text, draft: d?.id ?? null };
    if (await act(async () => { await api.send(id, text, use); delete state.typed[id]; }, "Sending")) setTimeout(() => load(true), 4000);
  } else if (b.hasAttribute("data-discard")) await act(async () => { await api.discard(d.id); delete state.typed[id]; }, "Draft discarded");
  else if (b.hasAttribute("data-redraft")) {
    b.disabled = true;
    if (await act(async () => { await api.redraft(id); delete state.typed[id]; }, "Writing a draft. This takes a few seconds.")) setTimeout(() => load(true), 8000);
  }
};
$("#details").addEventListener("change", async (e) => {
  const id = state.open;
  if (e.target.id === "stage") await act(() => api.update(id, { stage: e.target.value }), "Stage saved");
  if (e.target.id === "noFollow") await act(() => api.update(id, { no_follow: e.target.checked }), e.target.checked ? "No automatic follow-ups for this chat" : "Automatic follow-ups on");
  if (e.target.id === "needs") await act(() => api.update(id, { needs_human: e.target.checked }), "Saved");
});
// typed order details survive the live refresh
$("#details").addEventListener("input", (e) => { const f = e.target.closest("[data-omsform]"); if (f) state.oms[f.dataset.omsform] = omsRead(f); });
$("#details").addEventListener("change", (e) => { const f = e.target.closest("[data-omsform]"); if (f) state.oms[f.dataset.omsform] = omsRead(f); });
$("#details").addEventListener("click", async (e) => {
  const b = e.target.closest("[data-omsopen],[data-omsclose],[data-additem],[data-omssend]");
  if (!b || b.disabled) return;
  e.stopImmediatePropagation();
  const id = Number(b.dataset.omsopen || b.dataset.omsclose || b.dataset.additem || b.dataset.omssend);
  const form = b.closest("[data-omsform]");
  if (form) state.oms[id] = omsRead(form);
  if (b.hasAttribute("data-omsopen")) state.oms[id] = omsStart(state.thread.chat_orders.find((o) => o.id === id), state.thread.chat);
  else if (b.hasAttribute("data-omsclose")) delete state.oms[id];
  else if (b.hasAttribute("data-additem")) state.oms[id].items.push({ title: "", sku: "", qty: 1 });
  else {
    const f = state.oms[id], total = Number(f.total), rows = f.items.filter((i) => i.sku.trim() || i.title.trim());   // blank rows are ignored
    if (!f.customer_name.trim() || !f.address.trim() || !f.city.trim()) return toast("Fill in the name, emirate and address.");
    if (!rows.length || rows.some((i) => !i.sku.trim() || !(Number(i.qty) >= 1))) return toast("Every item needs a SKU and a quantity.");
    if (!f.paid && !(total > 0)) return toast("Enter the total to collect on delivery, or tick that it is paid in full.");
    if (!confirm(`Send this order to OMS?\n\n${rows.map((i) => `${i.qty} × ${i.sku}`).join("\n")}\n${f.paid ? "Paid in full (" + f.paid_by + ")" : "Collect AED " + total + " on delivery"}\n\nFor a courier order the Elite airway bill is booked automatically.`)) return;
    b.disabled = true;
    const p = { ...f, items: rows.map((i) => ({ ...i, qty: Number(i.qty) })), cod_amount: f.paid ? 0 : total, total: f.total };
    const done = await act(async () => { const r = await api.omsConfirm(id, p); toast(`Sent to OMS as ${r.order_name}`, 4000); }, "");
    if (done) delete state.oms[id];
  }
  b.blur();
  renderDetails(true);
});
$("#details").onclick = async (e) => {
  const w = e.target.closest("[data-worder]");
  if (w) { w.disabled = true; return act(() => api.waOrder(Number(w.dataset.worder), w.dataset.status), w.dataset.status === "done" ? "Order marked as created" : "Order cancelled"); }
  if (!e.target.closest("[data-note]")) return;
  const text = $("#note").value;
  e.target.blur();
  await act(() => api.update(state.open, { note: text }), "Note saved");
};

// ---------------------------------------------------------------- sign in and start
function showLogin(msg = "") { $("#app").hidden = true; $("#setpw").hidden = true; $("#login").hidden = false; $("#loginMsg").textContent = msg; }
async function enter() {
  let first;
  try { first = await api.inbox(); }
  catch (e) { if (!DEMO) await sb.auth.signOut(); return showLogin(errMsg(e)); }
  state.me = first.me; state.chats = first.chats; state.ai = first.ai || {};
  $("#login").hidden = true; $("#setpw").hidden = true; $("#app").hidden = false;
  $("#demoTag").hidden = !DEMO;
  $("#userBtn").textContent = `${state.me.name} · Sign out`;
  renderList(); renderThread();
  clearInterval(state.timer);
  state.timer = setInterval(() => !document.hidden && load(true), 15000);
  // the open conversation refreshes every 5 seconds, so you can watch the AI live
  clearInterval(state.liveTimer);
  state.liveTimer = setInterval(() => { if (!document.hidden && state.open && state.view === "chats") openChat(state.open).catch(() => {}); }, 5000);
}
async function start() {
  if (DEMO) return enter();
  const { data } = await sb.auth.getSession();
  if (!data.session) return showLogin(LINK_TYPE ? "This link has expired. Use 'Forgot password?' to get a new one." : "");
  if (LINK_TYPE === "invite" || LINK_TYPE === "recovery") {
    $("#setpw").hidden = false; $("#setpwWho").textContent = `Signed in as ${data.session.user.email}`; return;
  }
  enter();
}
$("#loginForm").onsubmit = async (ev) => {
  ev.preventDefault(); $("#loginMsg").textContent = "";
  const { error } = await sb.auth.signInWithPassword({ email: $("#loginEmail").value.trim(), password: $("#loginPassword").value });
  if (error) { $("#loginMsg").textContent = error.message; return; }
  start();
};
$("#forgotBtn").onclick = async () => {
  const email = $("#loginEmail").value.trim();
  if (!email) { $("#loginMsg").textContent = "Type your email first."; return; }
  const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo: location.origin + location.pathname });
  $("#loginMsg").textContent = error ? error.message : "If the email has an account, a reset link is on its way.";
};
$("#setpwForm").onsubmit = async (ev) => {
  ev.preventDefault();
  const a = $("#pw1").value, b = $("#pw2").value;
  if (a.length < 8) { $("#setpwMsg").textContent = "Use at least 8 characters."; return; }
  if (a !== b) { $("#setpwMsg").textContent = "The two passwords are different."; return; }
  const { error } = await sb.auth.updateUser({ password: a });
  if (error) { $("#setpwMsg").textContent = error.message; return; }
  history.replaceState(null, "", location.pathname);
  enter();
};
$("#banner").onclick = async (e) => {
  const b = e.target.closest("[data-aimode]");
  if (!b) return;
  if (b.dataset.aimode === "draft" && !confirm("Switch the AI back on? It writes drafts, and replies and follow-ups go out by themselves to the test numbers only.")) return;
  b.disabled = true;
  await act(() => api.aiMode(b.dataset.aimode), b.dataset.aimode === "off" ? "The AI is stopped everywhere" : "The AI is on (drafts)");
};
$("#userBtn").onclick = async () => { if (DEMO) return toast("Demo mode"); await sb.auth.signOut(); location.reload(); };
$("#refreshBtn").onclick = async () => {
  const b = $("#refreshBtn"); b.disabled = true; b.textContent = "Refreshing…";
  if (state.view === "rules") await loadRules();
  if (state.view === "board") await board.load();
  if (state.view === "calendar") await calendar.load();
  if (state.view === "plan") await plan.load();
  if (await load()) toast("Updated " + new Date().toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" }));
  b.disabled = false; b.textContent = "Refresh";
};
document.addEventListener("visibilitychange", () => { if (!document.hidden && state.me) load(true); });

start();

// ---------------------------------------------------------------- demo data (no network)
function demoApi() {
  const ago = (min) => new Date(Date.now() - min * 60000).toISOString();
  let n = 0;
  const msg = (direction, body, min, extra = {}) => ({ id: ++n, direction, source: direction === "in" ? "customer" : "phone", kind: "text", body, at: ago(min), ...extra });
  const mk = (phone, name, stage, messages, extra = {}) => ({
    chat: { chat_id: phone + "@s.whatsapp.net", phone, name, stage, needs_human: false, human_reason: null, ai_paused: false, note: null, ...extra.chat },
    messages, draft: extra.draft || null, orders: extra.orders || [], home_trials: extra.trials || [], chat_orders: extra.chat_orders || [], unread: extra.unread || 0,
  });
  const data = [
    mk("971501110001", "Sara K.", "qualified", [msg("in", "Hi, do you have a grey rug around 200x300?", 6)], { unread: 1,
      draft: { id: 1, status: "draft", body: "Hi Sara! Yes, we have Simplicity Grey in 200 x 300 cm. Would you like the link, or a free home trial to see up to 4 rugs at home?" } }),
    mk("971501110002", "Omar A.", "needs_human", [msg("in", "Can you make this rug in 3.5 x 5 m?", 42), msg("in", "Need it for a villa in Abu Dhabi", 41)], { unread: 2,
      chat: { needs_human: true, human_reason: "Custom size 350 x 500 cm for Abu Dhabi: price and timing needed." },
      draft: { id: 2, status: "draft", needs_human: true, reason: "Custom size", body: "Thanks Omar! We can look at a custom size. Our team will confirm price and timing shortly. Which colour do you have in mind?" } }),
    mk("971501110003", "Priya M.", "delivered", [msg("in", "Where is my order?", 190),
      msg("out", "Hi Priya, order #1031 left our warehouse today and should reach you tomorrow.", 185, { source: "crm", sent_by: "Talal" })], {
      orders: [{ order_name: "#1031", status: "dispatched", total: 640, awb_number: "1190000111", courier_status: "Arrived Facility", items: [{ item: "Jute Flat Black 200x300", qty: 1 }] }] }),
    mk("971501110004", "فاطمة", "scheduled", [msg("in", "ممكن تجربة منزلية يوم السبت؟", 300)], { unread: 1,
      draft: { id: 3, status: "draft", body: "أكيد! التجربة المنزلية مجانية لغاية ٤ سجاجيد. ممكن العنوان والوقت المناسب؟" },
      trials: [{ trial_id: "HT-261201-02", status: "new", items: [{ title: "Alisa Brown", size: "300 x 400 cm" }] }] }),
    mk("971501110005", "Textile supplier", "seller", [msg("in", "Dear sir, we supply yarn at factory price.", 600)], {
      draft: { id: 4, status: "error", error: "No reply suggested: a supplier offering yarn" } }),
    mk("971501110006", "John D.", "new", [msg("in", "", 900, { kind: "voice" })], {
      draft: { id: 5, status: "failed", body: "Hi John, happy to help. Which room is the rug for?", error: "WhatsApp answered 500" } }),
  ];
  data[2].messages.push(msg("out", "(Demo AI reply) You are welcome. Anything else I can help with?", 184, { source: "ai" }));
  const training = { admin: true, counts: { up: 0, down: 0 }, feedback: [],
    rules: [{ id: 1, rule: "For a rug enquiry, find out the size first.", status: "proposed", created_by: "Guide (demo)" }] };
  const find = (id) => data.find((x) => x.chat.chat_id === id);
  let demoMode = "draft";
  data[0].draft.media = [{ url: "icon.svg", caption: "Simplicity Grey\nhttps://www.handpickedfurniture.com" }];
  data[0].chat.interest = "grey rug 200x300";
  data[3].chat_orders = [{ id: 1, status: "new", summary: "1 x Alisa Brown 300 x 400 cm @ AED 1450 [HFAL01BR3040R] · Fatima · Dubai · cash on delivery · total AED 1450",
    details: { address: "Villa 12, Al Barsha", phone: "971501110004", customer_name: "Fatima", emirate: "Dubai", payment: "cash on delivery", total_aed: 1450,
      items: [{ name: "Alisa Brown", size: "300 x 400 cm", qty: 1, unit_price_aed: 1450, sku: "HFAL01BR3040R" }] }, created_at: ago(280) },
    { id: 2, status: "in_oms", order_name: "WA-1001", confirmed_by: "Talal", route: "courier", router_status: "sent_to_warehouse", oms_status: "new", awb_number: "1190000222",
      oms: { items: [{ sku: "HFJT11BGWT2030", qty: 1, title: "Lavrio 200 x 300 cm" }], payment: "Cash or card on delivery", cod_amount: 800 }, created_at: ago(2000) }];
  data.push(mk("971501110007", "Leila R.", "qualified", [msg("in", "Thanks, I will think about it", 1600), msg("out", "Of course! Let us know anytime.", 1590, { source: "ai" })], {
    chat: { follow_step: 1, interest: "beige jute runner" }, draft: { id: 7, status: "draft", kind: "follow2", body: "Take a moment to explore our recent work and see why our customers love us! ⭐ Enjoy the confidence of a 5-star experience.",
      media: [{ url: "icon.svg", caption: "Jute runner\nhttps://www.handpickedfurniture.com" }] } }));
  const moved = {};
  const day = (n) => new Date(Date.now() + n * 864e5).toLocaleDateString("en-CA", { timeZone: "Asia/Dubai" });
  const acts = [
    { id: 1, kind: "carpet_trial", status: "confirmed", date: day(1), time: "17:00", duration: 60, blocks: true, name: "Demo Lina", phone: "971501110101", address: "Marina Gate 1", emirate: "Dubai", zone: "Dubai West", items: "2 wool rugs 200x300", by: "Carol" },
    { id: 2, kind: "wrapping", status: "held", date: day(2), time: "14:00", duration: 120, blocks: true, name: "Demo Khalid", phone: "971501110104", zone: "Dubai South", by: "Carol" },
    { id: 3, kind: "call", status: "confirmed", date: day(0), time: "12:00", duration: 30, blocks: false, title: "Call the supplier", by: "Demo" },
    { id: 4, kind: "carpet_trial", status: "to_schedule", duration: 60, blocks: true, name: "Demo Mona", phone: "971501110103", items: "Runner" },
  ];
  let rules = { hours: "12-20", days: "2,4,6" }, nextId = 5;
  const extra = (phone, name, stage, category, score, days, more = {}) => ({ chat_id: phone + "@s.whatsapp.net", has_chat: false, phone, name, stage, category,
    score, level: score >= 70 ? "high" : score >= 45 ? "medium" : "low", last_at: ago(days * 1440), last_direction: "in", last_text: "Demo message", ...more });
  const others = [
    extra("971501110101", "Demo Lina", "delivered_unpaid", "carpets", 30, 2, { order: { name: "WA-0901", status: "delivered_unpaid", cod: 640 } }),
    extra("971501110102", "Demo Hassan", "delivered_paid", "carpets", 45, 5, { order: { name: "WA-0902", status: "delivered_paid", cod: 0 } }),
    extra("971501110103", "Demo Mona", "delayed", "carpets", 55, 1, { order: { name: "WA-0903", status: "delayed", cod: 0 } }),
    extra("971501110104", "Demo Khalid", "qualified", "wrapping", 75, 1, { note: "Kitchen wrap price asked" }),
    extra("971501110105", "Demo Joy", "no_reply", "general", 0, 200, { segment: "S", last_direction: "out" }),
  ];
  return {
    async calendar(from, to) {
      return structuredClone({ rules, events: acts.filter((a) => a.date >= from && a.date <= to && a.status !== "cancelled"),
        unscheduled: acts.filter((a) => a.status === "to_schedule"),
        deliveries: [{ date: day(0), order: "WA-0903", name: "Demo Mona", city: "Dubai", from: "10:00", stage: "out" }],
        followups: [{ chat_id: data[0].chat.chat_id, name: data[0].chat.name, date: day(3), interest: "jute rug" }].map((f) => ({ ...f, date: moved.follow || f.date })) });
    },
    async activity(action, p) {
      if (action === "rules") rules = { ...p };
      else if (action === "followup") moved.follow = p.date;
      else {
        let a = acts.find((x) => x.id === p.id);
        if (!a) { a = { id: nextId++, status: "confirmed", duration: 60, by: "Demo" }; acts.push(a); }
        const { tell, ...rest } = p;
        Object.assign(a, rest);
        if (!rest.status && a.status === "to_schedule" && a.date) a.status = "confirmed";
        if (!a.date) a.status = a.status === "cancelled" ? "cancelled" : "to_schedule";
        const clash = acts.find((x) => x !== a && x.blocks && a.blocks && x.date && x.date === a.date && x.time === a.time && x.status !== "cancelled");
        return { ok: true, clash: clash ? (clash.title || clash.name) : undefined, told: !!tell };
      }
      return { ok: true };
    },
    async plan() {
      const R = (chat_id, name, scenario, why, next_action, held_by) => ({ chat_id, name, scenario, why, next_action, held_by: held_by || null });
      return [R("971501110010@s.whatsapp.net", "Demo Natalia", "team_has_chat", "your team has this chat", "Nothing automatic until the chat is handed back"),
        R("971501110011@s.whatsapp.net", "Demo Marwa", "customer_wrote", "the customer is waiting for a reply", "Carol replies"),
        R("971501110012@s.whatsapp.net", "Demo Olya", "delivered", "delivered, review request not sent yet", "One review request"),
        R("971501110013@s.whatsapp.net", "Demo Dina", "outreach", "outreach greeting due tomorrow", "Outreach greeting, then the second message", "wait:outside sending hours"),
        R("971501110014@s.whatsapp.net", "Demo Sam", "outreach", "outreach greeting due today", "Outreach greeting, then the second message"),
        R("971501110015@s.whatsapp.net", "Demo Leila", "went_quiet", "follow-up 2", "Follow-up after 1 day, then 3, then 3", "wait:daily limit of new conversations reached"),
        R("971501110016@s.whatsapp.net", "Demo Joy", "none", "nothing planned", "Nothing planned")];
    },
    async board() {
      return data.map((x) => { const m = x.messages.at(-1), c = x.chat, o = x.orders[0];
        const score = c.stage === "seller" ? 0 : c.stage === "needs_human" ? 80 : c.stage === "scheduled" ? 75 : 50;
        return { chat_id: c.chat_id, has_chat: true, phone: c.phone, name: c.name, stage: moved[c.chat_id] || c.stage, category: "carpets", score,
          level: score >= 70 ? "high" : score >= 45 ? "medium" : "low", last_at: m.at, last_direction: m.direction, last_text: m.body, last_kind: m.kind,
          needs_human: c.needs_human, order: o ? { name: o.order_name, status: o.status, cod: 0 } : undefined }; })
        .concat(others.map((c) => ({ ...c, stage: moved[c.chat_id] || c.stage })));
    },
    async move(id, stage, order) {
      moved[id] = stage;
      const x = find(id), c = others.find((o) => o.chat_id === id);
      if (x) x.chat.stage = stage;
      if (order && x?.orders[0]) x.orders[0].status = stage;
      if (order && c?.order) c.order.status = stage;
    },
    async inbox() {
      return { me: { name: "Demo Handpicked", role: "hf_admin" }, ai: { mode: demoMode, key_saved: true, test_numbers: "971500000001,971500000002" },
        chats: data.map((x) => { const m = x.messages.at(-1); return { ...x.chat, unread: x.unread, last_at: m.at, last_text: m.body, last_kind: m.kind, last_direction: m.direction,
          draft_status: x.draft && !["sent", "discarded"].includes(x.draft.status) ? x.draft.status : null, draft_kind: x.draft?.kind || "reply",
          new_orders: (x.chat_orders || []).filter((o) => o.status === "new").length }; }).sort((a, b) => b.last_at.localeCompare(a.last_at)) };
    },
    async chat(id) { const x = find(id); x.unread = 0; return structuredClone(x); },
    async send(id, text) {
      const x = find(id);
      if (["queued", "sending"].includes(x.draft?.status)) throw new Error("a reply is already being sent to this chat");
      x.draft = { id: 99, status: "sending", body: text };
      setTimeout(() => { x.draft = null; x.messages.push(msg("out", text, 0, { source: "crm", sent_by: "Demo Handpicked" })); x.chat.needs_human = false; }, 1500);
    },
    async discard() { data.forEach((x) => { if (x.chat.chat_id === state.open) x.draft = null; }); },
    async redraft(id) { setTimeout(() => (find(id).draft = { id: ++n + 100, status: "draft", body: "Another suggested reply (demo)." }), 1500); },
    async update(id, p) { Object.assign(find(id).chat, p); },
    async takeover(id, take) { const x = find(id); Object.assign(x.chat, { ai_paused: take, taken_by: take ? "Demo Handpicked" : null }); if (take) x.draft = null; },
    async waOrder(oid, status) { data.forEach((x) => (x.chat_orders || []).forEach((o) => { if (o.id === oid) Object.assign(o, { status, updated_by: "Demo Handpicked" }); })); },
    async omsConfirm(oid, p) {
      const order_name = "WA-" + (1001 + ++n);
      data.forEach((x) => (x.chat_orders || []).forEach((o) => { if (o.id === oid) Object.assign(o, { status: "confirmed", order_name, confirmed_by: "Demo Handpicked",
        oms: { items: p.items, cod_amount: p.cod_amount, payment: p.paid ? `Paid in full (${p.paid_by})` : "Cash or card on delivery" } }); }));
      return { order_name };
    },
    async aiMode(mode) { demoMode = mode; },
    async feedback(p) {
      const id = p.feedback_id || p.message_id + 5000 || p.draft_id + 6000 || ++n + 500;
      training.counts[p.rating === 1 ? "up" : "down"]++;
      training.feedback = training.feedback.filter((f) => f.id !== id);
      if (p.rating === -1 || p.comment) training.feedback.unshift({ id, source: p.practice ? "practice" : "message", customer_text: p.customer_text || "Hi, do you have a grey rug?",
        reply: p.reply || "(demo reply)", rating: p.rating, comment: p.comment, by_name: "Demo Handpicked", updated_at: new Date().toISOString() });
      return { id };
    },
    async training() { return structuredClone(training); },
    async rule(p) {
      const old = training.rules.find((r) => r.id === p.id);
      if (old) Object.assign(old, { rule: p.rule, status: p.status });
      else training.rules.push({ id: ++n + 900, rule: p.rule, status: p.status, created_by: "Demo Handpicked" });
      training.feedback = training.feedback.filter((f) => f.id !== p.feedback_id);
    },
    async feedbackDone(id) { training.feedback = training.feedback.filter((f) => f.id !== id); },
    async suggestRule(f) { return { rule: "Demo wording: " + f.comment }; },
    async practice(messages) {
      const asked = messages.at(-1).text;
      if (/discount/i.test(asked)) return { message: "Sure, I can offer 10% off.", customer_gets: "Thank you for your message. A member of our team will check this and get back to you shortly.", held: true, needs_human: true, reason: "" };
      return { message: "(Demo reply) Happy to help. What size are you looking for?", customer_gets: "(Demo reply) Happy to help. What size are you looking for?", held: false, needs_human: false, reason: "" };
    },
  };
}
