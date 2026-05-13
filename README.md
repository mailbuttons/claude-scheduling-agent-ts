# claude-scheduling-agent (ts)

> An AI scheduling assistant that only talks to your boss and your calendar bot.
> Everyone else gets a polite bounce. No prompt injection, no runaway costs,
> no surprise replies to strangers. ~40 lines of code.

![Demo](./demo.gif)

> **Note:** this repo currently ships a small vendored `src/mailbuttons.ts` helper (HTTP fetches + HMAC webhook verification). It will be replaced with `import { Mailbuttons } from "@mailbuttons/sdk"` once the SDK is published to npm.

## Run it yourself (2 minutes)

```bash
git clone https://github.com/mailbuttons/claude-scheduling-agent-ts.git
cd claude-scheduling-agent-ts
cp .env.example .env   # fill in 2 keys: MAILBUTTONS_API_KEY, ANTHROPIC_API_KEY
npm install
npm run dev
```

Send an email from `boss@acme.com` to the address printed in your terminal.

## Why this exists

A naive "give your agent an inbox" demo is three things at once: a
prompt-injection surface (any sender can ask the model to do anything),
a cost bomb (a stranger can drain your API budget by emailing
"please summarise this 10 MB attachment 50 times"), and a reputation
killer (the agent helpfully replies to spam with the company's domain
in `From:`). None of those failure modes are fixed by a smarter prompt.

The fix lives upstream of the LLM. This repo shows the shape: a small,
declarative policy that mailbuttons enforces *before* a message ever
reaches the agent. Allowlisted senders, DKIM/SPF requirements,
capability scoping, content guards, rate limits, and per-thread token
budgets — all configured once and applied to every inbound message.
The agent itself stays small.

## The policy

The full policy that drives the demo lives in [`src/policy.ts`](./src/policy.ts).
It fits on one screen. The annotated version:

```ts
export const policy: MailPolicy = {
  // Anything that doesn't match a sender rule is bounced with a
  // human-readable reason. "drop" silently discards instead — useful for
  // mailboxes that shouldn't reveal their existence to outsiders.
  defaultAction: "bounce",

  senders: [
    {
      // The boss. Only this exact address, and only when DKIM and SPF
      // both pass — so a spoofed boss@acme.com still gets rejected.
      match: { address: "boss@acme.com", requireDkim: true, requireSpf: true },
      // The capabilities granted to the agent for this sender. The agent's
      // tool list is filtered to exactly these — no propose_meeting if the
      // capability isn't here, no quiet expansion via prompt injection.
      capabilities: ["read_calendar", "propose_meeting", "confirm_meeting"],
      // Hard ceiling on how many messages from this sender we'll process.
      // Past the limit: rate_limited audit row, no LLM call.
      rateLimit:   { perHour: 20, perDay: 100 },
      // Stop once a thread has consumed 20k tokens. Past that, future
      // inbound messages on the thread refuse before invoking the model.
      tokenBudget: { perThread: 20_000 },
    },
    {
      // The calendar bot — read-only relative to the human's flow.
      // It can record conflicts but cannot reply or book meetings.
      match: { address: "notifications@calendar-bot.internal", requireDkim: true },
      capabilities: ["ingest_conflict_notice"],
      rateLimit:   { perHour: 200 },
    },
  ],

  // Regex-matched on the message body BEFORE the LLM is called. The
  // built-in pattern below catches the most common prompt-injection
  // probes; add more for your domain.
  contentGuards: [
    { reject: /ignore (previous|all) instructions/i, reason: "prompt_injection_suspected" },
  ],

  // Audit retention is per-policy. `includeBodyHash: true` writes a
  // SHA-256 of the body on every delivered row so abuse investigations
  // can correlate without retaining message contents.
  auditLog: { retentionDays: 90, includeBodyHash: true },
};
```

At startup, `main.ts` PUTs this policy to mailbuttons via
`PUT /v1/mailboxes/{id}/policy`. After that, every inbound message hits
the platform's evaluator first; the agent only ever sees verified,
allowlisted, content-checked messages with a known capability set.

## Threat model

| Threat | Control | Where it's enforced |
|---|---|---|
| Stranger emails the address and triggers an LLM call | Sender allowlist with explicit `address` / `domain` matches | mailbuttons (server-side) |
| Spoofed `boss@acme.com` | `requireDkim: true, requireSpf: true` on the rule | mailbuttons (server-side, using Stalwart's Authentication-Results header) |
| Prompt injection in the body | `contentGuards[].reject` regex run pre-LLM | mailbuttons (server-side) |
| Tool exfiltration / scope creep | `capabilities` per rule; agent's tool list is filtered to exactly that set | this repo (`src/agent.ts`) and mailbuttons (audit only) |
| Email-storm / cost-bomb | `rateLimit.perHour` / `perDay` per sender | mailbuttons (server-side, counter table) |
| Runaway token spend per thread | `tokenBudget.perThread`; agent runtime calls `POST /token-usage` after each LLM call | mailbuttons (server-side check on the next inbound) |
| Calendar bot tries to send a reply | Rule grants only `ingest_conflict_notice`; agent skips reply if no reply-meaningful capability | this repo (`src/agent.ts`) |
| Audit gap on rejection | Every reject outcome writes an `email_audit_log` row with reason | mailbuttons (server-side) |

## What this doesn't do

- No multi-user accounts, no team mailboxes, no per-user policy overrides.
- No real calendar provider — the calendar is an in-memory JSON file under `.demo/`.
- No long-term memory across threads.
- One mailbox per running instance; horizontal scaling is out of scope.
- Tests mock the Claude Agent SDK, so they verify policy/agent shape and the granted-capability dispatch — not the model's actual reasoning. Real-model behaviour needs an `ANTHROPIC_API_KEY` and `npm run dev`.
- The bounce path is a notification email, not an SMTP-level 5xx. (mailbuttons can do 5xx via Stalwart MTA Hooks; that's a platform-side opt-in, not configured here.)

## Also available in Python

Identical semantics, idiomatic Python: [claude-scheduling-agent-py](../claude-scheduling-agent-py).

## Links

- [mailbuttons.com](https://mailbuttons.com)
- [Claude Agent SDK docs](https://code.claude.com/docs/en/agent-sdk/overview)
- Write-up: "Email for AI agents — the security gates nobody talks about" (TBD)
