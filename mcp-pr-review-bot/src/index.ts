import fs from "node:fs";
import path from "node:path";
import { runPrReview } from "./workflow/reviewRunner.js";

function loadLocalEnv(): void {
  const envPath = path.resolve(process.cwd(), ".env");
  if (!fs.existsSync(envPath)) return;
  const lines = fs.readFileSync(envPath, "utf-8").split("\n");
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq === -1) continue;
    const key = trimmed.slice(0, eq).trim();
    const val = trimmed.slice(eq + 1).trim();
    if (!(key in process.env)) {
      process.env[key] = val;
    }
  }
}

async function main(): Promise<void> {
  loadLocalEnv();

  const owner = process.env.GITHUB_OWNER || "vsvshinde1994";
  const repo = process.env.GITHUB_REPO || "Enrichment-Lookup-Coordinator";
  const pullNumber = Number(process.env.PR_NUMBER || process.argv[2]);
  const dryRun = process.env.DRY_RUN === "true" || process.argv.includes("--dry-run");

  if (!pullNumber || Number.isNaN(pullNumber)) {
    throw new Error("Missing PR number. Pass PR_NUMBER env var or CLI argument.");
  }

  const githubToken = process.env.GITHUB_TOKEN;
  if (!githubToken) {
    throw new Error("Missing GITHUB_TOKEN environment variable.");
  }

  const report = await runPrReview({
    owner,
    repo,
    pullNumber,
    githubToken,
    githubMcpPath: process.env.GITHUB_MCP_PATH || "github-mcp-server",
    gdriveOAuthPath: process.env.GDRIVE_OAUTH_PATH || "./gcp-oauth.keys.json",
    gdriveCredentialsPath: process.env.GDRIVE_CREDENTIALS_PATH || "./credentials.json",
    driveFolderId: process.env.DRIVE_STANDARDS_FOLDER_ID || "",
    llm: {
      geminiApiKey: process.env.GEMINI_API_KEY,
      geminiModel: process.env.GEMINI_MODEL,
      groqApiKey: process.env.GROQ_API_KEY,
      openrouterApiKey: process.env.OPENROUTER_API_KEY,
    },
    dryRun,
    reportOutDir: process.env.REPORT_OUT_DIR || "./dashboard/public/reports",
  });

  console.log(
    `Review complete for PR #${report.pr.number} (${report.review.verdict}) via ${report.providerUsed}/${report.modelUsed}. Findings: ${report.review.inlineComments.length}`
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
