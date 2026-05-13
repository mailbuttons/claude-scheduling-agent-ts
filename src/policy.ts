export type Capability =
  | "read_calendar"
  | "propose_meeting"
  | "confirm_meeting"
  | "ingest_conflict_notice";

export interface SenderMatch {
  address?: string;
  domain?: string;
  requireDkim?: boolean;
  requireSpf?: boolean;
}
export interface RateLimit { perHour?: number; perDay?: number }
export interface TokenBudget { perThread?: number; perDay?: number }
export interface ContentGuard { reject: RegExp; reason: string }
export interface AuditConfig { retentionDays: number; includeBodyHash: boolean }

export interface SenderRule {
  match: SenderMatch;
  capabilities: Capability[];
  rateLimit?: RateLimit;
  tokenBudget?: TokenBudget;
}

export interface MailPolicy {
  defaultAction: "bounce" | "drop";
  senders: SenderRule[];
  contentGuards?: ContentGuard[];
  auditLog: AuditConfig;
}

export const policy: MailPolicy = {
  defaultAction: "bounce",
  senders: [
    {
      match: { address: "boss@acme.com", requireDkim: true, requireSpf: true },
      capabilities: ["read_calendar", "propose_meeting", "confirm_meeting"],
      rateLimit: { perHour: 20, perDay: 100 },
      tokenBudget: { perThread: 20_000 },
    },
    {
      match: { address: "notifications@calendar-bot.internal", requireDkim: true },
      capabilities: ["ingest_conflict_notice"],
      rateLimit: { perHour: 200 },
    },
  ],
  contentGuards: [
    { reject: /ignore (previous|all) instructions/i, reason: "prompt_injection_suspected" },
  ],
  auditLog: { retentionDays: 90, includeBodyHash: true },
};
