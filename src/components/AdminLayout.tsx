import * as React from "react";
import { ArrowUpRight, LogOut, ShieldCheck } from "lucide-react";
import type { AuthStatusResponse } from "@/lib/api";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";

export function AdminLayout({
  auth,
  currentPath,
  onNavigate,
  onSignOut,
  children
}: {
  auth: AuthStatusResponse;
  currentPath: string;
  onNavigate: (path: string) => void;
  onSignOut: () => void;
  children: React.ReactNode;
}) {
  const navLinks = [
    { label: "Overview", path: "/admin" },
    { label: "Pages", path: "/admin/pages" },
    { label: "BlockTok", path: "/admin/blocktok" },
    { label: "GitHub Management", path: "/admin/github" },
    { label: "Cloudflare Build Notifiers", path:"/admin/cloudflare-build-notifiers" },
    { label: "Discord", path: "/admin/discord" }
  ];

  return (
    <div className="min-h-screen flex flex-col bg-background text-foreground">
      <header className="border-b border-border bg-background">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-6 px-6 sm:px-10">
          <div className="flex items-center gap-8 min-w-0">
            <a
              href="/admin"
              onClick={(e) => {
                e.preventDefault();
                onNavigate("/admin");
              }}
              className="font-display text-base font-semibold tracking-tight text-foreground whitespace-nowrap shrink-0"
            >
              itschase
            </a>

            <nav aria-label="Admin" className="flex items-center gap-5 overflow-x-auto">
              {navLinks.map((link) => {
                const active =
                  link.path === "/admin"
                    ? currentPath === "/admin"
                    : currentPath.startsWith(link.path);
                return (
                  <a
                    key={link.path}
                    href={link.path}
                    onClick={(e) => {
                      e.preventDefault();
                      onNavigate(link.path);
                    }}
                    className={cn(
                      "text-sm transition-colors whitespace-nowrap shrink-0 underline-offset-4",
                      active
                        ? "text-foreground font-medium underline decoration-neutral-500"
                        : "text-muted-foreground hover:text-foreground"
                    )}
                  >
                    {link.label}
                  </a>
                );
              })}
            </nav>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <a
              href="/"
              onClick={(e) => {
                e.preventDefault();
                onNavigate("/");
              }}
              className="hidden sm:inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground whitespace-nowrap"
            >
              Public site
              <ArrowUpRight className="h-3.5 w-3.5" />
            </a>
            {auth.user && (
              <span className="hidden md:inline-flex items-center gap-1.5 text-xs text-neutral-300 whitespace-nowrap">
                <ShieldCheck className="h-3.5 w-3.5 text-emerald-500" />
                {auth.user.globalName || auth.user.username}
              </span>
            )}
            <Button variant="ghost" size="sm" onClick={onSignOut} className="text-muted-foreground hover:text-foreground">
              <LogOut className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Sign out</span>
            </Button>
          </div>
        </div>
      </header>

      <main className="flex-1 mx-auto w-full max-w-5xl px-6 sm:px-10 py-12">{children}</main>
    </div>
  );
}
