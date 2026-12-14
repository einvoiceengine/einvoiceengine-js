# Changelog

## 0.1.2 (2026-12-14)

- `validate`, `parse` and `convert` now handle HTTP 202 background jobs (documents above the synchronous size limit): the SDK polls `GET /v1/jobs/{id}` and returns the same result as the synchronous call. Before, the job object was returned typed as the result (`valid` was `undefined`). Timeout: `jobTimeoutMs` option (default 300000) or `timeoutMs` per call; a timeout throws `EInvoicingJobTimeoutError` with `jobId`, a failed job throws `EInvoicingError` with the job's error code.
- New `jobs.get(id)`, `jobs.retry(id)`, `jobs.wait(id)` and `waitForJob(id, { timeoutMs, intervalMs })`, and the `Job` type.
- Retries are safe: after a 5xx or a network error only reads, side-effect-free calls (compare, analyze, testdata) and calls with an `Idempotency-Key` are repeated. Calls that create objects without server-side idempotency (test sets, documents of a test set, partner customers and keys, widget sessions) are no longer repeated, so a 502 after the server processed them cannot create duplicates. 429 is still retried for every call. `request()` accepts `idempotencyKey` and `safe`.
- A 409 `idempotency_in_progress` (first attempt still running) is retried with backoff.
- New `inbound.check(doc, { store, remember, tolerance, supplierReport })` (`POST /v1/invoices/inbound`), `inbound.list(limit)` and `inbound.get(id)` (`GET /v1/inbound-checks`, `/v1/inbound-checks/{id}`).
- New `purchaseOrders.list`, `create` (with `{ replace }`), `importCsv`, `get`, `delete` (`/v1/purchase-orders`).
- New `fingerprint(doc, { expectedSha256, expectedSemanticFingerprint })`, `receipt(invoiceId)`, `releaseCheck(doc, { approval, action, destination, consume, store })`, `approvals.verify(...)`, `approvals.revoke(...)`, and, sent without the API key, `signingKeys()` and `verifyRecord(record)` (`/public/signing-keys`, `/public/evidence/verify`).
- New `batches.create(documents)` (`POST /v1/batches`); the result is read with `jobs.wait<BatchResult>(job.id)`.
- `validate` accepts `receipt`, `revocationCheck` and `async`. With `async: true` it returns the job without waiting. `Validation` has `documentSha256`, `documentFingerprint` and `receipt`.
- `convert` accepts `profile` and `peppol`; `generate` accepts `rules`; `compare` accepts `policy` and its result is typed as `Comparison` (`risk` and `field` per difference, `highestRisk`, `riskSummary`, `reapproval`, fingerprints).
- `request()` accepts `anonymous` (no `Authorization` header).
- CLI: `einv parse <file>` prints the parsed invoice as JSON.

## 0.1.1

- Earlier release.
