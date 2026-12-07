import type { McpClientManager } from "../mcp/clientManager.js";

export interface PrMetadata {
  number: number;
  title: string;
  body: string;
  author: string;
  baseBranch: string;
  headBranch: string;
  headSha: string;
  url: string;
}

export interface PrFileDiff {
  filename: string;
  status: string;
  additions: number;
  deletions: number;
  patch: string;
}

const IGNORED_PATTERNS = [
  /(^|\/)package-lock\.json$/,
  /(^|\/)yarn\.lock$/,
  /(^|\/)pnpm-lock\.yaml$/,
  /(^|\/)poetry\.lock$/,
  /\.min\.(js|css)$/,
  /\.(png|jpe?g|gif|webp|ico|svg|woff2?|ttf|eot|pdf|zip|tar|gz)$/i,
  /(^|\/)(dist|build|coverage)\//,
];

export function shouldIgnoreFile(filename: string): boolean {
  return IGNORED_PATTERNS.some((pattern) => pattern.test(filename));
}

function extractTextContent(toolResult: unknown): string {
  const result = toolResult as { content?: Array<{ type?: string; text?: string }> };
  if (!result?.content?.length) return "";
  return result.content
    .filter((c) => c.type === "text" && typeof c.text === "string")
    .map((c) => c.text)
    .join("\n");
}

export async function fetchPrContext(
  mcp: McpClientManager,
  owner: string,
  repo: string,
  pullNumber: number,
  maxPatchChars = 48_000
): Promise<{ metadata: PrMetadata; files: PrFileDiff[]; skippedFiles: string[] }> {
  const prRaw = await mcp.callTool("github", "pull_request_read", {
    method: "get",
    owner,
    repo,
    pullNumber,
  });
  const prJson = JSON.parse(extractTextContent(prRaw) || "{}") as Record<string, unknown>;

  const head = (prJson.head as Record<string, unknown>) ?? {};
  const base = (prJson.base as Record<string, unknown>) ?? {};
  const user = (prJson.user as Record<string, unknown>) ?? {};

  const metadata: PrMetadata = {
    number: pullNumber,
    title: String(prJson.title ?? `PR #${pullNumber}`),
    body: String(prJson.body ?? ""),
    author: String(user.login ?? "unknown"),
    baseBranch: String(base.ref ?? "main"),
    headBranch: String(head.ref ?? ""),
    headSha: String(head.sha ?? ""),
    url: String(prJson.html_url ?? `https://github.com/${owner}/${repo}/pull/${pullNumber}`),
  };

  const filesRaw = await mcp.callTool("github", "pull_request_read", {
    method: "get_files",
    owner,
    repo,
    pullNumber,
  });
  const filesJson = JSON.parse(extractTextContent(filesRaw) || "[]") as Array<
    Record<string, unknown>
  >;

  const files: PrFileDiff[] = [];
  const skippedFiles: string[] = [];
  let totalChars = 0;

  for (const item of filesJson) {
    const filename = String(item.filename ?? "");
    const patch = String(item.patch ?? "");
    if (!filename || shouldIgnoreFile(filename) || !patch) {
      if (filename) skippedFiles.push(filename);
      continue;
    }

    if (totalChars + patch.length > maxPatchChars) {
      skippedFiles.push(`${filename} (truncated: token budget)`);
      continue;
    }

    totalChars += patch.length;
    files.push({
      filename,
      status: String(item.status ?? "modified"),
      additions: Number(item.additions ?? 0),
      deletions: Number(item.deletions ?? 0),
      patch,
    });
  }

  return { metadata, files, skippedFiles };
}
