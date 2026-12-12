// E2E verification for Solana AlphaScout & Treasury Agent. Data powered by CoinGecko API
import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..");
const SERVER = path.join(ROOT, "dev", "server.mjs");
const PORT = Number(process.env.E2E_PORT) || 5198;
const BASE = `http://127.0.0.1:${PORT}`;
const ATTRIBUTION = "Data powered by CoinGecko API";
const results = [];

function ok(name, cond, detail = "") {
  results.push({ name, pass: !!cond });
  console.log(`${cond ? "PASS" : "FAIL"} · ${name}${cond || !detail ? "" : " · " + detail}`);
}
async function get(pathname, accept = "application/json") {
  const res = await fetch(BASE + pathname, { headers: { accept }, signal: AbortSignal.timeout(15000) });
  const text = await res.text();
  return { status: res.status, type: res.headers.get("content-type") || "", text };
}
async function getJson(pathname) {
  const res = await get(pathname);
  let body = null;
  try { body = JSON.parse(res.text); } catch { body = null; }
  return { ...res, body };
}
function startServer() {
  const child = spawn(process.execPath, [SERVER], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), STRATA_BASE_URL: "", COINGECKO_API_KEY: "" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  child.stdout.on("data", (d) => process.stdout.write(`[server] ${String(d).trim()}\n`));
  child.stderr.on("data", (d) => process.stderr.write(`[server:err] ${String(d).trim()}\n`));
  return child;
}
async function waitForServer(child) {
  for (let attempt = 1; attempt <= 40; attempt += 1) {
    if (child.exitCode !== null) return false;
    try { const res = await get("/api/health"); if (res.status === 200) return true; } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 250));
  }
  return false;
}
async function verifySite() {
  const home = await get("/", "text/html");
  ok("GET / → 200 HTML", home.status === 200 && home.type.includes("text/html"), `status=${home.status} type=${home.type}`);
  ok("GET / renders attribution", home.text.includes(ATTRIBUTION), "attribution string missing in HTML");
  ok("GET / wires site/app.js", home.text.includes("app.js"), "no app.js script tag in HTML");
  const asset = await get("/app.js", "text/javascript");
  ok("GET /app.js → 200 JS", asset.status === 200 && asset.type.includes("javascript"), `status=${asset.status} type=${asset.type}`);
  ok("app.js has copy confirmation", asset.text.includes("Copied JSON!"), "'Copied JSON!' string missing");
  ok("app.js handles budgets", asset.text.includes("50000") || asset.text.includes("budget"), "budget handling missing");
}
async function verifyHealth() {
  const res = await getJson("/api/health");
  ok("GET /api/health → 200 ok", res.status === 200 && res.body?.ok === true, `status=${res.status}`);
  ok("health mode = cloud-autonomous", res.body?.mode === "cloud-autonomous", `mode=${res.body?.mode}`);
}
async function verifyRun(mission, expectedActions) {
  const res = await getJson(`/api/agent/run?mission=${mission}&budget=10000`);
  const body = res.body || {};
  ok(`run ${mission} → 200`, res.status === 200, `status=${res.status} ${res.text.slice(0, 140)}`);
  ok(`${mission}: mission echoed`, body.mission === mission, `mission=${body.mission}`);
  ok(`${mission}: budgetUsd=10000`, body.budgetUsd === 10000, `budgetUsd=${body.budgetUsd}`);
  ok(`${mission}: 3-step tool trace`, Array.isArray(body.toolTrace) && body.toolTrace.length === 3, `steps=${body.toolTrace?.length}`);
  ok(`${mission}: trace fields endpoint/latency/insight`, (body.toolTrace || []).every((s) => s.endpoint && Number.isFinite(s.latencyMs) && s.insight), "trace fields incomplete");
  ok(`${mission}: evidence memo non-empty`, typeof body.evidenceMemo === "string" && body.evidenceMemo.length > 60, `len=${body.evidenceMemo?.length}`);
  ok(`${mission}: memo carries attribution`, typeof body.evidenceMemo === "string" && body.evidenceMemo.includes(ATTRIBUTION), "memo without attribution");
  ok(`${mission}: rebalance plan ${expectedActions} actions`, body.rebalancePlan?.actions?.length === expectedActions, `actions=${body.rebalancePlan?.actions?.length}`);
  ok(`${mission}: actions sized within budget`, (body.rebalancePlan?.actions || []).every((a) => a.asset && a.action && a.allocationPct > 0 && a.usd > 0 && a.usd <= 10000), "action sizing invalid");
  ok(`${mission}: attribution field`, body.attribution === ATTRIBUTION, `attribution=${body.attribution}`);
  ok(`${mission}: riskScore in 0..100`, Number.isFinite(body.riskScore) && body.riskScore >= 0 && body.riskScore <= 100, `riskScore=${body.riskScore}`);
}
async function verifyGuards() {
  const bad = await getJson("/api/agent/run?mission=nope&budget=10000");
  ok("unknown mission → 400", bad.status === 400, `status=${bad.status}`);
  const missing = await get("/api/nope");
  ok("unknown api route → 404", missing.status === 404, `status=${missing.status}`);
}
function stopServer(child) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return Promise.resolve();
  return new Promise((resolve) => {
    child.once("exit", resolve);
    child.kill("SIGTERM");
    setTimeout(() => { if (child.exitCode === null) child.kill("SIGKILL"); }, 3000);
  });
}
async function main() {
  console.log(`E2E verify · ${SERVER} · port ${PORT} · STRATA_BASE_URL=""`);
  const child = startServer();
  try {
    if (!(await waitForServer(child))) { ok("server startup on port " + PORT, false, "health never became ready"); return; }
    ok("server startup on port " + PORT, true);
    await verifySite();
    await verifyHealth();
    await verifyRun("treasury-defi", 4);
    await verifyRun("alpha-pools", 1);
    await verifyGuards();
  } catch (error) {
    ok("e2e run without fatal error", false, String((error && error.message) || error));
  } finally {
    await stopServer(child);
  }
}
await main();
const failed = results.filter((r) => !r.pass);
console.log(`\nE2E summary: ${results.length - failed.length}/${results.length} checks passed · ${ATTRIBUTION}`);
if (failed.length) failed.forEach((f) => console.log(`  FAILED: ${f.name}`));
process.exit(failed.length ? 1 : 0);
