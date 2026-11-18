"""Figures for the paper, drawn from measurements recorded in the project logs.

Sources:
- stage timings: one Mistral-7B query with seven model calls (235 s), the query trace recorded
  in the pilot run.
- first-token and total latency: three queries on the fast profile (Qwen2.5-1.5B), the pilot run.
- alpha sensitivity: the recommendations question on one document, top-5 passages.
- signals: the three pilot queries reported in Table VII.
"""
from pathlib import Path

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt  # noqa: E402

OUT = Path(__file__).parent
plt.rcParams.update({"font.family": "serif", "font.size": 8, "axes.spines.top": False, "axes.spines.right": False})

# 3. Retrieval sensitivity to the fusion weight alpha.
alphas = ["0.5", "0.2", "0.0"]
hits = [0, 2, 3]
fig, ax = plt.subplots(figsize=(3.45, 2.0))
ax.bar(alphas, hits, color=["#9aa3b5", "#14213d", "#14213d"])
for i, h in enumerate(hits):
    ax.text(i, h + 0.05, str(h), ha="center", fontsize=7)
ax.set_ylim(0, 5)
ax.set_xlabel("fusion weight alpha (dense vs. BM25 weight)")
ax.set_ylabel("recommendation passages in top 5")
ax.set_title("Retrieval sensitivity to alpha (one query)", fontsize=8)
fig.tight_layout()
fig.savefig(OUT / "fig-alpha-sensitivity.pdf")
plt.close(fig)

# 4. Pilot signal values per query (Table VII).
signals = {
    "Recommendations": {"token conf.": 0.75, "grounding": 0.91, "gap": 0.31, "C": 0.70},
    "Overview": {"token conf.": 0.65, "grounding": 0.58, "gap": 0.26, "C": 0.53},
    "Confidence": {"token conf.": 0.52, "grounding": 0.60, "gap": 0.00, "C": 0.42},
}
names = list(next(iter(signals.values())).keys())
fig, ax = plt.subplots(figsize=(3.45, 2.2))
width = 0.2
for k, (query, values) in enumerate(signals.items()):
    ax.bar([i + (k - 1) * width for i in range(len(names))], [values[n] for n in names], width=width, label=query)
ax.set_xticks(range(len(names)))
ax.set_xticklabels(names, fontsize=6.5)
ax.set_ylim(0, 1)
ax.set_ylabel("value")
ax.legend(frameon=False, fontsize=6)
ax.set_title("Pilot signal values per query", fontsize=8)
fig.tight_layout()
fig.savefig(OUT / "fig-signals.pdf")
plt.close(fig)
print("figures written:", sorted(p.name for p in OUT.glob("fig-*.pdf")))
