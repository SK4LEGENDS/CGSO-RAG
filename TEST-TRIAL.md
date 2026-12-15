# Test trial checklist

Checked on 2026-12-15: 295 backend tests pass, the frontend typechecks, and real questions go
through Pluto V1.0 **round 3** (Vulkan llama-server) and RSI-Jev in the browser. Two document sets
with expected answers are in `test-documents/` (set 1: 5 files, 47 questions) and
`test-documents/set-2/` (7 files in 7 formats, 52 questions).

## Start

1. Close anything else that uses the GPU. Only one `llama-server` may run on the iGPU at a time,
   or answers turn into `GGGG…`.
2. Double-click `start.bat`. Wait for "Ready", which takes about 30–60 s the first time while the
   model loads.
3. Open http://localhost:3000 and click **Continue with the demo account**.
4. Check http://127.0.0.1:8000/health shows `"llm":"Pluto V1.0"`, `"routerReachable":true` and
   `"warmUp":"ready"`.

## Questions that work

| Question | Expected |
| --- | --- |
| What does photosynthesis produce? | "ATP and NADPH [1]", gate **Verify**, about 1.5 s |
| Who won the 2030 FIFA World Cup? | Refusal: "The provided passages do not contain the answer." |
| How is the confidence score computed? | Cited answer from `architecture.md` |
| Upload a PDF, then "What is this document about?" | Cited summary of that document (not re-checked today: try it once first) |

The side panel (top-right icon) has three tabs: **Confidence** (C score and signals), **Trace**
(classify → draft → score → gate) and **Sources**. 👍/👎 records feedback for threshold learning.

## Known limits (say so if asked)

- Round 3 writes full, explained answers (about 68 words), so an answer takes 5–15 s
  (median 7.6 s over 31 questions on 2026-12-15), most of it in verification.
- The gate almost never accepts outright: 30 of 31 answers on 2026-12-15 went through **Verify**.
  Threshold re-tuning is still to do.
- An orange "Shown unverified" note means RSI-Jev could not confirm the answer's first sentence and
  no other sampled answer was confirmed either. RSI-Jev cannot do arithmetic; claims about table
  values and highest/lowest are now checked exactly in code instead, but sums, averages and
  "higher than" across sentences still go to RSI-Jev and are often unconfirmed.
- Documents uploaded before 2026-12-15 keep the old one-line table format: delete and upload
  them again.
- Borderless tables in PDFs are read as running text.
- Each answer spends about 0.8 s in the RSI-Jev gate on the CPU, which is why CGSO-RAG is slower
  than plain retrieval.
- The UI still says "CGSO-RAG"; the rename to Pluto 2.0 is in progress.

## If something breaks

- Run `stop.bat`, then `start.bat` again.
- API errors are in the "CGSO-RAG API" console window, and the web app's in "CGSO-RAG Web".
- If an answer says "llama.cpp stream failed", the model server died. Restart with
  `stop.bat` + `start.bat`.
- `frontend` `npm run smoke:remote` checks the UI end to end: 5/7 pass. Two checks look for text
  that has since moved (the empty-state heading, and the trace, which is now in its own tab); the
  UI itself works.
