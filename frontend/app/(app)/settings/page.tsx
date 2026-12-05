"use client";

import { useEffect, useState } from "react";
import { Download, LogOut, Monitor, Moon, Sun, Trash2 } from "lucide-react";
import { useAuth } from "@/context/auth-context";
import { cn } from "@/lib/cn";
import { apiBaseUrl, isRemoteEnabled } from "@/lib/chat/remote-engine";
import { readJson } from "@/lib/api";
import { DEFAULT_THRESHOLDS, type Thresholds } from "@/lib/chat/types";
import { adjustThresholds } from "@/lib/chat/thresholds";
import {
  clearConversations,
  exportUserData,
  loadSessions,
  loadThresholds,
  saveThresholds,
} from "@/lib/chat/storage";
import { AppShell } from "@/components/layout/app-shell";
import { ThresholdSliders } from "@/components/confidence/threshold-sliders";
import { Button } from "@/components/ui/button";
import { Sheet } from "@/components/ui/sheet";
import { Tabs, panelId, tabId } from "@/components/ui/tabs";
import { useToast } from "@/components/ui/toast";
import { useTheme, type ThemePreference } from "@/lib/theme";

type SettingsTab = "account" | "appearance" | "pipeline" | "data";
const BASE = "settings";
const SECTION = "rounded-2xl border border-bone/80 bg-surface p-5 sm:p-6";

interface Health {
  llm: string;
  router: string;
  routerModel: string;
  routerReachable: boolean;
  embedder: string;
  chunks: number;
  sources: number;
  warmUp: string;
  labelledRequests: Record<string, number>;
}

interface LearnedThresholds {
  thresholds: Record<string, Thresholds>;
  learningRate: number;
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-4 border-b border-bone/60 py-3 last:border-b-0">
      <dt className="text-sm text-ink-muted">{label}</dt>
      <dd className="min-w-0 truncate text-right text-sm text-navy">{children}</dd>
    </div>
  );
}

export default function SettingsPage() {
  const { user, signOut } = useAuth();
  const toast = useToast();
  const remote = isRemoteEnabled();
  const [tab, setTab] = useState<SettingsTab>("account");
  const theme = useTheme();
  const [thresholds, setThresholds] = useState<Thresholds>(DEFAULT_THRESHOLDS);
  const [loaded, setLoaded] = useState(false);
  const [conversationCount, setConversationCount] = useState(0);
  const [health, setHealth] = useState<Health | null>(null);
  const [learned, setLearned] = useState<LearnedThresholds | null>(null);
  const [backendError, setBackendError] = useState<string | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);

  useEffect(() => {
    if (!user) return;
    setThresholds(loadThresholds(user.id));
    setConversationCount(loadSessions(user.id).length);
    setLoaded(true);
  }, [user]);

  useEffect(() => {
    if (loaded && user) saveThresholds(user.id, thresholds);
  }, [thresholds, loaded, user]);

  useEffect(() => {
    if (!remote || tab !== "pipeline") return;
    Promise.all([
      fetch(`${apiBaseUrl()}/health`).then((r) => readJson<Health>(r)),
      fetch(`${apiBaseUrl()}/thresholds`).then((r) => readJson<LearnedThresholds>(r)),
    ])
      .then(([nextHealth, nextLearned]) => {
        setHealth(nextHealth);
        setLearned(nextLearned);
        setBackendError(null);
      })
      .catch((error: unknown) => setBackendError(error instanceof Error ? error.message : "The API could not be reached."));
  }, [remote, tab]);

  const exportData = () => {
    if (!user) return;
    const blob = new Blob([JSON.stringify(exportUserData(user.id), null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `cgso-rag-conversations-${new Date().toISOString().slice(0, 10)}.json`;
    link.click();
    URL.revokeObjectURL(url);
    toast({ title: "Export ready", description: `${conversationCount} conversations saved as JSON.` });
  };

  const clearAll = () => {
    if (!user) return;
    clearConversations(user.id);
    setConversationCount(0);
    setConfirmClear(false);
    toast({ title: "Conversations cleared" });
  };

  const tabs = [
    { id: "account" as const, label: "Account" },
    { id: "appearance" as const, label: "Appearance" },
    { id: "pipeline" as const, label: "Pipeline" },
    { id: "data" as const, label: "Data" },
  ];

  return (
    <AppShell title="Settings" description="Your account, how the gate behaves for your questions, and the data this browser keeps.">
      <Tabs base={BASE} items={tabs} value={tab} onChange={setTab} label="Settings sections" className="max-w-lg" />

      <div className="mt-6">
        <div role="tabpanel" id={panelId(BASE, "account")} aria-labelledby={tabId(BASE, "account")} hidden={tab !== "account"}>
          <section className={SECTION}>
            <h2 className="text-sm font-semibold text-navy">Account</h2>
            <dl className="mt-2">
              <Row label="Name">{user?.name ?? "—"}</Row>
              <Row label="Email">{user?.email ?? "—"}</Row>
              <Row label="Account ID">
                <span className="font-mono text-xs text-navy/70">{user?.id ?? "—"}</span>
              </Row>
            </dl>
            <p className="mt-4 rounded-lg bg-cream/70 px-3 py-2 text-xs leading-relaxed text-ink-muted">
              This is a demo account stored in this browser only. Clearing site data removes it.
            </p>
            <Button
              variant="outline"
              size="sm"
              className="mt-5"
              onClick={async () => {
                await signOut();
                window.location.assign("/");
              }}
            >
              <LogOut aria-hidden="true" className="size-4" />
              Sign out
            </Button>
          </section>
        </div>

        <div
          role="tabpanel"
          id={panelId(BASE, "appearance")}
          aria-labelledby={tabId(BASE, "appearance")}
          hidden={tab !== "appearance"}
        >
          <section className={SECTION}>
            <h2 className="text-sm font-semibold text-navy">Theme</h2>
            <p className="mt-1 text-xs leading-relaxed text-ink-muted">
              Applies to the chat, Documents and Settings. The public pages stay light.
            </p>
            <div role="radiogroup" aria-label="Theme" className="mt-5 grid gap-3 sm:grid-cols-3">
              {(
                [
                  { value: "light", label: "Light", icon: Sun, hint: "Cream and navy" },
                  { value: "dark", label: "Dark", icon: Moon, hint: "Easier at night" },
                  { value: "system", label: "System", icon: Monitor, hint: "Follow this device" },
                ] as { value: ThemePreference; label: string; icon: typeof Sun; hint: string }[]
              ).map((option) => {
                const checked = theme.preference === option.value;
                const Icon = option.icon;
                return (
                  <button
                    key={option.value}
                    type="button"
                    role="radio"
                    aria-checked={checked}
                    onClick={() => theme.setPreference(option.value)}
                    className={cn(
                      "flex flex-col items-start gap-2 rounded-xl border p-4 text-left transition-colors",
                      checked ? "border-coral bg-coral-soft/40" : "border-bone hover:border-navy/25",
                    )}
                  >
                    <Icon aria-hidden="true" className={cn("size-5", checked ? "text-coral-deep" : "text-navy/60")} />
                    <span className="text-sm font-medium text-navy">{option.label}</span>
                    <span className="text-xs text-ink-muted">{option.hint}</span>
                  </button>
                );
              })}
            </div>
          </section>
        </div>

        <div
          role="tabpanel"
          id={panelId(BASE, "pipeline")}
          aria-labelledby={tabId(BASE, "pipeline")}
          hidden={tab !== "pipeline"}
          className="space-y-6"
        >
          <section className={SECTION}>
            <h2 className="text-sm font-semibold text-navy">Gate thresholds</h2>
            <p className="mt-1 text-xs leading-relaxed text-ink-muted">
              Sent with every question you ask from this browser. They decide which band a confidence score falls
              in, and so what the pipeline does next. The same controls are in the chat&apos;s evidence panel.
            </p>
            <div className="mt-5 max-w-md">
              <ThresholdSliders
                thresholds={thresholds}
                onChange={(key, value) => setThresholds((previous) => adjustThresholds(previous, key, value))}
                onReset={() => {
                  setThresholds(DEFAULT_THRESHOLDS);
                  toast({ title: "Thresholds reset to defaults", tone: "info" });
                }}
              />
            </div>
          </section>

          <section className={SECTION}>
            <h2 className="text-sm font-semibold text-navy">Backend</h2>
            {!remote ? (
              <p className="mt-2 text-sm text-ink-muted">
                This build uses the in-browser mock pipeline. Set <code className="font-mono">NEXT_PUBLIC_API_BASE_URL</code> to
                connect the FastAPI backend.
              </p>
            ) : backendError ? (
              <p role="alert" className="mt-2 text-sm text-coral-deep">
                {backendError}
              </p>
            ) : !health ? (
              <p className="mt-2 text-sm text-ink-muted">Loading…</p>
            ) : (
              <>
                <dl className="mt-2">
                  <Row label="Reader model">
                    <span className="font-mono text-xs">{health.llm}</span>
                  </Row>
                  <Row label="Gate router">
                    <span className="inline-flex items-center gap-2 font-mono text-xs">
                      <span
                        aria-hidden="true"
                        className={cn("size-2 rounded-full", health.routerReachable ? "bg-accept" : "bg-coral")}
                      />
                      {health.router} · {health.routerModel}
                      <span className="sr-only">{health.routerReachable ? "reachable" : "unreachable"}</span>
                    </span>
                  </Row>
                  <Row label="Embedder">
                    <span className="font-mono text-xs">{health.embedder}</span>
                  </Row>
                  <Row label="Index">
                    {health.sources} documents · {health.chunks.toLocaleString()} chunks
                  </Row>
                  <Row label="Model status">{health.warmUp}</Row>
                  <Row label="Answers logged">
                    {Object.entries(health.labelledRequests)
                      .map(([label, count]) => {
                        const name =
                          label === "-1" ? "unlabelled" : ["1", "True", "true"].includes(label) ? "marked right" : "marked wrong";
                        return `${count} ${name}`;
                      })
                      .join(" · ") || "none yet"}
                  </Row>
                </dl>

                {learned ? (
                  <div className="mt-6">
                    <h3 className="text-xs font-semibold uppercase tracking-[0.12em] text-ink-muted">
                      Learned thresholds by question class
                    </h3>
                    <p className="mt-1 text-xs text-ink-muted">
                      The self-optimiser moves these as answers are marked right or wrong (learning rate{" "}
                      {learned.learningRate}).
                    </p>
                    <div className="mt-3 overflow-x-auto">
                      <table className="w-full text-left text-sm">
                        <thead>
                          <tr className="border-b border-bone text-[11px] uppercase tracking-wide text-ink-muted">
                            <th className="py-2 pr-4 font-semibold">Class</th>
                            <th className="py-2 pr-4 text-right font-semibold">θ_high</th>
                            <th className="py-2 pr-4 text-right font-semibold">θ_mid</th>
                            <th className="py-2 text-right font-semibold">θ_low</th>
                          </tr>
                        </thead>
                        <tbody>
                          {Object.entries(learned.thresholds).map(([name, row]) => (
                            <tr key={name} className="border-b border-bone/60 last:border-b-0">
                              <td className="py-2 pr-4 text-navy">{name}</td>
                              <td className="py-2 pr-4 text-right font-mono text-xs">{row.high.toFixed(2)}</td>
                              <td className="py-2 pr-4 text-right font-mono text-xs">{row.mid.toFixed(2)}</td>
                              <td className="py-2 text-right font-mono text-xs">{row.low.toFixed(2)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                ) : null}
              </>
            )}
          </section>
        </div>

        <div role="tabpanel" id={panelId(BASE, "data")} aria-labelledby={tabId(BASE, "data")} hidden={tab !== "data"}>
          <section className={SECTION}>
            <h2 className="text-sm font-semibold text-navy">Conversations in this browser</h2>
            <p className="mt-1 text-xs leading-relaxed text-ink-muted">
              {conversationCount} saved. Conversations, drafts and thresholds live in this browser&apos;s storage and are
              never sent anywhere except with the questions themselves.
            </p>
            <div className="mt-5 flex flex-wrap gap-2">
              <Button variant="outline" size="sm" onClick={exportData} disabled={conversationCount === 0}>
                <Download aria-hidden="true" className="size-4" />
                Export as JSON
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => setConfirmClear(true)}
                disabled={conversationCount === 0}
                className="border-danger/40 text-danger hover:bg-danger/5"
              >
                <Trash2 aria-hidden="true" className="size-4" />
                Clear all conversations
              </Button>
            </div>
          </section>
        </div>
      </div>

      <Sheet open={confirmClear} onClose={() => setConfirmClear(false)} label="Clear conversations" title="Clear all conversations?" side="center">
        <p className="px-5 py-4 text-sm leading-relaxed text-navy/80">
          All {conversationCount} conversations and unsent drafts in this browser will be deleted. This cannot be undone.
          Export them first if you want a copy.
        </p>
        <div className="flex justify-end gap-2 border-t border-bone/70 px-5 py-3">
          <Button variant="ghost" size="sm" onClick={() => setConfirmClear(false)} data-autofocus>
            Cancel
          </Button>
          <Button size="sm" onClick={clearAll} className="bg-danger text-cream hover:bg-danger/90">
            Clear conversations
          </Button>
        </div>
      </Sheet>
    </AppShell>
  );
}
