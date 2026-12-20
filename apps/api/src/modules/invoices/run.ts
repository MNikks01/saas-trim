import type { Metrics } from "../../lib/metrics.js";
import { backoffMs } from "../../lib/retry.js";
import { LlmError, type Llm } from "../llm/claude.js";
import { findPrinted, onlyPrinted, toData, wrapLines, type Printed } from "./extract.js";
import { PdfError, pdfText } from "./pdf.js";
import { DuplicateInvoice, type InvoiceJob, type InvoiceRepository, type Outcome } from "./repository.js";

export interface RunDeps {
  repo: InvoiceRepository;
  llm: Llm;
  metrics: Metrics;
  log: { warn(o: object, msg: string): void };
  maxAttempts: number;
  signal?: AbortSignal;
  random?: () => number;
}

const failed = (problem: string, text: string | null): Outcome => ({
  status: "failed",
  problems: [problem],
  readBy: null,
  text,
  data: null,
});

/** Parser first. Claude is asked only when the parser leaves something open, and only for what the parser did not find. */
async function read(job: InvoiceJob, deps: RunDeps): Promise<Outcome> {
  let text = job.text;
  if (text === null) {
    if (!job.pdf) return failed("The file is gone", null);
    try {
      text = await pdfText(job.pdf);
    } catch (err) {
      if (err instanceof PdfError) return failed(err.message, null);
      throw err;
    }
  }
  text = wrapLines(text);
  if (text.length < 20) return failed("The PDF holds no text. It may be a scan: upload the invoice from the tool's billing page", text);

  const printed = findPrinted(text);
  const parsed = toData(text, printed);
  if (parsed.problems.length === 0) return { status: "ready", problems: [], readBy: "parser", text, data: parsed.data };
  if (!deps.llm.enabled) return { status: "review", problems: parsed.problems, readBy: "parser", text, data: parsed.data };

  let answer: Printed;
  try {
    const page = text;
    answer = await deps.metrics.track("anthropic", () => deps.llm.readInvoice(page, deps.signal));
    deps.metrics.llmCalls.inc({ status: "ok" });
  } catch (err) {
    deps.metrics.llmCalls.inc({ status: "failed" });
    if (err instanceof LlmError && err.retryable && job.attempts < deps.maxAttempts) throw err;
    return { status: "review", problems: parsed.problems, readBy: "parser", text, data: parsed.data };
  }
  const checked = onlyPrinted(text, answer);
  deps.metrics.llmFieldsRejected.inc(Object.entries(answer).filter(([k, v]) => v && !checked[k as keyof Printed]).length);
  const found = Object.fromEntries(Object.entries(checked).filter(([, v]) => v)) as Printed;
  // Amounts belong together: taking the total from one reader and the tax from the other could mix two tables.
  const { data, problems } = toData(text, { ...printed, ...found });
  return { status: problems.length ? "review" : "ready", problems, readBy: "claude", text, data };
}

export async function runInvoice(job: InvoiceJob, deps: RunDeps): Promise<void> {
  let outcome: Outcome;
  try {
    // A job that keeps dying, for example by taking the process down, must not be tried forever.
    outcome = job.attempts > deps.maxAttempts ? failed("The file could not be read after several tries", null) : await read(job, deps);
  } catch (err) {
    const stopping = deps.signal?.aborted ?? false;
    deps.log.warn({ err, invoiceId: job.id, attempt: job.attempts }, stopping ? "stopped, back in the queue" : "will retry");
    await deps.repo.retry(job, stopping ? 0 : backoffMs(job.attempts, deps.random));
    return;
  }
  try {
    if (!(await deps.repo.finish(job, outcome))) return;
  } catch (err) {
    if (!(err instanceof DuplicateInvoice)) throw err;
    const { number, vendor } = outcome.data!;
    outcome = { ...failed(`Invoice ${number} from ${vendor} is already there`, outcome.text), data: outcome.data };
    await deps.repo.finish(job, outcome);
  }
  deps.metrics.invoices.inc({ status: outcome.status, by: outcome.readBy ?? "none" });
}
