# @einvoiceengine/sdk

TypeScript client without dependencies (Node 18+, Deno, Bun) and the `einv` command-line tool for [EInvoiceEngine](https://einvoiceengine.com): validate XRechnung, EN 16931, Peppol BIS, ZUGFeRD / Factur-X, Facturae and KSeF FA(3) invoices with their official rule sets, read them as JSON, convert and create them.

```sh
npm install @einvoiceengine/sdk
```

You need an API key: create a free test key at https://einvoiceengine.com/dashboard/keys.


## Client

```ts
import { EInvoicing, EInvoicingError } from "@einvoiceengine/sdk";

const einv = new EInvoicing({ apiKey: process.env.EINV_KEY!, lang: "de" });

const r = await einv.validate(xml);                 // string, Uint8Array or ArrayBuffer; PDFs are detected
if (!r.valid) for (const f of r.findings) console.log(f.ruleId, f.explanation, f.suggestion);

const cii = await einv.convert(xml, "cii");
const diff = await einv.compare(xml, cii.document);  // business-level, not billed
const proposals = await einv.analyze(rejected, "Abgelehnt: BR-DE-15");
const set = await einv.testdata("xrechnung-ubl");    // synthetic test invoices
const run = await einv.testSets.run(setId);            // stored test set: expectations + diff to the previous run
const session = await einv.widgetSession({ origin: "https://app.example.com" });
```

Incoming invoices, integrity and approvals:

```ts
await einv.purchaseOrders.create({ orderNumber: "PO-1", currency: "EUR", netAmount: "100.00" });
const check = await einv.inbound.check(xml);          // validation + duplicate and purchase-order checks
console.log(check.validation.status, check.checks.status, check.checks.findings);

const v = await einv.validate(xml, { receipt: true }); // v.receipt: signed validation receipt
const fp = await einv.fingerprint(xml, { expectedSha256: v.documentFingerprint!.sha256 });
const cmp = await einv.compare(approved, current, { policy: { mode: "risk", minimumRisk: "HIGH" } });
if (cmp.reapproval.required) console.log(cmp.highestRisk, cmp.reapproval.reasons);

const release = await einv.releaseCheck(xml, { approval: token, consume: true }); // release.ready
const decision = await einv.approvals.verify({ document: xml, approval: token });
const ok = (await einv.verifyRecord(v.receipt!)).valid;  // also einv.signingKeys() to check offline
```

| Method | Endpoint |
| --- | --- |
| `inbound.check(doc, { store, remember, tolerance, supplierReport })` | `POST /v1/invoices/inbound` |
| `inbound.list(limit)`, `inbound.get(id)` | `GET /v1/inbound-checks`, `GET /v1/inbound-checks/{id}` |
| `purchaseOrders.list`, `create`, `importCsv`, `get`, `delete` | `/v1/purchase-orders`, `/v1/purchase-orders/import`, `/v1/purchase-orders/{id}` |
| `fingerprint(doc, { expectedSha256, expectedSemanticFingerprint })` | `POST /v1/invoices/fingerprint` |
| `receipt(invoiceId)`, `evidence(invoiceId)` | `GET /v1/invoices/{id}/receipt`, `GET /v1/invoices/{id}/evidence` |
| `releaseCheck(doc, { approval, action, destination, consume, store })` | `POST /v1/invoices/release-check` |
| `approvals.verify({ document or documentSha256, approval, action, destination, consume })` | `POST /v1/approvals/verify` |
| `approvals.revoke({ providerId, ref, reason })` | `POST /v1/approvals/revoke` (scope `approvals:admin`) |
| `signingKeys()`, `verifyRecord(record)` | `GET /public/signing-keys`, `POST /public/evidence/verify` (no API key sent) |
| `batches.create(documents)` | `POST /v1/batches` (Growth plan); result: `jobs.wait<BatchResult>(job.id)` |

Options: `validate(doc, { rules, receipt, revocationCheck, async })` (`async: true` returns the job without waiting), `convert(doc, target, { profile, peppol, allowDataLoss })`, `generate(invoice, target, { profile, rules })`, `compare(a, b, { policy })`. The SDK has no methods for approval providers, inbound settings, supplier reports of a stored check and delivery routes: use `einv.request(method, path, { json })` for those.

Every method maps to one endpoint of the [API](https://einvoiceengine.com/openapi.json). Errors are thrown as `EInvoicingError` with `status`, `code`, `message`, `details` and `requestId`. 429 responses are retried with backoff (honouring `Retry-After`, 3 retries by default). After a 5xx or a lost connection a call is repeated only when that is safe: reads, side-effect-free calls, and the calls with server-side idempotency (validate, parse, convert, generate, fix, test-set runs, inbound checks, release checks, approval verification, creating a purchase order or a batch), which carry one generated `Idempotency-Key` per call, so a retry is replayed, never billed twice. Other creating calls (test sets, partner customers, widget sessions, purchase-order imports, approval revocations) are not repeated; check before calling again. Large documents are processed as background jobs (HTTP 202): `validate`, `parse` and `convert` wait for the job (`jobTimeoutMs`, default 5 minutes, or `timeoutMs` per call) and return the normal result; `jobs.get(id)` and `waitForJob(id)` poll a job yourself, and a timeout throws `EInvoicingJobTimeoutError` with the `jobId`. `lang` sets the language of explanations and suggestions.

## Command line

```sh
export EINV_KEY=einv_test_…
einv validate invoice.xml other.pdf --lang de
einv parse invoice.xml > invoice.json                     # EN 16931 JSON model
einv convert invoice.xml --to zugferd-facturx --out invoice.pdf
einv compare erp-export.xml received.xml
einv explain BR-CO-16
einv testdata --target xrechnung-cii --out fixtures      # synthetic invoices + expected.json
einv ci out/invoices --rules 2026-12 --baseline einv-baseline.json
einv ci --test-set <id> --rules 2026-12                     # run a test set stored in your account
einv formats
```

Exit codes: `0` everything passed, `1` an invoice failed or two invoices differ, `2` usage or API error. `einv ci` works like [`einv-ci.mjs`](https://einvoiceengine.com/docs/ci): with `--update-baseline` it records today's results, afterwards only new failures fail the build.

Documentation: https://einvoiceengine.com/docs/sdk · License: MIT
