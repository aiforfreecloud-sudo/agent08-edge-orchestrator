import { readFile } from "node:fs/promises";

const required = ["README.md", "IMPLEMENTATION_REPORT.md", "wrangler.toml", "index.html", "vite.config.js", "src/worker.js", "src/orchestrator.js", "src/skills.js", "src/main.jsx", "src/styles.css", "supabase/migrations/001_agent_state.sql", "supabase/migrations/002_human_first_ai_os.sql", ".github/workflows/deploy.yml"];
for (const file of required) await readFile(new URL(`../${file}`, import.meta.url));
console.log(`package check passed: ${required.length} required files`);
