const ITEMS = [
  { label: "ETS", name: "Entropy trend", detail: "how uncertainty moved, token by token" },
  { label: "SCS", name: "Self-consistency", detail: "whether three samples agree" },
  { label: "RSG", name: "Retrieval gap", detail: "how clearly the top document won" },
  { label: "C", name: "Composite score", detail: "one number between 0 and 1" },
];

export function SignalStrip() {
  return (
    <section aria-label="Confidence signals" className="bg-navy text-cream">
      <div className="mx-auto grid max-w-7xl grid-cols-2 gap-px px-5 sm:px-8 lg:grid-cols-4">
        {ITEMS.map((item) => (
          <div
            key={item.label}
            className="flex flex-col gap-1 border-cream/10 py-6 lg:border-l lg:px-6 lg:first:border-l-0 lg:first:pl-0"
          >
            <span className="font-mono text-[11px] font-medium tracking-[0.18em] text-coral">
              {item.label}
            </span>
            <span className="text-sm font-medium text-cream">{item.name}</span>
            <span className="text-xs leading-relaxed text-cream/50">{item.detail}</span>
          </div>
        ))}
      </div>
    </section>
  );
}
