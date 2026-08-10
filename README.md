# RegisterOS — Full-Stack Restaurant POS System

A complete point-of-sale system built for a real Chinese takeout restaurant, and designed from the ground up to double as a portfolio piece demonstrating production-grade engineering: idempotent payments, offline-first sync with conflict resolution, OCR-based menu ingestion, and real-time multi-terminal updates.

**Live demo:** [registeros.vercel.app](https://registeros.vercel.app)
**Backend:** Deployed on Railway (Node/Express + PostgreSQL)
**Frontend:** Deployed on Vercel (React/Vite)

> Card payments run in Stripe test mode (`pm_card_visa`) rather than against a physical card reader — this was a deliberate scope decision. The parts of this project meant to demonstrate systems-design ability (idempotency, offline conflict resolution, webhook verification) don't require real hardware, and a Stripe Terminal integration would have added SDK/device-pairing complexity without deepening the actual engineering story.

---

## Why this project exists

This started as a way to replace a paid third-party POS service at my family's restaurant, and became a vehicle for building the kind of systems most POS tutorials skip: what happens when the network drops mid-order, what happens when a payment request gets retried, what happens when two terminals edit the same order at once. Those are the parts of this README worth reading closely.

---

## Feature Overview

**Core order flow**
- JWT-authenticated multi-terminal register with full order lifecycle (open → sent to kitchen → paid → closed)
- Full-screen order workspace: line items, live totals, discount/tip entry, cancel confirmation, and payment — all in one view, no page navigation mid-order
- Kitchen ticket and customer receipt printing via React Portals, scoped with print-specific CSS so only the ticket content renders (not the whole app)

**Payments**
- Idempotent cash and card payments (see [Idempotency](#idempotent-payments) below)
- Stripe Checkout integration for online ordering, with signature-verified webhooks
- Refunds with their own independent idempotency guarantee

**Offline resilience**
- IndexedDB-backed action queue: writes made while offline are queued and replayed automatically on reconnect
- Optimistic concurrency conflict detection — verified with a real two-browser test, not just unit-tested in isolation

**Menu management**
- Google Cloud Vision OCR: photograph a printed menu, get back parsed name/price candidates with confidence scoring (high/medium/low), reviewable and editable before committing
- Category-based organization with a type-ahead-or-pick category selector

**Multi-terminal sync**
- Socket.IO powers live order updates across every open terminal in a restaurant — a payment or status change on one screen appears on all others instantly

**Customer relationships**
- Customer records keyed by phone number (not order), so notes and order history persist across visits regardless of which day or which order the customer used
- Order history modal showing past orders, itemized, with a running lifetime-spend total

**Online ordering**
- Public-facing ordering page per restaurant slug, with its own Stripe Checkout flow, rate-limited against abuse, and gated by the restaurant's actual configured opening hours

**Reporting**
- Date-range sales reports with revenue-by-day, top items, and revenue-by-payment-method breakdowns
- Per-day expandable order list showing full receipt detail for any paid order
- End-of-day "Close Day" flow: archives voided orders, deletes abandoned open orders, and locks in a daily closing summary (cash/card/online totals)

---

## Architecture & Key Technical Decisions

### Idempotent payments

Every card payment carries a client-generated `idempotencyKey`, passed through to Stripe's PaymentIntent API. If a payment request fails partway through (network drop, terminal crash, double-tap), retrying with the same key does not create a second charge — the backend checks for an existing `Payment` row with that key and short-circuits to return the original result if one already succeeded.

Refunds use the identical pattern with their own `refundIdempotencyKey`, independent of the original charge's key, so a refund can be safely retried without risk of double-refunding.

This is arguably the single most commonly-asked systems-design question in payments interviews, and this project has a working, tested implementation rather than a theoretical description of one.

### Offline-first sync with optimistic concurrency

The frontend's Axios client intercepts failed write requests (POST/PATCH/DELETE) when the browser is offline, and queues them in IndexedDB instead of failing outright. On reconnect, queued actions replay against the server in order.

The harder problem: what if the order was *also* modified by a different terminal while this one was offline? Discount and tip mutations carry an `X-Baseline-Updated-At` header — the client's last-known `updatedAt` timestamp for that order. If the server's current `updatedAt` doesn't match, it rejects the write with a 409 conflict rather than silently overwriting someone else's change. This was verified with a real two-browser test: one terminal offline, a conflicting edit made on a second terminal, then the first terminal reconnecting — the conflict banner correctly surfaced instead of clobbering the newer data.

### OCR-based menu ingestion

Rather than requiring manual entry of every menu item, the menu-scan flow sends a photographed menu through Google Cloud Vision's text detection, then runs the raw text through a custom parser (`services/ocr.js`) that:
- Matches price-like patterns (`$12.50`, `12.50`) against nearby text to pair names with prices
- Assigns a confidence tier (high/medium/low) based on how directly a name and price appear associated on the same or adjacent line
- Filters out obvious OCR noise (single-character fragments, stray punctuation-only lines)

Results are never auto-committed — the reviewer sees every candidate, color-coded by confidence, and can edit, exclude, or approve each one before it becomes a real menu item.

### Real-time multi-terminal sync

Socket.IO rooms are scoped per restaurant (`restaurantId`), so a payment completed on Terminal A emits an `order:updated` event that Terminal B receives and applies immediately — no polling, no manual refresh.

---

## Real Bugs Found and Fixed

These are documented deliberately, because debugging real problems is a better signal than a project that never had any:

- **Recurring Prisma `include` omission** — multiple times across payments, order status transitions, and item mutations, an update would return an order object missing its `items` relation, silently breaking downstream UI. Root-caused as a pattern (not a one-off) and fixed by auditing every Prisma `update()` call for a matching `include`.
- **Cross-project Railway networking failure** — during deployment, the backend and its PostgreSQL database were accidentally provisioned in two separate Railway projects. Railway's private networking (`*.railway.internal`) only resolves *within* a project, so every database connection failed with `P1001` despite a seemingly correct `DATABASE_URL` reference. Fixed by re-provisioning Postgres inside the same project as the backend service.
- **Git author identity mismatch blocking Vercel deploys** — Vercel rejected a deployment because the pushed commit's author email didn't match a recognized contributor on the connected GitHub account (a stale global `git config` from another machine/project). Fixed by correcting `user.name`/`user.email` and amending the commit with `--reset-author`.
- **Hardcoded `localhost` URLs surviving into "production-ready" code** — found in three separate places after the fact: the Axios API client, the Socket.IO client, and the backend's Stripe Checkout redirect URLs. All three worked perfectly in local development and would have silently broken in production. Fixed by routing all three through environment variables (`VITE_API_URL`, `FRONTEND_URL`) rather than trusting that "it works on my machine" generalizes.
- **Google Cloud service account credentials on a filesystem that doesn't reliably persist them** — `GOOGLE_APPLICATION_CREDENTIALS` pointed at a local JSON key file, which isn't a viable pattern on Railway. Fixed by base64-encoding the credential JSON into an environment variable and decoding it in-memory at startup, avoiding any credential file on disk in production.
- **SPA client-side routing returning Vercel's 404 on direct navigation** — visiting a deep link like `/order/some-slug` directly (rather than navigating there from within the loaded app) hit Vercel's own static-file 404 before React Router ever got a chance to handle the route. Fixed with a `vercel.json` rewrite rule routing all paths to `index.html`.

---

## Tech Stack

**Frontend:** React 19, Vite, React Router, Zustand, Axios, Socket.IO client, IndexedDB (via `idb`)
**Backend:** Node.js, Express 5, Prisma ORM, PostgreSQL, Socket.IO, JWT auth, bcrypt
**Payments:** Stripe (Checkout, PaymentIntents, Webhooks, Refunds)
**OCR:** Google Cloud Vision API
**Deployment:** Railway (backend + Postgres), Vercel (frontend)

---

## Local Setup

**Backend**
```bash
cd pos-backend
npm install
# create .env with DATABASE_URL, JWT_SECRET, STRIPE_SECRET_KEY,
# STRIPE_WEBHOOK_SECRET, GOOGLE_APPLICATION_CREDENTIALS, FRONTEND_URL
npx prisma migrate dev
npm run dev
```

**Frontend**
```bash
cd pos-frontend
npm install
# create .env with VITE_API_URL=http://localhost:4000
npm run dev
```

**Stripe webhooks (local)**
```bash
stripe listen --forward-to localhost:4000/webhook/stripe
```

---

## Deliberate Scope Decisions

Not every feature discussed during planning made it in — and that was intentional:
- **Dine-in/table management, QR ordering** — dropped in favor of Delivery, since the target restaurant is takeout-only
- **Stripe Terminal (physical card reader)** — scoped out; see the note at the top of this README
- **Bilingual UI toggle** — descoped to keep focus on core transactional correctness
- **Per-staff accounts** — a single shared login per restaurant was sufficient for the actual use case; multi-user auth was not worth the added complexity here
