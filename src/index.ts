/**
 * Client for EInvoiceEngine. Works in Node 18+, Deno, Bun and browsers that are allowed
 * to hold the key (never ship a live key to a browser; use the widget sessions instead).
 *
 *   const einv = new EInvoicing({ apiKey: process.env.EINV_KEY! });
 *   const r = await einv.validate(xml);
 *   if (!r.valid) for (const f of r.findings) console.log(f.ruleId, f.explanation);
 *
 * Retries 429 and 5xx responses with backoff (honouring Retry-After). A POST is retried after a
 * 5xx or a network error only when it carries an Idempotency-Key (generated per call for the
 * endpoints that honour it) or has no side effects, so a retry never creates or bills twice.
 *
 * Large documents are processed as background jobs (HTTP 202). validate, parse and convert wait
 * for the job and return the same result as the synchronous call; jobs.get / waitForJob are there
 * for your own polling. validate with { async: true } returns the job without waiting.
 */
export type Lang = "en" | "de" | "fr" | "es" | "it" | "pl" | "nl" | "pt";
export type Document = string | Uint8Array | ArrayBuffer;

export interface Finding {
  severity: "error" | "warning" | "info";
  ruleId: string;
  message: string;
  messageTranslation?: string;
  explanation: string;
  suggestion: string;
  location?: { path: string; line?: number; column?: number };
  businessTerms: { id: string; name: string }[];
  source: { name: string; url: string };
  fields?: string[];
}
export interface Validation {
  id: string;
  object: "validation";
  status: "valid" | "invalid" | "unsupported";
  valid: boolean;
  invoiceId: string | null;
  stored: boolean;
  livemode: boolean;
  detected: { format?: string; syntax?: string; profile?: string; version?: string };
  summary: { errors: number; warnings: number; infos: number };
  findings: Finding[];
  ruleset?: { configuration: string; version: string };
  /** SHA-256 of the invoice XML (for a PDF: of the embedded XML) */
  documentSha256?: string;
  /** SHA-256 of the exact bytes received; the hash receipts and approval checks use */
  documentFingerprint?: DocumentFingerprint;
  /** only with { receipt: true } */
  receipt?: ValidationReceipt;
}
export type Risk = "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";
/** Identity of one exact file: any changed byte gives another value. */
export interface DocumentFingerprint {
  algorithm: "SHA-256";
  input: "exact-bytes";
  encoding: "hex";
  sha256: string;
  sizeBytes: number;
}
/** Fingerprint of the business content: the same for UBL and CII of one invoice. Not an integrity check of the file. */
export interface SemanticFingerprint {
  algorithm: "SHA-256";
  canonicalization: string;
  encoding: "hex";
  value: string;
}
export interface Signature {
  alg: string;
  keyId: string;
  value: string;
  canonicalization?: string;
}
/** Re-approval policy of compare. exact-bytes (default): any change of the file; risk: business changes at or above minimumRisk. */
export interface ReapprovalPolicy {
  mode?: "exact-bytes" | "risk";
  minimumRisk?: Risk;
}
export interface Comparison {
  object: "invoice_comparison";
  /** no business difference */
  equal: boolean;
  a: Validation["detected"];
  b: Validation["detected"];
  differences: { path: string; kind: "changed" | "added" | "removed"; a?: unknown; b?: unknown; sensitive: boolean; field: string; risk: Risk }[];
  warnings: unknown[];
  documents: { a: DocumentFingerprint; b: DocumentFingerprint };
  bytesIdentical: boolean;
  semanticFingerprints: { a: SemanticFingerprint; b: SemanticFingerprint };
  highestRisk: Risk | null;
  riskSummary: Record<Risk, number>;
  reapproval: { required: boolean; policy: { mode: "exact-bytes" | "risk"; minimumRisk: Risk }; reasons: string[] };
}
export interface InvoiceFingerprint {
  object: "invoice_fingerprint";
  document: DocumentFingerprint;
  semantic: SemanticFingerprint | null;
  invoice: { number: string; format: string | null; syntax: string | null; profile: string | null } | null;
  semanticUnavailable?: { code: string; message: string };
  /** only when expected values were sent */
  integrity?: { expectedSha256?: string; documentMatches?: boolean; expectedSemanticFingerprint?: string; semanticMatches?: boolean };
}
/** Signed (Ed25519) receipt of a validation; check it with signingKeys() or verifyRecord(). */
export interface ValidationReceipt {
  object: "validation_receipt";
  schemaVersion: string;
  issuer: string;
  validationId: string;
  validatedAt: string;
  livemode: boolean;
  invoice: { number: string | null; storedInvoiceId: string | null };
  document: { sha256: string; hashAlgorithm: "SHA-256"; hashInput: "exact-bytes"; sizeBytes: number; mediaType: string };
  standards: { format: string | null; syntax: string | null; profile: string | null; version: string | null; specificationId: string | null };
  ruleset: { engine: string | null; scenario: string | null; configuration: string; version: string } | null;
  result: { status: string; valid: boolean; errors: number; warnings: number; infos: number };
  findings: { severity: "error" | "warning"; ruleId: string; path: string | null }[];
  findingsTruncated: boolean;
  disclaimer: string;
  signature: Signature;
}
export type ApprovalDecisionCode = "APPROVED" | "APPROVAL_REQUIRED" | "DOCUMENT_MODIFIED" | "APPROVAL_EXPIRED" | "APPROVAL_REVOKED" | "INVALID_APPROVAL" | "APPROVAL_UNVERIFIED";
/** Signed answer to: does this approval apply to this exact document? The sender enforces it. */
export interface ApprovalDecision {
  object: "approval_decision";
  schemaVersion: string;
  decisionId: string;
  issuer: string;
  organizationId: string;
  livemode: boolean;
  decision: ApprovalDecisionCode;
  /** true only for APPROVED */
  allowed: boolean;
  checkedAt: string;
  validUntil: string;
  document: { sha256: string; hashAlgorithm: "SHA-256"; source: "computed-from-document" | "provided-by-caller" };
  requested: { action: string; destination: string | null };
  /** claims of the approval, only once its signature verified */
  approval: {
    ref: string;
    providerId: string;
    providerName: string;
    status: string;
    approvedDocumentSha256: string;
    action: string;
    destination: string | null;
    tenant: string;
    issuedAt: string;
    expiresAt: string;
    consumed: boolean;
  } | null;
  reasons: { code: string; message: string }[];
  enforcement: string;
  signature: Signature;
}
export interface ReleaseReadiness {
  object: "release_readiness";
  /** true only when the document is valid and the approval decision is APPROVED */
  ready: boolean;
  blockers: { code: string; message: string }[];
  document: DocumentFingerprint;
  validation: {
    id: string;
    status: string;
    valid: boolean;
    summary: Record<string, unknown>;
    detected: Record<string, unknown>;
    ruleset: Record<string, unknown> | null;
    invoiceId: string | null;
    receipt: ValidationReceipt;
  };
  approval: ApprovalDecision;
  enforcement: string;
}
export interface SigningKeys {
  object: "signing_keys";
  algorithm: "Ed25519";
  canonicalization: string;
  keys: { kty: "OKP"; crv: "Ed25519"; x: string; kid: string; use: "sig"; alg: "EdDSA"; livemode: boolean }[];
}
export interface EvidenceVerification {
  object: "evidence_verification";
  valid: boolean;
  reason?: string;
  /** what a valid receipt or decision says, as verified */
  record?: { object: unknown; livemode: boolean; organizationId?: unknown; decision?: unknown; allowed?: unknown; validUntil?: unknown; expired?: boolean; document?: unknown };
}
export interface SupplierReport {
  object: "supplier_report";
  lang: Lang;
  buyer: string;
  invoiceNumber: string | null;
  sellerName: string | null;
  validationStatus: string;
  summary: { mustFix: number; shouldCheck: number };
  labels: Record<string, string>;
  items: { source: "official" | "business"; id: string; severity: "error" | "warning"; what: string; howToFix: string | null; officialMessage: string | null; officialMessageTranslation: string | null; where: string | null }[];
  /** the whole report as plain text */
  text: string;
  link?: string;
  expiresAt?: string;
}
/** Incoming-invoice check: the official validation plus duplicate and purchase-order checks against your own data. */
export interface InboundCheck {
  id: string;
  object: "inbound_check";
  livemode: boolean;
  invoiceId: string | null;
  stored: boolean;
  createdAt: string;
  invoice: {
    number: string;
    documentKind: string;
    issueDate: string;
    seller: { name: string | null; vatId: string | null };
    buyer: { name: string | null };
    currency: string;
    netAmount: string | null;
    grossAmount: string | null;
    payableAmount: string | null;
    orderReference: string | null;
    buyerReference: string | null;
    lines: number;
  } | null;
  /** the official validation, unchanged by the business checks */
  validation: Validation;
  checks: {
    /** failed: at least one error; review: warnings only */
    status: "passed" | "review" | "failed" | "not_checked";
    summary: { errors: number; warnings: number; infos: number };
    findings: { code: string; severity: "error" | "warning" | "info"; message: string; details?: Record<string, unknown> }[];
    duplicates: { checkId: string; invoiceId: string | null; checkedAt: string; validationStatus: string; match: "number" | "amount" }[];
    order: Record<string, unknown> | null;
    tolerance: { percent: string; amount: string };
    remembered: boolean;
  };
  supplierReport?: SupplierReport;
  disclaimer: string;
}
export interface InboundCheckSummary {
  id: string;
  object: "inbound_check";
  livemode: boolean;
  invoiceId: string | null;
  validationStatus: string;
  checksStatus: string;
  codes: string[];
  orderId: string | null;
  orderNumber: string | null;
  duplicateOf: string | null;
  resultStored: boolean;
  createdAt: string;
}
export interface PurchaseOrderLine {
  lineId?: string;
  itemId?: string;
  name?: string;
  quantity: string;
  unitPrice?: string;
  unitCode?: string;
}
export interface PurchaseOrder {
  id: string;
  object: "purchase_order";
  livemode: boolean;
  orderNumber: string;
  buyerReference: string | null;
  supplierVatId: string | null;
  supplierName: string | null;
  currency: string;
  netAmount: string | null;
  grossAmount: string | null;
  lines: PurchaseOrderLine[];
  status: "open" | "closed";
  createdAt: string;
  updatedAt: string;
  /** create only: false when replace overwrote an order */
  created?: boolean;
  /** get only: amounts invoiced so far */
  invoiced?: { invoices: number; netAmount: string; grossAmount: string };
}
/** Amounts and quantities as decimal strings or numbers; a line needs a lineId, itemId or name to be matched. */
export interface PurchaseOrderInput {
  orderNumber: string;
  /** ISO 4217 code */
  currency: string;
  buyerReference?: string;
  supplierVatId?: string;
  supplierName?: string;
  netAmount?: string | number;
  grossAmount?: string | number;
  status?: "open" | "closed";
  lines?: { lineId?: string; itemId?: string; name?: string; quantity: string | number; unitPrice?: string | number; unitCode?: string }[];
}
/** Result of a batch job (jobs.wait<BatchResult>(id)). */
export interface BatchResult {
  items: {
    index: number;
    filename: string | null;
    status: "valid" | "invalid" | "unsupported" | "error";
    id?: string;
    invoiceId?: string | null;
    summary?: Validation["summary"];
    findings?: Finding[];
    error?: { code: string; message: string };
  }[];
  summary: { total: number; valid: number; invalid: number; errors: number };
}
/** A Peppol participant id: EAS scheme code (4 digits, e.g. "0088", "0204", "9930") and value. */
export interface PeppolEndpoint {
  scheme: string;
  value: string;
}
export interface TestExpectation {
  status: "valid" | "invalid" | "unsupported";
  /** for invalid: the exact rule ids expected to fail (empty: any failure) */
  rules: string[];
}
/** { status, rules }, "valid" / "unsupported", rule ids expected to fail, or null (no expectation) */
export type ExpectationInput = TestExpectation | { status: "valid" | "unsupported" } | "valid" | "unsupported" | string[] | null;
export interface TestSetDocument {
  id: string;
  filename: string;
  mediaType: string;
  source: "upload" | "generated";
  generatedCase: string | null;
  expected: TestExpectation | null;
}
export interface TestSetSummary {
  id: string;
  name: string;
  description: string | null;
  documents: number;
  lastRun: { id: string; passed: boolean; createdAt: string } | null;
}
export interface TestSet extends Omit<TestSetSummary, "documents"> {
  documents: TestSetDocument[];
}
export interface TestSetRun {
  id: string;
  testSetId: string;
  testSetName: string;
  previousRunId: string | null;
  rules: string;
  compareRules: string | null;
  ruleset: string | null;
  passed: boolean;
  summary: {
    documents: number;
    passed: number;
    failed: number;
    noExpectation: number;
    errors: number;
    diff: { previousRunId: string | null; newFailures: number; fixed: number; changed: number; unchanged: number; newDocuments: number; removedDocuments: string[] };
    ruleSetChanges: number | null;
  };
  results: {
    documentId: string;
    filename: string;
    expected: TestExpectation | null;
    actual: { status: string; rules: string[]; warnings: string[]; findings: { severity: string; ruleId: string; message: string; line?: number }[]; error?: { code: string; message: string } };
    outcome: "passed" | "failed" | "no_expectation";
    missing: string[];
    unexpected: string[];
    diff: { change: "new_document" | "new_failures" | "fixed" | "changed" | "unchanged"; newFailures: string[]; fixed: string[]; previousStatus: string | null };
    compare?: { rules: string; status: string; failing: string[]; changed: boolean };
  }[];
  createdAt: string;
}

export interface Job<R = unknown> {
  id: string;
  object: "job";
  type: string;
  status: "queued" | "running" | "succeeded" | "failed";
  attempts?: number;
  /** batches: number of documents (only in the answer that queued the job) */
  items?: number;
  /** the operation's result once succeeded; { error } once failed */
  result?: R | { error?: { code: string; message: string; details?: unknown } } | null;
  error?: string | null;
  statusUrl?: string;
  createdAt: string;
  finishedAt?: string | null;
}
export interface WaitOptions {
  /** give up after this many milliseconds (default: the client's jobTimeoutMs, 300000) */
  timeoutMs?: number;
  /** first poll interval; doubles up to 5 s (default 1000) */
  intervalMs?: number;
}

export interface ValidateOptions {
  store?: boolean;
  /** pin the rule-set bundle, e.g. "2026-12" */
  rules?: string;
  /** add a signed validation receipt to the result */
  receipt?: boolean;
  /** signed Facturae files: false skips the OCSP / CRL request for the signing certificate */
  revocationCheck?: boolean;
  /** process as a background job; validate then returns the job instead of waiting */
  async?: boolean;
}

export interface Options {
  apiKey: string;
  /** default https://einvoiceengine.com */
  baseUrl?: string;
  /** language of explanations and suggestions */
  lang?: Lang;
  /** retries for 429 and 5xx (default 3) */
  retries?: number;
  /** how long validate/parse/convert wait for a background job (HTTP 202) to finish (default 300000 ms) */
  jobTimeoutMs?: number;
  fetch?: typeof fetch;
}

export class EInvoicingError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly details?: unknown,
    public readonly requestId?: string,
  ) {
    super(message);
    this.name = "EInvoicingError";
  }
}

/** A background job did not finish within the timeout; `jobId` can be polled later with jobs.get. */
export class EInvoicingJobTimeoutError extends EInvoicingError {
  constructor(public readonly jobId: string, timeoutMs: number) {
    super(0, "job_timeout", `Job ${jobId} did not finish within ${timeoutMs} ms; poll it with jobs.get("${jobId}").`, { jobId });
    this.name = "EInvoicingJobTimeoutError";
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const isBinary = (d: Document) => typeof d !== "string";
const bytes = (d: Document): Uint8Array => (typeof d === "string" ? new TextEncoder().encode(d) : d instanceof Uint8Array ? d : new Uint8Array(d));
const isPdf = (d: Document) => {
  const b = bytes(d);
  return b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46;
};
const b64 = (d: Document) => {
  const b = bytes(d);
  let s = "";
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
};
const asJsonDoc = (d: Document) => (isBinary(d) || isPdf(d) ? { document: b64(d), encoding: "base64" } : { document: d as string, encoding: "utf8" });
/** Raw body with the options in the query; JSON { document, encoding, ...extra } when an option is an object. */
const docInit = (d: Document, query: Record<string, string | number | boolean | undefined>, extra: Record<string, unknown> = {}) =>
  Object.values(extra).some((v) => v !== undefined) ? { json: { ...asJsonDoc(d), ...extra }, query } : { body: d, query };
const uuid = () => (globalThis.crypto?.randomUUID ? globalThis.crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`);

export class EInvoicing {
  private readonly base: string;
  private readonly f: typeof fetch;
  constructor(private readonly opts: Options) {
    if (!opts.apiKey) throw new Error("apiKey is required");
    this.base = (opts.baseUrl ?? "https://einvoiceengine.com").replace(/\/$/, "");
    this.f = opts.fetch ?? fetch;
  }

  /**
   * Low-level request; returns parsed JSON (or text for non-JSON responses).
   * `idempotent`: send a generated Idempotency-Key (only for endpoints that honour it);
   * `idempotencyKey`: send this key; `safe`: the POST has no side effects and may be retried;
   * `anonymous`: do not send the API key (the /public endpoints).
   */
  async request<T = unknown>(
    method: string,
    path: string,
    init: { query?: Record<string, string | number | boolean | undefined>; json?: unknown; body?: Document; contentType?: string; idempotent?: boolean; idempotencyKey?: string; safe?: boolean; anonymous?: boolean } = {},
  ): Promise<T> {
    const q = Object.entries(init.query ?? {}).filter(([, v]) => v !== undefined);
    const url = `${this.base}${path}${q.length ? `?${q.map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`).join("&")}` : ""}`;
    const headers: Record<string, string> = { "user-agent": "einvoiceengine-sdk/0.1" };
    if (!init.anonymous) headers.authorization = `Bearer ${this.opts.apiKey}`;
    if (this.opts.lang) headers["accept-language"] = this.opts.lang;
    let body: BodyInit | undefined;
    if (init.json !== undefined) {
      headers["content-type"] = "application/json";
      body = JSON.stringify(init.json);
    } else if (init.body !== undefined) {
      headers["content-type"] = init.contentType ?? (isPdf(init.body) ? "application/pdf" : "application/xml");
      body = bytes(init.body) as BodyInit;
    }
    // one key per call, reused by every retry of that call
    const key = init.idempotencyKey ?? (init.idempotent ? uuid() : undefined);
    if (key) headers["idempotency-key"] = key;
    // a 5xx or a lost connection may come after the server did the work: repeat only what is safe to repeat
    const repeatable = !!key || init.safe === true || ["GET", "HEAD", "PUT", "DELETE", "OPTIONS"].includes(method.toUpperCase());
    const retries = this.opts.retries ?? 3;
    for (let attempt = 0; ; attempt++) {
      let r: Response;
      try {
        r = await this.f(url, { method, headers, body });
      } catch (e) {
        if (repeatable && attempt < retries) {
          await sleep(2 ** attempt * 500);
          continue;
        }
        throw e;
      }
      const type = r.headers.get("content-type") ?? "";
      const data = type.includes("json") ? await r.json().catch(() => undefined) : await r.text();
      const e = (data as { error?: { code: string; message: string; details?: unknown; requestId?: string } } | undefined)?.error;
      // 429 is refused before any work; 409 idempotency_in_progress: the first attempt is still running
      const again = r.status === 429 || (r.status >= 500 && repeatable) || (r.status === 409 && !!key && e?.code === "idempotency_in_progress");
      if (again && attempt < retries) {
        const after = Number(r.headers.get("retry-after"));
        await sleep(Number.isFinite(after) && after > 0 ? after * 1000 : 2 ** attempt * 500);
        continue;
      }
      if (!r.ok) throw new EInvoicingError(r.status, e?.code ?? "http_error", e?.message ?? `HTTP ${r.status}`, e?.details, e?.requestId);
      return data as T;
    }
  }

  /** Background job by id (returned with HTTP 202 for large documents). */
  readonly jobs = {
    get: <R = unknown>(id: string) => this.request<Job<R>>("GET", `/v1/jobs/${encodeURIComponent(id)}`),
    /** Re-queue a failed job (scope keys:write). */
    retry: (id: string) => this.request<Job>("POST", `/v1/jobs/${encodeURIComponent(id)}/retry`),
    wait: <R = unknown>(id: string, o: WaitOptions = {}) => this.waitForJob<R>(id, o),
  };

  /**
   * Polls a job until it succeeded (returns its result) or failed (throws EInvoicingError with the
   * job's error code). Throws EInvoicingJobTimeoutError after `timeoutMs`.
   */
  async waitForJob<R = unknown>(id: string, o: WaitOptions = {}): Promise<R> {
    const timeoutMs = o.timeoutMs ?? this.opts.jobTimeoutMs ?? 300_000;
    const deadline = Date.now() + timeoutMs;
    let interval = o.intervalMs ?? 1000;
    for (;;) {
      const j = await this.jobs.get<R>(id);
      if (j.status === "succeeded") return j.result as R;
      if (j.status === "failed") {
        const e = (j.result as { error?: { code?: string; message?: string; details?: unknown } } | null | undefined)?.error;
        throw new EInvoicingError(422, e?.code ?? j.error ?? "job_failed", e?.message ?? `Job ${id} failed.`, { jobId: id, ...(e?.details !== undefined ? { details: e.details } : {}) });
      }
      const left = deadline - Date.now();
      if (left <= 0) throw new EInvoicingJobTimeoutError(id, timeoutMs);
      await sleep(Math.min(interval, left));
      interval = Math.min(interval * 2, 5000);
    }
  }

  /** Document calls answer 202 with a job for large documents; wait for it and return its result. */
  private async settled<T>(p: Promise<T | Job>, o: WaitOptions): Promise<T> {
    const r = await p;
    if (r && typeof r === "object" && (r as Job).object === "job" && typeof (r as Job).id === "string") return this.waitForJob<T>((r as Job).id, o);
    return r as T;
  }

  /**
   * Validate with the official rules of the detected format. `receipt`: add a signed validation receipt
   * (synchronous validations only); `revocationCheck: false`: skip the OCSP / CRL request for signed
   * Facturae files; `async: true`: queue a background job and return it without waiting (jobs.wait(id)).
   */
  validate(doc: Document, o: ValidateOptions & { async: true }): Promise<Job<Validation>>;
  validate(doc: Document, o?: ValidateOptions & { async?: false } & WaitOptions): Promise<Validation>;
  validate(doc: Document, o: ValidateOptions & WaitOptions): Promise<Validation | Job<Validation>>;
  validate(doc: Document, o: ValidateOptions & WaitOptions = {}): Promise<Validation | Job<Validation>> {
    const p = this.request<Validation | Job<Validation>>("POST", "/v1/invoices/validate", {
      body: doc,
      query: { store: o.store ?? false, rules: o.rules, receipt: o.receipt, revocationCheck: o.revocationCheck, async: o.async },
      idempotent: true,
    });
    return o.async ? p : this.settled<Validation>(p as Promise<Validation | Job>, o);
  }
  /** Parse into the EN 16931 JSON model. */
  parse(doc: Document, o: { store?: boolean } & WaitOptions = {}) {
    type Parsed = { invoice: Record<string, unknown>; detected: Validation["detected"]; warnings: unknown[] };
    return this.settled(this.request<Parsed | Job>("POST", "/v1/invoices/parse", { body: doc, query: { store: o.store ?? false }, idempotent: true }), o);
  }
  /**
   * Convert, e.g. target "cii", "ubl", "peppol-bis-billing", "zugferd-facturx" (document returned base64 for PDF).
   * `profile`: ZUGFeRD / Factur-X profile (target zugferd-facturx); `peppol`: participant ids replacing the seller
   * and buyer electronic addresses (target peppol-bis-billing), needed when the invoice has none or a non-EAS scheme.
   */
  convert(
    doc: Document,
    target: string,
    o: { allowDataLoss?: boolean; store?: boolean; profile?: "EN 16931" | "EXTENDED" | "XRECHNUNG"; peppol?: { sellerEndpoint?: PeppolEndpoint; buyerEndpoint?: PeppolEndpoint } } & WaitOptions = {},
  ) {
    type Converted = { document: string; target: { format: string; mediaType: string; encoding?: "base64"; profile?: string }; validation: Validation; dataLoss?: unknown };
    return this.settled(
      this.request<Converted | Job>("POST", "/v1/invoices/convert", {
        ...docInit(doc, { target, allowDataLoss: o.allowDataLoss, profile: o.profile, store: o.store ?? false }, { peppol: o.peppol }),
        idempotent: true,
      }),
      o,
    );
  }
  /** Create an invoice from canonical JSON. `rules` pins the rule-set bundle ("2026-12", "latest"). */
  generate(invoice: Record<string, unknown>, target: string, o: { profile?: string; rules?: string; store?: boolean } = {}) {
    return this.request<{ document: string; target: { format: string; mediaType: string; encoding?: "base64" }; validation: Validation }>("POST", "/v1/invoices/generate", {
      json: { invoice, target, profile: o.profile, rules: o.rules },
      query: { store: o.store ?? false },
      idempotent: true,
    });
  }
  /**
   * Business-level comparison (not billed): differences with a risk level each, both fingerprints, and whether
   * the change needs a new approval under `policy` (default exact-bytes: any byte change does).
   */
  compare(a: Document, b: Document, o: { policy?: ReapprovalPolicy } = {}) {
    return this.request<Comparison>("POST", "/v1/invoices/compare", { json: { a: asJsonDoc(a), b: asJsonDoc(b), policy: o.policy }, safe: true });
  }
  /**
   * SHA-256 of the exact bytes and a separate semantic fingerprint of the business content (not billed, nothing
   * stored). With expected values the result has `integrity`: whether the document matches them.
   */
  fingerprint(doc: Document, o: { expectedSha256?: string; expectedSemanticFingerprint?: string } = {}) {
    return this.request<InvoiceFingerprint>("POST", "/v1/invoices/fingerprint", { body: doc, query: { expectedSha256: o.expectedSha256, expectedSemanticFingerprint: o.expectedSemanticFingerprint }, safe: true });
  }
  /**
   * Is this exact document valid and approved for release? Validates it (billed like a validation) and verifies
   * the approval token against the SHA-256 of the same bytes. `consume` makes the approval single-use.
   */
  releaseCheck(doc: Document, o: { approval?: string; action?: string; destination?: string; consume?: boolean; store?: boolean } = {}) {
    return this.request<ReleaseReadiness>("POST", "/v1/invoices/release-check", {
      json: { ...asJsonDoc(doc), approval: o.approval, action: o.action, destination: o.destination, consume: o.consume, store: o.store ?? false },
      idempotent: true,
    });
  }
  /** Repair proposals for a rejected invoice (not billed). */
  analyze(doc: Document, rejectionMessage?: string) {
    return this.request<{ proposals: { id: string; ruleId: string; field: string; current: unknown; proposed?: unknown; category: string; confidence: string; explanation: string }[]; fixable: boolean }>(
      "POST",
      "/v1/invoices/fix/analyze",
      { json: { ...asJsonDoc(doc), message: rejectionMessage }, safe: true },
    );
  }
  /** Apply changes or accepted proposals; amounts, tax, bank details and party identifiers only with confirmAmounts after a person confirmed them. */
  fix(doc: Document, o: { changes?: { field: string; value: unknown }[]; accept?: string[]; applySafe?: boolean; confirmAmounts?: boolean; store?: boolean }) {
    return this.request<{ document: string; validation: Validation; applied: unknown[] }>("POST", "/v1/invoices/fix", {
      json: { ...asJsonDoc(doc), changes: o.changes, accept: o.accept, applySafe: o.applySafe, confirmAmounts: o.confirmAmounts },
      query: { store: o.store ?? false },
      idempotent: true,
    });
  }
  /** Synthetic test invoices (not billed). */
  testdata(target: string, cases?: string[]) {
    return this.request<{ cases: { name: string; filename: string; encoding: "utf8" | "base64"; document: string; expected: { status: string; rules: string[] }; actual: { status: string; rules: string[] }; matches: boolean }[] }>(
      "POST",
      "/v1/testdata",
      { json: { target, cases }, safe: true },
    );
  }
  explainRule(ruleId: string) {
    return this.request<{ ruleId: string; explanation: string; suggestion: string }>("GET", `/v1/rules/${encodeURIComponent(ruleId)}`);
  }
  formats() {
    return this.request<{ data: { id: string; name: string; support: string }[] }>("GET", "/v1/formats");
  }
  usage() {
    return this.request<Record<string, unknown>>("GET", "/v1/usage");
  }
  monitoring(days = 30) {
    return this.request<Record<string, unknown>>("GET", "/v1/monitoring", { query: { days } });
  }
  invoice(id: string) {
    return this.request<Record<string, unknown>>("GET", `/v1/invoices/${encodeURIComponent(id)}`);
  }
  /** Signed (HMAC) record of the latest stored validation of an invoice. */
  evidence(invoiceId: string) {
    return this.request<Record<string, unknown>>("GET", `/v1/invoices/${encodeURIComponent(invoiceId)}/evidence`);
  }
  /** Signed (Ed25519) receipt of the latest stored validation of an invoice. */
  receipt(invoiceId: string) {
    return this.request<ValidationReceipt>("GET", `/v1/invoices/${encodeURIComponent(invoiceId)}/receipt`);
  }
  /** Public keys of receipts and approval decisions, for checking a record offline (sent without the API key). */
  signingKeys() {
    return this.request<SigningKeys>("GET", "/public/signing-keys", { anonymous: true });
  }
  /** Check a validation receipt, approval decision or evidence record, exactly as it was returned (sent without the API key). */
  verifyRecord(record: object) {
    return this.request<EvidenceVerification>("POST", "/public/evidence/verify", { json: record, safe: true, anonymous: true });
  }
  /** Session for the embedded widget; call on your server and pass only `url` to the browser. */
  widgetSession(o: { origin: string; maxDocuments?: number; ttlMinutes?: number; lang?: Lang; accent?: string; theme?: "light" | "dark" | "auto" }) {
    return this.request<{ url: string; token: string; expiresAt: string }>("POST", "/v1/widget/sessions", { json: o });
  }
  /**
   * Incoming invoices (accounts payable). `check` runs the official validation plus duplicate and
   * purchase-order checks against your own data; it is billed as one validated document.
   */
  readonly inbound = {
    /**
     * `remember` (default true): keep keyed hashes for later duplicate checks; `tolerance`: for order amounts;
     * `supplierReport`: true, a language or { lang, share } adds what the supplier must change.
     */
    check: (doc: Document, o: { store?: boolean; remember?: boolean; tolerance?: { percent?: string | number; amount?: string | number }; supplierReport?: boolean | Lang | { lang?: Lang; share?: boolean } } = {}) =>
      this.request<InboundCheck>("POST", "/v1/invoices/inbound", {
        ...docInit(doc, { store: o.store ?? false, remember: o.remember }, { tolerance: o.tolerance, supplierReport: o.supplierReport || undefined }),
        idempotent: true,
      }),
    /** Recent checks, newest first (scope invoices:read). */
    list: (limit = 50) => this.request<{ data: InboundCheckSummary[] }>("GET", "/v1/inbound-checks", { query: { limit } }),
    /** One check; `result` is the full check only when the document was stored. */
    get: (id: string) => this.request<InboundCheckSummary & { result: InboundCheck | null }>("GET", `/v1/inbound-checks/${encodeURIComponent(id)}`),
  };

  /** Purchase orders that inbound.check matches by the invoice's order reference. */
  readonly purchaseOrders = {
    list: (o: { q?: string; status?: "open" | "closed"; limit?: number } = {}) => this.request<{ data: PurchaseOrder[]; total: number }>("GET", "/v1/purchase-orders", { query: o }),
    /** `replace` overwrites an order with the same number; without it that is a 409. */
    create: (order: PurchaseOrderInput, o: { replace?: boolean } = {}) => this.request<PurchaseOrder>("POST", "/v1/purchase-orders", { json: { ...order, replace: o.replace }, idempotent: true }),
    /** CSV import, upsert by order number; one row per order or per order line. */
    importCsv: (csv: string) =>
      this.request<{ orders: number; created: number; updated: number; skipped: { orderNumber: string | null; rows: number[]; error: string }[] }>("POST", "/v1/purchase-orders/import", { json: { csv } }),
    get: (id: string) => this.request<PurchaseOrder>("GET", `/v1/purchase-orders/${encodeURIComponent(id)}`),
    delete: (id: string) => this.request<void>("DELETE", `/v1/purchase-orders/${encodeURIComponent(id)}`),
  };

  /** Approvals signed by an approval provider registered for the account. */
  readonly approvals = {
    /**
     * Does the approval token apply to this exact document, action and destination? Send `document` (the hash
     * is computed from its bytes) or, less safely, `documentSha256`. Not billed. `consume` makes it single-use.
     */
    verify: (o: { document?: Document; documentSha256?: string; approval?: string; action?: string; destination?: string; consume?: boolean }) =>
      this.request<ApprovalDecision>("POST", "/v1/approvals/verify", {
        json: { ...(o.document !== undefined ? asJsonDoc(o.document) : { documentSha256: o.documentSha256 }), approval: o.approval, action: o.action, destination: o.destination, consume: o.consume },
        idempotent: true,
      }),
    /** Every later check of the approval answers APPROVAL_REVOKED (scope approvals:admin). */
    revoke: (o: { providerId: string; ref: string; reason?: string }) => this.request<{ providerId: string; ref: string; revokedAt: string }>("POST", "/v1/approvals/revoke", { json: o }),
  };

  /** Validate up to 50 documents in one background job (Growth plan). Result: jobs.wait<BatchResult>(job.id). */
  readonly batches = {
    create: (documents: { document: Document; filename?: string }[]) =>
      this.request<Job<BatchResult>>("POST", "/v1/batches", {
        json: { operation: "validate", documents: documents.map((d) => ({ filename: d.filename, ...asJsonDoc(d.document) })) },
        idempotent: true,
      }),
  };

  /**
   * Stored test sets for regression testing (scope `validate`; a CI key works). A run checks every
   * document against its expected result and against the previous run; it is billed like validating
   * the documents one by one with the same key.
   */
  readonly testSets = {
    list: () => this.request<{ data: TestSetSummary[] }>("GET", "/v1/test-sets"),
    create: (s: { name: string; description?: string }) => this.request<TestSet>("POST", "/v1/test-sets", { json: s }),
    get: (id: string) => this.request<TestSet>("GET", `/v1/test-sets/${encodeURIComponent(id)}`),
    delete: (id: string) => this.request<void>("DELETE", `/v1/test-sets/${encodeURIComponent(id)}`),
    /** Upload documents; `expected` is "valid", an array of rule ids expected to fail, or { status, rules }. */
    addDocuments: (id: string, docs: { filename: string; document: Document; expected?: ExpectationInput }[]) =>
      this.request<{ added: number; documentIds: string[]; set: TestSet }>("POST", `/v1/test-sets/${encodeURIComponent(id)}/documents`, {
        json: { documents: docs.map((d) => ({ filename: d.filename, expected: d.expected, ...asJsonDoc(d.document) })) },
      }),
    /** Add synthetic invoices from the test-data generator; their expectation is the official result at generation. */
    generate: (id: string, target: string, cases?: string[]) =>
      this.request<{ added: number; documentIds: string[]; set: TestSet }>("POST", `/v1/test-sets/${encodeURIComponent(id)}/documents`, { json: { generate: { target, cases } } }),
    removeDocument: (id: string, documentId: string) => this.request<void>("DELETE", `/v1/test-sets/${encodeURIComponent(id)}/documents/${encodeURIComponent(documentId)}`),
    setExpectation: (id: string, documentId: string, expected: ExpectationInput) =>
      this.request<TestSetDocument>("PATCH", `/v1/test-sets/${encodeURIComponent(id)}/documents/${encodeURIComponent(documentId)}`, { json: { expected } }),
    /** Take the expectations from a run's results (default: the latest run). */
    acceptResults: (id: string, o: { runId?: string; documentIds?: string[] } = {}) =>
      this.request<{ updated: number; runId: string; set: TestSet }>("POST", `/v1/test-sets/${encodeURIComponent(id)}/expectations/accept`, { json: o }),
    run: (id: string, o: { rules?: string; compareRules?: string } = {}) => this.request<TestSetRun>("POST", `/v1/test-sets/${encodeURIComponent(id)}/runs`, { json: o, idempotent: true }),
    runs: (id: string, limit = 20) => this.request<{ data: Omit<TestSetRun, "results" | "testSetName">[] }>("GET", `/v1/test-sets/${encodeURIComponent(id)}/runs`, { query: { limit } }),
    getRun: (id: string, runId: string) => this.request<TestSetRun>("GET", `/v1/test-sets/${encodeURIComponent(id)}/runs/${encodeURIComponent(runId)}`),
    /** Markdown summary of a run (for CI job summaries and pull-request comments). */
    runMarkdown: (id: string, runId: string) => this.request<string>("GET", `/v1/test-sets/${encodeURIComponent(id)}/runs/${encodeURIComponent(runId)}`, { query: { format: "markdown" } }),
  };

  /** Partner API (key with the `partner` scope). */
  readonly partner = {
    createCustomer: (c: { name: string; externalRef?: string; monthlyDocumentLimit?: number | null }) => this.request<{ id: string }>("POST", "/v1/partner/customers", { json: c }),
    customers: () => this.request<{ data: unknown[] }>("GET", "/v1/partner/customers"),
    createCustomerKey: (id: string, k: { name?: string; livemode?: boolean; scopes?: string[] } = {}) => this.request<{ secret: string }>("POST", `/v1/partner/customers/${encodeURIComponent(id)}/keys`, { json: k }),
    usage: (period?: string) => this.request<{ data: unknown[] }>("GET", "/v1/partner/usage", { query: { period } }),
  };
}
