import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import type { Tool } from "@modelcontextprotocol/sdk/types.js";
import { refreshDriveTokenIfNeeded } from "./driveAuth.js";

export type McpServerName = "github" | "gdrive";

export interface McpManagerConfig {
  githubToken: string;
  githubMcpPath?: string;
  gdriveOAuthPath: string;
  gdriveCredentialsPath: string;
}

/**
 * Read-only tools that the LLM is allowed to invoke during review.
 * Write actions (e.g., posting PR reviews) are executed deterministically
 * by the orchestrator, never directly by the LLM.
 */
const READ_ONLY_TOOL_ALLOWLIST: Record<McpServerName, Set<string>> = {
  github: new Set([
    "pull_request_read",
    "get_file_contents",
    "search_code",
  ]),
  gdrive: new Set(["search"]),
};

export class McpClientManager {
  private clients = new Map<McpServerName, Client>();
  private toolsCache = new Map<McpServerName, Tool[]>();

  async connectAll(config: McpManagerConfig): Promise<void> {
    await refreshDriveTokenIfNeeded(config.gdriveOAuthPath, config.gdriveCredentialsPath);

    await Promise.all([
      this.connectGitHub(config.githubToken, config.githubMcpPath),
      this.connectGoogleDrive(config.gdriveOAuthPath, config.gdriveCredentialsPath),
    ]);
  }

  private async connectGitHub(githubToken: string, githubMcpPath = "github-mcp-server"): Promise<void> {
    const transport = new StdioClientTransport({
      command: githubMcpPath,
      args: ["stdio"],
      env: {
        ...process.env,
        GITHUB_PERSONAL_ACCESS_TOKEN: githubToken,
      },
    });

    const client = new Client(
      { name: "mcp-pr-review-bot-github", version: "0.1.0" },
      { capabilities: {} }
    );
    await client.connect(transport);
    this.clients.set("github", client);

    const { tools } = await client.listTools();
    this.toolsCache.set("github", tools);
  }

  private async connectGoogleDrive(oauthPath: string, credentialsPath: string): Promise<void> {
    const transport = new StdioClientTransport({
      command: "npx",
      args: ["-y", "@modelcontextprotocol/server-gdrive"],
      env: {
        ...process.env,
        GDRIVE_OAUTH_PATH: oauthPath,
        GDRIVE_CREDENTIALS_PATH: credentialsPath,
      },
    });

    const client = new Client(
      { name: "mcp-pr-review-bot-gdrive", version: "0.1.0" },
      { capabilities: {} }
    );
    await client.connect(transport);
    this.clients.set("gdrive", client);

    const { tools } = await client.listTools();
    this.toolsCache.set("gdrive", tools);
  }

  getAllowedReadOnlyTools(server: McpServerName): Tool[] {
    const tools = this.toolsCache.get(server) ?? [];
    const allowlist = READ_ONLY_TOOL_ALLOWLIST[server];
    return tools.filter((t) => allowlist.has(t.name));
  }

  async callTool(
    server: McpServerName,
    name: string,
    args: Record<string, unknown>,
    options: { enforceReadOnly?: boolean } = {}
  ): Promise<unknown> {
    if (options.enforceReadOnly && !READ_ONLY_TOOL_ALLOWLIST[server].has(name)) {
      throw new Error(`Tool '${name}' on '${server}' is blocked by read-only allowlist.`);
    }

    const client = this.clients.get(server);
    if (!client) {
      throw new Error(`MCP server '${server}' is not connected.`);
    }

    return client.callTool({ name, arguments: args });
  }

  async readResource(server: McpServerName, uri: string): Promise<unknown> {
    const client = this.clients.get(server);
    if (!client) {
      throw new Error(`MCP server '${server}' is not connected.`);
    }

    return client.readResource({ uri });
  }

  async closeAll(): Promise<void> {
    await Promise.all(
      Array.from(this.clients.values()).map((client) => client.close().catch(() => undefined))
    );
    this.clients.clear();
    this.toolsCache.clear();
  }
}
