import fs from "node:fs/promises";
import path from "node:path";
import { McpClientManager } from "../mcp/clientManager.js";
import { fetchPrContext, type PrMetadata } from "../context/diffFilter.js";
import { fetchDriveStandards, type DriveStandardDoc } from "../context/driveStandards.js";
import { buildReviewUserPrompt, type ReviewOutput } from "../llm/reviewPrompt.js";
import { generateStructuredReview, type LlmProviderConfig } from "../llm/provider.js";

export interface ReviewRunOptions {
  owner: string;
  repo: string;
  pullNumber: number;
  githubToken: string;
  githubMcpPath?: string;
  gdriveOAuthPath: string;
  gdriveCredentialsPath: string;
  driveFolderId: string;
  llm: LlmProviderConfig;
  dryRun?: boolean;
  reportOutDir?: string;
}

export interface ReviewReport {
  generatedAt: string;
  repo: string;
  pr: PrMetadata;
  providerUsed: string;
  modelUsed: string;
  driveDocsUsed: Array<{ id: string; name: string }>;
  driveWarning?: string;
  skippedFiles: string[];
  review: ReviewOutput;
}

function formatReviewBody(report: ReviewReport): string {
  const { review, providerUsed, modelUsed, driveDocsUsed, driveWarning } = report;
  const docsList =
    driveDocsUsed.length > 0
      ? driveDocsUsed.map((d) => `\`${d.name}\``).join(", ")
      : "_None loaded_";

  const findingsBlock =
    review.inlineComments.length > 0
      ? review.inlineComments
          .map(
            (c) =>
              `- **[${c.severity.toUpperCase()}]** \`${c.path}:${c.line}\`${
                c.ruleRef ? ` (${c.ruleRef})` : ""
              }: ${c.comment}`
          )
          .join("\n")
      : "_No inline issues found._";

  return [
    `## 🤖 MCP Automated Code Review`,
    `**Verdict:** \`${review.verdict}\` | **Model:** \`${providerUsed}/${modelUsed}\``,
    `**Google Drive Standards:** ${docsList}`,
    driveWarning ? `> ⚠️ ${driveWarning}` : "",
    "",
    review.summary,
    "",
    "### Findings",
    findingsBlock,
  ]
    .filter(Boolean)
    .join("\n");
}

async function publishReviewToGitHub(
  mcp: McpClientManager,
  report: ReviewReport,
  owner: string,
  repo: string,
  pullNumber: number
): Promise<void> {
  const body = formatReviewBody(report);

  await mcp.callTool("github", "pull_request_review_write", {
    method: "create",
    owner,
    repo,
    pullNumber,
    event: report.review.verdict,
    body,
  });

  // Also post inline comments on the PR diff lines (best-effort)
  for (const c of report.review.inlineComments) {
    try {
      await mcp.callTool("github", "add_comment_to_pending_review", {
        owner,
        repo,
        pullNumber,
        path: c.path,
        line: c.line,
        side: "RIGHT",
        subjectType: "LINE",
        body: `**[${c.severity.toUpperCase()}]**${c.ruleRef ? ` (${c.ruleRef})` : ""}\n${c.comment}`,
      });
    } catch {
      // Skip if line is outside the diff hunk
    }
  }
}

async function writeReportArtifacts(report: ReviewReport, outDir: string): Promise<void> {
  await fs.mkdir(outDir, { recursive: true });
  const fileName = `pr-${report.pr.number}.json`;
  await fs.writeFile(path.join(outDir, fileName), JSON.stringify(report, null, 2), "utf-8");

  const indexPath = path.join(outDir, "reviews-index.json");
  let index: Array<{
    prNumber: number;
    title: string;
    author: string;
    verdict: string;
    generatedAt: string;
    findingsCount: number;
    reportFile: string;
  }> = [];

  try {
    index = JSON.parse(await fs.readFile(indexPath, "utf-8"));
  } catch {
    // Fresh index
  }

  const entry = {
    prNumber: report.pr.number,
    title: report.pr.title,
    author: report.pr.author,
    verdict: report.review.verdict,
    generatedAt: report.generatedAt,
    findingsCount: report.review.inlineComments.length,
    reportFile: fileName,
  };

  index = [entry, ...index.filter((item) => item.prNumber !== report.pr.number)].slice(0, 50);
  await fs.writeFile(indexPath, JSON.stringify(index, null, 2), "utf-8");
}

export async function runPrReview(options: ReviewRunOptions): Promise<ReviewReport> {
  const mcp = new McpClientManager();
  try {
    await mcp.connectAll({
      githubToken: options.githubToken,
      githubMcpPath: options.githubMcpPath,
      gdriveOAuthPath: options.gdriveOAuthPath,
      gdriveCredentialsPath: options.gdriveCredentialsPath,
    });

    const { metadata, files, skippedFiles } = await fetchPrContext(
      mcp,
      options.owner,
      options.repo,
      options.pullNumber
    );
    const { docs, warning } = await fetchDriveStandards(
      mcp,
      options.driveFolderId,
      metadata.body
    );

    const userPrompt = buildReviewUserPrompt(metadata, files, docs, warning);
    const { review, providerUsed, modelUsed } = await generateStructuredReview(
      userPrompt,
      options.llm
    );

    const report: ReviewReport = {
      generatedAt: new Date().toISOString(),
      repo: `${options.owner}/${options.repo}`,
      pr: metadata,
      providerUsed,
      modelUsed,
      driveDocsUsed: docs.map((d: DriveStandardDoc) => ({ id: d.id, name: d.name })),
      ...(warning ? { driveWarning: warning } : {}),
      skippedFiles,
      review,
    };

    if (!options.dryRun) {
      await publishReviewToGitHub(mcp, report, options.owner, options.repo, options.pullNumber);
    }

    if (options.reportOutDir) {
      await writeReportArtifacts(report, options.reportOutDir);
    }

    return report;
  } finally {
    await mcp.closeAll();
  }
}
