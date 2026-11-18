# Reference verification (IEEE, 2024 or later)

Requirement: every literature reference is a real paper, published in IEEE, dated 2024 or later.

## Current bibliography: status

| Key | Reference | Venue | Year | Real | IEEE | 2024+ | Status |
|---|---|---|---|---|---|---|---|
| jiang2023flare | FLARE, Active retrieval augmented generation | EMNLP | 2023 | yes | no | no | replace or justify |
| su2024dragin | DRAGIN | ACL | 2024 | yes | no | yes | replace (not IEEE) |
| asai2023selfrag | Self-RAG | arXiv | 2023 | yes | no | no | replace |
| lewis2020rag | Retrieval-augmented generation for knowledge-intensive NLP | NeurIPS | 2020 | yes | no | no | replace or justify |
| robertson2009bm25 | BM25 and beyond | Found. Trends IR | 2009 | yes | no | no | cannot be replaced; justify as classic method |
| cormack2009rrf | Reciprocal rank fusion | SIGIR | 2009 | yes | no | no | cannot be replaced; justify as classic method |
| jiang2023mistral | Mistral 7B | arXiv | 2023 | yes | no | no | model card; not literature |
| qwen25 | Qwen2.5 technical report | arXiv | 2024 | yes | no | yes | model card; not literature |
| rsijev | RSI-Jev repository | GitHub | 2026 | yes | no | yes | software; not literature |
| ncm | NCM repository | GitHub | n/a | yes | no | n/a | software; not literature |
| lancedb | LanceDB | GitHub | n/a | yes | no | n/a | software; not literature |
| joshi2017triviaqa | TriviaQA | ACL | 2017 | yes | no | no | dataset citation; justify |
| yang2018hotpotqa | HotpotQA | EMNLP | 2018 | yes | no | no | dataset citation; justify |
| kwiatkowski2019nq | Natural Questions | TACL | 2019 | yes | no | no | dataset citation; justify |
| thorne2018fever | FEVER | NAACL | 2018 | yes | no | no | dataset citation; justify |
| narayan2018xsum | XSum | EMNLP | 2018 | yes | no | no | dataset citation; justify |
| lin2004rouge | ROUGE | ACL workshop | 2004 | yes | no | no | metric citation; justify |

Conclusion: none of the current literature references is an IEEE paper from 2024 or later.

## Verified IEEE Xplore records, 2024 or later

These were found on ieeexplore.ieee.org and their record pages were opened. Full author lists and DOIs must be copied from the IEEE page when you cite them. The tool could not extract them.

| IEEE record | Title (from record page) | Year | Notes |
|---|---|---|---|
| 10533345 | Hybrid Retrieval-Augmented Generation Approach for LLMs Query Response Enhancement | 2024 | IEEE conference publication; hybrid retrieval; replaces the BM25 + dense fusion citation for a 2024 IEEE source |
| 10714814 | A Comparative Analysis of Large Language Models with Retrieval-Augmented Generation based Question Answering System | 2024 | IEEE conference publication; first author H. N. Patel (from search snippet) |
| 10921633 | Enhancing the Precision and Interpretability of Retrieval-Augmented Generation (RAG) in Legal Technology: A Survey | 2025 | IEEE journal; RAG survey and evaluation metrics; first author M. Hindi (from search snippet) |
| 11132297 | A Systematic Literature Review of Hallucinations in Large Language Models | 2025 | IEEE journal; hallucination survey; first author C. Woesle (from search snippet) |

Candidates found but not verified (full title could not be read):

| IEEE record | Partial title | Year | Action |
|---|---|---|---|
| 11069263 | Ensemble-Based Uncertainty Quantification for Reliable ... | 2025 | open the record page and copy the full title and authors |
| 11478253 | Hidden-Uncertainty Assessment via Non-Verbalized ... | 2025 or 2026 | open the record page; confirm year |
| 10958508 | Evaluating the Efficacy of Open-Source LLMs in Enterprise ... | 2024 | open the record page and copy the full title |

## What is still needed

1. Replace FLARE, DRAGIN, Self-RAG and the RAG foundation paper with IEEE 2024+ equivalents. The four verified records above cover hybrid retrieval, comparative RAG evaluation, legal RAG and hallucinations. Adaptive-retrieval and confidence-based IEEE papers still need to be found.
2. The classic methods (BM25, reciprocal rank fusion) and the 2017–2019 datasets have no IEEE 2024+ source that defines them. Options: keep them with a stated exception, or describe the methods without citing them. This is your decision.
3. Mistral and Qwen are cited as model cards; a model card is not a literature reference, so it can stay in the model list.
4. Copy author lists, DOIs and page numbers from each IEEE record. The IEEE citation style needs them.
