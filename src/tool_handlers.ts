/**
 * Wires the four scheduling tools into MCP-server form for the Claude Agent
 * SDK. Kept separate from `tools.ts` so the Tools class itself stays SDK-free
 * and unit-testable.
 */
import { tool, createSdkMcpServer } from "@anthropic-ai/claude-agent-sdk";
import { z } from "zod";
import type { Capability } from "./policy.js";
import type { Tools } from "./tools.js";

export type ToolsLike = Pick<
  Tools,
  "read_calendar" | "propose_meeting" | "confirm_meeting" | "ingest_conflict_notice"
>;

function asText(value: unknown) {
  return { content: [{ type: "text" as const, text: JSON.stringify(value) }] };
}

export function buildMcpServer(tools: ToolsLike, capabilities: Capability[]) {
  const all = {
    read_calendar: tool(
      "read_calendar",
      "Get busy slots for an attendee within a date range.",
      { attendee: z.string(), from: z.string(), to: z.string() },
      async (a) => asText(tools.read_calendar(a.attendee, { from: a.from, to: a.to })),
    ),
    propose_meeting: tool(
      "propose_meeting",
      "Propose a meeting slot that works for all attendees.",
      {
        attendees: z.array(z.string()),
        durationMinutes: z.number(),
        windowFrom: z.string(),
        windowTo: z.string(),
      },
      async (a) =>
        asText(
          tools.propose_meeting({
            attendees: a.attendees,
            durationMinutes: a.durationMinutes,
            window: { from: a.windowFrom, to: a.windowTo },
          }),
        ),
    ),
    confirm_meeting: tool(
      "confirm_meeting",
      "Write a meeting to the calendar.",
      {
        start: z.string(),
        end: z.string(),
        attendees: z.array(z.string()),
        title: z.string(),
      },
      async (a) =>
        asText(
          tools.confirm_meeting({
            slot: { start: a.start, end: a.end },
            attendees: a.attendees,
            title: a.title,
          }),
        ),
    ),
    ingest_conflict_notice: tool(
      "ingest_conflict_notice",
      "Record a conflict notice from a calendar bot.",
      { meetingId: z.string(), detail: z.string() },
      async (a) => asText(tools.ingest_conflict_notice(a)),
    ),
  };
  const enabled = capabilities
    .map((c) => all[c as keyof typeof all])
    .filter((t): t is NonNullable<typeof t> => t !== undefined);
  return createSdkMcpServer({ name: "sched", version: "1.0.0", tools: enabled });
}
