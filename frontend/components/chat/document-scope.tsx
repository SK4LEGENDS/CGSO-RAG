"use client";

import { useEffect, useRef, useState, type DragEvent } from "react";
import { FaCloudUploadAlt, FaFileAlt, FaFileExcel, FaFileImage, FaFilePdf, FaFileWord, FaSpinner, FaTimes } from "react-icons/fa";
import { Loader2, Paperclip, X } from "lucide-react";
import { apiBaseUrl } from "@/lib/chat/remote-engine";
import { ACCEPTED_TYPES, MAX_UPLOAD_MB } from "@/lib/api";
import { cn } from "@/lib/cn";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { useToast } from "@/components/ui/toast";
import { Tooltip } from "@/components/ui/tooltip";

/*
 * Uploading documents into the chat. The empty chat shows the full uploader (a drop zone beside
 * a list of files with progress bars); the message box keeps a paperclip and a chip per document.
 * Files go to /ingest one at a time, since the backend embeds on one GPU and parallel uploads only
 * queue up there. Each indexed document joins this chat's scope as soon as it is ready.
 */

const FORMATS = ACCEPTED_TYPES.split(",").map((format) => format.replace(".", ""));
const FORMAT_SET = new Set(FORMATS);

/** Bytes on the wire fill the bar to here; the rest is the server parsing and embedding. */
const SENT = 70;

type Status = "waiting" | "uploading" | "indexing" | "done" | "failed";

interface UploadItem {
  id: string;
  name: string;
  /** The document name the backend stored it under, once indexed. */
  source?: string;
  size: string;
  extension: string;
  progress: number;
  status: Status;
  detail?: string;
}

function formatSize(bytes: number) {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

const extensionOf = (name: string) => name.split(".").pop()?.toLowerCase() ?? "";

function FileIcon({ extension, className }: { extension: string; className?: string }) {
  const Icon = ["jpg", "jpeg", "png"].includes(extension)
    ? FaFileImage
    : ["doc", "docx"].includes(extension)
      ? FaFileWord
      : extension === "pdf"
        ? FaFilePdf
        : ["xlsx", "csv"].includes(extension)
          ? FaFileExcel
          : FaFileAlt;
  return <Icon aria-hidden="true" className={className} />;
}

/** POST one file to /ingest, reporting upload progress from 0 to 1. */
function ingest(file: File, onProgress: (fraction: number) => void, signal: { xhr?: XMLHttpRequest }) {
  return new Promise<{ source: string; chunks: number }>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    signal.xhr = xhr;
    xhr.open("POST", `${apiBaseUrl()}/ingest`);
    xhr.responseType = "json";
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) onProgress(event.loaded / event.total);
    };
    xhr.onload = () => {
      const body = (xhr.response ?? {}) as { source?: string; chunks?: number; detail?: unknown };
      if (xhr.status >= 200 && xhr.status < 300 && body.source) {
        resolve({ source: body.source, chunks: body.chunks ?? 0 });
      } else {
        reject(new Error(typeof body.detail === "string" ? body.detail : `Upload failed (${xhr.status})`));
      }
    };
    xhr.onerror = () => reject(new Error("Could not reach the CGSO-RAG API"));
    xhr.onabort = () => reject(new Error("Cancelled"));
    const form = new FormData();
    form.append("file", file);
    xhr.send(form);
  });
}

function useUploads(selected: string[], onChange: (next: string[]) => void) {
  const [items, setItems] = useState<UploadItem[]>([]);
  const toast = useToast();
  const scopeRef = useRef(selected);
  scopeRef.current = selected;
  const queue = useRef<{ id: string; file: File }[]>([]);
  const running = useRef(false);
  const current = useRef<{ id?: string; xhr?: XMLHttpRequest }>({});

  const patch = (id: string, next: Partial<UploadItem>) =>
    setItems((previous) => previous.map((item) => (item.id === id ? { ...item, ...next } : item)));

  // While the server indexes, creep the bar towards (never onto) the end.
  const indexing = items.some((item) => item.status === "indexing");
  useEffect(() => {
    if (!indexing) return undefined;
    const timer = window.setInterval(() => {
      setItems((previous) =>
        previous.map((item) =>
          item.status === "indexing" ? { ...item, progress: item.progress + (97 - item.progress) * 0.06 } : item,
        ),
      );
    }, 400);
    return () => window.clearInterval(timer);
  }, [indexing]);

  async function drain() {
    if (running.current) return;
    running.current = true;
    let ready = 0;
    let failed = 0;
    while (queue.current.length > 0) {
      const { id, file } = queue.current.shift()!;
      current.current = { id };
      patch(id, { status: "uploading", progress: 2 });
      try {
        const report = await ingest(
          file,
          (fraction) => {
            patch(id, fraction >= 1 ? { status: "indexing", progress: SENT } : { progress: Math.max(2, fraction * SENT) });
          },
          current.current,
        );
        const scope = scopeRef.current;
        if (!scope.includes(report.source)) {
          scopeRef.current = [...scope, report.source];
          onChange(scopeRef.current);
        }
        patch(id, { status: "done", progress: 100, source: report.source, name: report.source, detail: `${report.chunks} chunks` });
        ready += 1;
      } catch (error) {
        const message = error instanceof Error ? error.message : "Upload failed";
        if (message !== "Cancelled") {
          patch(id, { status: "failed", progress: 100, detail: message });
          failed += 1;
        }
      }
    }
    current.current = {};
    running.current = false;
    if (ready > 0) {
      toast({
        title: ready === 1 ? "1 document is ready" : `${ready} documents are ready`,
        description: "This chat will answer from them.",
        tone: "success",
      });
    }
    if (failed > 0) toast({ title: failed === 1 ? "1 file failed to upload" : `${failed} files failed to upload`, tone: "error" });
  }

  function add(files: File[]) {
    if (files.length === 0) return;
    const fresh: UploadItem[] = files.map((file, index) => {
      const extension = extensionOf(file.name);
      const id = `${Date.now()}-${index}-${file.name}`;
      const problem = !FORMAT_SET.has(extension)
        ? "This format is not supported"
        : file.size > MAX_UPLOAD_MB * 1024 * 1024
          ? `Over ${MAX_UPLOAD_MB} MB`
          : null;
      if (!problem) queue.current.push({ id, file });
      return {
        id,
        name: file.name,
        size: formatSize(file.size),
        extension,
        progress: problem ? 100 : 0,
        status: problem ? "failed" : "waiting",
        detail: problem ?? undefined,
      };
    });
    setItems((previous) => [...previous, ...fresh]);
    void drain();
  }

  /** Cancel a pending upload, or take a finished document back out of this chat. */
  function remove(id: string) {
    const item = items.find((entry) => entry.id === id);
    queue.current = queue.current.filter((entry) => entry.id !== id);
    if (current.current.id === id) current.current.xhr?.abort();
    if (item?.source) onChange(scopeRef.current.filter((source) => source !== item.source));
    setItems((previous) => previous.filter((entry) => entry.id !== id));
  }

  const busy = items.some((item) => item.status === "waiting" || item.status === "uploading" || item.status === "indexing");
  return { items, busy, add, remove };
}

function HiddenInput({
  inputRef,
  onFiles,
}: {
  inputRef: React.RefObject<HTMLInputElement | null>;
  onFiles: (files: File[]) => void;
}) {
  return (
    <input
      ref={inputRef}
      type="file"
      multiple
      accept={ACCEPTED_TYPES}
      className="sr-only"
      tabIndex={-1}
      aria-hidden="true"
      onChange={(event) => {
        const files = Array.from(event.target.files ?? []);
        event.target.value = "";
        onFiles(files);
      }}
    />
  );
}

const STATUS_TEXT: Record<Status, string> = {
  waiting: "Waiting",
  uploading: "Uploading",
  indexing: "Indexing",
  done: "",
  failed: "",
};

/** The empty-chat uploader: a drop zone beside the list of files and their progress. */
export function UploadDropzone({
  selected,
  onChange,
  disabled = false,
}: {
  selected: string[];
  onChange: (next: string[]) => void;
  disabled?: boolean;
}) {
  const { items, busy, add, remove } = useUploads(selected, onChange);
  const [dragging, setDragging] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const onDrop = (event: DragEvent) => {
    event.preventDefault();
    setDragging(false);
    if (!disabled) add(Array.from(event.dataTransfer.files));
  };

  return (
    <Card className="w-full text-left shadow-[var(--shadow-lift)]">
      <CardHeader className="px-5 pt-4">
        <CardTitle className="font-display text-lg font-semibold">Upload documents</CardTitle>
      </CardHeader>

      <CardContent className="grid gap-5 p-5 pt-3 sm:grid-cols-[1.08fr_1fr]">
        <div>
          <div className="mb-2 text-sm font-semibold text-navy">Add files</div>
          <div
            role="presentation"
            onClick={() => !disabled && inputRef.current?.click()}
            onDragEnter={(event) => {
              event.preventDefault();
              if (!disabled) setDragging(true);
            }}
            onDragOver={(event) => event.preventDefault()}
            onDragLeave={(event) => {
              if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false);
            }}
            onDrop={onDrop}
            className={cn(
              "flex h-40 w-full cursor-pointer flex-col items-center [@media(max-height:620px)]:h-32 justify-center rounded-xl border border-dashed px-4 text-center transition-colors",
              dragging ? "border-coral bg-coral/10" : "border-bone bg-cream/50 hover:border-coral/60",
              disabled && "pointer-events-none opacity-60",
            )}
          >
            <FaCloudUploadAlt aria-hidden="true" className="mb-2 size-10 text-navy/20" />
            <span className="text-base text-navy">Drag files to upload</span>
            <span className="my-2.5 flex items-center gap-3 text-xs italic text-ink-muted before:h-px before:w-10 before:bg-bone after:h-px after:w-10 after:bg-bone">
              or select files
            </span>
            <Button
              size="sm"
              variant="secondary"
              disabled={disabled}
              onClick={(event) => {
                event.stopPropagation();
                inputRef.current?.click();
              }}
              className="px-7"
            >
              Choose files
            </Button>
          </div>
          <HiddenInput inputRef={inputRef} onFiles={add} />
          <div className="mt-1.5 text-[11px] leading-snug text-ink-muted">
            <p>
              {FORMATS.join(", ")} · up to {MAX_UPLOAD_MB} MB each
            </p>
          </div>
        </div>

        <div className={cn("min-w-0", items.length === 0 && "hidden sm:block")}>
          <div className="mb-2 flex items-center gap-2 text-sm font-semibold text-navy">
            {busy ? <FaSpinner aria-hidden="true" className="size-3.5 animate-spin text-ink-muted" /> : null}
            <span>{busy ? "Uploading…" : "Files"}</span>
          </div>

          {items.length > 0 ? (
            <ul aria-label="Uploads" aria-live="polite" className="scroll-region h-40 space-y-3 [@media(max-height:620px)]:h-32 overflow-y-auto pr-1">
              {items.map((item) => (
                <li key={item.id} className="grid grid-cols-[auto_1fr_auto] gap-2.5">
                  <FileIcon extension={item.extension} className="mt-0.5 size-6 text-navy/45" />
                  <div className="min-w-0">
                    <div className={cn("flex items-baseline gap-3 text-sm", item.status === "done" ? "text-navy/70" : "text-navy")}>
                      <span className="truncate">{item.name}</span>
                      <span className="shrink-0 text-[11px] text-ink-muted">{item.size}</span>
                    </div>
                    <div
                      role="progressbar"
                      aria-label={`${item.name} progress`}
                      aria-valuemin={0}
                      aria-valuemax={100}
                      aria-valuenow={Math.round(item.progress)}
                      className="mt-2 h-1 overflow-hidden rounded-full bg-navy/[0.08]"
                    >
                      <div
                        className={cn(
                          "h-full rounded-full transition-[width] duration-300",
                          item.status === "failed" ? "bg-danger" : item.status === "done" ? "bg-accept" : "bg-coral",
                        )}
                        style={{ width: `${item.progress}%` }}
                      />
                    </div>
                    <p className={cn("mt-1 truncate text-[11px]", item.status === "failed" ? "text-danger" : "text-ink-muted")}>
                      {item.status === "done" || item.status === "failed" ? item.detail : STATUS_TEXT[item.status]}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => remove(item.id)}
                    aria-label={item.status === "done" ? `Remove ${item.name} from this chat` : `Cancel ${item.name}`}
                    className="flex size-6 items-center justify-center rounded-md text-ink-muted transition-colors hover:text-navy"
                  >
                    <FaTimes aria-hidden="true" className="size-3" />
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <div className="flex h-40 flex-col items-center justify-center rounded-xl border border-dashed border-bone bg-cream/40 [@media(max-height:620px)]:h-32 text-center">
              <p className="text-sm font-medium text-navy">No files selected</p>
              <p className="mt-1 text-xs text-ink-muted">Uploaded files will appear here.</p>
            </div>
          )}
        </div>
      </CardContent>
    </Card>
  );
}

/**
 * Composer toolbar: a paperclip that uploads several files at once, then a chip per document this
 * chat is limited to. With no chips the chat searches every document.
 */
export function AttachedFiles({
  selected,
  onChange,
  disabled = false,
}: {
  selected: string[];
  onChange: (next: string[]) => void;
  disabled?: boolean;
}) {
  const { busy, add } = useUploads(selected, onChange);
  const inputRef = useRef<HTMLInputElement>(null);

  return (
    <div className="flex min-w-0 flex-wrap items-center gap-1.5">
      <Tooltip content={busy ? "Indexing…" : "Upload documents"} plain>
        <button
          type="button"
          disabled={disabled || busy}
          onClick={() => inputRef.current?.click()}
          aria-label="Upload documents to this chat"
          className="flex size-8 items-center justify-center rounded-lg text-navy/65 transition-colors hover:bg-navy/[0.06] hover:text-navy disabled:opacity-50"
        >
          {busy ? <Loader2 aria-hidden="true" className="size-4 animate-spin" /> : <Paperclip aria-hidden="true" className="size-4" />}
        </button>
      </Tooltip>
      <HiddenInput inputRef={inputRef} onFiles={add} />

      {selected.map((source) => (
        <span
          key={source}
          className="animate-pop-in inline-flex max-w-[11rem] items-center gap-1 rounded-full border border-coral/30 bg-coral-soft py-0.5 pl-2 pr-0.5 text-[11px] text-navy"
        >
          <span className="truncate">{source}</span>
          <button
            type="button"
            onClick={() => onChange(selected.filter((s) => s !== source))}
            aria-label={`Remove ${source} from this chat`}
            className="flex size-5 shrink-0 items-center justify-center rounded-full text-navy/60 transition-colors hover:bg-navy/10 hover:text-navy"
          >
            <X aria-hidden="true" className="size-3" />
          </button>
        </span>
      ))}
    </div>
  );
}
