# CGSO-RAG UI (2.0)

Front-end for the confidence-gated RAG system. Next.js 15 App Router, TypeScript, Tailwind CSS v4.

**Status:** Phase 5 complete — landing, auth (sign in / sign up / reset), chat workspace with
streaming answers, confidence panel and thresholds.
See [`../PLAN.md`](../PLAN.md) for the full plan and phase list.

## Auth

Demo adapter (`lib/auth/mock.ts`): users and sessions live in `localStorage`, passwords are salted
SHA-256 hashes. This is a prototype, not production security — switching `NEXT_PUBLIC_AUTH_MODE`
to `http` is the path to the FastAPI adapter and cookie middleware.

Demo account: `demo@cgsorag.dev` / `demo1234`.

## Tests

```bash
npm run build
npx next start -p 3100          # in one shell
npm run smoke:auth              # 12 headless checks over CDP
npm run smoke:chat              # 16 headless checks over CDP
```

Both suites drive a real headless Chrome over the DevTools Protocol — no Playwright dependency.

## Chat workspace

`/chat` is protected. Conversations, thresholds and the active session are stored per user in
`localStorage` (`lib/chat/storage.ts`).

Two answer engines share one interface (`lib/chat/engine.ts`):

- **in-browser mock** — the default when `NEXT_PUBLIC_API_BASE_URL` is unset. Deterministic, works
  with no server.
- **FastAPI backend** — enabled by setting `NEXT_PUBLIC_API_BASE_URL`, e.g. in `.env.local`. The
  UI streams `/query/stream` (SSE), renders the backend trace, and posts thumbs up/down to
  `/feedback` so TSO can update its thresholds.

## Connecting the backend

```bash
cp .env.local.example .env.local     # NEXT_PUBLIC_API_BASE_URL=http://127.0.0.1:8000
npm run dev
```

Start the API first: `cd ../backend && .venv\Scripts\python -m uvicorn cgso_rag.api.app:app --port 8000`.
Without the env var the UI silently uses the mock engine, which is why the demo still works offline.

`AssistantMeta` on each answer carries the score, the three signals, the gate decision, the fired
threshold, model, latency and sources — the shape the backend returns over the wire.

## Run

```bash
npm install
npm run dev        # http://localhost:3000
```

```bash
npm run build      # production build
npm run typecheck  # tsc --noEmit
```

## Structure

```
app/
  layout.tsx                 root layout, fonts, metadata
  globals.css                design tokens + base styles
  (marketing)/               public pages with SiteHeader + SiteFooter
    page.tsx                 landing — nine sections
    legal/{privacy,terms}
components/
  layout/                    logo, site-header, site-footer
  marketing/                 hero, signal-strip, problem, pipeline, decision-gate,
                             features, benchmarks, faq, final-cta, reveal, section-heading
  ui/                        button, input, card, badge
lib/                         cn(), shared types
```

## Design tokens

Defined once in `app/globals.css` under `@theme`; use the generated utilities (`bg-navy`,
`text-coral`, `border-bone`, `text-ink-muted`, …) rather than raw hex values.

| Token | Value | Role |
| --- | --- | --- |
| `navy` | `#14213D` | text, dark panels, footer |
| `cream` | `#F4EDE0` | page background |
| `coral` | `#FF6B5B` | primary action, accent |
| `surface` | `#FFFDF8` | cards, inputs |
| `bone` | `#E3D9C6` | borders, dividers |
| `accept` / `verify` / `danger` | `#2E7D5B` / `#C9842A` / `#C0392B` | decision-gate bands, errors |

Type: Fraunces (display), Inter (UI), JetBrains Mono (scores and thresholds).

## Notes

- `/login`, `/signup`, `/chat` and `/settings` are linked but not built yet — they arrive in
  Phases 3–5. Until then those links return 404 and the header always renders signed out.
- Authentication will use a swappable adapter (`lib/auth/*`); no real credentials are handled
  in this phase.
