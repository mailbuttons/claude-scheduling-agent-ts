import { createServer } from "node:http";
import {
  Mailbuttons,
  WebhookPayloadError,
  WebhookSignatureError,
  parseWebhook,
  verifyWebhook,
  type MailPolicy as WireMailPolicy,
} from "@mailbuttons/sdk";
import { policy } from "./policy.js";
import { runAgent } from "./agent.js";
import { Tools } from "./tools.js";

async function main(): Promise<void> {
  const required = ["MAILBUTTONS_API_KEY", "ANTHROPIC_API_KEY", "DEMO_MAILBOX_ID"] as const;
  for (const k of required) {
    if (!process.env[k]) throw new Error(`${k} is required (see .env.example)`);
  }

  const mailboxId = Number(process.env.DEMO_MAILBOX_ID!);
  const webhookSecret = process.env.MAILBUTTONS_WEBHOOK_SECRET ?? "dev-webhook-secret";

  const client = new Mailbuttons({
    apiKey: process.env.MAILBUTTONS_API_KEY!,
    baseUrl: process.env.MAILBUTTONS_BASE_URL ?? "https://mailbuttons.com/api",
  });

  // policy.ts uses RegExp for content-guard ergonomics. The wire format wants
  // a string with an inline `(?i)` flag if the regex was case-insensitive.
  const wirePolicy: WireMailPolicy = {
    defaultAction: policy.defaultAction,
    senders: policy.senders,
    auditLog: policy.auditLog,
    contentGuards: (policy.contentGuards ?? []).map((g) => ({
      reject: g.reject.flags.includes("i") ? `(?i)${g.reject.source}` : g.reject.source,
      reason: g.reason,
    })),
  };

  const { version, warnings } = await client.setPolicy(mailboxId, wirePolicy);
  console.log(`Policy uploaded; version=${version}`);
  for (const w of warnings) console.warn(`policy warning: ${w}`);

  const tools = new Tools();
  const port = Number(process.env.PORT ?? 5050);

  const server = createServer((req, res) => {
    void (async () => {
      if (req.method !== "POST") {
        res.statusCode = 405;
        res.end();
        return;
      }
      let raw = "";
      for await (const chunk of req) raw += chunk;
      const sig = String(req.headers["x-mailbuttons-signature"] ?? "");
      try {
        if (!verifyWebhook(raw, sig, webhookSecret)) {
          res.statusCode = 401;
          res.end("invalid signature");
          return;
        }
        const event = parseWebhook(raw);
        if (event.type === "inbound_message") {
          const msg = event.data;
          console.log(`Inbound: ${msg.from} (${msg.capabilities.join(",") || "no caps"})`);
          const result = await runAgent(msg, tools);
          if (result.replyText) {
            await client.reply(mailboxId, msg, result.replyText);
            console.log(`Replied; tools used: ${result.toolsUsed.join(",")}`);
          } else {
            console.log(`No reply (capabilities = ${msg.capabilities.join(",")})`);
          }
        }
        res.statusCode = 204;
        res.end();
      } catch (err) {
        if (err instanceof WebhookSignatureError || err instanceof WebhookPayloadError) {
          res.statusCode = 401;
          res.end(err.message);
          return;
        }
        res.statusCode = 500;
        res.end(String(err));
      }
    })();
  });
  server.listen(port);

  console.log(`Listening on http://localhost:${port}`);
  console.log(`Send mail from boss@acme.com to your mailbox to see it work.`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
