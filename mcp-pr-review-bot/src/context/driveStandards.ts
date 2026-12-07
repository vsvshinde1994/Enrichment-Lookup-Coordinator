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

/**
 * Fetches coding standards, checklists, and design docs from Google Drive via MCP.
 * Gracefully degrades to an empty list if Drive is temporarily unavailable.
 */
export async function fetchDriveStandards(
  mcp: McpClientManager,
  folderId: string,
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

    // `@modelcontextprotocol/server-gdrive` returns lines like: "Found X files:\nName (mimeType) - id"
    const docs: DriveStandardDoc[] = [];
    const idRegex = /\b([a-zA-Z0-9_-]{20,})\b/;

    for (const line of lines) {
      if (docs.length >= maxDocs) break;
      const match = line.match(idRegex);
      if (!match) continue;

      const fileId = match[1];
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
