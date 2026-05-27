import express from "express";
import { randomBytes } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";

type TrackLike = {
  album?: {
    name?: string | null;
    images?: Array<{ url?: string | null; height?: number | null; width?: number | null }>;
  };
};

type PlaylistItem = {
  track?: TrackLike | null;
  item?: TrackLike | null;
};

type PlaylistItemsResponse = {
  items?: PlaylistItem[];
  next?: string | null;
  total?: number;
};

const SPOTIFY_API_BASE = "https://api.spotify.com/v1";
const SPOTIFY_ACCOUNTS_BASE = "https://accounts.spotify.com";
const DEFAULT_REDIRECT_URI = "http://127.0.0.1:8888/callback";
const DEFAULT_SCOPE = "";

function parseArgs(args: string[]) {
  const result: {
    mode: "covers" | "auth";
    token?: string;
    clientId?: string;
    clientSecret?: string;
    playlistUrl?: string;
    redirectUri?: string;
    scope?: string;
    help?: boolean;
  } = { mode: "covers" };

  const normalizedArgs = [...args];
  if (normalizedArgs[0] === "auth") {
    result.mode = "auth";
    normalizedArgs.shift();
  }

  for (let i = 0; i < normalizedArgs.length; i += 1) {
    const arg = normalizedArgs[i];
    if (arg === "--help" || arg === "-h") {
      result.help = true;
      continue;
    }
    if (arg.startsWith("--token=")) {
      result.token = arg.slice("--token=".length);
      continue;
    }
    if (arg === "--token") {
      result.token = normalizedArgs[i + 1];
      i += 1;
      continue;
    }
    if (arg.startsWith("--client-id=")) {
      result.clientId = arg.slice("--client-id=".length);
      continue;
    }
    if (arg === "--client-id") {
      result.clientId = normalizedArgs[i + 1];
      i += 1;
      continue;
    }
    if (arg.startsWith("--client-secret=")) {
      result.clientSecret = arg.slice("--client-secret=".length);
      continue;
    }
    if (arg === "--client-secret") {
      result.clientSecret = normalizedArgs[i + 1];
      i += 1;
      continue;
    }
    if (arg.startsWith("--redirect-uri=")) {
      result.redirectUri = arg.slice("--redirect-uri=".length);
      continue;
    }
    if (arg === "--redirect-uri") {
      result.redirectUri = normalizedArgs[i + 1];
      i += 1;
      continue;
    }
    if (arg.startsWith("--scope=")) {
      result.scope = arg.slice("--scope=".length);
      continue;
    }
    if (arg === "--scope") {
      result.scope = normalizedArgs[i + 1];
      i += 1;
      continue;
    }
    if (result.mode === "covers" && !result.playlistUrl) {
      result.playlistUrl = arg;
    }
  }
  return result;
}

function extractPlaylistId(playlistUrl: string): string | null {
  try {
    const url = new URL(playlistUrl);
    if (!url.pathname.includes("/playlist/")) {
      return null;
    }
    const match = url.pathname.match(/\/playlist\/([A-Za-z0-9]+)/);
    return match ? match[1] : null;
  } catch {
    return null;
  }
}

async function fetchJson<T>(url: string, token: string, debugLabel?: string): Promise<T> {
  if (process.env.SPOTCOVER_DEBUG === "1" || process.env.SPOTCOVER_DEBUG === "true") {
    console.log(`Request${debugLabel ? ` (${debugLabel})` : ""}: ${url}`);
  }
  const response = await fetch(url, {
    headers: {
      Authorization: `Bearer ${token}`
    }
  });

  if (!response.ok) {
    const body = await response.text();
    throw new Error(`Spotify API error ${response.status}: ${body}`);
  }

  return (await response.json()) as T;
}

function sanitizeFileName(input: string) {
  const asciiOnly = input.replace(/[^\x20-\x7E]/g, "_");
  const cleaned = asciiOnly.replace(/[^A-Za-z0-9._-]+/g, "_").replace(/_+/g, "_").replace(/^_+|_+$/g, "");
  return cleaned.length ? cleaned : "album";
}

function pickLargestImage(images: Array<{ url?: string | null; height?: number | null; width?: number | null }>) {
  let best: { url?: string | null; height?: number | null; width?: number | null } | null = null;
  let bestScore = -1;
  for (const image of images) {
    const score = (image.height ?? 0) * (image.width ?? 0);
    if (score > bestScore) {
      bestScore = score;
      best = image;
    }
  }
  return best;
}

function getExtensionFromUrl(url: string) {
  const pathname = new URL(url).pathname;
  const ext = path.extname(pathname).toLowerCase();
  if (ext && ext.length <= 5) {
    return ext;
  }
  return ".jpg";
}

async function downloadImage(url: string, destinationPath: string) {
  const response = await fetch(url);
  if (!response.ok) {
    const body = await response.text();
    throw new Error(`Image download error ${response.status}: ${body}`);
  }
  const buffer = Buffer.from(await response.arrayBuffer());
  await fs.writeFile(destinationPath, buffer);
}

async function getClientCredentialsToken(clientId: string, clientSecret: string) {
  const basicAuth = Buffer.from(`${clientId}:${clientSecret}`).toString("base64");
  const response = await fetch(`${SPOTIFY_ACCOUNTS_BASE}/api/token`, {
    method: "POST",
    headers: {
      Authorization: `Basic ${basicAuth}`,
      "Content-Type": "application/x-www-form-urlencoded"
    },
    body: "grant_type=client_credentials"
  });

  if (!response.ok) {
    const body = await response.text();
    throw new Error(`Spotify token error ${response.status}: ${body}`);
  }

  const data = (await response.json()) as { access_token?: string };
  if (!data.access_token) {
    throw new Error("Spotify token missing in response.");
  }

  return data.access_token;
}

async function exchangeAuthorizationCode(
  clientId: string,
  clientSecret: string,
  code: string,
  redirectUri: string
) {
  const basicAuth = Buffer.from(`${clientId}:${clientSecret}`).toString("base64");
  const body = new URLSearchParams({
    grant_type: "authorization_code",
    code,
    redirect_uri: redirectUri
  });

  const response = await fetch(`${SPOTIFY_ACCOUNTS_BASE}/api/token`, {
    method: "POST",
    headers: {
      Authorization: `Basic ${basicAuth}`,
      "Content-Type": "application/x-www-form-urlencoded"
    },
    body
  });

  if (!response.ok) {
    const text = await response.text();
    throw new Error(`Spotify token error ${response.status}: ${text}`);
  }

  return (await response.json()) as {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
    token_type?: string;
    scope?: string;
  };
}

function createAuthorizeUrl(clientId: string, redirectUri: string, scope: string | undefined, state: string) {
  const authorizeUrl = new URL(`${SPOTIFY_ACCOUNTS_BASE}/authorize`);
  const params = new URLSearchParams({
    response_type: "code",
    client_id: clientId,
    redirect_uri: redirectUri,
    state
  });
  if (scope && scope.trim()) {
    params.set("scope", scope);
  }
  authorizeUrl.search = params.toString();
  return authorizeUrl.toString();
}

async function startAuthServer(
  clientId: string,
  clientSecret: string,
  redirectUri: string,
  scope: string | undefined,
  printToken: boolean
) {
  const app = express();
  let expectedState: string | null = null;
  let resolved = false;

  return await new Promise<string>((resolve, reject) => {
    app.get("/login", (_req, res) => {
      expectedState = randomBytes(16).toString("hex");
      const url = createAuthorizeUrl(clientId, redirectUri, scope, expectedState);
      console.log("Authorize URL:", url);
      res.redirect(url);
    });

    app.get("/callback", async (req, res) => {
      const { code, state, error } = req.query;
      if (error) {
        res.status(400).send(`Spotify error: ${String(error)}`);
        if (!resolved) {
          resolved = true;
          reject(new Error(String(error)));
        }
        return;
      }
      if (!code || typeof code !== "string") {
        res.status(400).send("Missing authorization code.");
        if (!resolved) {
          resolved = true;
          reject(new Error("Missing authorization code."));
        }
        return;
      }
      if (!state || typeof state !== "string" || state !== expectedState) {
        res.status(400).send("Invalid state.");
        if (!resolved) {
          resolved = true;
          reject(new Error("Invalid state."));
        }
        return;
      }

      try {
        const token = await exchangeAuthorizationCode(clientId, clientSecret, code, redirectUri);
        if (printToken) {
          console.log("Access token:", token.access_token);
          if (token.refresh_token) {
            console.log("Refresh token:", token.refresh_token);
          }
          if (token.expires_in) {
            console.log("Expires in (seconds):", token.expires_in);
          }
        }
        res.send("Token generated. Check your terminal.");
        server.close();
        if (!resolved) {
          resolved = true;
          if (!token.access_token) {
            reject(new Error("Spotify token missing in response."));
          } else {
            resolve(token.access_token);
          }
        }
      } catch (err) {
        res.status(500).send(err instanceof Error ? err.message : String(err));
        if (!resolved) {
          resolved = true;
          reject(err instanceof Error ? err : new Error(String(err)));
        }
      }
    });

    const { hostname, port } = new URL(redirectUri);
    const server = app.listen(Number(port || 80), hostname, () => {
      console.log(`Open http://${hostname}:${port || 80}/login to authorize.`);
    });
  });
}

async function getAllPlaylistItems(playlistId: string, token: string) {
  const items: PlaylistItem[] = [];
  let nextUrl: string | null = null;
  const limit = 100;
  const initialUrl = new URL(`${SPOTIFY_API_BASE}/playlists/${playlistId}/items`);
  initialUrl.search = new URLSearchParams({
    limit: String(limit),
    offset: "0",
    additional_types: "track",
    market: "from_token"
  }).toString();
  nextUrl = initialUrl.toString();

  while (nextUrl) {
    const page: PlaylistItemsResponse = await fetchJson<PlaylistItemsResponse>(nextUrl, token, "items");
    const pageItems = page.items ?? [];
    if (process.env.SPOTCOVER_DEBUG === "1" || process.env.SPOTCOVER_DEBUG === "true") {
      console.log(`Items page: items=${pageItems.length}, total=${page.total ?? 0}, next=${page.next ?? "null"}`);
    }
    if (pageItems.length) {
      items.push(...pageItems);
    }
    nextUrl = page.next ?? null;
  }

  return items;
}

async function main() {
  const { mode, token, clientId, clientSecret, playlistUrl, help, redirectUri, scope } = parseArgs(
    process.argv.slice(2)
  );
  if (help) {
    const usage = [
      "Usage:",
      "  spotcover <playlist-url> --token <spotify-oauth-token>",
      "  spotcover <playlist-url> --client-id <id> --client-secret <secret>",
      "  spotcover auth --client-id <id> --client-secret <secret> [--redirect-uri <uri>] [--scope <scopes>]",
      "",
      "Example:",
      "  spotcover https://open.spotify.com/playlist/abc123 --token YOUR_TOKEN",
      "  spotcover https://open.spotify.com/playlist/abc123 --client-id YOUR_ID --client-secret YOUR_SECRET",
      "  spotcover auth --client-id YOUR_ID --client-secret YOUR_SECRET"
    ].join("\n");
    console.log(usage);
    process.exit(0);
  }

  if (mode === "auth") {
    if (!clientId || !clientSecret) {
      console.error("Missing client credentials.");
      process.exit(1);
    }
    const resolvedScope = scope ?? DEFAULT_SCOPE;
    await startAuthServer(
      clientId,
      clientSecret,
      redirectUri ?? DEFAULT_REDIRECT_URI,
      resolvedScope || undefined,
      true
    );
    return;
  }

  if (!playlistUrl || (!token && (!clientId || !clientSecret))) {
    console.error("Missing required arguments.");
    process.exit(1);
  }

  const playlistId = extractPlaylistId(playlistUrl);
  if (!playlistId) {
    console.error("Invalid playlist URL.");
    process.exit(1);
  }

  if (process.env.SPOTCOVER_DEBUG === "1" || process.env.SPOTCOVER_DEBUG === "true") {
    console.log(`Playlist ID: ${playlistId}`);
  }

  let accessToken = token;
  if (!accessToken) {
    if (!clientId || !clientSecret) {
      throw new Error("Missing client credentials.");
    }
    const resolvedScope = scope ?? DEFAULT_SCOPE;
    accessToken = await startAuthServer(
      clientId,
      clientSecret,
      redirectUri ?? DEFAULT_REDIRECT_URI,
      resolvedScope || undefined,
      false
    );
  }
  const items = await getAllPlaylistItems(playlistId, accessToken);
  const seen = new Set<string>();
  const uniqueImages: Array<{ url: string; albumName: string }> = [];

  for (const item of items) {
    const track = item.track ?? item.item ?? null;
    const albumName = track?.album?.name ?? "album";
    const images = track?.album?.images ?? [];
    const largest = pickLargestImage(images);
    const url = largest?.url ?? null;
    if (!url || seen.has(url)) {
      continue;
    }
    seen.add(url);
    uniqueImages.push({ url, albumName });
  }

  const coverDir = path.join(process.cwd(), "cover");
  await fs.mkdir(coverDir, { recursive: true });

  const nameCounts = new Map<string, number>();
  for (const image of uniqueImages) {
    const baseName = sanitizeFileName(image.albumName);
    const count = (nameCounts.get(baseName) ?? 0) + 1;
    nameCounts.set(baseName, count);
    const suffix = count > 1 ? `-${count}` : "";
    const extension = getExtensionFromUrl(image.url);
    const fileName = `${baseName}${suffix}${extension}`;
    const filePath = path.join(coverDir, fileName);
    await downloadImage(image.url, filePath);
    console.log(path.relative(process.cwd(), filePath));
  }

  process.exit(0);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
