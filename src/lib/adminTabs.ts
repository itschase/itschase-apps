import { useEffect, useState } from "react";

export function recall(key: string) {
  try {
    return sessionStorage.getItem("apps.admin." + key) || "";
  } catch {
    return "";
  }
}
export function remember(key: string, value: string) {
  try {
    sessionStorage.setItem("apps.admin." + key, value);
  } catch {
    /* URL navigation still works without storage. */
  }
}

// Keep only navigation in the URL. Drafts, webhook URLs and other form data stay out.
export function useAdminTab<T extends string>(
  scope: string,
  names: readonly T[],
) {
  const read = () => {
    const param =
      new URLSearchParams(location.search).get("tab") ?? recall(scope);
    return names.find((name) => name.toLowerCase() === param) ?? names[0];
  };
  const [selected, setSelected] = useState<T>(read);
  const path = location.pathname;
  useEffect(() => {
    function sync() {
      if (location.pathname !== path) return;
      const tab = read();
      const url = new URL(location.href);
      url.searchParams.set("tab", tab.toLowerCase());
      window.history.replaceState(window.history.state, "", url);
      remember(scope, tab.toLowerCase());
      setSelected(tab);
    }
    sync();
    window.addEventListener("popstate", sync);
    return () => window.removeEventListener("popstate", sync);
  }, [scope, names, path]);
  function select(tab: T) {
    if (!names.includes(tab) || tab === selected) return;
    const url = new URL(location.href);
    url.searchParams.set("tab", tab.toLowerCase());
    window.history.pushState(window.history.state, "", url);
    remember(scope, tab.toLowerCase());
    setSelected(tab);
  }
  return [selected, select] as const;
}
