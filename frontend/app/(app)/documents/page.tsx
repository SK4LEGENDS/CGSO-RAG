"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { ArrowLeft, FileUp, ShieldAlert } from "lucide-react";
import { Logo } from "@/components/layout/logo";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { apiBaseUrl, isRemoteEnabled } from "@/lib/chat/remote-engine";

const ACCEPT = ".pdf,.docx,.pptx,.html,.htm,.txt,.md,.csv,.xlsx,.png,.jpg,.jpeg";
const MAX_MB = 50;

interface IngestReport {
  source: string;
  kind: string;
  blocks: number;
  chunks: number;
  quarantined: Record<string, number>;
  metadataStripped: boolean;
}

interface SourceRow {
  source: string;
  origin: string;
  chunks: number;
  timestamp: string;
}

interface SecurityRow {
  logId: string;
  document: string;
  flagType: string;
  flaggedText: string;
  actionTaken: string;
  timestamp: string;
}

async function readJson<T>(response: Response): Promise<T> {
  const body = (await response.json().catch(() => ({}))) as { detail?: unknown } & T;
  if (!response.ok) {
    const detail = typeof body.detail === "string" ? body.detail : `Request failed (${response.status})`;
    throw new Error(detail);
  }
  return body;
}

export default function DocumentsPage() {
  const remote = isRemoteEnabled();
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [report, setReport] = useState<IngestReport | null>(null);
  const [sources, setSources] = useState<SourceRow[]>([]);
  const [security, setSecurity] = useState<SecurityRow[]>([]);

  const refresh = useCallback(async () => {
    if (!remote) return;
    try {
      const [sourceBody, securityBody] = await Promise.all([
        fetch(`${apiBaseUrl()}/sources`).then((r) => readJson<{ sources: SourceRow[] }>(r)),
        fetch(`${apiBaseUrl()}/security/log?limit=50`).then((r) =>
          readJson<{ entries: SecurityRow[] }>(r),
        ),
      ]);
      setSources(sourceBody.sources);
      setSecurity(securityBody.entries);
    } catch (refreshError) {
      setError(refreshError instanceof Error ? refreshError.message : "Could not load the index.");
    }
  }, [remote]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  async function upload(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formElement = event.currentTarget; // captured now: React clears currentTarget after the first await
    if (!file || busy) return;
    if (file.size > MAX_MB * 1024 * 1024) {
      setError(`That file is larger than ${MAX_MB} MB.`);
      return;
    }
    setBusy(true);
    setError(null);
    setReport(null);
    try {
      const form = new FormData();
      form.append("file", file);
      const response = await fetch(`${apiBaseUrl()}/ingest`, { method: "POST", body: form });
      setReport(await readJson<IngestReport>(response));
      setFile(null);
      formElement.reset();
      await refresh();
    } catch (uploadError) {
      setError(uploadError instanceof Error ? uploadError.message : "Upload failed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex min-h-dvh flex-col bg-cream">
      <header className="border-b border-navy/10 bg-cream/80 backdrop-blur">
        <div className="mx-auto flex h-[68px] max-w-3xl items-center justify-between px-5 sm:px-8">
          <Logo />
          <Link
            href="/chat"
            className="inline-flex items-center gap-1.5 text-xs text-navy/60 transition-colors hover:text-navy"
          >
            <ArrowLeft aria-hidden="true" className="size-3.5" />
            Back to workspace
          </Link>
        </div>
      </header>

      <main className="mx-auto w-full max-w-3xl flex-1 space-y-6 px-5 py-12 sm:px-8">
        <div>
          <h1 className="font-display text-3xl font-semibold tracking-tight text-navy">Documents</h1>
          <p className="mt-2 text-sm text-navy/60">
            Add documents to the index. Each one is checked before it is searchable, and anything
            suspicious is quarantined instead of indexed.
          </p>
        </div>

        {!remote ? (
          <Card>
            <CardContent>
              <p className="text-sm text-navy/70">
                Document upload needs the Pluto API. Set <code className="font-mono">NEXT_PUBLIC_API_BASE_URL</code>{" "}
                in <code className="font-mono">frontend/.env.local</code> and restart the web app.
              </p>
            </CardContent>
          </Card>
        ) : (
          <Card>
            <CardHeader>
              <CardTitle>Upload a document</CardTitle>
              <CardDescription>
                PDF, DOCX, PPTX, HTML, TXT, MD, CSV, XLSX, PNG or JPG, up to {MAX_MB} MB. Uploading the same
                file name again replaces its earlier content.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <form onSubmit={upload} className="flex flex-col gap-4 sm:flex-row sm:items-center">
                <input
                  type="file"
                  accept={ACCEPT}
                  aria-label="Document to upload"
                  disabled={busy}
                  onChange={(event) => setFile(event.target.files?.[0] ?? null)}
                  className="text-sm text-navy file:mr-4 file:rounded-full file:border-0 file:bg-navy/[0.06] file:px-4 file:py-2 file:text-sm file:font-medium file:text-navy"
                />
                <Button type="submit" disabled={!file || busy} size="md">
                  <FileUp aria-hidden="true" className="size-4" />
                  {busy ? "Indexing…" : "Upload and index"}
                </Button>
              </form>

              {error ? (
                <p role="alert" className="mt-4 text-sm text-coral-deep">
                  {error}
                </p>
              ) : null}

              {report ? (
                <div className="mt-5 rounded-xl border border-bone/80 bg-cream/60 p-4 text-sm text-navy">
                  <p className="font-medium">Indexed {report.source}</p>
                  <p className="mt-1 text-navy/70">
                    {report.chunks} searchable chunks from {report.blocks} content blocks.
                    {report.metadataStripped ? " Document metadata was removed." : ""}
                  </p>
                  {Object.keys(report.quarantined).length > 0 ? (
                    <p className="mt-2 text-coral-deep">
                      Quarantined:{" "}
                      {Object.entries(report.quarantined)
                        .map(([flag, count]) => `${count} × ${flag}`)
                        .join(", ")}
                    </p>
                  ) : null}
                </div>
              ) : null}
            </CardContent>
          </Card>
        )}

        {remote ? (
          <Card>
            <CardHeader>
              <CardTitle>Indexed sources</CardTitle>
              <CardDescription>
                {sources.length === 0
                  ? "Nothing is indexed yet."
                  : `${sources.length} documents, ${sources.reduce((sum, s) => sum + s.chunks, 0)} chunks.`}
              </CardDescription>
            </CardHeader>
            <CardContent>
              <ul className="divide-y divide-bone/70">
                {sources.map((source) => (
                  <li key={`${source.origin}:${source.source}`} className="flex items-center justify-between gap-4 py-2.5 text-sm">
                    <span className="truncate text-navy">{source.source}</span>
                    <span className="shrink-0 text-xs text-ink-muted">
                      {source.origin} · {source.chunks} chunks
                    </span>
                  </li>
                ))}
              </ul>
            </CardContent>
          </Card>
        ) : null}

        {remote ? (
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <ShieldAlert aria-hidden="true" className="size-4 text-coral-deep" />
                Security log
              </CardTitle>
              <CardDescription>Blocks that were quarantined, and metadata that was removed.</CardDescription>
            </CardHeader>
            <CardContent>
              {security.length === 0 ? (
                <p className="text-sm text-ink-muted">No flags so far.</p>
              ) : (
                <ul className="divide-y divide-bone/70">
                  {security.map((entry) => (
                    <li key={entry.logId} className="py-2.5 text-sm">
                      <p className="text-navy">
                        <span className="font-medium">{entry.flagType}</span> in {entry.document}
                        <span className="text-ink-muted"> · {entry.actionTaken}</span>
                      </p>
                      <p className="mt-1 truncate text-xs text-ink-muted">{entry.flaggedText}</p>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>
        ) : null}
      </main>
    </div>
  );
}
