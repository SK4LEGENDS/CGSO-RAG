# Test trial checklist

Checked on 2026-12-06: 235 backend tests pass, the frontend typechecks and builds, and a real
question goes through Pluto V1.0 (Vulkan llama-server) and RSI-Jev in the browser.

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

- Answers are short ("ATP and NADPH [1]."). Round-3 training fixes this.
- The gate rarely accepts outright: only about 1.5% of drafts clear θ_high, so most answers go
  through **Verify**. Threshold re-tuning is still to do.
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
