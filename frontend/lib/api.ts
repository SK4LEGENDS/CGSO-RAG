/** Shared helpers for calling the FastAPI backend outside the chat stream. */

/** File types the backend ingest pipeline accepts (`/ingest`). */
export const ACCEPTED_TYPES = ".pdf,.docx,.pptx,.html,.htm,.txt,.md,.csv,.xlsx,.png,.jpg,.jpeg";

/** Upload size limit, matching `ingest.max_upload_mb` in the backend config. */
export const MAX_UPLOAD_MB = 50;

/** Parse a JSON response, turning a non-2xx status into an Error carrying FastAPI's `detail`. */
export async function readJson<T>(response: Response): Promise<T> {
  const body = (await response.json().catch(() => ({}))) as { detail?: unknown } & T;
  if (!response.ok) {
    const detail = typeof body.detail === "string" ? body.detail : `Request failed (${response.status})`;
    throw new Error(detail);
  }
  return body;
}

/** How the backend read one page: from its text layer, by OCR, both, or nothing found. */
export interface PageReport {
  page: number;
  origin: "text" | "ocr" | "mixed" | "empty";
  textCells: number;
  ocrCells: number;
  ocrConfidence: number | null;
}

/** What the backend reports for one indexed document. */
export interface IngestReport {
  source: string;
  kind: string;
  blocks: number;
  chunks: number;
  quarantined: Record<string, number>;
  metadataStripped: boolean;
  pages: PageReport[];
  ocrPages: number;
  /** Content read another way, e.g. a scanner's text layer replaced by fresh OCR. */
  replaced: Record<string, number>;
  /** Pages a person should check: low OCR confidence, or no text found. */
  warnings: string[];
}

/** One step of an upload: sending the bytes, then the backend reading and indexing them. */
export interface IngestProgress {
  phase: "uploading" | "processing";
  /** Overall progress of the current phase, 0 to 1. */
  fraction: number;
  /** Backend stage while processing, e.g. "reading pages". */
  stage?: string;
  done?: number;
  total?: number;
}

interface IngestJobState {
  jobId: string;
  status: "queued" | "running" | "done" | "failed";
  stage: string;
  done: number;
  total: number;
  progress: number;
  report: IngestReport | null;
  error: string | null;
}

const POLL_MS = 700;

/**
 * Upload one file to `/ingest/jobs` and follow the job until the document is indexed.
 * The upload uses XMLHttpRequest because `fetch` cannot report upload progress; the
 * backend's reading (layout, tables, OCR) is then polled, since a scan takes seconds a page.
 */
export function ingestWithProgress(
  baseUrl: string,
  file: File,
  onProgress: (progress: IngestProgress) => void,
): Promise<IngestReport> {
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open("POST", `${baseUrl}/ingest/jobs`);
    request.responseType = "json";
    request.upload.onprogress = (event) => {
      if (event.lengthComputable) onProgress({ phase: "uploading", fraction: event.loaded / event.total });
    };
    request.onload = () => {
      const body = request.response as (IngestJobState & { detail?: unknown }) | null;
      if (request.status >= 200 && request.status < 300 && body?.jobId) {
        onProgress({ phase: "processing", fraction: 0, stage: "queued" });
        followJob(baseUrl, body.jobId, onProgress).then(resolve, reject);
      } else {
        reject(new Error(typeof body?.detail === "string" ? body.detail : `Upload failed (${request.status})`));
      }
    };
    request.onerror = () => reject(new Error("The API could not be reached."));
    const form = new FormData();
    form.append("file", file);
    request.send(form);
  });
}

async function followJob(
  baseUrl: string,
  jobId: string,
  onProgress: (progress: IngestProgress) => void,
): Promise<IngestReport> {
  let misses = 0;
  for (;;) {
    let job: IngestJobState;
    try {
      job = await readJson<IngestJobState>(await fetch(`${baseUrl}/ingest/jobs/${jobId}`));
      misses = 0;
    } catch (error) {
      // A brief network blip should not fail an upload that is still being read.
      if (++misses >= 5) throw error instanceof Error ? error : new Error("Lost track of the upload.");
      await new Promise((done) => setTimeout(done, POLL_MS * 2));
      continue;
    }
    if (job.status === "done" && job.report) return job.report;
    if (job.status === "failed") throw new Error(job.error ?? "The document could not be read.");
    onProgress({ phase: "processing", fraction: job.progress, stage: job.stage, done: job.done, total: job.total });
    await new Promise((done) => setTimeout(done, POLL_MS));
  }
}
