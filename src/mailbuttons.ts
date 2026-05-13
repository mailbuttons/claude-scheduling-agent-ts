/**
 * Thin HTTP wrapper around the mailbuttons platform: register a policy,
 * receive verified inbound events, send replies, and read audit log entries.
 *
 * This file is the integration's *contract* against mailbuttons — it does
 * NOT enforce policy. Mailbuttons does that server-side; we just register
 * the policy at startup and trust the verdict that comes back on each event.
 */
import { createHmac, timingSafeEqual } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { Capability, MailPolicy } from "./policy.js";

export type Verdict = "pass" | "fail" | "softfail" | "neutral" | "temperror" | "permerror" | "none";

export interface Verification {
  dkim: Verdict;
  spf: Verdict;
  dmarc: Verdict;
  fromAlignment: boolean | null;
}

export interface VerifiedMessage {
  messageId: string;
  threadId: string | null;
  from: string;
  to: string;
  subject: string | null;
  bodyText: string | null;
  receivedAt: string;
  verification: Verification;
  /** Capabilities the platform's evaluator granted this message. */
  capabilities: Capability[];
}

export interface AuditEntry {
  messageId: string;
  threadId: string | null;
  outcome:
    | "delivered"
    | "rejected_at_verification"
    | "rejected_at_policy"
    | "rejected_at_content_guard"
    | "rate_limited"
    | "budget_exhausted";
  reason: string | null;
  capabilitiesGranted: { capabilities: Capability[]; rule_index: number } | null;
  toolsUsed: unknown;
  replySent: unknown;
  bodyHash: string | null;
}

export interface MailbuttonsConfig {
  baseUrl: string;
  apiKey: string;
  mailboxId: number;
  webhookSecret: string;
}

export class MailbuttonsClient {
  constructor(private readonly cfg: MailbuttonsConfig) {}

  async putPolicy(policy: MailPolicy): Promise<{ version: number; warnings: string[] }> {
    const wirePolicy = {
      ...policy,
      contentGuards: (policy.contentGuards ?? []).map((g) => ({
        reject: g.reject.source + (g.reject.flags.includes("i") ? "" : ""),
        reason: g.reason,
      })),
    };
    // Re-emit JS regexes as the (?i) inline-flag form server-side regex understands.
    if (policy.contentGuards) {
      wirePolicy.contentGuards = policy.contentGuards.map((g) => ({
        reject: g.reject.flags.includes("i") ? `(?i)${g.reject.source}` : g.reject.source,
        reason: g.reason,
      }));
    }
    const res = await this.request("PUT", `/v1/mailboxes/${this.cfg.mailboxId}/policy`, wirePolicy);
    return { version: res.version as number, warnings: (res.warnings as string[]) ?? [] };
  }

  async reply(message: VerifiedMessage, body: string): Promise<void> {
    await this.request("POST", `/v1/mailboxes/${this.cfg.mailboxId}/threads/${encodeURIComponent(message.threadId ?? message.messageId)}/reply`, {
      body,
      inReplyTo: message.messageId,
    });
  }

  async getAuditEntry(messageId: string): Promise<AuditEntry | null> {
    const res = await this.request("GET", `/v1/mailboxes/${this.cfg.mailboxId}/audit-logs?message_id=${encodeURIComponent(messageId)}`);
    const items = (res.items as AuditEntry[]) ?? [];
    return items[0] ?? null;
  }

  async recordTokenUsage(threadId: string, tokens: number): Promise<{ thread_total: number; day_total: number }> {
    return (await this.request(
      "POST",
      `/v1/mailboxes/${this.cfg.mailboxId}/threads/${encodeURIComponent(threadId)}/token-usage`,
      { tokens },
    )) as { thread_total: number; day_total: number };
  }

  /**
   * Start an HTTP server that receives verified inbound events from mailbuttons.
   * Each request is HMAC-verified before `handler` is invoked.
   */
  listen(port: number, handler: (msg: VerifiedMessage) => Promise<void>): { close: () => void } {
    const server = createServer((req, res) => {
      void this.handleRequest(req, res, handler);
    });
    server.listen(port);
    return { close: () => server.close() };
  }

  verifyHmac(rawBody: string, signature: string): boolean {
    const expected = createHmac("sha256", this.cfg.webhookSecret).update(rawBody).digest("hex");
    const got = signature.replace(/^sha256=/, "");
    if (expected.length !== got.length) return false;
    return timingSafeEqual(Buffer.from(expected), Buffer.from(got));
  }

  private async handleRequest(
    req: IncomingMessage,
    res: ServerResponse,
    handler: (msg: VerifiedMessage) => Promise<void>,
  ): Promise<void> {
    if (req.method !== "POST") {
      res.statusCode = 405;
      res.end();
      return;
    }
    let raw = "";
    for await (const chunk of req) raw += chunk;
    const sig = String(req.headers["x-mailbuttons-signature"] ?? "");
    if (!this.verifyHmac(raw, sig)) {
      res.statusCode = 401;
      res.end("invalid signature");
      return;
    }
    try {
      await handler(JSON.parse(raw) as VerifiedMessage);
      res.statusCode = 204;
      res.end();
    } catch (err) {
      res.statusCode = 500;
      res.end(String(err));
    }
  }

  private async request(method: string, path: string, body?: unknown): Promise<Record<string, unknown>> {
    const r = await fetch(`${this.cfg.baseUrl}${path}`, {
      method,
      headers: {
        "Authorization": `Bearer ${this.cfg.apiKey}`,
        "Content-Type": "application/json",
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    if (!r.ok) throw new Error(`mailbuttons ${method} ${path}: ${r.status} ${await r.text()}`);
    return (await r.json()) as Record<string, unknown>;
  }
}
