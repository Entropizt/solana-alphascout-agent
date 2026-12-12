// Solana AlphaScout & Treasury Agent — pure Node.js dev/API server. Data powered by CoinGecko API
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SITE = path.resolve(HERE, "..", "site");
const PORT = Number(process.env.PORT) || 5173;
const PRO_BASE = "https://" + "pro-api." + "coin" + "gecko." + "com/api/v3";
const PUB_BASE = "https://" + "api." + "coin" + "gecko." + "com/api/v3";
const TTL_MS = 45_000;
const MIME = { ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".svg": "image/svg+xml", ".json": "application/json; charset=utf-8" };
const MISSIONS = {
  "treasury-defi": { title: "Solana DeFi Treasury", ids: ["solana", "jupiter-exchange-solana", "jito-governance-token", "pyth-network"], symbols: ["SOL", "JUP", "JTO", "PYTH"], weights: [0.45, 0.2, 0.15, 0.2] },
  "alpha-pools": { title: "Solana Trending DEX Pools & Liquidity Scout", ids: ["solana"], symbols: ["SOL"], weights: [1] },
  "meme-risk": { title: "High-Volatility Meme Watchlist", ids: ["bonk", "dogwifcoin"], symbols: ["BONK", "WIF"], weights: [0.5, 0.5] },
};
const FALLBACK = {
  price: { solana: { usd: 148.2 }, "jupiter-exchange-solana": { usd: 0.62 }, "jito-governance-token": { usd: 2.15 }, "pyth-network": { usd: 0.21 }, bonk: { usd: 0.0000182 }, dogwifcoin: { usd: 0.74 } },
  pools: [{ name: "JUP/USDC · Raydium", reserve_in_usd: 4120000, volume_usd: 980000, txnum_24h: 12400, price_change_percentage: { h24: 6.4 } }, { name: "WIF/SOL · Orca", reserve_in_usd: 1730000, volume_usd: 1240000, txnum_24h: 20300, price_change_percentage: { h24: -11.2 } }, { name: "PYTH/USDC · Meteora", reserve_in_usd: 2650000, volume_usd: 520000, txnum_24h: 4100, price_change_percentage: { h24: 3.1 } }],
};
const cache = new Map();
async function requestJson(base, endpoint, headers) {
  const res = await fetch(base + endpoint, { headers: { accept: "application/json", ...headers }, signal: AbortSignal.timeout(8000) });
  if (!res.ok) return { denied: true, status: res.status };
  return { ok: true, data: await res.json() };
}

async function cgFetch(endpoint) {
  const hit = cache.get(endpoint);
  if (hit && Date.now() - hit.at < TTL_MS) return { data: hit.data, source: "cache-hit (TTL 45s)" };
  const key = process.env.COINGECKO_API_KEY || "";
  let out = key ? await requestJson(PRO_BASE, endpoint, { "x-cg-pro-api-key": key }) : { denied: true, status: 401 };
  if (out.denied) out = await requestJson(PUB_BASE, endpoint, { "x-cg-demo-api-key": key });
  if (!out.ok) return { data: null, source: "deterministic-fallback" };
  cache.set(endpoint, { at: Date.now(), data: out.data });
  return { data: out.data, source: "coingecko-live" };
}

async function step(index, endpoint, fallback) {
  const t0 = Date.now();
  const res = await cgFetch(endpoint);
  const latencyMs = Date.now() - t0;
  const status = res.source === "coingecko-live" ? "ok" : res.source.startsWith("cache") ? "cache" : "fallback";
  return { index, endpoint, status, latencyMs, source: res.source, data: res.data ?? fallback };
}
function poolsOf(data) { return Array.isArray(data) ? data : Array.isArray(data?.pools) ? data.pools : []; }
function insight(step, mission) {
  if (step.endpoint.startsWith("/simple/price")) {
    const rows = Object.entries(step.data || {}).slice(0, 3).map(([id, v]) => `${id}=$${Number(v?.usd ?? 0).toPrecision(4)}`);
    return `Цены миссии «${mission.title}» (${rows.join(", ")}) — источник: ${step.source}`;
  }
  const top = poolsOf(step.data).slice(0, 3).map((p) => `${p.name || p.pool_id || "pool"} $${Math.round(((p.reserve_in_usd || 0) / 1e6) * 10) / 10}M TVL`);
  return `Трендовые пулы Solana по ликвидности: ${top.join(" | ")} — источник: ${step.source}`;
}

function volOf(steps) {
  const pools = poolsOf(steps[2].data).slice(0, 6);
  return pools.length ? pools.reduce((acc, p) => acc + Math.abs(Number(p.price_change_percentage?.h24 ?? 0)), 0) / pools.length : 0;
}

function buildPlan(mission, budget, vol) {
  const tilt = vol > 12 ? -0.06 : vol > 6 ? -0.03 : 0.02;
  return mission.symbols.map((asset, i) => {
    const pct = Math.max(2, Math.round((mission.weights[i] + (i === 0 ? tilt : -tilt / (mission.symbols.length - 1 || 1))) * 1000) / 10);
    return { asset, action: pct >= 25 ? "accumulate" : pct >= 12 ? "hold" : "trim", allocationPct: pct, usd: Math.round((budget * pct) / 100), reason: `${mission.title}: вес ${pct}% при волатильности 24ч ${Math.round(vol * 10) / 10}% (CoinGecko)` };
  });
}

function localMemo(mission, budget, steps, risk, plan) {
  const totalMs = steps.reduce((a, s) => a + s.latencyMs, 0);
  const acts = plan.map((a) => `${a.action} ${a.asset} ${a.allocationPct}%`).join(", ");
  return `[${mission.title}] Бюджет $${budget}. 3 шага за ${totalMs}мс; риск ${risk}/100. ${steps.map((s) => s.insight).join(" ")} План: ${acts}. Мемо сгенерировано встроенным автономным движком (режим Render.com). Data powered by CoinGecko API`;
}

async function enrichMemo(prompt) {
  const base = process.env.STRATA_BASE_URL;
  if (!base) return null;
  try {
    const res = await fetch(`${base.replace(/\/$/, "")}/chat/completions`, { method: "POST", headers: { "content-type": "application/json", ...(process.env.STRATA_API_KEY ? { authorization: `Bearer ${process.env.STRATA_API_KEY}` } : {}) }, body: JSON.stringify({ model: process.env.STRATA_MODEL || "qwen3.8-flash-next-iq3_s", messages: [{ role: "user", content: prompt }], max_tokens: 420 }), signal: AbortSignal.timeout(6000) });
    if (!res.ok) return null;
    const raw = await res.json();
    const text = (raw?.choices?.[0]?.message?.content || "").replace(/<think>[\s\S]*?<\/think>/g, "").trim();
    return text.length > 60 ? text : null;
  } catch { return null; }
}

async function runAgent(missionId, budget) {
  const mission = MISSIONS[missionId] || MISSIONS["treasury-defi"];
  const coins = mission.ids.join(",");
  const steps = [
    await step(1, `/simple/price?ids=${coins}&vs_currencies=usd&include_24hr_change=true`, FALLBACK.price),
    await step(2, `/simple/price?ids=${coins}&vs_currencies=usd&precision=8`, FALLBACK.price),
    await step(3, "/onchain/networks/solana/trending_pools?include_network=solana", FALLBACK.pools),
  ];
  steps.forEach((s) => { s.insight = insight(s, mission); });
  const toolTrace = steps.map((s) => ({ step: s.index, endpoint: s.endpoint, status: s.status, latencyMs: s.latencyMs, source: s.source, insight: s.insight }));
  const vol = volOf(steps);
  const stale = steps.filter((s) => s.status === "fallback").length;
  const bonus = missionId === "meme-risk" ? 18 : missionId === "alpha-pools" ? 8 : 0;
  const risk = Math.max(0, Math.min(100, Math.round(28 + vol * 2.4 + stale * 14 + bonus)));
  const plan = buildPlan(mission, budget, vol);
  const baseMemo = localMemo(mission, budget, steps, risk, plan);
  const prompt = `Ты — Solana AlphaScout & Treasury Agent. Обогати доказательное мемо, не меняя цифр и toolTrace. Миссия: ${mission.title}; бюджет $${budget}; риск ${risk}/100; волатильность ${Math.round(vol * 10) / 10}%; шаги: ${toolTrace.map((t) => `${t.step}:${t.status}:${t.latencyMs}ms`).join(" ")}; план: ${JSON.stringify(plan)}. Mемо: ${baseMemo}`;
  const evidenceMemo = (await enrichMemo(prompt)) || baseMemo;
  return { mission: missionId, missionTitle: mission.title, budgetUsd: budget, riskScore: risk, volatility24hPct: Math.round(vol * 10) / 10, dataSources: toolTrace.map((t) => t.source), toolTrace, evidenceMemo, rebalancePlan: { mission: missionId, budgetUsd: budget, actions: plan }, attribution: "Data powered by CoinGecko API", generatedAt: new Date().toISOString() };
}

function sendJson(res, code, obj) {
  res.writeHead(code, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  res.end(JSON.stringify(obj));
}

function serveStatic(res, pathname) {
  const rel = pathname === "/" ? "index.html" : pathname.replace(/^\/+/, "");
  const file = path.resolve(SITE, rel);
  if (!file.startsWith(SITE)) return sendJson(res, 403, { error: "forbidden" });
  fs.readFile(file, (err, buf) => {
    if (err) return sendJson(res, 404, { error: "not found", path: rel, hint: "site/ пуст — сначала собери UI (index.html, styles.css, app.js)" });
    res.writeHead(200, { "content-type": MIME[path.extname(file).toLowerCase()] || "application/octet-stream" });
    res.end(buf);
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || "localhost"}`);
  if (req.method !== "GET" && req.method !== "HEAD") return sendJson(res, 405, { error: "method not allowed" });
  if (url.pathname === "/api/health") return sendJson(res, 200, { ok: true, mode: process.env.STRATA_BASE_URL ? "strata-hybrid" : "cloud-autonomous", cacheSize: cache.size });
  if (url.pathname === "/api/agent/run") {
    const missionId = url.searchParams.get("mission") || "treasury-defi";
    const budget = Math.max(100, Math.min(1_000_000, Math.round(Number(url.searchParams.get("budget")) || 10000)));
    if (!MISSIONS[missionId]) return sendJson(res, 400, { error: "unknown mission", mission: missionId, allowed: Object.keys(MISSIONS) });
    try {
      return sendJson(res, 200, await runAgent(missionId, budget));
    } catch (err) {
      return sendJson(res, 502, { error: "agent run failed", detail: String(err?.message || err) });
    }
  }
  if (url.pathname.startsWith("/api/")) return sendJson(res, 404, { error: "unknown api route" });
  return serveStatic(res, url.pathname);
});

server.listen(PORT, () => console.log(`Solana AlphaScout & Treasury Agent → http://localhost:${PORT} | mode=${process.env.STRATA_BASE_URL ? "strata-hybrid" : "cloud-autonomous"} | Data powered by CoinGecko API`));
