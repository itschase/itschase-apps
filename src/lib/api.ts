import type { Channels, PolicyWrite, SamplePage, PolicyAudit, CatalogIntakeStatus } from "../../blocktok/shared/config";
import type { PageDocument, PageRevision, PublicPagePayload, PublicSitePayload } from "@shared/cmsTypes";

export interface AuthStatusResponse {
  authenticated: boolean;
  configured: boolean;
  missing: string[];
  user: {
    id: string;
    username: string;
    globalName: string | null;
    avatarUrl: string | null;
  } | null;
}

export interface MediaAssetMeta {
  id: string;
  filename: string;
  mimeType: string;
  size: number;
  createdAt: string;
  createdBy: string;
  published: boolean;
}

export interface DiscordGuildInfo {
  id: string;
  name: string;
  iconUrl: string | null;
  owner: boolean;
  permissions: string;
  hasAdministrator: boolean;
  status: "ready" | "needs_setup";
}

export interface DiscordBotStatusResponse {
  configured: boolean;
  botUser: { id: string; username: string } | null;
  guilds: DiscordGuildInfo[];
  error?: string;
}

export interface BlockTokAdminStatusResponse {
  isolatedMode: true;
  managed?: boolean;
  revision?: number;
  channels?: Channels;
  releasedBuilds?: string[] | null;
  denied?: string[];
  policyReadOnly?: boolean;
  allowlist: string[];
  auditLog: Array<{
    beforeDenied?: string[];
    afterDenied?: string[];
    beforeChannels?: Channels;
    afterChannels?: Channels;
    id: string;
    timestamp: string;
    actorId: string;
    before: string[];
    after: string[];
    added: string[];
    removed: string[];
    note: string;
  }>;
  requestCounts: {
    policy: number;
    preview: number;
    reports: number;
    session: number;
    v3Diagnostics: number;
  };
  recentChecks: Array<{
    id: string;
    timestamp: string;
    route: "policy" | "preview" | "diagnostics";
    version?: string;
    preview?: number;
    collectLogs?: boolean;
    status: number;
  }>;
  latestVersions: {
    stable: { tag_name: string; sha256: string; html_url: string } | null;
    preview: { tag_name: string; preview_build: number; sha256: string; html_url: string } | null;
    checkedAt: string;
  };
  bindings: {
    reportsKv: boolean;
    rateLimiter: boolean;
    durablePublisher: boolean;
    githubTokenConfigured: boolean;
    reviewKeyConfigured: boolean;
    privateTicketKeyConfigured: boolean;
    issueQueueKeyConfigured: boolean;
  };
  parityNote: string;
  catalogIntake?: CatalogIntakeStatus;
}

export class ApiError extends Error {
  status: number;
  data: Record<string, unknown>;
  constructor(status: number, message: string, data: Record<string, unknown> = {}) {
    super(message);
    this.status = status;
    this.data = data;
  }
}

export async function apiJson<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, {
    credentials: "include",
    ...init,
    headers: {
      ...(init?.body ? { "Content-Type": "application/json" } : {}),
      ...init?.headers
    }
  });
  const text = await response.text();
  let parsed: Record<string, unknown> = {};
  try {
    parsed = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    parsed = {};
  }
  if (!response.ok) {
    const msg = typeof parsed.error === "string" ? parsed.error : `HTTP ${response.status}`;
    throw new ApiError(response.status, msg, parsed);
  }
  return parsed as T;
}

export const api = {
  getAuthStatus: () => apiJson<AuthStatusResponse>("/api/auth/status"),
  getAuthUrl: () => apiJson<{ url: string }>("/api/auth/url"),
  logout: () => apiJson<{ ok: boolean }>("/api/auth/logout", { method: "POST" }),

  getPublicSite: () => apiJson<PublicSitePayload>("/api/public/site"),
  getPublicPage: (slug: string) =>
    apiJson<PublicPagePayload>(`/api/public/page?slug=${encodeURIComponent(slug)}`),

  listPages: () => apiJson<{ pages: PageDocument[] }>("/api/admin/pages"),
  getPage: (id: string) => apiJson<{ page: PageDocument }>(`/api/admin/pages/${encodeURIComponent(id)}`),
  createPage: (payload: { title: string; slug: string; navLabel?: string; showInNav?: boolean }) =>
    apiJson<{ page: PageDocument }>("/api/admin/pages", {
      method: "POST",
      body: JSON.stringify(payload)
    }),
  duplicatePage: (id: string) =>
    apiJson<{ page: PageDocument }>(`/api/admin/pages/${encodeURIComponent(id)}/duplicate`, {
      method: "POST"
    }),
  saveDraft: (
    id: string,
    payload: {
      title?: string;
      slug?: string;
      navLabel?: string;
      showInNav?: boolean;
      blocks?: unknown;
      expectedDraftVersion: number;
    }
  ) =>
    apiJson<{ page: PageDocument }>(`/api/admin/pages/${encodeURIComponent(id)}/draft`, {
      method: "PUT",
      body: JSON.stringify(payload)
    }),
  publishPage: (id: string, payload: { note?: string; expectedDraftVersion?: number }) =>
    apiJson<{ page: PageDocument; revision: PageRevision }>(
      `/api/admin/pages/${encodeURIComponent(id)}/publish`,
      {
        method: "POST",
        body: JSON.stringify(payload)
      }
    ),
  restoreRevision: (
    id: string,
    payload: { revisionId: string; mode: "draft" | "publish"; expectedDraftVersion?: number }
  ) =>
    apiJson<{ page: PageDocument }>(`/api/admin/pages/${encodeURIComponent(id)}/restore`, {
      method: "POST",
      body: JSON.stringify(payload)
    }),
  archivePage: (id: string, archived: boolean) =>
    apiJson<{ page: PageDocument }>(`/api/admin/pages/${encodeURIComponent(id)}/archive`, {
      method: "POST",
      body: JSON.stringify({ archived })
    }),

  listMedia: () => apiJson<{ assets: MediaAssetMeta[] }>("/api/admin/media"),
  uploadMedia: (payload: { filename: string; mimeType: string; base64: string }) =>
    apiJson<{ asset: MediaAssetMeta; previewUrl: string }>("/api/admin/media", {
      method: "POST",
      body: JSON.stringify(payload)
    }),

  getDiscordGuilds: () => apiJson<DiscordBotStatusResponse>("/api/admin/discord/guilds"),
  getBlockTokStatus: () => apiJson<BlockTokAdminStatusResponse>("/api/admin/blocktok/status"),
  getBlockTokChecks: (before?: number) =>
    apiJson<SamplePage>("/api/admin/blocktok/checks" + (before === undefined ? "" : "?before=" + before)),
  updateBlockTokConfig: (input: PolicyWrite) =>
    apiJson<{ auditEntry: PolicyAudit }>("/api/admin/blocktok/config", {
      method: "PUT", body: JSON.stringify(input)
    }),
  updateBlockTokAllowlist: (pairs: string[], note: string) =>
    apiJson<{ auditEntry: BlockTokAdminStatusResponse["auditLog"][number]; allowlist: string[] }>(
      "/api/admin/blocktok/allowlist",
      {
        method: "PUT",
        body: JSON.stringify({ pairs, note })
      }
    )
};
