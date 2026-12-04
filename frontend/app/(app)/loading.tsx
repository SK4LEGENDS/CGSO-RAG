// Shown while an app page's code loads during navigation.
export default function AppLoading() {
  return (
    <div role="status" className="flex min-h-dvh items-center justify-center bg-cream">
      <span aria-hidden="true" className="size-6 animate-spin rounded-full border-2 border-navy/20 border-t-navy" />
      <span className="sr-only">Loading…</span>
    </div>
  );
}
