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

/** What `/ingest` reports for one indexed document. */
export interface IngestReport {
  source: string;
  kind: string;
  blocks: number;
  chunks: number;
  quarantined: Record<string, number>;
  metadataStripped: boolean;
}

/**
 * Upload one file to `/ingest`, reporting upload progress (0 to 1). `fetch` cannot report
 * upload progress, so this uses XMLHttpRequest. Resolves once the backend has indexed the file.
 */
export function uploadWithProgress(
  url: string,
  file: File,
  onProgress: (fraction: number) => void,
): Promise<IngestReport> {
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open("POST", url);
    request.responseType = "json";
    request.upload.onprogress = (event) => {
      if (event.lengthComputable) onProgress(event.loaded / event.total);
    };
    request.onload = () => {
      const body = request.response as (IngestReport & { detail?: unknown }) | null;
      if (request.status >= 200 && request.status < 300 && body) resolve(body);
      else reject(new Error(typeof body?.detail === "string" ? body.detail : `Upload failed (${request.status})`));
    };
    request.onerror = () => reject(new Error("The API could not be reached."));
    const form = new FormData();
    form.append("file", file);
    request.send(form);
  });
}
