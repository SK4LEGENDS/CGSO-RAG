# CGSO-RAG 2.0 — UI Plan

**Status:** Phase 6 complete — landing, auth, chat UI and the FastAPI backend are shipped and wired together
**Workspace:** `D:\VIT\SET_Conference\2.0\Dev` (empty — greenfield)
**Reference build:** `D:\VIT\SET_Conference\1.0\CGSO-RAG` (Next.js 14 + Tailwind 3 + FastAPI/SSE)
**Problem statement:** `D:\VIT\SET_Conference\2.0\Docs\PS.docx`

### Decisions locked

| Decision | Choice |
|---|---|
| Stack | Next.js 15 App Router + TypeScript + Tailwind v4 |
| Auth | Mock adapter today, FastAPI JWT later, same interface |
| Scope | Landing + auth + **full chat workspace** |
| Brand | Navy `#14213D`, Cream `#F4EDE0`, Coral `#FF6B5B` (light academic theme) |

---

## 1. What we are building

1. **Landing page** that explains the 2.0 contribution (QCC → NCM → CCE → CDG → TSO) in a way a reviewer understands in one scroll.
2. **Sign-up / sign-in** with real validation, session persistence, and route protection.
3. **One shared header and footer**, with authenticated and anonymous variants.
4. **A full chat workspace** where the confidence gate is not hidden — the user can see the score, the three signals, the gate decision, and the pipeline trace.

All of it runs against a local mock engine so it is demoable end-to-end before the Python pipeline exists.

---

## 2. Stack

| Layer | Choice |
|---|---|
| Framework | Next.js 15 (App Router), React 19, TypeScript strict |
| Styling | Tailwind CSS v4, token-first `@theme`, no CSS-in-JS |
| Components | Owned primitives in `components/ui` (button, input, card, badge, dialog, sheet, dropdown, tabs, accordion, tooltip) |
| Icons | `lucide-react` |
| Motion | Framer Motion, entrance + panel transitions only, gated by `prefers-reduced-motion` |
| Forms | `react-hook-form` + `zod`, one schema shared by client and mock adapter |
| State | React Context for auth + chat; no Redux/Zustand needed at this size |
| Persistence | `localStorage` repositories behind typed interfaces (`sessions`, `messages`, `settings`) |
| Fonts | Fraunces (display) + Inter (UI) + JetBrains Mono (scores/thresholds) via `next/font` |

Verified runtime: Node v24.19.0, npm 11.17.0, git 2.55.0.

---

## 3. Routes

```
/                        Landing (public)
/login                   Sign in
/signup                  Create account
/forgot-password         Reset request (mock: shows neutral confirmation)
/chat                    Workspace — new/empty conversation state
/chat/[id]               Workspace — existing conversation
/settings                Account + pipeline thresholds (protected)
/legal/privacy           Footer stub
/legal/terms             Footer stub
```

Route groups keep chrome separate:

```
app/
├─ (marketing)/layout.tsx        SiteHeader + SiteFooter
│  ├─ page.tsx
│  └─ legal/...
├─ (auth)/layout.tsx             split-screen auth shell
│  ├─ login / signup / forgot-password
├─ (app)/layout.tsx              AppShell: sidebar + top bar
│  ├─ chat/page.tsx
│  ├─ chat/[id]/page.tsx
│  └─ settings/page.tsx
└─ middleware.ts                 cookie/session route guards
```

---

## 4. Header

**Public header** (sticky, cream surface with a navy hairline, 68px):
- Left: coral monogram tile `CG` + wordmark `CGSO-RAG` in Fraunces.
- Center (≥ lg): `How it works`, `Features`, `Benchmarks`, `Docs` — anchor links with active-section highlight.
- Right signed out: ghost `Log in` + solid coral `Get started`.
- Right signed in: `Open chat` + avatar menu (Workspace, Settings, Sign out).

**App header** (inside the chat): breadcrumb / conversation title, sidebar toggle, `New chat`, confidence-panel toggle, user avatar. The marketing header is not shown inside `/chat`.

**Mobile:** hamburger → full-height sheet, links stacked, auth actions pinned bottom, focus trap, `Esc` closes, focus returns to the trigger.

Scroll behaviour: transparent at the top, gains a hairline + soft shadow after 8px.

---

## 5. Footer

Navy panel (`#14213D`) with cream text — the tonal anchor of the page.

- **Col 1 — Brand:** monogram, one line on the contribution, `VIT · Main Project`.
- **Col 2 — Product:** How it works, Features, Benchmarks, Changelog.
- **Col 3 — Research:** Paper, Architecture, Evaluation, Reproducibility.
- **Col 4 — Legal & contact:** Privacy, Terms, Contact.

Bottom bar: `© 2026 CGSO-RAG`, `v2.0.0-alpha` chip, status dot (`Demo mode` / `API online`), GitHub + LinkedIn. Non-existent pages are labelled `soon` instead of dead links.

---

## 6. Landing page

1. **Hero** — cream ground, navy display type, coral eyebrow pill `Confidence-gated RAG`. Headline: *"Retrieve only when it matters."* Sub-copy: the system classifies the query, scores its own confidence from three external signals, and picks a recovery path instead of re-retrieving blindly. CTAs: coral `Get started`, outlined `See how it works`. Visual: animated confidence dial resolving from 0.42 → 0.87 with the gate flipping to `ACCEPT`.
2. **Signal strip** — `ETS · entropy trend`, `SCS · self-consistency`, `RSG · retrieval gap`, `C ∈ [0,1]` as four navy-on-cream ticker cells.
3. **The problem** — three cards from the PS: blind retrieval, overconfident small models, one-size-fits-all recovery.
4. **How it works** — horizontal stepper (vertical on mobile): QCC → NCM coarse → CCE → CDG → TSO, each expanding to a sentence.
5. **Decision gate** — the signature section: four confidence bands with thresholds, colour-coded (Accept green, Re-retrieve navy, Verify amber, Regenerate coral), each with its action. Must read correctly at a glance.
6. **Features grid** — six cards: complexity routing, compute savings from early exit, three-signal confidence, claim-level verification, threshold self-tuning, local-model tiers.
7. **Benchmarks** — styled table/chart placeholder, explicitly marked *awaiting final evaluation numbers*, no invented figures.
8. **FAQ** — 5–6 accordion items.
9. **Final CTA** — navy full-bleed panel with coral button.
10. **Footer.**

---

## 7. Auth pages

Split layout: left navy panel with brand story + a single mono stat + terminal-style pipeline snippet; right cream form card. Stacks to one centred card under `lg`.

**Sign up** — name, email, password, confirm; strength meter; show/hide; terms checkbox; inline errors on blur and submit; success → `next` target or `/chat`.

**Sign in** — email, password, `Remember me`, `Forgot password?`, `aria-live` error region, demo account shortcut (dev only).

**Forgot password** — neutral confirmation, no account enumeration.

**Validation (zod):** valid email; name 2–60; password ≥ 8 with a letter and a number; confirm matches; terms accepted.

**Guards:** `middleware.ts` redirects unauthenticated `/chat` and `/settings` to `/login?next=…`; authenticated users are bounced from `/login` and `/signup` to `/chat`. A client guard covers the mock session where middleware cannot read storage. `AuthContext` exposes `status: "loading" | "authenticated" | "anonymous"` so the first paint shows a skeleton, never a redirect flash.

---

## 8. Auth architecture

```ts
export interface AuthClient {
  signUp(input: SignUpInput): Promise<AuthUser>;
  signIn(input: SignInInput): Promise<AuthUser>;
  signOut(): Promise<void>;
  getSession(): Promise<AuthUser | null>;
  requestPasswordReset(email: string): Promise<void>;
}
```

- `lib/auth/mock.ts` — users in `localStorage`, clearly labelled demo-only; never presented as secure.
- `lib/auth/http.ts` — FastAPI endpoints with httpOnly `SameSite=Lax` cookie, enabled by `NEXT_PUBLIC_AUTH_MODE=http`.
- Swapping modes touches one env var; no page or component changes.

---

## 9. Chat workspace (new scope)

Three-region layout on `xl`: **left conversation rail (280px)** · **center thread** · **right evidence & confidence panel (340px, collapsible)**. Below `xl`, the rail and panel become sheets.

**Left rail**
- `New chat` (primary), search, conversation list grouped `Today / Yesterday / Previous 7 days`.
- Each row: title, relative time, message count, hover menu (rename, delete).
- Footer: user card → settings / sign out.

**Center thread**
- Message bubbles: user (navy tint, right), assistant (white card, left) with avatar.
- Streaming state with cursor, `Stop` button while generating.
- Per-answer footer: copy, regenerate, `View confidence` toggle, model/tier badge, latency and token figures.
- Empty state: three suggested prompts + one-line explanation of what the system does.
- Sticky composer: auto-growing textarea, attach, send/stop, `Enter` sends, `Shift+Enter` newline, character hint.

**Right panel — the 2.0 differentiator**
- **Confidence dial** `C` from 0.00–1.00, coloured by band.
- **Three signal rows** — ETS, SCS, RSG — each with value, mini bar, one-line explanation, and weight `w₁…w₃`.
- **Gate decision badge** — Accept / Re-retrieve / Verify / Regenerate, with the threshold that fired.
- **Threshold controls** — θ_high / θ_mid / θ_low sliders, persisted to settings, a `Reset to defaults` action.
- **Pipeline trace** — timestamped list: QCC class + rare entity flag → NCM coarse → CCE → CDG → TSO update, each expandable.
- **Sources** — citation chips with score; clicking opens a drawer with the snippet, title, and a `1.0 / 0.82` similarity gap marker.

**Chat data layer**
- `lib/chat/mock-engine.ts` — deterministic streamed responder that emits stage events (`classify`, `draft`, `score`, `gate`, `done`) so the panel animates exactly like the real pipeline will.
- Typed interfaces (`ChatStreamEvent`, `ConfidenceSignals`, `GateDecision`) so swapping in the FastAPI SSE endpoint later is a one-file change.
- Sessions + messages persisted per user in `localStorage`, with a `clear all` action in settings.

**States covered:** first load skeleton, empty conversation, streaming, stopped mid-stream, backend error with retry, long-answer overflow, 100+ session list scroll, offline banner.

---

## 10. Design system

Light academic palette built on your three colours:

| Token | Value | Role |
|---|---|---|
| `--navy` | `#14213D` | headings, dark panels, footer, primary text |
| `--cream` | `#F4EDE0` | page background |
| `--coral` | `#FF6B5B` | primary CTA, regenerate band, active accents |
| `--surface` | `#FFFDF8` | cards, composer, message bubbles |
| `--bone` | `#E8DFCE` | hairline borders, dividers |
| `--ink-muted` | `#5A6478` | secondary text on cream |
| `--accept` | `#2E7D5B` | high-confidence band |
| `--verify` | `#C9842A` | mid band |
| `--danger` | `#C0392B` | destructive + error states |

Radii `{sm 8, md 12, lg 16, xl 24}` on an 8px grid. Focus ring `2px coral` with 2px offset. Navy at 8–12% for hover washes. Fraunces for display only (never below 20px), Inter for everything functional, JetBrains Mono for numbers and scores so digits align.

A `data-theme="dark"` variant maps cream→`#0B1220` and surface→navy, so the app is dark-mode ready if you want it later, but light cream is the designed default.

---

## 11. File layout

```
Dev/
├─ frontend/
│  ├─ app/
│  │  ├─ layout.tsx  globals.css
│  │  ├─ (marketing)/{page.tsx, legal/*}
│  │  ├─ (auth)/{login,signup,forgot-password}/page.tsx
│  │  └─ (app)/{chat/page.tsx, chat/[id]/page.tsx, settings/page.tsx}
│  ├─ components/
│  │  ├─ layout/{site-header,site-footer,app-shell,sidebar,mobile-nav,logo}.tsx
│  │  ├─ marketing/{hero,problem,pipeline,decision-gate,features,benchmarks,faq,final-cta}.tsx
│  │  ├─ auth/{auth-shell,auth-card,field,password-field}.tsx
│  │  ├─ chat/{thread,message-bubble,composer,session-list,empty-state,streaming-cursor}.tsx
│  │  ├─ confidence/{gauge,signal-row,gate-badge,threshold-sliders,pipeline-trace,evidence-drawer}.tsx
│  │  └─ ui/{button,input,card,badge,dialog,sheet,dropdown,tabs,accordion,tooltip,slider}.tsx
│  ├─ lib/
│  │  ├─ auth/{client,mock,http}.ts
│  │  ├─ chat/{mock-engine,sessions}.ts
│  │  ├─ types.ts  validation.ts  session.ts  format.ts  cn.ts
│  ├─ context/{auth-context,chat-context}.tsx
│  ├─ middleware.ts
│  └─ config files
├─ PLAN.md
└─ README.md
```

---

## 12. Phases

| # | Phase | Deliverable |
|---|---|---|
| 0 | Foundation | Next 15 + TS + Tailwind 4, fonts, tokens, UI primitives, git init, app boots on `:3000` |
| 1 | Shell | Logo, public header (all states), footer, mobile nav, standardised buttons/inputs |
| 2 | Landing | All ten sections with final copy and the decision-gate visual, responsive + motion |
| 3 | Auth | Login / signup / forgot, zod validation, AuthContext, middleware + client guards, mock adapter |
| 4 | Chat | App shell, sidebar, thread, composer, empty/error/streaming states, persistence |
| 5 | Confidence panel | Dial, signals, gate badge, threshold sliders, pipeline trace, sources drawer |
| 6 | QA | 360/768/1024/1440 passes, keyboard + screen-reader labels, reduced motion, `next build` + strict TS, screenshots |

Roughly 10–14 focused hours total. Each phase ends with a checkpoint so you can redirect before the next begins.

---

## 13. Acceptance criteria

- `next build` and `tsc --noEmit` pass clean; no hydration or console errors.
- Landing correct at 360, 768, 1024, 1440px with no horizontal scroll.
- Header collapses to the sheet below `lg`; keyboard reachable; focus trapped and restored.
- Signup rejects invalid email, weak password, mismatch, and unticked terms with field-level messages.
- Signup → authenticated session that survives reload; `Sign out` clears it.
- Signed out `/chat` → `/login?next=/chat`; after login returns to `/chat`. Signed in `/login` → `/chat`.
- Chat streams a mock answer with a visible gate decision; the panel's `C` matches the band colour and the fired threshold.
- Threshold changes persist across reload and visibly change the gate outcome in the mock.
- Conversations persist per user; delete and rename work; empty and error states are reachable.
- Every control has an accessible name; body contrast ≥ 4.5:1; all motion respects `prefers-reduced-motion`.

---

## 14. Assumptions

- `#F4EDEO` in your note is read as **`#F4EDE0`** (the letter O is not valid in a hex colour) — say if you meant something else.
- The chat runs on a **mock engine**; no Python backend is started in this pass.
- Copy about benchmarks/evaluation stays placeholder-labelled until real numbers exist.
- Product name stays `CGSO-RAG` for now; a 2.0 rename is trivial later (one config constant).

---

## 15. Risks

- **v1 auth is not real.** `1.0` stores plaintext passwords in `localStorage` and accepts unknown emails. The mock adapter here is demo-only by design and documented as such; the http adapter is the path to real security.
- **Plaintext OpenRouter key** sits in `1.0\Documents\Tech_Docs\APi.txt` — rotate it and move it to a git-ignored `.env` before this goes public.
- **Cookie auth + CORS** will need explicit origins (`allow_credentials=True`, no `*`) when the FastAPI auth lands.
- **Long mock sessions** could hit `localStorage` limits; messages are capped per session and older ones pruned.

---

*Prepared 2026-11-07 · this document is the approval gate*

---

## 16. Progress log

### Phase 0 — Foundation ✅
- Next.js 15.5.29 + React 19.3.1 + TypeScript 5.9.3 + Tailwind CSS 4.3.5 installed in `Dev/frontend`.
- `app/globals.css` holds the Navy/Cream/Coral `@theme` tokens, base typography, focus ring,
  `paper-grid` / `text-gradient-warm` utilities, and reduced-motion overrides.
- Fraunces + Inter + JetBrains Mono self-hosted through `next/font`.
- `npm run build` and `tsc --noEmit` both pass.

### Phase 1 — Shell ✅
- `components/layout/logo.tsx`, `site-header.tsx`, `site-footer.tsx`; `app/(marketing)/layout.tsx`
  wires header + skip link + footer.
- Header: sticky/blur on scroll, anchor nav, signed-out and signed-in variants (avatar menu),
  full-height mobile sheet with scroll lock, Escape, focus trap and focus restore.
- Footer: navy four-column panel, `soon` markers instead of dead links, status dot, social links
  (inline SVG marks — lucide v1 dropped brand icons).
- Primitives: `Button` (+`buttonVariants`), `Input`, `Textarea`, `Card`, `Badge`.
- Landing currently renders the hero and a **Phase 1 design-foundations preview**; the remaining
  landing sections land in Phase 2.
- Legal stub pages added so footer links resolve.

Known gaps (expected at this phase):
- `/login`, `/signup`, `/chat`, `/settings` are linked but not built — they 404 until Phases 3–5.
- The header always renders signed out; `user` is a prop ready for `AuthContext`.
- Screenshots live in `Dev/.shots` (git-ignored).

### Phase 2 — Landing ✅
- Nine sections in `components/marketing`: hero, signal strip, problem, pipeline, decision gate,
  features, benchmarks, FAQ, final CTA, composed by `app/(marketing)/page.tsx`.
- `Reveal` wraps sections in an IntersectionObserver fade-up, disabled under
  `prefers-reduced-motion`, with a `<noscript>` fallback so content is never invisible without JS.
- Decision gate is the signature section: navy full-bleed, four confidence bands on a
  zero-to-one axis (coral → amber → blue → green) with θ_low / θ_mid / θ_high ticks aligned to
  the segment boundaries, plus one card per gate action.
- Benchmarks ship as a real comparison table with dashes and an “awaiting run” badge — no invented
  numbers.
- FAQ is an accessible disclosure group (`aria-expanded` / `aria-controls`, grid-row animation).
- Verified: `next build` clean, `tsc --noEmit` clean, screenshots at 1440px and 500px.

### Phase 3 — Auth ✅
- `lib/auth/client.ts` defines the swappable `AuthClient`; `lib/auth/mock.ts` is the demo
  implementation (salted SHA-256 hashes via Web Crypto, 1-day or 30-day session, seeded demo user).
- `context/auth-context.tsx` exposes `{ user, status, signIn, signUp, signInAsDemo, signOut,
  requestPasswordReset }`; root layout mounts the provider so the header reflects the session.
- Pages: `/login`, `/signup`, `/forgot-password` in a split-screen `(auth)` layout, plus the
  protected `(app)` group with `/chat` and `/settings`.
- Validation is zod schemas in `lib/validation.ts` shared by react-hook-form (`zodResolver`),
  including a password rules checklist and strength meter.
- Guard: `RequireAuth` handles the localStorage session; `middleware.ts` is written for the future
  httpOnly-cookie adapter and currently passes through in demo mode.
- Sign-out navigates with a full load to avoid a race where the protected layout bounces to
  `/login` before the router can return to `/`.
- Headless CDP smoke test (`npm run smoke:auth`) covers 12 behaviours — signup, session
  persistence, guard redirect, `?next` handling, login, sign-out, demo account and invalid input —
  all passing.

Known gaps at this phase:
- `/chat` is a signed-in placeholder; the thread, composer, confidence panel and thresholds are
  Phase 4–5.

### Phase 4 + 5 — Chat workspace and confidence panel ✅
- `lib/chat/` holds the types, a deterministic mock engine (`streamMockAnswer` emits
  classify → draft → score → gate, then streams tokens) and per-user localStorage storage.
- Workspace (`components/chat/chat-workspace.tsx`): conversation rail with search and grouping,
  streamed thread with gate badges, stop/regenerate/copy, auto-scrolling composer, and a
  responsive layout (rail and panel become sheets below `lg` / `xl`).
- Confidence panel: gauge, fired threshold, query class, model tier, latency, ETS/SCS/RSG bars with
  weights, live pipeline trace, source list with similarity scores and a source drawer.
- Threshold sliders clamp to keep θ_low < θ_mid < θ_high and persist per user.
- Headless CDP test (`npm run smoke:chat`): 16/16 checks — streaming, scoring, signals, trace,
  sources, persistence across reload, threshold persistence, source drawer, new chat, stop, delete.

### Deviations from the original plan
- `/chat/[id]` was replaced by a single `/chat` route with the active conversation persisted per
  user. Deep-linkable conversations can be added later without touching the data model.
- Conversation rename is not implemented; create, select, search and delete are.
- Sources open in a drawer from the panel rather than as inline citation chips in the answer.

### Phase 6 — FastAPI backend ✅
- `backend/cgso_rag/core` is the pipeline package: QCC, hybrid retrieval (BM25 + hashed dense
  embeddings, weighted RRF), generation providers, CCE, the Jev-backed gate with rule fallback,
  the action loop with a cost budget, TSO and persistence.
- `backend/cgso_rag/api` is a thin FastAPI wrapper: `POST /query`, `GET /query/stream` (SSE),
  `POST /feedback`, `GET /thresholds`, `GET /health`; components load once in the lifespan.
- Storage: SQLite for request summaries, feedback and per-class thresholds; daily JSONL for full
  traces; disk cache for Jev calls.
- Offline jobs: `build_index`, `fit_weights` (numpy logistic regression), `run_experiment`,
  `run_ablations`, `make_tables`, guarded `make_figures`.
- Verified: 51 pytest tests, ruff clean, a real `/query` → `/feedback` round trip, and a browser
  test proving the React UI streams from the backend and posts feedback (7/7 checks).

### Deliberate exclusions in the backend
vLLM, bitsandbytes/CUDA, NCM, RAGAS, HuggingFace `datasets`, W&B/MLflow, Docker, PostgreSQL and
scikit-learn were dropped: each adds weight without adding research value at this stage. The LLM,
Jev and embedder are interfaces with a mock default, so installing any of them later is a
configuration change rather than a rewrite.





