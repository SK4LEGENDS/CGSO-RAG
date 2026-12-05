import { AlertTriangle, Loader2, RefreshCw, WifiOff } from "lucide-react";
import { apiBaseUrl } from "@/lib/chat/remote-engine";
import type { ApiStatus } from "@/lib/chat/use-api-status";

/** A thin strip under the chat header when the backend cannot answer yet. */
export function StatusBanner({ status }: { status: ApiStatus }) {
  if (status.state === "offline") {
    return (
      <div role="alert" className="flex items-center gap-3 border-b border-coral/25 bg-coral-soft/70 px-4 py-2.5 text-sm text-navy sm:px-5">
        <WifiOff aria-hidden="true" className="size-4 shrink-0 text-coral-deep" />
        <p className="min-w-0 flex-1">
          <span className="font-medium">Can&apos;t reach the CGSO-RAG API</span>
          <span className="text-navy/70"> at {apiBaseUrl()}. Start the backend, then try again.</span>
        </p>
        <button
          type="button"
          onClick={status.recheck}
          className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-navy/15 bg-surface px-3 py-1 text-xs font-medium text-navy transition-colors hover:border-navy/30"
        >
          <RefreshCw aria-hidden="true" className="size-3" />
          Check again
        </button>
      </div>
    );
  }

  if (status.state === "warming") {
    return (
      <div role="status" className="flex items-center gap-3 border-b border-verify/25 bg-verify/10 px-4 py-2.5 text-sm text-navy sm:px-5">
        <Loader2 aria-hidden="true" className="size-4 shrink-0 animate-spin text-verify" />
        <p>
          <span className="font-medium">The model is still loading.</span>
          <span className="text-navy/70"> The first answer may take a little longer.</span>
        </p>
      </div>
    );
  }

  if (status.state === "failed") {
    return (
      <div role="alert" className="flex items-center gap-3 border-b border-coral/25 bg-coral-soft/70 px-4 py-2.5 text-sm text-navy sm:px-5">
        <AlertTriangle aria-hidden="true" className="size-4 shrink-0 text-coral-deep" />
        <p className="min-w-0 flex-1">
          <span className="font-medium">The model failed to load.</span>
          {status.detail ? <span className="text-navy/70"> {status.detail}</span> : null}
        </p>
      </div>
    );
  }

  return null;
}
