import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { runPrReview } from "./workflow/reviewRunner.js";

function loadLocalEnv(): void {
  const envPath = path.resolve(process.cwd(), ".env");
  if (!fs.existsSync(envPath)) return;
  for (const line of fs.readFileSync(envPath, "utf-8").split("\n")) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq === -1) continue;
    const key = trimmed.slice(0, eq).trim();
    const val = trimmed.slice(eq + 1).trim();
    if (!(key in process.env)) process.env[key] = val;
  }
}

loadLocalEnv();
const PORT = Number(process.env.BRIDGE_PORT || 4310);

const server = http.createServer(async (req, res) => {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");

  if (req.method === "OPTIONS") {
    res.writeHead(204);
    res.end();
    return;
  }

  if (req.method === "GET" && req.url === "/api/health") {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(
      JSON.stringify({
        ok: true,
        repo: `${process.env.GITHUB_OWNER || "vsvshinde1994"}/${process.env.GITHUB_REPO || "Enrichment-Lookup-Coordinator"}`,
        hasGeminiKey: Boolean(process.env.GEMINI_API_KEY),
        hasGithubToken: Boolean(process.env.GITHUB_TOKEN),
        driveFolderId: process.env.DRIVE_STANDARDS_FOLDER_ID || "",
      })
    );
    return;
  }

  if (req.method === "GET" && req.url?.startsWith("/api/pr-status")) {
    const urlObj = new URL(req.url, `http://localhost:${PORT}`);
    const pullNumber = Number(urlObj.searchParams.get("pullNumber"));
    if (!pullNumber || Number.isNaN(pullNumber)) {
      res.writeHead(400, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "pullNumber query param is required" }));
      return;
    }

    const owner = process.env.GITHUB_OWNER || "vsvshinde1994";
    const repo = process.env.GITHUB_REPO || "Enrichment-Lookup-Coordinator";
    const headers: Record<string, string> = {
      Accept: "application/vnd.github+json",
      "User-Agent": "mcp-pr-review-bot",
    };
    if (process.env.GITHUB_TOKEN) {
      headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
    }

    try {
      const [prRes, reviewsRes] = await Promise.all([
        fetch(`https://api.github.com/repos/${owner}/${repo}/pulls/${pullNumber}`, { headers }),
        fetch(`https://api.github.com/repos/${owner}/${repo}/pulls/${pullNumber}/reviews`, { headers }),
      ]);

      if (!prRes.ok) {
        const txt = await prRes.text();
        res.writeHead(prRes.status, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: txt }));
        return;
      }

      const prData = (await prRes.json()) as {
        state: string;
        merged?: boolean;
        comments?: number;
        review_comments?: number;
      };
      const reviewsData = reviewsRes.ok
        ? ((await reviewsRes.json()) as Array<{ state?: string }>)
        : [];

      const totalComments =
        (prData.comments ?? 0) + (prData.review_comments ?? 0) + reviewsData.length;

      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          pullNumber,
          state: prData.merged ? "merged" : prData.state,
          hasComments: totalComments > 0,
          issueComments: prData.comments ?? 0,
          inlineComments: prData.review_comments ?? 0,
          reviewsCount: reviewsData.length,
          latestReviewState: reviewsData[reviewsData.length - 1]?.state ?? null,
        })
      );
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      res.writeHead(500, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: message }));
    }
    return;
  }

  if (req.method === "POST" && req.url === "/api/dry-run") {
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", async () => {
      try {
        const { pullNumber, publish } = JSON.parse(body || "{}") as {
          pullNumber?: number;
          publish?: boolean;
        };
        if (!pullNumber) {
          res.writeHead(400, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: "pullNumber is required" }));
          return;
        }
        const report = await runPrReview({
          owner: process.env.GITHUB_OWNER || "vsvshinde1994",
          repo: process.env.GITHUB_REPO || "Enrichment-Lookup-Coordinator",
          pullNumber: Number(pullNumber),
          githubToken: process.env.GITHUB_TOKEN || "",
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
          dryRun: !publish,
          reportOutDir: "./dashboard/public/reports",
        });

        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify(report));
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        res.writeHead(500, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: message }));
      }
    });
    return;
  }

  res.writeHead(404, { "Content-Type": "application/json" });
  res.end(JSON.stringify({ error: "Not found" }));
});

server.listen(PORT, () => {
  console.log(`MCP PR Review local bridge listening on http://localhost:${PORT}`);
});
