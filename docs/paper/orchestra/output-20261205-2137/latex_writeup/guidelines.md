# IEEE Conference Paper Guidelines (VIT SET Conference)

## Language
English, formal, past tense for what was done and measured, present tense for what the system does.

## Paper length
At most 6 pages including figures and tables; references may continue on extra pages. If the conference states a different limit, that limit applies.

## Format
- Use the IEEEtran `conference` class as given. Two columns, 10-pt Times. Do not change margins, fonts or the class options.
- Keep the existing packages in the template unchanged. DO NOT change `\usepackage[capitalize]{cleveref}` into `cleverref`.
- Number all displayed equations. Use `\cref{...}` for cross-references.
- Tables use `booktabs` (`\toprule`, `\midrule`, `\bottomrule`), caption ABOVE the table. Figure captions go BELOW the figure.
- Single-column figures use `width=\columnwidth`; wide ones use `figure*` with `width=\textwidth`.
- All figures reside in the `figures/` directory. Always write `\includegraphics{figures/...}`.
- Use `algorithm` + `algpseudocode` for pseudocode.
- Citations in IEEE numeric style via `\cite{key}`; every key must exist in `references.bib`.

## Content rules for this paper
- Report ONLY numbers present in `experimental_log.md`. Never invent results, baselines or confidence intervals.
- FLARE, DRAGIN, Self-RAG and AB-RAG were not run; cite them only as related work.
- Name things exactly: CGSO-RAG (method), Pluto 2.0 (system), Pluto V1.0 (Reader, "fine-tuned from Qwen3.5-2B"), RSI-Jev (third-party router), NCM (third-party generator, Kumbong et al.).
- Include a short limitations paragraph: untuned thresholds (gate never accepted), lexical grounding, hashing embedder, single machine, no confidence intervals, unmeasured security benchmark.
- Include an acknowledgement of licences: Qwen3.5-2B (Apache-2.0), RSI-Jev (code MIT, weights Apache-2.0), NCM (MIT), SQuAD 2.0 and HotpotQA (CC BY-SA 4.0), Dolly-15k (CC BY-SA 3.0).
- Avoid overclaiming: differences of 2–3 points on 300 questions are not shown to be significant.

## Author information placeholder
Always use: Author Name, School / Department, Vellore Institute of Technology, City, India, author@vit.ac.in
