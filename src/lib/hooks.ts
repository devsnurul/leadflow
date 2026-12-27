import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { api } from "@/lib/api";

/**
 * Runs a write, then refreshes what is on screen. Records are joined into each
 * other's lists, and local reads are cheap, so everything visible is refetched.
 */
export function useAction<A, R>(run: (args: A) => Promise<R>, success?: string | ((result: R, args: A) => string | null)) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: run,
    onSuccess: async (result, args) => {
      const message = typeof success === "function" ? success(result, args) : success;
      if (message) toast.success(message);
      // The provider's model list comes over the network, and a save must not wait for it.
      await client.invalidateQueries({ predicate: (query) => query.queryKey[0] !== "remote-models" });
    },
    onError: (error) => toast.error(error.message, { duration: 10_000 }),
  });
}

export function useDebounced<T>(value: T, delay = 200): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delay);
    return () => clearTimeout(timer);
  }, [value, delay]);
  return debounced;
}

/** Binds Ctrl+key (Cmd+key on macOS). */
export function useShortcut(key: string, run: () => void) {
  useEffect(() => {
    const listener = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && !event.shiftKey && !event.altKey && event.key.toLowerCase() === key) {
        event.preventDefault();
        run();
      }
    };
    window.addEventListener("keydown", listener);
    return () => window.removeEventListener("keydown", listener);
  }, [key, run]);
}

/** True while a form or question is open, which a shortcut must not cover or replace. */
export const isDialogOpen = () => document.querySelector("[data-slot=dialog-content], [role=alertdialog]") !== null;

let lastFocused: HTMLElement | null = null;
document.addEventListener("focusin", (event) => {
  const target = event.target as HTMLElement;
  if (!target.closest("[role=dialog], [role=alertdialog], [role=menu]")) lastFocused = target;
});

/** Radix returns focus only to a Trigger, and dialogs here are opened from state or from a menu that is gone by then. */
export function useReturnFocus() {
  const opener = useRef<HTMLElement | null>(null);
  return {
    onOpenAutoFocus: () => {
      const active = document.activeElement as HTMLElement | null;
      const menu = active?.closest("[role=menu]");
      opener.current = menu ? document.getElementById(menu.getAttribute("aria-labelledby") ?? "") : active;
    },
    onCloseAutoFocus: (event: Event) => {
      event.preventDefault();
      const known = opener.current?.isConnected && opener.current !== document.body;
      (known ? opener.current : lastFocused)?.focus({ preventScroll: true });
    },
  };
}

export const useSettings = () => useQuery({ queryKey: ["settings"], queryFn: api.settings });
export const useLookups = () => useQuery({ queryKey: ["lookups"], queryFn: api.lookups });
export const useStages = () => useQuery({ queryKey: ["stages"], queryFn: api.stages });
