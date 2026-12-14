import { execFile } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";
import { EInvoicing } from "../src/index.js";

type Call = { method: string; path: string; query: Record<string, string>; headers: Headers; json: any; body: string };

/** A client whose fetch records every call and answers `reply(call)` (default {}) as JSON. */
function mock(reply: (c: Call) => { status?: number; body: unknown } | unknown = () => ({})) {
  const calls: Call[] = [];
  const fake = (async (u: string, init: RequestInit) => {
    const url = new URL(u);
    const headers = new Headers(init.headers);
    const body = init.body === undefined ? "" : typeof init.body === "string" ? init.body : new TextDecoder().decode(init.body as Uint8Array);
    const c: Call = { method: String(init.method), path: url.pathname, query: Object.fromEntries(url.searchParams), headers, json: headers.get("content-type") === "application/json" ? JSON.parse(body) : undefined, body };
    calls.push(c);
    const r = reply(c) as { status?: number; body?: unknown };
    const wrapped = r && typeof r === "object" && "body" in r;
    return new Response(JSON.stringify(wrapped ? r.body : r), { status: wrapped ? (r.status ?? 200) : 200, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  return { einv: new EInvoicing({ apiKey: "k", baseUrl: "http://x", fetch: fake, retries: 0 }), calls, last: () => calls.at(-1)! };
}

const XML = "<Invoice/>";
const PDF = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d]);

describe("document options", () => {
  it("validate sends receipt and revocationCheck, and returns the job with async: true", async () => {
    const job = { id: "job_1", object: "job", type: "validate", status: "queued", createdAt: "2026-01-01T00:00:00Z" };
    const { einv, calls, last } = mock((c) => (c.query.async === "true" ? { status: 202, body: job } : { object: "validation", status: "valid" }));
    expect((await einv.validate(XML, { receipt: true, revocationCheck: false, rules: "2026-12" })).status).toBe("valid");
    expect(last().query).toEqual({ store: "false", rules: "2026-12", receipt: "true", revocationCheck: "false" });
    expect(last().body).toBe(XML);
    expect(last().headers.get("idempotency-key")).toBeTruthy();
    const queued = await einv.validate(XML, { async: true });
    expect(queued).toMatchObject({ object: "job", id: "job_1" });
    // not polled: the caller waits with jobs.wait
    expect(calls.filter((c) => c.path.startsWith("/v1/jobs/"))).toHaveLength(0);
  });

  it("convert sends profile in the query, and peppol as JSON with the document", async () => {
    const { einv, last } = mock();
    await einv.convert(XML, "zugferd-facturx", { profile: "EXTENDED" });
    expect(last().query).toEqual({ target: "zugferd-facturx", profile: "EXTENDED", store: "false" });
    expect(last().headers.get("content-type")).toBe("application/xml");
    const peppol = { sellerEndpoint: { scheme: "0088", value: "4000001000005" }, buyerEndpoint: { scheme: "0204", value: "991-01234-56" } };
    await einv.convert(XML, "peppol-bis-billing", { peppol });
    expect(last().query.target).toBe("peppol-bis-billing");
    expect(last().json).toEqual({ document: XML, encoding: "utf8", peppol });
    await einv.convert(PDF, "cii", { peppol });
    expect(last().json.encoding).toBe("base64");
  });

  it("generate sends rules; compare sends policy", async () => {
    const { einv, last } = mock();
    await einv.generate({ number: "1" }, "xrechnung-ubl", { rules: "2026-12" });
    expect(last().json).toEqual({ invoice: { number: "1" }, target: "xrechnung-ubl", rules: "2026-12" });
    const policy = { mode: "risk", minimumRisk: "HIGH" } as const;
    await einv.compare(XML, "<Other/>", { policy });
    expect(last().path).toBe("/v1/invoices/compare");
    expect(last().json).toEqual({ a: { document: XML, encoding: "utf8" }, b: { document: "<Other/>", encoding: "utf8" }, policy });
    expect(last().headers.get("idempotency-key")).toBeNull();
  });
});

describe("integrity and approvals", () => {
  it("fingerprint, receipt, releaseCheck", async () => {
    const { einv, last } = mock();
    const sha = "a".repeat(64);
    await einv.fingerprint(XML, { expectedSha256: sha });
    expect(last()).toMatchObject({ method: "POST", path: "/v1/invoices/fingerprint", query: { expectedSha256: sha }, body: XML });
    await einv.receipt("inv 1");
    expect(last()).toMatchObject({ method: "GET", path: "/v1/invoices/inv%201/receipt" });
    await einv.releaseCheck(XML, { approval: "a.b.c", destination: "peppol", consume: true });
    expect(last().path).toBe("/v1/invoices/release-check");
    expect(last().json).toEqual({ document: XML, encoding: "utf8", approval: "a.b.c", destination: "peppol", consume: true, store: false });
    expect(last().headers.get("idempotency-key")).toBeTruthy();
  });

  it("approvals.verify sends the document or its hash; approvals.revoke", async () => {
    const { einv, last } = mock();
    await einv.approvals.verify({ document: XML, approval: "a.b.c", action: "release" });
    expect(last().path).toBe("/v1/approvals/verify");
    expect(last().json).toEqual({ document: XML, encoding: "utf8", approval: "a.b.c", action: "release" });
    expect(last().headers.get("idempotency-key")).toBeTruthy();
    await einv.approvals.verify({ documentSha256: "b".repeat(64), approval: "a.b.c" });
    expect(last().json).toEqual({ documentSha256: "b".repeat(64), approval: "a.b.c" });
    await einv.approvals.revoke({ providerId: "p1", ref: "A-1", reason: "withdrawn" });
    expect(last()).toMatchObject({ method: "POST", path: "/v1/approvals/revoke", json: { providerId: "p1", ref: "A-1", reason: "withdrawn" } });
  });

  it("signingKeys and verifyRecord go to /public without the API key", async () => {
    const { einv, last } = mock();
    await einv.signingKeys();
    expect(last()).toMatchObject({ method: "GET", path: "/public/signing-keys" });
    expect(last().headers.get("authorization")).toBeNull();
    const record = { object: "validation_receipt", signature: { value: "x" } };
    await einv.verifyRecord(record);
    expect(last()).toMatchObject({ method: "POST", path: "/public/evidence/verify", json: record });
    expect(last().headers.get("authorization")).toBeNull();
    await einv.evidence("i1");
    expect(last().path).toBe("/v1/invoices/i1/evidence");
    expect(last().headers.get("authorization")).toBe("Bearer k");
  });
});

describe("inbound checks, purchase orders, batches", () => {
  it("inbound.check sends the file, or JSON when an option is an object", async () => {
    const { einv, last } = mock();
    await einv.inbound.check(XML, { remember: false });
    expect(last()).toMatchObject({ method: "POST", path: "/v1/invoices/inbound", query: { store: "false", remember: "false" }, body: XML });
    expect(last().headers.get("idempotency-key")).toBeTruthy();
    await einv.inbound.check(XML, { store: true, tolerance: { percent: 2 }, supplierReport: { lang: "de", share: true } });
    expect(last().query).toEqual({ store: "true" });
    expect(last().json).toEqual({ document: XML, encoding: "utf8", tolerance: { percent: 2 }, supplierReport: { lang: "de", share: true } });
    await einv.inbound.list(5);
    expect(last()).toMatchObject({ method: "GET", path: "/v1/inbound-checks", query: { limit: "5" } });
    await einv.inbound.get("c1");
    expect(last()).toMatchObject({ method: "GET", path: "/v1/inbound-checks/c1" });
  });

  it("purchaseOrders: list, create, importCsv, get, delete", async () => {
    const { einv, last } = mock();
    await einv.purchaseOrders.list({ q: "PO-1", status: "open" });
    expect(last()).toMatchObject({ method: "GET", path: "/v1/purchase-orders", query: { q: "PO-1", status: "open" } });
    await einv.purchaseOrders.create({ orderNumber: "PO-1", currency: "EUR", netAmount: "100.00" }, { replace: true });
    expect(last()).toMatchObject({ method: "POST", path: "/v1/purchase-orders", json: { orderNumber: "PO-1", currency: "EUR", netAmount: "100.00", replace: true } });
    expect(last().headers.get("idempotency-key")).toBeTruthy();
    await einv.purchaseOrders.importCsv("orderNumber,currency\nPO-2,EUR\n");
    expect(last()).toMatchObject({ method: "POST", path: "/v1/purchase-orders/import", json: { csv: "orderNumber,currency\nPO-2,EUR\n" } });
    await einv.purchaseOrders.get("o1");
    expect(last()).toMatchObject({ method: "GET", path: "/v1/purchase-orders/o1" });
    await einv.purchaseOrders.delete("o1");
    expect(last()).toMatchObject({ method: "DELETE", path: "/v1/purchase-orders/o1" });
  });

  it("batches.create queues one job; jobs.wait returns its result", async () => {
    const result = { items: [{ index: 0, filename: "a.xml", status: "valid" }], summary: { total: 1, valid: 1, invalid: 0, errors: 0 } };
    const { einv, calls } = mock((c) =>
      c.path === "/v1/batches" ? { status: 202, body: { id: "job_9", object: "job", type: "batch", status: "queued", items: 2 } } : { id: "job_9", object: "job", type: "batch", status: "succeeded", result },
    );
    const job = await einv.batches.create([{ document: XML, filename: "a.xml" }, { document: PDF }]);
    expect(job).toMatchObject({ id: "job_9", items: 2 });
    expect(calls[0]!.json).toEqual({ operation: "validate", documents: [{ filename: "a.xml", document: XML, encoding: "utf8" }, { document: "JVBERi0=", encoding: "base64" }] });
    expect(calls[0]!.headers.get("idempotency-key")).toBeTruthy();
    expect(await einv.jobs.wait(job.id)).toEqual(result);
  });
});

describe("einv CLI", () => {
  it("parse prints the parsed invoice as JSON", async () => {
    const parsed = { object: "parsed_invoice", invoice: { number: "R-1" }, detected: { syntax: "ubl" }, warnings: [] };
    let seen = "";
    const server = createServer((req, res) => {
      seen = `${req.method} ${req.url}`;
      req.resume().on("end", () => res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(parsed)));
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    try {
      const dir = mkdtempSync(join(tmpdir(), "einv-cli-"));
      writeFileSync(join(dir, "a.xml"), XML);
      const env = { ...process.env, EINV_KEY: "k", EINV_BASE: `http://127.0.0.1:${(server.address() as AddressInfo).port}` };
      const { stdout } = await promisify(execFile)(process.execPath, [join(import.meta.dirname, "../dist/cli.js"), "parse", "a.xml"], { env, cwd: dir });
      expect(JSON.parse(stdout)).toEqual(parsed);
      expect(seen).toBe("POST /v1/invoices/parse?store=false");
    } finally {
      server.close();
    }
  });
});
