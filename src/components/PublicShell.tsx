import * as React from "react";
import { LogOut, ShieldCheck, SquarePen } from "lucide-react";
import type { PublicPagePayload, PublicSitePayload } from "@shared/cmsTypes";
import type { AuthStatusResponse } from "@/lib/api";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from "@/components/ui/menus";
import { PageRenderer } from "@/components/PageRenderer";

export function PublicShell({
  site,
  page,
  notFound,
  auth,
  onNavigate,
  onSignInClick,
  onSignOut,
  setupNoticeOpen,
  onCloseSetupNotice
}: {
  site: PublicSitePayload | null;
  page: PublicPagePayload | null;
  notFound: boolean;
  auth: AuthStatusResponse | null;
  onNavigate: (path: string) => void;
  onSignInClick: () => void;
  onSignOut: () => void;
  setupNoticeOpen: boolean;
  onCloseSetupNotice: () => void;
}) {
  const navItems = site?.nav ?? [];
  const callbackUrl = typeof window !== "undefined" ? `${window.location.origin}/auth/callback` : "/auth/callback";

  return (
    <div className="min-h-screen flex flex-col bg-background text-foreground">
      <header className="border-b border-border/80 bg-background/95">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-8 px-6 sm:px-10">
          <a
            href="/"
            onClick={(e) => {
              e.preventDefault();
              onNavigate("/");
            }}
            className="font-display text-base font-semibold tracking-tight text-foreground whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-sm"
          >
            {site?.siteName || "itschase"}
          </a>

          <nav aria-label="Primary" className="hidden md:flex items-center gap-6">
            {navItems.map((item) => (
              <a
                key={item.id}
                href={item.slug}
                onClick={(e) => {
                  e.preventDefault();
                  onNavigate(item.slug);
                }}
                className="text-sm text-muted-foreground hover:text-foreground transition-colors whitespace-nowrap shrink-0 underline-offset-4 hover:underline"
              >
                {item.label}
              </a>
            ))}
          </nav>

          <div className="flex items-center gap-3 shrink-0">
            {auth?.authenticated && auth.user ? (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="outline" size="sm" className="gap-2">
                    <ShieldCheck className="h-3.5 w-3.5 text-emerald-500" />
                    <span className="max-w-[140px] truncate">{auth.user.globalName || auth.user.username}</span>
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem onSelect={() => onNavigate("/admin")}>
                    <ShieldCheck className="h-3.5 w-3.5" />
                    Console home
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => onNavigate("/admin/pages")}>
                    <SquarePen className="h-3.5 w-3.5" />
                    Page editor
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onSelect={onSignOut}>
                    <LogOut className="h-3.5 w-3.5" />
                    Sign out
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            ) : (
              <Button variant="ghost" size="sm" onClick={onSignInClick} className="text-muted-foreground hover:text-foreground">
                Discord sign in
              </Button>
            )}
          </div>
        </div>
      </header>

      <main className="flex-1">
        {notFound ? (
          <div className="mx-auto max-w-2xl px-6 py-28 text-left">
            <p className="font-mono text-xs text-muted-foreground tabular-nums">404</p>
            <h1 className="mt-2 text-2xl font-semibold text-foreground">Page not found</h1>
            <p className="mt-2 text-sm text-muted-foreground">
              This route does not have a published page.
            </p>
            <Button variant="outline" size="sm" className="mt-6" onClick={() => onNavigate("/")}>
              Return home
            </Button>
          </div>
        ) : page ? (
          <div className="mx-auto max-w-6xl px-6 sm:px-10 py-14">
            <PageRenderer blocks={page.blocks} pageSlug={page.slug} isPublic onNavigate={onNavigate} />
          </div>
        ) : null}
      </main>

      <Dialog open={setupNoticeOpen} onOpenChange={(open) => !open && onCloseSetupNotice()}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Configure Discord sign-in</DialogTitle>
            <DialogDescription>
              Administrator authentication requires your Discord OAuth credentials and exact Discord user ID configured as server environment secrets.
            </DialogDescription>
          </DialogHeader>
          <div className="mt-4 space-y-3 text-xs text-neutral-300">
            <div className="rounded-md border border-border bg-[#0d0d10] p-3 space-y-1.5">
              <p className="text-muted-foreground">Missing environment variables</p>
              <p className="font-mono text-foreground">
                {(auth?.missing ?? ["DISCORD_CLIENT_ID", "DISCORD_CLIENT_SECRET", "ADMIN_DISCORD_USER_ID"]).join(", ")}
              </p>
            </div>
            <div className="rounded-md border border-border bg-[#0d0d10] p-3 space-y-1.5">
              <p className="text-muted-foreground">OAuth redirect URI</p>
              <p className="font-mono text-foreground break-all">{callbackUrl}</p>
            </div>
          </div>
          <DialogFooter>
            <Button variant="secondary" onClick={onCloseSetupNotice}>
              Close
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
