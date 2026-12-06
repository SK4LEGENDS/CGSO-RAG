# Plan — logging and tracing for the backend

Scope: `backend/cgso_rag` (FastAPI API, pipeline, model clients, ingest) plus the sidecar
processes it starts (llama-server, NCM summary server, RSI-Jev). Frontend changes are limited to
reading one response header.

## 1. What exists today

| Area | Current state | Gap |
|---|---|---|
| Log setup | `logging.basicConfig` inside the lifespan ([app.py:51](backend/cgso_rag/api/app.py:51)), plain text, INFO, stdout only | Configured after import, not configurable, no file, uvicorn's loggers use a different format, scripts configure nothing |
| Log coverage | ~15 calls total, in `app`, `routes`, `gate`, `pipeline`, `rsi_jev`, `tso`, `indexing` | `retrieval`, `generation`, `ncm`, `store`, `ingest/*`, `sanitize`, `confidence`, `qcc` log nothing |
| Swallowed errors | `LocalChatLLM.classify` returns `None` on any exception with no log ([generation.py:385](backend/cgso_rag/core/generation.py:385)); SSE event handler failures at DEBUG ([pipeline.py:279](backend/cgso_rag/core/pipeline.py:279)) | Failures are invisible |
| Request identity | None. `trace_id` is created inside `Pipeline.run` ([pipeline.py:250](backend/cgso_rag/core/pipeline.py:250)) and only for queries | `/ingest`, `/feedback`, `/sources` have no ID; log lines can't be tied to a request |
| Domain trace | `TraceStep` list (`classify → retrieve → draft → score → gate → verify/regenerate`) with `at_ms`, returned to the UI and stored in LanceDB `query_log.trace_json` | Good for the UI and the paper, but flat: no durations per step, no nesting, no model-call detail, nothing for non-query routes |
| Cost data | `Budget` counts retrievals, regenerations, LLM calls, tokens, elapsed | Only visible in the response; not exported anywhere |
| Sidecars | `LocalServer` writes llama-server / NCM output to a log file next to the binary, or `DEVNULL` ([local_server.py](backend/cgso_rag/core/local_server.py)); `ncm_server.py` uses `print` | Logs scattered, no correlation with API requests |
| Threads | `asyncio.to_thread` (copies context) in most places; raw `threading.Thread` in `generate_stream` and `_warm_up` | Raw threads lose contextvars → spans and request IDs drop there |

Things to keep in mind:
- The default config runs **fully offline** with mock providers. Observability must work with no
  collector running and add no hard network dependency.
- Latency numbers feed the paper (`scripts/benchmark.py`, `run_experiment.py`). Tracing must be
  switchable off, and its overhead measured.
- Questions and uploaded documents are user content. They should not land in log files by default.

## 2. Design decisions

1. **Stdlib `logging` + a JSON formatter**, no structlog. The codebase already uses stdlib loggers
   everywhere; a formatter and a `contextvars` filter give structured logs without touching call sites.
2. **OpenTelemetry for tracing** (API + SDK, FastAPI and HTTPX auto-instrumentation). It's the
   standard, it works with Jaeger, Phoenix, Grafana Tempo, and the API is a no-op when not configured.
3. **One ID everywhere.** The pipeline `trace_id` becomes the OTel trace ID (both are 32 hex chars, so
   `uuid4().hex` is already the right shape). The same ID appears in the UI, the LanceDB `query_log`
   row, every log line and the span tree.
4. **Keep `TraceStep`.** It's the user-facing explanation and the paper's data source. Each `step()`
   call also adds a span event, so the two never drift apart.
5. **Exporters by config:** `none` (default for tests/benchmarks), `console`, `file` (JSONL under
   `data/logs/`), `otlp` (opt-in, e.g. Phoenix or Jaeger on localhost).

## 3. Implementation phases

### Phase 1 — logging foundation
New package `backend/cgso_rag/observability/`:
- `logs.py` (named so it never shadows the stdlib `logging`)
  - `configure_logging(cfg)`: idempotent; sets the root level, installs a stdout handler (text or
    JSON) and an optional `RotatingFileHandler` → `data/logs/api.jsonl` (10 MB × 5).
  - `JsonFormatter`: `ts, level, logger, msg, trace_id, span_id, request_id, route, exc_info` plus
    any `extra={...}` fields.
  - `ContextFilter`: reads `request_id` / `route` from contextvars and `trace_id` / `span_id` from the
    current OTel span, adds them to every record.
  - Routes `uvicorn`, `uvicorn.error`, `uvicorn.access` through the same handlers (and silence
    `uvicorn.access` once our own access log exists — Phase 2).
- `config.py`: add `ObservabilityConfig` to `AppConfig`:
  ```yaml
  observability:
    log_level: INFO
    log_format: text        # text | json
    log_file: data/logs/api.jsonl   # null = stdout only
    log_content: false      # true: questions/answers appear in logs and span attributes
    tracing: none           # none | console | file | otlp
    otlp_endpoint: http://127.0.0.1:4318
    sample_ratio: 1.0
    service_name: pluto-api
  ```
  Env overrides: `CGSO_LOG_LEVEL`, `CGSO_LOG_FORMAT`, `CGSO_TRACING`, `OTEL_EXPORTER_OTLP_ENDPOINT`.
- Call `configure_logging` in `create_app` (before the lifespan) and from every `scripts/*.py`
  entry point; remove the `basicConfig` in the lifespan.
- `redact(text)` helper: returns `len=…, sha1=…` unless `log_content` is on. Used wherever a question,
  answer, claim or chunk text would be logged.

### Phase 2 — request context
- Pure ASGI middleware `RequestContextMiddleware` (not `BaseHTTPMiddleware`, which buffers and breaks
  the SSE stream on `/query/stream`):
  - accept `X-Request-ID` if present and sane, else generate one; set contextvars;
  - echo `X-Request-ID` and `X-Trace-Id` on the response; add both to CORS `expose_headers`;
  - one access log line per request: method, path template, status, duration_ms, bytes.
- Global exception handler: log unhandled errors once with the request ID, return a JSON body that
  includes `request_id`, so a user-reported error can be found in the logs.
- `QueryRequest.trace_id` ([schemas.py:39](backend/cgso_rag/api/schemas.py:39)): if a client sends one that
  isn't 32 hex, keep it as `cgso.client_trace_id` attribute and use the OTel ID as `trace_id`.

### Phase 3 — fill the logging gaps
| Module | Log at INFO | Log at WARNING/ERROR | DEBUG |
|---|---|---|---|
| `pipeline` | run start (query_class, scope size), run end (action, confidence, cost, latency) | budget exhausted, deadline hit, abstained | each step detail |
| `retrieval` | — | empty result, scope filtered everything out | top_k, BM25/dense hit counts, RSG |
| `generation` | model load done (+seconds) | provider HTTP errors (status, latency), `classify` failure (currently silent), truncation | prompt token counts |
| `rsi_jev` | checkpoint loaded | call failed / fallback / blocked for 30 s (exists) | cache hit/miss |
| `ncm` | server ready | summarise failed, summary rejected (reason) | — |
| `local_server` | process started (pid, cmd), became healthy (+seconds) | exited during startup, startup timeout | health probe |
| `ingest/*` | document ingested (blocks, chunks, quarantined, seconds) | unsupported file, parser failure | per-stage counts |
| `sanitize` | — | each quarantine (flag type, document) | — |
| `store` | — | write failures | slow operations (> 200 ms) |
| `tso` | threshold update (exists) | unknown trace (exists) | — |

Also: raise the SSE event-handler failure from DEBUG to WARNING (rate-limited), and replace `print`
in `scripts/ncm_server.py` with `logging`.

### Phase 4 — tracing with OpenTelemetry
Dependencies (in `requirements.txt`, pinned): `opentelemetry-api`, `opentelemetry-sdk`,
`opentelemetry-exporter-otlp-proto-http`, `opentelemetry-instrumentation-fastapi`,
`opentelemetry-instrumentation-httpx`.

`observability/tracing.py`:
- `configure_tracing(cfg)`: `TracerProvider` with `Resource(service.name, service.version, config profile)`,
  `ParentBased(TraceIdRatioBased(sample_ratio))`, `BatchSpanProcessor` + the chosen exporter. `none`
  installs nothing (OTel's default no-op).
- `FastAPIInstrumentor.instrument_app(app, excluded_urls="health")`; `HTTPXClientInstrumentor().instrument()`
  — covers llama-server, Ollama, OpenRouter, RSI-Jev HTTP and NCM calls in one go, and injects
  `traceparent` into them.
- `span(name, **attrs)` helper and `@traced("name")` decorator for sync and async functions.
- `run_in_thread(fn)` wrapper using `contextvars.copy_context().run`, used for the raw
  `threading.Thread` in `generate_stream` and `_warm_up`.

Target span tree for one query:
```
HTTP GET /query/stream                         (auto, FastAPI)
└─ pipeline.run            trace_id, query_class, action, confidence, cost.*
   ├─ qcc.classify         rule label, llm label, rare_entities
   ├─ retrieve  [×n]       iteration, top_k, scope, n_sources, rsg
   ├─ ncm.summarise        chars, accepted, reason          (overview questions)
   │  └─ HTTP POST ncm     (auto, httpx)
   ├─ llm.draft            gen_ai.system, gen_ai.request.model, tokens, truncated, entropy_source
   │  └─ HTTP POST llama   (auto, httpx)  — or in-process span for LocalChatLLM
   ├─ llm.variant [×k]     variant
   ├─ confidence.estimate  ets, scs, rsg, grounding, scs_skipped
   ├─ router.grounding     score, supported
   ├─ gate.decide          action, fired_threshold, source, fallback, probabilities
   ├─ verify.claims        n_claims, n_rejected, n_unchecked
   ├─ llm.rewrite          round
   └─ store.record_request
```
- Attribute names: `cgso.*` for domain fields, OTel GenAI conventions (`gen_ai.*`) for model calls.
- Pipeline `step()` ([pipeline.py:263](backend/cgso_rag/core/pipeline.py:263)) also calls
  `span.add_event(step_id, {"label": …, "detail": …})`.
- Budget counters go on the root span at the end; budget exhaustion and deadline become span events,
  abstention sets `cgso.abstained=true`.
- Exceptions: `span.record_exception` + `Status(ERROR)` in the provider `except` blocks that now
  degrade silently (gate fallback stays a success with `cgso.fallback=true`).
- Other routes: `/ingest` gets `ingest.parse`, `ingest.sanitize`, `ingest.chunk`, `ingest.embed`,
  `store.write`, `retriever.refresh`; `/feedback` gets `tso.update`. The warm-up thread gets its own
  root span `startup.warm_up` with a child per model.
- Note while instrumenting: `store.record_request` is a synchronous LanceDB write inside the async
  route ([routes.py:53](backend/cgso_rag/api/routes.py:53)). The span will show how long it blocks the
  event loop; if it's material, move it to `asyncio.to_thread`.

### Phase 5 — sidecars
- `LocalServer`: default `log_path` to `data/logs/<name>.log` instead of the binary's folder or
  `DEVNULL`; log pid, command and startup time.
- `ncm_server.py`: read the incoming `traceparent` header and log it, so NCM log lines can be matched
  to the API trace. llama-server and `rsi-jev serve` are third-party; the client-side httpx span is
  enough for them.

### Phase 6 — metrics (optional, after 1–5)
OTel metrics through the same exporter, or derived from spans in the backend of choice:
`cgso.requests` (route, status), `cgso.pipeline.latency_ms` (action, query_class),
`cgso.llm.tokens` (model, mode), `cgso.gate.actions` (action, source), `cgso.router.fallbacks`,
`cgso.ingest.quarantined`. Skip a `/metrics` Prometheus endpoint unless a scraper is actually planned.

### Phase 7 — frontend touch
`remote-engine.ts` already holds `trace_id`. Show it (copy button) on the message trace panel so a
user can quote it; read `X-Request-ID` on failed calls and show it in the error toast.

### Phase 8 — tests and verification
- `tests/test_observability.py`: `InMemorySpanExporter` fixture; assert the span tree for a mock
  query (names, parent links, `cgso.action`, `trace_id` equals the result's `trace_id`).
- Log tests with `caplog`: JSON lines carry `request_id` and `trace_id`; with `log_content: false`
  no question text appears in any record.
- SSE test: `/query/stream` still streams token events incrementally with the middleware on.
- Thread test: span started inside `generate_stream`'s worker has the right parent.
- Benchmark: run `scripts/benchmark.py` with `tracing: none` and `tracing: file`; report the latency
  difference. Paper runs use `none`.

## 4. Local viewing
- No setup: `tracing: file` → `data/logs/traces.jsonl`, `log_format: json` → `data/logs/api.jsonl`.
- With a UI: Arize Phoenix (`pip install arize-phoenix` in a separate venv, `phoenix serve`, OTLP on
  `http://127.0.0.1:6006/v1/traces`) — LLM-oriented and needs no Docker. Jaeger all-in-one works too
  if Docker is available (OTLP on 4318, UI on 16686).
- `start.bat`: pass through `CGSO_TRACING` / `OTEL_EXPORTER_OTLP_ENDPOINT` if set; no default change.

## 5. Order and size
| Phase | Files touched | Rough size |
|---|---|---|
| 1 Logging foundation | new `observability/logs.py`, `config.py`, `app.py`, configs, scripts | ~200 lines |
| 2 Request context | new `observability/middleware.py`, `app.py`, `schemas.py` | ~120 lines |
| 3 Log gaps | ~10 modules, a few lines each | ~150 lines |
| 4 Tracing | new `observability/tracing.py`, `pipeline.py`, `generation.py`, `rsi_jev.py`, `ncm.py`, `ingest/pipeline.py`, `routes.py`, `requirements.txt` | ~350 lines |
| 5 Sidecars | `local_server.py`, `ncm_server.py` | ~40 lines |
| 6 Metrics | `observability/metrics.py`, call sites | optional |
| 7 Frontend | `remote-engine.ts`, trace panel | small |
| 8 Tests | new test file + fixtures | ~200 lines |

Phases 1 → 2 → 4 are the critical path; 3 and 5 can go in alongside; 6 and 7 are follow-ups.

## 6. Risks
- **SSE + middleware:** `BaseHTTPMiddleware` would buffer streaming responses — use pure ASGI.
- **Overhead on paper latencies:** default `tracing: none` for scripts; measure before/after.
- **Content leakage:** `log_content: false` by default, applied to logs *and* span attributes;
  httpx instrumentation doesn't capture headers, so the OpenRouter / RSI-Jev bearer tokens stay out.
- **Client-supplied trace IDs:** validate before using as OTel IDs (Phase 2).
- **Lost context in raw threads:** wrap with `copy_context().run` (Phase 4).
