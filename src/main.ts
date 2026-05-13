import { policy } from "./policy.js";
import { runAgent } from "./agent.js";
import { Tools } from "./tools.js";
import { MailbuttonsClient } from "./mailbuttons.js";

async function main(): Promise<void> {
  const required = ["MAILBUTTONS_API_KEY", "ANTHROPIC_API_KEY", "DEMO_MAILBOX_ID"] as const;
  for (const k of required) {
    if (!process.env[k]) throw new Error(`${k} is required (see .env.example)`);
  }

  const client = new MailbuttonsClient({
    baseUrl: process.env.MAILBUTTONS_BASE_URL ?? "https://mailbuttons.com/api",
    apiKey: process.env.MAILBUTTONS_API_KEY!,
    mailboxId: Number(process.env.DEMO_MAILBOX_ID!),
    webhookSecret: process.env.MAILBUTTONS_WEBHOOK_SECRET ?? "dev-webhook-secret",
  });

  const { version, warnings } = await client.putPolicy(policy);
  console.log(`Policy uploaded; version=${version}`);
  for (const w of warnings) console.warn(`policy warning: ${w}`);

  const tools = new Tools();
  const port = Number(process.env.PORT ?? 5050);
  client.listen(port, async (msg) => {
    console.log(`Inbound: ${msg.from} (${msg.capabilities.join(",") || "no caps"})`);
    const result = await runAgent(msg, tools);
    if (result.replyText) {
      await client.reply(msg, result.replyText);
      console.log(`Replied; tools used: ${result.toolsUsed.join(",")}`);
    } else {
      console.log(`No reply (capabilities = ${msg.capabilities.join(",")})`);
    }
  });

  console.log(`Listening on http://localhost:${port}`);
  console.log(`Send mail from boss@acme.com to your mailbox to see it work.`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
