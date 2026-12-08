"use client";

/**
 * Which side panels are open. The sidebar starts open on wide screens; the
 * inspector opens when asked for, on the tab that was asked for. Below their
 * breakpoints each opens as an overlay.
 */

import { createContext, useCallback, useContext, useMemo, useState, useSyncExternalStore, type ReactNode } from "react";

interface Chrome {
  sidebar: boolean;
  inspector: boolean;
  /** the inspector tab on show */
  tab: string;
  setTab: (tab: string) => void;
  toggleSidebar: () => void;
  toggleInspector: () => void;
  openInspector: (tab?: string) => void;
  closeSidebar: () => void;
  closeInspector: () => void;
}

const noop = () => {};
const ChromeContext = createContext<Chrome>({ sidebar: true, inspector: false, tab: "plan", setTab: noop, toggleSidebar: noop, toggleInspector: noop, openInspector: noop, closeSidebar: noop, closeInspector: noop });

export function useChrome(): Chrome {
  return useContext(ChromeContext);
}

/** Follows a media query; the server render assumes a wide screen. */
function useMedia(query: string): boolean {
  return useSyncExternalStore(
    (notify) => {
      const mq = window.matchMedia(query);
      mq.addEventListener("change", notify);
      return () => mq.removeEventListener("change", notify);
    },
    () => window.matchMedia(query).matches,
    () => true,
  );
}

export function ChromeProvider({ children }: { children: ReactNode }) {
  // null = the person has not chosen: the sidebar is open exactly when the screen has room for a column
  const [sidebarChoice, setSidebar] = useState<boolean | null>(null);
  const [inspectorChoice, setInspector] = useState<boolean | null>(null);
  const roomForSidebar = useMedia("(min-width: 900px)");
  const sidebar = sidebarChoice ?? roomForSidebar;
  // the chat already shows the plan and the steps: the inspector opens when asked for
  const inspector = inspectorChoice ?? false;
  const toggleSidebar = useCallback(() => setSidebar(!sidebar), [sidebar]);
  const toggleInspector = useCallback(() => setInspector(!inspector), [inspector]);
  const [tab, setTab] = useState("plan");
  const openInspector = useCallback((to?: string) => {
    if (to) setTab(to);
    setInspector(true);
  }, []);
  const closeSidebar = useCallback(() => setSidebar(false), []);
  const closeInspector = useCallback(() => setInspector(false), []);
  const value = useMemo(() => ({ sidebar, inspector, tab, setTab, toggleSidebar, toggleInspector, openInspector, closeSidebar, closeInspector }), [sidebar, inspector, tab, toggleSidebar, toggleInspector, openInspector, closeSidebar, closeInspector]);
  return <ChromeContext.Provider value={value}>{children}</ChromeContext.Provider>;
}
