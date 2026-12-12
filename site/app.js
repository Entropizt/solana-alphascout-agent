// Solana AlphaScout & Treasury Agent — console client. Data powered by CoinGecko API
const API_RUN = "/api/agent/run";
const DEFAULT_MISSION = "treasury-defi"; const DEFAULT_BUDGET = 10000; const COPY_LABEL = "Copy JSON Execution Plan";
const PRESET_TO_MISSION = { "defi-treasury-audit": "treasury-defi", "trending-pools-scout": "alpha-pools", "meme-risk-watch": "meme-risk" };
const STATUS_BADGE = { ok: ["badge-ok", "200 OK"], cache: ["badge-info", "CACHE HIT"], fallback: ["badge-warn", "FALLBACK"] };
const ACTION_BADGE = { accumulate: ["badge-ok", "ACCUMULATE"], hold: ["badge-neutral", "HOLD"], trim: ["badge-warn", "TRIM"] };
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
const money = (v) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 }).format(Number(v) || 0);
function el(tag, className, text) {
  const node = document.createElement(tag); if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = String(text); return node;
}
const els = {
  preset: $("#preset"), runBtn: $("#run-agent"), trace: $(".trace"), score: $(".confidence-score"),
  meter: $(".meter"), memo: $(".memo"), cards: $(".alloc-cards"), copyBtn: $("#copy-plan"),
  verdictHint: $(".verdict-actions .hint"), attribution: $(".attribution"),
};
const state = { planJson: "", requestId: 0, busy: false, copyTimer: 0 };
function statusNode() {
  let node = $("#run-status"); if (node) return node;
  node = el("p", "hint"); node.id = "run-status"; node.setAttribute("role", "status"); node.setAttribute("aria-live", "polite");
  ($(".field-actions") || els.runBtn.parentNode).appendChild(node); return node;
}
const setStatus = (text) => { statusNode().textContent = text; };
function setMeter(pct) {
  if (!els.meter) return;
  els.meter.setAttribute("aria-valuenow", String(pct)); const fill = $(".meter-fill", els.meter); if (fill) fill.style.width = pct + "%";
}
function selectedMission() { return PRESET_TO_MISSION[els.preset && els.preset.value] || DEFAULT_MISSION; }
function selectedBudget() {
  const checked = $$('input[name="budget"]').find((input) => input.checked); const value = Number(checked && checked.value);
  return Number.isFinite(value) && value >= 100 ? value : DEFAULT_BUDGET;
}
function renderTrace(trace) {
  if (!els.trace) return;
  els.trace.textContent = "";
  (Array.isArray(trace) ? trace : []).forEach((t) => {
    const li = el("li", "trace-step"); const head = el("div", "trace-head");
    const badge = STATUS_BADGE[t.status] || ["badge-run", String(t.status).toUpperCase()];
    head.append(el("span", "trace-idx", String(t.step).padStart(2, "0")), el("code", "trace-tool", "GET " + t.endpoint));
    head.append(el("span", "badge " + badge[0], badge[1]), el("span", "latency", `${t.latencyMs} ms · ${t.source}`));
    const signal = el("p", "trace-signal");
    signal.append(el("strong", null, "Signal: "), document.createTextNode(t.insight || "no signal extracted"));
    li.append(head, signal); els.trace.append(li);
  });
}
function renderMemo(memo) {
  if (!els.memo) return;
  els.memo.textContent = ""; els.memo.append(el("p", "memo-title", "Evidence memo"));
  const sentences = String(memo || "No memo returned by the agent.").split(/(?<=[.!?])\s+/).filter((s) => s.trim().length > 0);
  for (let i = 0; i < sentences.length; i += 2) els.memo.append(el("p", null, "“" + sentences.slice(i, i + 2).join(" ").replace(/[“”]/g, "'") + "”"));
}
function renderCards(plan) {
  if (!els.cards) return;
  els.cards.textContent = "";
  const actions = plan && Array.isArray(plan.actions) ? plan.actions : [];
  if (!actions.length) { els.cards.append(el("article", "alloc-card", "No rebalance actions returned")); return; }
  actions.forEach((action) => {
    const badge = ACTION_BADGE[action.action] || ["badge-neutral", String(action.action || "HOLD").toUpperCase()];
    const pct = Math.max(0, Math.min(100, Number(action.allocationPct) || 0));
    const header = el("header");
    header.append(el("span", "asset", action.asset), el("span", "badge " + badge[0], badge[1]));
    const meter = el("div", "meter");
    meter.setAttribute("role", "progressbar"); meter.setAttribute("aria-valuemin", "0"); meter.setAttribute("aria-valuemax", "100"); meter.setAttribute("aria-valuenow", String(pct));
    const fill = el("span", "meter-fill"); fill.style.width = pct + "%"; meter.append(fill);
    const card = el("article", "alloc-card");
    card.append(header, el("p", "alloc-pct", pct + "%"), meter);
    card.append(el("p", "alloc-note", `${action.action} ${action.asset} · ${money(action.usd)} · ${action.reason || "CoinGecko-driven weight"}`));
    els.cards.append(card);
  });
}
function renderPlaceholders(memoBody, cardNote, scoreText) {
  if (els.score) els.score.textContent = scoreText;
  setMeter(0);
  if (els.memo) { els.memo.textContent = ""; els.memo.append(el("p", "memo-title", "Evidence memo"), el("p", null, memoBody)); }
  if (els.cards) { els.cards.textContent = ""; els.cards.append(el("article", "alloc-card", cardNote)); }
  if (els.copyBtn) { els.copyBtn.disabled = true; els.copyBtn.textContent = COPY_LABEL; }
}
function renderLoading(mission, budget) {
  setStatus(`Mission “${mission}” · budget ${money(budget)} — resolving CoinGecko tool-calls…`);
  renderTrace([1, 2, 3].map((step) => ({
    step, status: "run", latencyMs: 0, source: "agent", insight: "in flight…",
    endpoint: step === 3 ? "/onchain/networks/solana/trending_pools?include_network=solana" : "/simple/price?ids=…&vs_currencies=usd",
  })));
  renderPlaceholders("Compiling evidence…", "Loading allocation plan…", "…");
}
function renderVerdict(data) {
  const risk = Math.max(0, Math.min(100, Math.round(Number(data.riskScore) || 0))); const confidence = 100 - risk;
  if (els.score) els.score.textContent = String(confidence);
  setMeter(confidence);
  renderMemo(data.evidenceMemo); renderCards(data.rebalancePlan);
  const attribution = data.attribution || "Data powered by CoinGecko API";
  if (els.verdictHint) els.verdictHint.textContent = `Generated ${data.generatedAt} · risk ${risk}/100 · vol 24h ${data.volatility24hPct}% · ${attribution}`;
  if (els.attribution) els.attribution.textContent = attribution;
  if (els.copyBtn) { els.copyBtn.disabled = false; els.copyBtn.textContent = COPY_LABEL; }
}
function renderError(message) {
  setStatus("⚠ " + message); state.planJson = "";
  renderPlaceholders("Run failed — no evidence collected.", "Plan unavailable — retry the run", "0");
}
function finishRun() { state.busy = false; if (els.runBtn) { els.runBtn.disabled = false; els.runBtn.textContent = "Run Autonomous Agent"; } }
async function runAgent() {
  const mission = selectedMission(); const budget = selectedBudget(); const requestId = ++state.requestId;
  state.busy = true;
  if (els.runBtn) { els.runBtn.disabled = true; els.runBtn.textContent = "Agent running…"; }
  renderLoading(mission, budget);
  try {
    const res = await fetch(`${API_RUN}?mission=${encodeURIComponent(mission)}&budget=${encodeURIComponent(budget)}`, { headers: { accept: "application/json" }, signal: AbortSignal.timeout(25000) });
    const payload = await res.json().catch(() => ({}));
    if (requestId !== state.requestId) return;
    if (!res.ok) { renderError(`Agent run failed: HTTP ${res.status} — ${payload.error || "unknown error"}`); return; }
    state.planJson = JSON.stringify(payload, null, 2);
    renderTrace(payload.toolTrace); renderVerdict(payload);
    setStatus(`Mission “${payload.missionTitle || mission}” · ${money(payload.budgetUsd)} · ${(payload.toolTrace || []).length} tool-calls · risk ${payload.riskScore}/100 · ${payload.attribution}`);
  } catch (error) {
    if (requestId !== state.requestId) return;
    const reason = error && error.name === "TimeoutError" ? "CoinGecko tool-call timeout (25s)" : `network error: ${(error && error.message) || error}`;
    renderError(`Agent run failed — ${reason}`);
  } finally { if (requestId === state.requestId) finishRun(); }
}
async function copyPlan() {
  if (!state.planJson) { setStatus("⚠ Nothing to copy yet — run the agent first."); return; }
  let copied = false;
  try { await navigator.clipboard.writeText(state.planJson); copied = true; }
  catch (error) {
    const area = el("textarea"); area.value = state.planJson; area.setAttribute("readonly", "readonly");
    area.style.position = "fixed"; area.style.opacity = "0"; document.body.append(area); area.select();
    try { copied = document.execCommand("copy"); } catch (inner) { copied = false; }
    area.remove();
  }
  if (!els.copyBtn) return;
  els.copyBtn.textContent = copied ? "Copied JSON!" : "Copy failed — retry";
  els.copyBtn.classList.add(copied ? "btn-primary" : "btn-ghost");
  window.clearTimeout(state.copyTimer);
  state.copyTimer = window.setTimeout(() => { els.copyBtn.textContent = COPY_LABEL; }, 1800);
}
function bindEvents() {
  if (els.runBtn) els.runBtn.addEventListener("click", runAgent);
  if (els.preset) els.preset.addEventListener("change", runAgent);
  $$('input[name="budget"]').forEach((input) => input.addEventListener("change", runAgent));
  if (els.copyBtn) els.copyBtn.addEventListener("click", copyPlan);
}
const init = () => { bindEvents(); runAgent(); };
document.readyState === "loading" ? document.addEventListener("DOMContentLoaded", init) : init();
