import * as React from "react";
import { Toaster, toast } from "sonner";
import type { PublicPagePayload, PublicSitePayload } from "@shared/cmsTypes";
import { api, ApiError, type AuthStatusResponse } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { PublicShell } from "@/components/PublicShell";
import { AdminLayout } from "@/components/AdminLayout";
import { AdminHome } from "@/components/AdminHome";
import { BlockEditorWorkspace } from "@/components/BlockEditorWorkspace";
import { GitHubManagement } from "@/components/GitHubManagement";
import { DiscordConsole } from "@/components/DiscordConsole";
import { BuildNotifiers } from "@/components/BuildNotifiers";
import { BlockTokConsole } from "../blocktok/ui/BlockTokConsole";

export function App() {
  const [pathname, setPathname] = React.useState<string>(() => window.location.pathname || "/");
  const [auth, setAuth] = React.useState<AuthStatusResponse | null>(null);
  const [site, setSite] = React.useState<PublicSitePayload | null>(null);
  const [publicPage, setPublicPage] = React.useState<PublicPagePayload | null>(null);
  const [publicNotFound, setPublicNotFound] = React.useState(false);
  const [setupNoticeOpen, setSetupNoticeOpen] = React.useState(false);
  const [connecting, setConnecting] = React.useState(false);

  const popupRef = React.useRef<Window | null>(null);
  const pollRef = React.useRef<number | null>(null);

  const stopPolling = React.useCallback(() => {
    if (pollRef.current !== null) {
      window.clearInterval(pollRef.current);
      pollRef.current = null;
    }
  }, []);

  const refreshAuth = React.useCallback(async () => {
    try {
      const status = await api.getAuthStatus();
      setAuth(status);
      return status;
    } catch {
      return null;
    }
  }, []);

  const refreshPublicRoute = React.useCallback(async (targetPath: string) => {
    try {
      const siteData = await api.getPublicSite();
      setSite(siteData);
      if (targetPath === "/") {
        setPublicPage(siteData.home);
        setPublicNotFound(false);
        return;
      }
      if (!targetPath.startsWith("/admin")) {
        try {
          const page = await api.getPublicPage(targetPath);
          setPublicPage(page);
          setPublicNotFound(false);
        } catch (err) {
          if (err instanceof ApiError && err.status === 404) {
            setPublicPage(null);
            setPublicNotFound(true);
          }
        }
      }
    } catch {
      // ignore transient error
    }
  }, []);

  React.useEffect(() => {
    refreshAuth();
  }, [refreshAuth]);

  React.useEffect(() => {
    if (!pathname.startsWith("/admin")) {
      refreshPublicRoute(pathname);
    }
  }, [pathname, refreshPublicRoute]);

  React.useEffect(() => {
    const onPopState = () => {
      setPathname(window.location.pathname || "/");
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  const navigate = React.useCallback((nextPath: string) => {
    const normalized = nextPath || "/";
    if (normalized !== window.location.pathname) {
      window.history.pushState({}, "", normalized);
    }
    setPathname(normalized);
  }, []);

  React.useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      if (!popupRef.current || event.source !== popupRef.current) return;
      if (event.data?.type === "OAUTH_AUTH_SUCCESS") {
        stopPolling();
        popupRef.current = null;
        setConnecting(false);
        refreshAuth().then((status) => {
          if (status?.authenticated) {
            toast.success("Signed in with Discord");
            if (!pathname.startsWith("/admin")) navigate("/admin");
          }
        });
      } else if (event.data?.type === "OAUTH_AUTH_ERROR") {
        stopPolling();
        popupRef.current = null;
        setConnecting(false);
        toast.error(event.data.error || "Discord sign-in failed.");
      }
    };
    window.addEventListener("message", onMessage);
    return () => {
      window.removeEventListener("message", onMessage);
      stopPolling();
    };
  }, [navigate, pathname, refreshAuth, stopPolling]);

  const handleDiscordSignIn = async () => {
    if (auth && !auth.configured) {
      setSetupNoticeOpen(true);
      return;
    }
    setConnecting(true);
    try {
      const { url } = await api.getAuthUrl();
      const popup = window.open(url, "discord_oauth_popup", "width=540,height=720");
      if (!popup) {
        setConnecting(false);
        toast.error("Please allow popups for this site to sign in with Discord.");
        return;
      }
      popupRef.current = popup;
      stopPolling();
      pollRef.current = window.setInterval(async () => {
        if (!popup.closed) return;
        stopPolling();
        popupRef.current = null;
        setConnecting(false);
        const status = await refreshAuth();
        if (status?.authenticated && !pathname.startsWith("/admin")) {
          navigate("/admin");
        }
      }, 500);
    } catch (err) {
      setConnecting(false);
      if (err instanceof ApiError && err.status === 503) {
        setSetupNoticeOpen(true);
      } else {
        toast.error(err instanceof Error ? err.message : "Could not start Discord sign-in.");
      }
    }
  };

  const handleSignOut = async () => {
    try {
      await api.logout();
      await refreshAuth();
      if (pathname.startsWith("/admin")) {
        navigate("/");
      }
      toast.success("Signed out");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Sign out failed.");
    }
  };

  const isAdminRoute = pathname === "/admin" || pathname.startsWith("/admin/");

  if (isAdminRoute) {
    if (!auth) {
      return (
        <div className="min-h-screen bg-background flex items-center justify-center text-xs text-muted-foreground">
          Checking session...
          <Toaster theme="dark" position="bottom-right" />
        </div>
      );
    }

    if (!auth.authenticated) {
      return (
        <div className="min-h-screen bg-background text-foreground flex flex-col">
          <header className="border-b border-border">
            <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-6 sm:px-10">
              <a
                href="/"
                onClick={(e) => {
                  e.preventDefault();
                  navigate("/");
                }}
                className="font-display text-base font-semibold tracking-tight text-foreground"
              >
                itschase
              </a>
            </div>
          </header>
          <main className="flex-1 flex items-center justify-center px-6">
            <div className="w-full max-w-sm space-y-6">
              <div>
                <h1 className="text-xl font-semibold tracking-tight text-foreground">Administrator sign in</h1>
                <p className="mt-2 text-sm text-muted-foreground">
                  Access to the page editor, BlockTok controls, and Discord console is restricted to the configured Discord owner account.
                </p>
              </div>
              <div className="flex items-center gap-3">
                <Button onClick={handleDiscordSignIn} disabled={connecting}>
                  {connecting ? "Connecting..." : "Sign in with Discord"}
                </Button>
                <Button variant="ghost" onClick={() => navigate("/")}>
                  Return home
                </Button>
              </div>
              {!auth.configured && (
                <div className="rounded-md border border-border bg-card p-4 text-xs text-muted-foreground space-y-1.5">
                  <p className="text-foreground font-medium">Discord OAuth not configured</p>
                  <p>
                    Set <span className="font-mono text-neutral-300">{auth.missing.join(", ")}</span> in server secrets and register{" "}
                    <span className="font-mono text-neutral-300 break-all">{`${window.location.origin}/auth/callback`}</span>.
                  </p>
                </div>
              )}
            </div>
          </main>
          <Toaster theme="dark" position="bottom-right" />
        </div>
      );
    }

    if (pathname === "/admin/pages" || pathname.startsWith("/admin/pages/")) {
      const pageId = pathname.startsWith("/admin/pages/") ? pathname.slice("/admin/pages/".length) : undefined;
      return (
        <>
          <BlockEditorWorkspace
            initialPageId={pageId}
            onNavigate={navigate}
            onPublicSiteChanged={() => refreshPublicRoute("/")}
          />
          <Toaster theme="dark" position="bottom-right" />
        </>
      );
    }

    return (
      <>
        <AdminLayout
          auth={auth}
          currentPath={pathname}
          onNavigate={navigate}
          onSignOut={handleSignOut}
        >
          {pathname === "/admin/github" ? <GitHubManagement /> : pathname === "/admin/cloudflare-build-notifiers" ? <BuildNotifiers /> : pathname === "/admin/blocktok" ? (
            <BlockTokConsole />
          ) : pathname === "/admin/discord" ? (
            <DiscordConsole />
          ) : (
            <AdminHome onNavigate={navigate} />
          )}
        </AdminLayout>
        <Toaster theme="dark" position="bottom-right" />
      </>
    );
  }

  return (
    <>
      <PublicShell
        site={site}
        page={publicPage}
        notFound={publicNotFound}
        auth={auth}
        onNavigate={navigate}
        onSignInClick={handleDiscordSignIn}
        onSignOut={handleSignOut}
        setupNoticeOpen={setupNoticeOpen}
        onCloseSetupNotice={() => setSetupNoticeOpen(false)}
      />
      <Toaster theme="dark" position="bottom-right" />
    </>
  );
}
export default App;
