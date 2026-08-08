import { readFile } from "node:fs/promises";

const files = ["wrangler.toml", "README.md", "docs/DEPLOYMENT.md"];
const forbidden = [
  "REPLACE_WITH",
  "PROJECT.supabase.co",
  "worker.example.workers.dev",
  "your-worker.workers.dev",
];

for (const file of files) {
  const text = await readFile(file, "utf8");
  for (const marker of forbidden) {
    if (text.includes(marker)) throw new Error(`${file} contains forbidden deployment placeholder: ${marker}`);
  }
}

const wrangler = await readFile("wrangler.toml", "utf8");
if (wrangler.includes("[[kv_namespaces]]")) throw new Error("wrangler.toml must not contain an unprovisioned KV binding");
if (!wrangler.includes("bucket_name = \"agent08-artifacts\"")) throw new Error("R2 bucket binding missing");

try {
  const workflow = await readFile(".github/workflows/deploy.yml", "utf8");
  if (!workflow.includes("bun run validate-config")) throw new Error("workflow must run configuration validation");
  if (workflow.includes("bun run build      - run:")) throw new Error("workflow contains a malformed combined step");
} catch (error) {
  if (error?.code !== "ENOENT") throw error;
}

console.log("configuration validation passed");
