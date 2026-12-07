import fs from "node:fs/promises";

interface OAuthKeysFile {
  installed?: {
    client_id: string;
    client_secret: string;
    token_uri?: string;
  };
  web?: {
    client_id: string;
    client_secret: string;
    token_uri?: string;
  };
}

interface DriveCredentialsFile {
  access_token?: string;
  refresh_token?: string;
  expiry_date?: number;
  [key: string]: unknown;
}

/**
 * Refreshes the Google Drive OAuth access_token using the saved refresh_token
 * before spawning `@modelcontextprotocol/server-gdrive`, because that server
 * initializes `google.auth.OAuth2()` without client credentials.
 */
export async function refreshDriveTokenIfNeeded(
  oauthKeysPath: string,
  credentialsPath: string
): Promise<void> {
  const [keysRaw, credsRaw] = await Promise.all([
    fs.readFile(oauthKeysPath, "utf-8"),
    fs.readFile(credentialsPath, "utf-8"),
  ]);

  const keys = JSON.parse(keysRaw) as OAuthKeysFile;
  const creds = JSON.parse(credsRaw) as DriveCredentialsFile;

  const clientConfig = keys.installed ?? keys.web;
  if (!clientConfig?.client_id || !clientConfig?.client_secret) {
    throw new Error(`Invalid OAuth keys format in ${oauthKeysPath}`);
  }

  // Skip refresh if token still has > 2 minutes of validity
  const now = Date.now();
  if (creds.access_token && creds.expiry_date && creds.expiry_date - now > 120_000) {
    return;
  }

  if (!creds.refresh_token) {
    throw new Error(
      `Missing refresh_token in ${credentialsPath}. Re-run 'npx @modelcontextprotocol/server-gdrive auth'.`
    );
  }

  const tokenUri = clientConfig.token_uri ?? "https://oauth2.googleapis.com/token";
  const body = new URLSearchParams({
    client_id: clientConfig.client_id,
    client_secret: clientConfig.client_secret,
    refresh_token: creds.refresh_token,
    grant_type: "refresh_token",
  });

  const response = await fetch(tokenUri, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
  });

  if (!response.ok) {
    const errText = await response.text();
    throw new Error(`Failed to refresh Google Drive token (${response.status}): ${errText}`);
  }

  const refreshed = (await response.json()) as {
    access_token: string;
    expires_in?: number;
    scope?: string;
    token_type?: string;
  };

  const updatedCreds: DriveCredentialsFile = {
    ...creds,
    access_token: refreshed.access_token,
    expiry_date: Date.now() + (refreshed.expires_in ?? 3600) * 1000,
    ...(refreshed.scope ? { scope: refreshed.scope } : {}),
    ...(refreshed.token_type ? { token_type: refreshed.token_type } : {}),
  };

  await fs.writeFile(credentialsPath, JSON.stringify(updatedCreds, null, 2), "utf-8");
}
