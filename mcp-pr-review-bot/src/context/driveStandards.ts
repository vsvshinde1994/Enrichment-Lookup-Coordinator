import type { McpClientManager } from "../mcp/clientManager.js";

export interface DriveStandardDoc {
  id: string;
  name: string;
  content: string;
}

function extractResourceText(resourceResult: unknown): string {
  const result = resourceResult as { contents?: Array<{ text?: string }> };
  if (!result?.contents?.length) return "";
  return result.contents
    .filter((c) => typeof c.text === "string")
    .map((c) => c.text)
    .join("\n");
}

export function extractDriveDocIdsFromText(text: string): string[] {
  const regex = /https:\/\/docs\.google\.com\/(?:document|spreadsheets|presentation)\/d\/([a-zA-Z0-9_-]+)/g;
  const ids = new Set<string>();
  let match: RegExpExecArray | null;
  while ((match = regex.exec(text)) !== null) {
    ids.add(match[1]);
  }
  return Array.from(ids);
}

/**
 * Fetches coding standards, checklists, and design docs from Google Drive via MCP.
 * Also reads any Google Docs/Sheets/Slides links found in the PR description.
 * Gracefully degrades to an empty list if Drive is temporarily unavailable.
 */
export async function fetchDriveStandards(
  mcp: McpClientManager,
  folderId: string,
  prBody = "",
  maxDocs = 5,
  maxCharsPerDoc = 12_000
): Promise<{ docs: DriveStandardDoc[]; warning?: string }> {
  try {
    const searchQuery = folderId ? `'${folderId}' in parents and trashed = false` : "trashed = false";
    const searchResult = await mcp.callTool("gdrive", "search", {
      query: searchQuery,
    });

    const searchText = (
      (searchResult as { content?: Array<{ text?: string }> })?.content ?? []
    )
      .map((c) => c.text ?? "")
      .join("\n");
    const lines = searchText
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean);

    const seenIds = new Set<string>();
    const docs: DriveStandardDoc[] = [];

    // 1. Read any Google Doc links explicitly pasted in the PR description
    for (const linkedId of extractDriveDocIdsFromText(prBody)) {
      if (docs.length >= maxDocs || seenIds.has(linkedId)) continue;
      seenIds.add(linkedId);
      try {
        const readResult = await mcp.readResource("gdrive", `gdrive:///${linkedId}`);
        const content = extractResourceText(readResult).slice(0, maxCharsPerDoc);
        if (content) {
          docs.push({ id: linkedId, name: `PR Linked Doc (${linkedId.slice(0, 8)})`, content });
        }
      } catch {
        // Skip inaccessible linked docs
      }
    }

    // 2. Read standards/checklists from DRIVE_STANDARDS_FOLDER_ID
    const idRegex = /\b([a-zA-Z0-9_-]{20,})\b/;

    for (const line of lines) {
      if (docs.length >= maxDocs) break;
      const match = line.match(idRegex);
      if (!match) continue;

      const fileId = match[1];
      if (seenIds.has(fileId)) continue;
      seenIds.add(fileId);
      const name = line.replace(fileId, "").replace(/[()\-:]/g, " ").trim() || fileId;

      try {
        const readResult = await mcp.readResource("gdrive", `gdrive:///${fileId}`);
        const content = extractResourceText(readResult).slice(0, maxCharsPerDoc);
        if (content) {
          docs.push({ id: fileId, name, content });
        }
      } catch {
        // Skip unreadable/non-text files (e.g. folders or binaries)
      }
    }

    if (docs.length === 0 && searchText) {
      docs.push({
        id: folderId || "drive-search",
        name: "Google Drive Standards Index",
        content: searchText.slice(0, maxCharsPerDoc),
      });
    }

    return { docs };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return {
      docs: [],
      warning: `Google Drive standards could not be loaded (${message}). Proceeding with baseline review.`,
    };
  }
}
