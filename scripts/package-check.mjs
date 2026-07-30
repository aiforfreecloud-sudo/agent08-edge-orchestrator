import { readFile } from "node:fs/promises";

const required = ["README.md", "IMPLEMENTATION_REPORT.md", "wrangler.toml", "src/worker.js", "supabase/migrations/001_agent_state.sql", ".github/workflows/validate.yml"];
for (const file of required) await readFile(new URL(`../${file}`, import.meta.url));
console.log(`package check passed: ${required.length} required files`);
