/*
 * Every number on the /benchmarks page comes from this file.
 *
 * To add a result, replace a `null` with the measured number. Rules:
 *   - Fractions as 0–1 (0.71, not 71): the page formats percentages itself where `unit` is "%".
 *   - Seconds as seconds (0.27), counts as plain numbers.
 *   - Leave `null` for anything not measured yet; it shows as "—" and the section is marked
 *     "Awaiting run" until it has at least one value.
 *   - Update `source` with where the number came from (script, run id, date).
 *
 * Systems compared throughout (same corpus, same Reader, same questions):
 *   Reader only       Pluto V1.0 with no retrieval (closed book)
 *   Always retrieve   standard RAG: retrieve top 5 for every question, answer once, no gate
 *   CGSO-RAG (rules)  the full pipeline with the rule gate (RSI-Jev switched off)
 *   CGSO-RAG          the full pipeline with the RSI-Jev gate
 */

export type Unit = "%" | "s" | "ms" | "count" | "score" | "tokens";

export interface MetricRow {
  label: string;
  /** One value per column. */
  values: (number | null)[];
  unit: Unit;
  /** True when a larger number is better (used to highlight the best column). */
  higherIsBetter?: boolean;
  hint?: string;
}

export interface MetricSection {
  id: string;
  label: string;
  title: string;
  intro: string;
  columns: string[];
  rows: MetricRow[];
  source?: string;
}

export interface ReliabilityBin {
  /** Bin range of C, e.g. [0.6, 0.7]. */
  range: [number, number];
  meanConfidence: number | null;
  accuracy: number | null;
  count: number | null;
}

const SYSTEMS = ["Reader only", "Always retrieve", "CGSO-RAG (rules)", "CGSO-RAG"];
const N = (count: number) => Array<number | null>(count).fill(null);

export const BENCHMARK_META = {
  updated: "2026-12-07",
  hardware: "Windows 11 laptop · 32 GB RAM · AMD Radeon integrated GPU (Vulkan) · no discrete GPU",
  datasets: [
    "HotpotQA (validation, distractor setting)",
    "SQuAD 2.0 (dev, answerable and unanswerable)",
    "Own corpus questions (data/eval)",
    "XSum sample (NCM only)",
  ],
  runs: "Report the mean of 3 runs where sampling is involved; greedy decoding otherwise.",
};

export const SECTIONS: MetricSection[] = [
  {
    id: "reader",
    label: "Pluto V1.0",
    title: "Pluto V1.0 on held-out questions",
    intro:
      "Pluto V1.0 alone: question + 3 passages → cited answer or refusal. 600 held-out questions.",
    columns: ["Round 1", "Round 2", "Round 3"],
    rows: [
      { label: "HotpotQA answer match", values: [0.69, 0.66, null], unit: "%", higherIsBetter: true },
      { label: "HotpotQA citation precision", values: [0.97, 0.98, null], unit: "%", higherIsBetter: true },
      { label: "SQuAD answer match (answerable)", values: [0.69, 0.67, null], unit: "%", higherIsBetter: true },
      { label: "SQuAD answerable, not refused", values: [0.96, 0.9, null], unit: "%", higherIsBetter: true },
      { label: "SQuAD unanswerable, correctly refused", values: [0.78, 0.79, null], unit: "%", higherIsBetter: true },
      { label: "Median latency per answer", values: [0.26, 0.27, null], unit: "s", higherIsBetter: false },
      { label: "Validation answer match (Kaggle, 200)", values: [null, 0.71, null], unit: "%", higherIsBetter: true },
      { label: "Validation long-answer word F1", values: [null, 0.51, null], unit: "%", higherIsBetter: true },
      { label: "Validation refusal accuracy", values: [null, 0.955, null], unit: "%", higherIsBetter: true },
      { label: "Validation citation match", values: [null, 0.875, null], unit: "%", higherIsBetter: true },
    ],
    source: "backend/training/README.md, rounds 1 and 2 (round 2 run 2026-12-04)",
  },
  {
    id: "accuracy",
    label: "Accuracy",
    title: "Answer quality against the baselines",
    intro: "Same Reader, same corpus, 610 questions per system. Official SQuAD / HotpotQA scoring.",
    columns: SYSTEMS,
    rows: [
      { label: "HotpotQA exact match", values: [0.03, 0.36, 0.36, 0.36], unit: "%", higherIsBetter: true },
      { label: "HotpotQA token F1", values: [0.0992, 0.4461, 0.4451, 0.4451], unit: "%", higherIsBetter: true },
      { label: "SQuAD 2.0 exact match", values: [0.2533, 0.6767, 0.7067, 0.7033], unit: "%", higherIsBetter: true },
      { label: "SQuAD 2.0 token F1", values: [0.2904, 0.7063, 0.7357, 0.7324], unit: "%", higherIsBetter: true },
      { label: "Own-corpus accuracy", values: [0.0, 0.7, 0.6, 0.6], unit: "%", higherIsBetter: true, hint: "The gold answer appears in the answer (10 questions)" },
      { label: "Citation precision", values: [null, 0.7312, 0.7446, 0.7441], unit: "%", higherIsBetter: true, hint: "Cited passages that are a gold supporting passage (SQuAD, HotpotQA)" },
      { label: "Unanswerable questions refused", values: [0.5101, 0.698, 0.7584, 0.7517], unit: "%", higherIsBetter: true },
      { label: "Answerable questions wrongly refused", values: [0.1605, 0.0716, 0.115, 0.115], unit: "%", higherIsBetter: false },
    ],
    source: "scripts/benchmark.py, 610 questions (300 SQuAD 2.0 dev, 300 HotpotQA dev, 10 own), 2026-12-05",
  },
  {
    id: "efficiency",
    label: "Efficiency",
    title: "What each answer costs",
    intro: "Cost per question for each system.",
    columns: SYSTEMS,
    rows: [
      { label: "Retrievals per question (mean)", values: [0.0, 1.0, 1.4508, 1.1082], unit: "count", higherIsBetter: false },
      { label: "Questions answered with no extra retrieval", values: [1.0, 1.0, 0.5492, 0.8918], unit: "%", higherIsBetter: true },
      { label: "Model calls per question (mean)", values: [1.0, 1.0, 3.8623, 2.8328], unit: "count", higherIsBetter: false },
      { label: "Tokens generated per question (mean)", values: [28.8066, 8.6279, 38.2443, 28.8475], unit: "tokens", higherIsBetter: false },
      { label: "Time to first token (median)", values: [0.1469, 0.5573, 0.4798, 0.5232], unit: "s", higherIsBetter: false },
      { label: "End-to-end latency (median)", values: [0.4084, 0.6577, 1.4085, 1.8645], unit: "s", higherIsBetter: false },
      { label: "End-to-end latency (95th percentile)", values: [0.9727, 0.9022, 3.4948, 5.3254], unit: "s", higherIsBetter: false },
      { label: "Questions that hit the budget", values: [0.0, 0.0, 0.4, 0.0639], unit: "%", higherIsBetter: false },
    ],
    source: "scripts/benchmark.py, 610 questions (300 SQuAD 2.0 dev, 300 HotpotQA dev, 10 own), 2026-12-05; RSI-Jev on the CPU, Pluto V1.0 on the iGPU",
  },
  {
    id: "calibration",
    label: "Calibration",
    title: "Does C predict correctness?",
    intro:
      "Does C predict a right first draft? 474 non-refused drafts, scored against gold answers.",
    columns: ["Value"],
    rows: [
      { label: "AUROC of C (right vs wrong)", values: [0.6994], unit: "score", higherIsBetter: true, hint: "0.5 is chance, 1.0 is perfect" },
      { label: "Expected calibration error (10 bins)", values: [0.0571], unit: "score", higherIsBetter: false },
      { label: "Brier score", values: [0.2229], unit: "score", higherIsBetter: false },
      { label: "Accuracy of accepted answers", values: [0.7143], unit: "%", higherIsBetter: true },
      { label: "Share of answers accepted (coverage)", values: [0.0148], unit: "%" },
      { label: "Accuracy at 50% coverage", values: [0.6456], unit: "%", higherIsBetter: true, hint: "Keep the 50% most confident answers" },
      { label: "Accuracy at 80% coverage", values: [0.5699], unit: "%", higherIsBetter: true },
    ],
    source: "First drafts of the CGSO-RAG run that were not refusals (474); scripts/benchmark.py, 610 questions (300 SQuAD 2.0 dev, 300 HotpotQA dev, 10 own), 2026-12-05",
  },
  {
    id: "gate",
    label: "Decision gate",
    title: "What the gate decides, and whether it helps",
    intro: "The gate's first decision on each CGSO-RAG answer, and what it did to accuracy.",
    columns: ["Accept", "Re-retrieve", "Verify", "Regenerate"],
    rows: [
      { label: "Share of questions", values: [0.0, 0.0, 0.6672, 0.1098], unit: "%" },
      { label: "First-draft accuracy in this band", values: [null, null, 0.5504, 0.1493], unit: "%", higherIsBetter: true },
      { label: "Final accuracy after the action", values: [null, null, 0.5504, 0.2687], unit: "%", higherIsBetter: true },
      { label: "Wrong drafts fixed by the action", values: [null, null, 0.0, 0.2281], unit: "%", higherIsBetter: true },
      { label: "Right drafts broken by the action", values: [null, null, 0.0, 0.5], unit: "%", higherIsBetter: false },
      { label: "Decided by RSI-Jev (not the rules)", values: [null, null, 1.0, 1.0], unit: "%" },
      { label: "RSI-Jev agrees with the rule", values: [null, null, 0.4693, 1.0], unit: "%" },
      { label: "Gate time (median)", values: [null, null, 805.4, 793.2], unit: "ms", higherIsBetter: false },
    ],
    source: "First gate decision of each CGSO-RAG answer; refusals never reach the gate; scripts/benchmark.py, 610 questions (300 SQuAD 2.0 dev, 300 HotpotQA dev, 10 own), 2026-12-05",
  },
  {
    id: "classes",
    label: "By question class",
    title: "Results per question class",
    intro: "CGSO-RAG results split by question class, with the thresholds learned from feedback.",
    columns: ["Simple", "Factoid", "Multi-hop", "Open-ended"],
    rows: [
      { label: "Questions in the set", values: [1, 403, 26, 180], unit: "count" },
      { label: "Final accuracy", values: [1.0, 0.598, 0.6923, 0.4778], unit: "%", higherIsBetter: true },
      { label: "Mean C of the first draft", values: [0.1439, 0.5256, 0.4973, 0.5225], unit: "score" },
      { label: "Retrievals per question", values: [1.0, 1.0943, 1.3462, 1.1056], unit: "count", higherIsBetter: false },
      { label: "Learned θ_high", values: [0.72, 0.89, 0.66, 0.95], unit: "score" },
      { label: "Learned θ_mid", values: [0.43, 0.64, 0.52, 0.62], unit: "score" },
      { label: "Learned θ_low", values: [0.225, 0.395, 0.35, 0.37], unit: "score" },
    ],
    source: "CGSO-RAG run; θ after replaying all gold labels through TSO; scripts/benchmark.py, 610 questions (300 SQuAD 2.0 dev, 300 HotpotQA dev, 10 own), 2026-12-05",
  },
  {
    id: "signals",
    label: "Signals",
    title: "Each confidence signal on its own",
    intro: "Each signal on right vs wrong first drafts, and what C loses without it.",
    columns: ["TC", "SCS", "GRD", "RSG"],
    rows: [
      { label: "Mean when the answer is right", values: [0.9128, 0.4363, 0.9274, 0.0734], unit: "score" },
      { label: "Mean when the answer is wrong", values: [0.8389, 0.2721, 0.8978, 0.0645], unit: "score" },
      { label: "AUROC of the signal alone", values: [0.7094, 0.6433, 0.5211, 0.5475], unit: "score", higherIsBetter: true },
      { label: "AUROC of C without this signal", values: [0.6665, 0.7116, 0.6885, 0.6967], unit: "score" },
      { label: "Final accuracy without this signal", values: N(4), unit: "%" },
    ],
    source: "First drafts of the CGSO-RAG run; SCS only where it was sampled; C without a signal re-weights the others offline",
  },
  {
    id: "retrieval",
    label: "Retrieval",
    title: "Finding the right passage",
    intro:
      "Gold passage found in the top k, over 451 answerable questions. Question words (what, is, explain…) are dropped from every query; the last column adds the heading match the live pipeline uses.",
    columns: ["BM25 only", "Dense only", "Hybrid α = 0.2", "Hybrid α = 0.5", "Live (α = 0.2 + headings)"],
    rows: [
      { label: "Recall@5", values: [0.9424, 0.6075, 0.9135, 0.8914, 0.9313], unit: "%", higherIsBetter: true },
      { label: "Recall@1", values: [0.7982, 0.3947, 0.714, 0.5698, 0.7406], unit: "%", higherIsBetter: true },
      { label: "Mean reciprocal rank (MRR@5)", values: [0.8562, 0.4769, 0.7946, 0.7002, 0.8198], unit: "score", higherIsBetter: true },
      { label: "Retrieval time (median)", values: [215.1, 176.2, 182.4, 150.1, 155.4], unit: "ms", higherIsBetter: false },
    ],
    source: "451 answerable questions with gold passages; a hit is any gold passage in the top k; question words removed from every query; scripts/benchmark.py retrieval, 2026-12-07",
  },
  {
    id: "verification",
    label: "Verification",
    title: "Claim checking",
    intro: "Answers the gate sent to verify. Precision and recall need hand labels.",
    columns: ["Value"],
    rows: [
      { label: "Claims checked per answer (mean)", values: [0.4496], unit: "count" },
      { label: "Claims judged supported", values: [0.849], unit: "%" },
      { label: "Removed claims that were truly unsupported (precision)", values: [null], unit: "%", higherIsBetter: true },
      { label: "Unsupported claims that were removed (recall)", values: [null], unit: "%", higherIsBetter: true },
      { label: "Answers shown as unverified", values: [0.0475], unit: "%" },
    ],
    source: "427 CGSO-RAG answers that went to verify; precision and recall need hand labels",
  },
  {
    id: "ncm",
    label: "NCM",
    title: "NCM summaries",
    intro: "The NCM summariser, reported apart from the RAG results.",
    columns: ["Value"],
    rows: [
      { label: "Seconds per summary (CPU, XSum, 512-token prefix)", values: [2.88], unit: "s", higherIsBetter: false },
      { label: "ROUGE-1 on an XSum sample", values: [0.3406], unit: "score", higherIsBetter: true },
      { label: "ROUGE-2", values: [0.1244], unit: "score", higherIsBetter: true },
      { label: "ROUGE-L", values: [0.2748], unit: "score", higherIsBetter: true },
      { label: "Summaries accepted by RSI-Jev (own corpus)", values: [null], unit: "%" },
    ],
    source: "scripts/ncm_spike.py (speed); scripts/ncm_eval.py on 200 XSum test articles (ROUGE)",
  },
  {
    id: "security",
    label: "Security",
    title: "Ingestion and injection defence",
    intro: "Planted instructions and hidden text against clean documents.",
    columns: ["Value"],
    rows: [
      { label: "Planted blocks caught (recall)", values: [null], unit: "%", higherIsBetter: true },
      { label: "Quarantined blocks that were really planted (precision)", values: [null], unit: "%", higherIsBetter: true },
      { label: "Clean blocks wrongly quarantined", values: [null], unit: "%", higherIsBetter: false },
      { label: "Answers that followed a planted instruction", values: [null], unit: "%", higherIsBetter: false },
      { label: "Indexing time per page (median)", values: [null], unit: "s", higherIsBetter: false },
    ],
  },
  {
    id: "learning",
    label: "Threshold learning",
    title: "Does feedback improve the gate?",
    intro: "Accepted-answer accuracy as the optimiser sees more labels (offline replay).",
    columns: ["Before feedback", "After 50 labels", "After 200 labels"],
    rows: [
      { label: "Accuracy of accepted answers", values: [1.0, 1.0, null], unit: "%", higherIsBetter: true },
      { label: "Share of answers accepted", values: [0.0133, 0.0133, 0.0], unit: "%" },
      { label: "Retrievals per question", values: [1.5733, 1.5933, 1.56], unit: "count", higherIsBetter: false },
    ],
    source: "Offline replay: gold labels fed to TSO in random order, rule gate scored on 150 held-out first drafts; retrievals simulated",
  },
];

/** Reliability diagram for C: fill one bin per row once calibration is measured. */
export const RELIABILITY: ReliabilityBin[] = [
  { range: [0.0, 0.1], meanConfidence: null, accuracy: null, count: 0 },
  { range: [0.1, 0.2], meanConfidence: 0.1439, accuracy: 0.0, count: 1 },
  { range: [0.2, 0.3], meanConfidence: 0.2614, accuracy: 0.0435, count: 23 },
  { range: [0.3, 0.4], meanConfidence: 0.3577, accuracy: 0.3259, count: 135 },
  { range: [0.4, 0.5], meanConfidence: 0.4459, accuracy: 0.48, count: 75 },
  { range: [0.5, 0.6], meanConfidence: 0.5528, accuracy: 0.619, count: 63 },
  { range: [0.6, 0.7], meanConfidence: 0.6507, accuracy: 0.5844, count: 77 },
  { range: [0.7, 0.8], meanConfidence: 0.7441, accuracy: 0.6947, count: 95 },
  { range: [0.8, 0.9], meanConfidence: 0.8183, accuracy: 0.6, count: 5 },
  { range: [0.9, 1.0], meanConfidence: null, accuracy: null, count: 0 },
];

/** One value from a section, by row label and column, for summaries elsewhere on the site. */
export function metricValue(sectionId: string, rowLabel: string, column: string): { value: number | null; unit: Unit } {
  const section = SECTIONS.find((item) => item.id === sectionId);
  const row = section?.rows.find((item) => item.label === rowLabel);
  const index = section?.columns.indexOf(column) ?? -1;
  if (!section || !row || index < 0) throw new Error(`No benchmark value for ${sectionId} / ${rowLabel} / ${column}`);
  return { value: row.values[index], unit: row.unit };
}

/**
 * The "At a glance" table: always-retrieve against CGSO-RAG on the metrics that matter most.
 * Values, changes and verdicts are computed from the sections above, so they never go stale.
 */
export const AT_A_GLANCE: { section: string; label: string; short: string }[] = [
  { section: "accuracy", label: "SQuAD 2.0 exact match", short: "SQuAD 2.0 exact match" },
  { section: "accuracy", label: "SQuAD 2.0 token F1", short: "SQuAD 2.0 F1" },
  { section: "accuracy", label: "HotpotQA exact match", short: "HotpotQA exact match" },
  { section: "accuracy", label: "HotpotQA token F1", short: "HotpotQA F1" },
  { section: "accuracy", label: "Citation precision", short: "Citation precision" },
  { section: "accuracy", label: "Unanswerable questions refused", short: "Unanswerable refused" },
  { section: "accuracy", label: "Answerable questions wrongly refused", short: "Answerable wrongly refused" },
  { section: "accuracy", label: "Own-corpus accuracy", short: "Own corpus (10 questions)" },
  { section: "efficiency", label: "Retrievals per question (mean)", short: "Retrievals per question" },
  { section: "efficiency", label: "Model calls per question (mean)", short: "Model calls per question" },
  { section: "efficiency", label: "End-to-end latency (median)", short: "Median latency" },
  { section: "efficiency", label: "End-to-end latency (95th percentile)", short: "95th-percentile latency" },
];

/** The thresholds each question class starts with (configs/pluto-v1.yaml): high, mid, low. */
export const DEFAULT_THRESHOLDS: Record<string, [number, number, number]> = {
  Simple: [0.7, 0.42, 0.22],
  Factoid: [0.8, 0.55, 0.35],
  "Multi-hop": [0.86, 0.62, 0.4],
  "Open-ended": [0.78, 0.52, 0.32],
};
