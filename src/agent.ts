import { query } from "@anthropic-ai/claude-agent-sdk";
import type { Message } from "@mailbuttons/sdk";
import type { Capability } from "./policy.js";
import { buildMcpServer, type ToolsLike } from "./tool_handlers.js";

const SYSTEM_PROMPT = `You are a scheduling assistant that acts on behalf of the mailbox owner.
You communicate only by email and your reply will be sent verbatim.
You may only call the tools provided to you; do not attempt to act
outside them. If the sender's request is ambiguous, ask a clarifying
question in your reply rather than guessing. Be concise.`;

const REPLY_CAPS = new Set<Capability>(["propose_meeting", "confirm_meeting"]);

export interface AgentResult {
  replyText?: string;
  toolsUsed: string[];
}

export async function runAgent(msg: Message, tools: ToolsLike): Promise<AgentResult> {
  // The SDK types capabilities as `string[]` so any backend-defined capability
  // can flow through. The platform's policy evaluator has already filtered to
  // the four scheduling-specific values we know about, so narrowing here is safe.
  const caps = msg.capabilities as Capability[];
  const server = buildMcpServer(tools, caps);
  const allowed = caps.map((c) => `mcp__sched__${c}`);
  const used: string[] = [];
  let result: string | undefined;

  const prompt = `From: ${msg.from}\nSubject: ${msg.subject ?? ""}\n\n${msg.bodyText ?? ""}`;
  const options = { mcpServers: { sched: server }, allowedTools: allowed, systemPrompt: SYSTEM_PROMPT, model: "claude-sonnet-4-6" };
  for await (const m of query({ prompt, options })) {
    if (m.type === "assistant")
      for (const b of m.message.content) if (b.type === "tool_use") used.push(b.name);
    if (m.type === "result" && m.subtype === "success") result = m.result;
  }
  const wantsReply = caps.some((c) => REPLY_CAPS.has(c));
  return { replyText: wantsReply ? result : undefined, toolsUsed: used };
}
