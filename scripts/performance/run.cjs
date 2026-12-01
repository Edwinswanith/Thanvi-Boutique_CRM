/* eslint-disable @typescript-eslint/no-require-imports */
const { spawn } = require("node:child_process");
const { randomBytes } = require("node:crypto");
const fs = require("node:fs");
const Module = require("node:module");
const { tmpdir } = require("node:os");
const path = require("node:path");
const { performance } = require("node:perf_hooks");
const mongoose = require("mongoose");
const { MongoMemoryReplSet } = require("mongodb-memory-server");
const { loadReferences, addScale, addInvoices, freshPiece, explainPlans } = require("./fixtures.cjs");

const root = path.resolve(__dirname, "../..");
const port = 3110;
const origin = "http://127.0.0.1:" + port;
const now = () => performance.timeOrigin + performance.now();
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const round = (x) => Math.round(x * 10) / 10;

function stats(samples) {
  const sorted = [...samples].sort((a, b) => a - b);
  const percentile = (p) => round(sorted[Math.ceil(sorted.length * p) - 1]);
  return { n: samples.length, p50: percentile(0.50), p95: percentile(0.95) };
}

// Reuse the existing fixture from a Node CLI, including on Windows machines
// where the local path prevents package shims from running.
function loadFixtures() {
  const ts = require("typescript");
  const priorResolve = Module._resolveFilename;
  const priorExtension = require.extensions[".ts"];
  Module._resolveFilename = function (name, ...args) {
    return priorResolve.call(this, name.startsWith("@/") ? path.join(root, "src", name.slice(2)) : name, ...args);
  };
  require.extensions[".ts"] = (module, filename) => {
    const text = fs.readFileSync(filename, "utf8");
    const compilerOptions = { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true };
    module._compile(ts.transpileModule(text, { compilerOptions }).outputText, filename);
  };
  try {
    return { setup: require("../../e2e/global-setup.ts").default, users: require("../../e2e/users.ts").E2E_USERS };
  } finally {
    Module._resolveFilename = priorResolve;
    if (priorExtension) require.extensions[".ts"] = priorExtension;
    else delete require.extensions[".ts"];
  }
}

function httpClient() {
  const cookies = {};
  async function request(role, url, body, expected = 200) {
    const started = now();
    const headers = cookies[role] ? { cookie: cookies[role] } : {};
    const options = body === undefined ? { headers } : {
      method: "POST", body: JSON.stringify(body), headers: { ...headers, origin, "content-type": "application/json" },
    };
    const response = await fetch(origin + url, { ...options, redirect: "manual", signal: AbortSignal.timeout(45000) });
    const buffer = await response.text();
    const finished = now();
    const json = response.headers.get("content-type")?.includes("application/json") ? JSON.parse(buffer) : null;
    if (expected !== null && response.status !== expected) {
      throw new Error(url.replace(/[a-f0-9]{24}/g, ":id") + " returned " + response.status + " " + (json?.error ?? ""));
    }
    return { started, finished, ms: finished - started, bytes: Buffer.byteLength(buffer), status: response.status,
      data: json?.data, cookie: response.headers.get("set-cookie")?.split(";")[0], serverTiming: response.headers.get("server-timing") };
  }
  async function login(role, credentials) {
    const { email, password } = credentials;
    const result = await request(role, "/api/auth/login", { email, password });
    cookies[role] = result.cookie;
    return result;
  }
  return { request, login };
}

function workload(client, db, refs) {
  const { request } = client;
  const { locations, vendor, first } = refs;
  const invoice = (code) => ({ locationId: locations.SH1, payment: { mode: "cash" }, lines: [{ code, discount: { type: "percent", value: 5 } }] });
  const transfer = () => request("godownDistribution", "/api/transfers", {
    fromLocationId: locations.GD2, toLocationId: locations.SH1, direct: true, reason: "replenishment",
  }, 201);
  const receipt = () => request("godownReceiving", "/api/inventory/receive", {
    vendorId: vendor._id, locationId: locations.GD1, existingSku: first.sku, quantity: 1,
  }, 201);
  const action = (role, id, name, params) => request(role, "/api/transfers/" + id + "/" + name, params);
  async function transaction(code, record = () => {}) {
    const created = await transfer();
    const id = created.data.id;
    record("Transfer creation", created);
    record("Dispatch barcode verification", await action("godownDistribution", id, "scan", { code }));
    record("Dispatch confirmation", await action("godownDistribution", id, "dispatch", { codes: [code] }));
    record("Receipt barcode verification", await action("manager", id, "verify-receipt", { code }));
    record("Receipt confirmation", await action("manager", id, "receive", { codes: [code] }));
    record("Invoice creation", await request("salesperson", "/api/invoices", invoice(code), 201));
  }
  async function checkSold(codes) {
    const items = await db.collection("items").find({ code: { $in: codes } }).toArray();
    const ids = new Set(items.map((item) => String(item.invoiceId)));
    const invoiceCount = await db.collection("invoices").countDocuments({ "lines.code": { $in: codes } });
    const movementCount = await db.collection("stockmovements").countDocuments({ code: { $in: codes }, type: "sale" });
    return { pieces: items.length, sold: items.filter((item) => item.status === "sold").length, invoices: ids.size, invoiceCount, movementCount };
  }
  return { invoice, receipt, transaction, checkSold, transfer };
}

async function measureScale(client, db, refs, count) {
  const { request } = client;
  const { first, listing } = refs;
  const queries = [
    ["Exact piece API", "salesperson", "/api/items/" + first.code + "?history=0"],
    ["Barcode search", "owner", "/api/inventory/search?q=" + first.code],
    ["SKU search", "manager", "/api/inventory/search?q=" + first.sku],
    ["Scoped partial product search", "manager", "/api/inventory/search?q=edle"],
    ["Product inventory details", "manager", "/admin/inventory/products/" + first.id],
    ["Owner dashboard", "owner", "/admin"],
    ["Manager Head dashboard", "head", "/admin"],
    ["Content Editor catalog", "editor", "/admin/catalog"],
    ["Invoice history", "owner", "/admin/billing/invoices"],
    ["Invoice list API", "owner", "/api/invoices"],
    ["Invoice preview", "salesperson", "/api/invoices/preview", workload(client, db, refs).invoice(first.code)],
    ["Storefront homepage", null, "/shop"],
    ["Storefront collections", null, "/shop/sarees"],
    ["Storefront product", null, "/shop/sarees/" + listing.slug],
  ];
  if (process.argv[2] === "after") {
    queries.push(["POS piece scan", "salesperson", "/api/invoices/items/" + first.code + "?location=" + refs.locations.SH1]);
  }
  console.log("Measuring " + count + " synthetic product designs");
  const results = {};
  for (const [name, role, url, body] of queries) {
    await request(role, url, body);
    const times = [];
    for (let i = 0; i < 9; i++) times.push(await request(role, url, body));
    results[name] = times;
    console.log(count, name, JSON.stringify(stats(times.map(({ ms }) => ms))));
  }
  return { results, explain: await explainPlans(db, refs) };
}

async function measureWrites(client, db, refs) {
  const ops = workload(client, db, refs);
  const results = {};
  const record = (name, result) => (results[name] ??= []).push(result);
  for (let i = 0; i < 9; i++) {
    record("Vendor stock receipt", await ops.receipt());
    await ops.transaction(await freshPiece(db, refs, "GD2"), record);
  }
  return results;
}

async function measureConcurrency(client, db, refs) {
  const ops = workload(client, db, refs);
  const rows = [];
  for (const employeeCount of [1, 5, 10, 25]) {
    const codes = [];
    for (let i = 0; i < employeeCount; i++) codes.push(await freshPiece(db, refs, "GD2"));
    const start = now();
    const settled = await Promise.allSettled(codes.map(async (code) => {
      const workflowStart = now();
      const scan = await client.request("owner", "/api/inventory/search?q=" + code);
      const dashboard = await client.request("head", "/admin");
      await ops.transaction(code);
      await ops.receipt();
      return { workflow: now() - workflowStart, scan: scan.ms, dashboard: dashboard.ms };
    }));
    const failures = settled.filter((r) => r.status === "rejected");
    if (failures.length) throw new Error(failures.length + " concurrent workflows failed. " + failures[0].reason.message);
    const persisted = await ops.checkSold(codes);
    if (Object.values(persisted).some((n) => n !== employeeCount)) throw new Error("Concurrent sale reconciliation mismatch " + JSON.stringify(persisted));
    const values = settled.map(({ value }) => value);
    const row = { employeeCount, wall: round(now() - start), workflow: stats(values.map((r) => r.workflow)),
      scan: stats(values.map((r) => r.scan)), dashboard: stats(values.map((r) => r.dashboard)), ...persisted };
    rows.push(row);
    console.log("Concurrency", JSON.stringify(row));
  }
  const code = await freshPiece(db, refs, "SH1");
  const outcomes = await Promise.all([1, 2].map(() => client.request("salesperson", "/api/invoices", ops.invoice(code), null)));
  const statuses = outcomes.map(({ status }) => status).sort();
  const persisted = await ops.checkSold([code]);
  if (statuses.join(",") !== "201,409" || Object.values(persisted).some((n) => n !== 1)) throw new Error("Duplicate invoice race was not rejected");
  const competingCode = await freshPiece(db, refs, "GD2");
  const transfers = await Promise.all([ops.transfer(), ops.transfer()]);
  const dispatches = await Promise.all(transfers.map(({ data }) =>
    client.request("godownDistribution", "/api/transfers/" + data.id + "/dispatch", { codes: [competingCode] }, null)));
  const dispatchStatuses = dispatches.map((outcome) => outcome.status).sort();
  const dispatchMovements = await db.collection("stockmovements").countDocuments({ code: competingCode, type: "dispatch" });
  if (dispatchStatuses.join(",") !== "200,409" || dispatchMovements !== 1) throw new Error("Conflicting dispatch was not rejected");
  const winner = dispatches.find((outcome) => outcome.status === 200);
  const receiving = await Promise.all([1, 2].map(() =>
    client.request("manager", "/api/transfers/" + winner.data.id + "/receive", { codes: [competingCode] }, null)));
  const receiptStatuses = receiving.map((outcome) => outcome.status).sort();
  const receiptMovements = await db.collection("stockmovements").countDocuments({ code: competingCode, type: "transfer_receive" });
  if (!receiptStatuses.includes(200) || receiptMovements !== 1) throw new Error("Concurrent receipt failed reconciliation");
  return { rows, duplicateInvoiceRace: { statuses, ...persisted },
    transferRaces: { dispatchStatuses, dispatchMovements, receiptStatuses, receiptMovements } };
}

function summarize(groups, events) {
  return Object.fromEntries(Object.entries(groups).map(([name, samples]) => {
    const calls = samples.map((r) => events.filter((e) => e.at >= r.started && e.at <= r.finished));
    return [name, { ...stats(samples.map(({ ms }) => ms)), bytes: samples[0].bytes,
      mongoCommands: stats(calls.map((rows) => rows.length)),
      mongoSumMs: stats(calls.map((rows) => rows.reduce((sum, event) => sum + event.duration, 0))),
      serverTiming: samples.find(({ serverTiming }) => serverTiming)?.serverTiming ?? null }];
  }));
}

async function main() {
  const outputDir = path.join(tmpdir(), "thanvi-perf-audit");
  fs.mkdirSync(outputDir, { recursive: true });
  const build = process.argv[2] === "after" ? "after" : "before";
  const commands = path.join(outputDir, "commands-" + build + ".ndjson");
  fs.writeFileSync(commands, "");
  const ready = await fetch(origin + "/login", { signal: AbortSignal.timeout(1500) }).then(() => true, () => false);
  if (ready) throw new Error("Port 3110 is already in use");
  const repl = await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: "wiredTiger" } });
  let server;
  try {
    Object.assign(process.env, { MONGODB_URI: repl.getUri(), MONGODB_DB: "thanvi_boutique_e2e",
      AUTH_SECRET: randomBytes(32).toString("hex"), ENABLE_TEST_CHECKOUT: "true", NEXT_TELEMETRY_DISABLED: "1" });
    if (!process.env.MONGODB_URI.startsWith("mongodb://127.0.0.1:")) throw new Error("Benchmark data must use the new local test replica set");
    const { setup, users } = loadFixtures();
    await setup();
    await mongoose.connect(process.env.MONGODB_URI, { dbName: process.env.MONGODB_DB });
    const db = mongoose.connection.db;
    const refs = await loadReferences(db);
    const next = path.join(root, "node_modules/next/dist/bin/next");
    const started = now();
    server = spawn(process.execPath, ["-r", path.join(__dirname, "monitor.cjs"), next, "start", "-H", "127.0.0.1", "-p", String(port)],
      { env: { ...process.env, THANVI_PERF_COMMAND_LOG: commands, THANVI_SERVER_TIMING: "1" }, stdio: "inherit", windowsHide: true });
    for (let i = 0; i < 60; i++) {
      if (server.exitCode !== null) throw new Error("Test server stopped");
      if (await fetch(origin + "/login", { signal: AbortSignal.timeout(2000) }).then((r) => r.ok, () => false)) break;
      await pause(500);
    }
    const startupMs = round(now() - started);
    const client = httpClient();
    for (const [role, user] of Object.entries(users)) await client.login(role, user);
    const logins = [];
    for (let i = 0; i < 9; i++) logins.push(await client.login("owner", users.owner));
    const scales = [];
    let previousProducts = 0;
    let previousInvoices = 0;
    for (const [products, invoices] of [[100, 250], [1000, 2500], [10000, 20000]]) {
      await addScale(db, refs, previousProducts, products);
      await addInvoices(db, refs, previousInvoices, invoices);
      const measured = await measureScale(client, db, refs, products);
      scales.push({ products, pieces: products * 10, invoices, ...measured });
      previousProducts = products;
      previousInvoices = invoices;
    }
    const writes = await measureWrites(client, db, refs);
    const concurrency = await measureConcurrency(client, db, refs);
    const events = fs.readFileSync(commands, "utf8").trim().split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line));
    const report = {
      startupMs, login: summarize({ Login: logins }, events), commandEvents: events.length,
      scales: scales.map(({ results, ...scale }) => ({ ...scale, results: summarize(results, events) })),
      writes: summarize(writes, events), concurrency,
    };
    fs.writeFileSync(path.join(outputDir, "isolated-" + build + ".json"), JSON.stringify(report, null, 2));
    console.log("Report saved to", path.join(outputDir, "isolated-" + build + ".json"));
  } finally {
    if (server && server.exitCode === null) server.kill();
    await mongoose.disconnect();
    await repl.stop();
  }
}

main().catch((error) => { console.error("[performance]", error.message); process.exitCode = 1; });
