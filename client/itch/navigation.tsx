// Stands in for next/navigation, next/link and next/dynamic in the itch.io
// build (build.mjs swaps them). itch serves the game from a long address inside a
// frame, so the current page is kept here and in history.state, not in the URL.
import {
  lazy, Suspense, useSyncExternalStore,
  type AnchorHTMLAttributes, type ComponentType, type MouseEvent,
} from "react";

let path = "/";
const listeners = new Set<() => void>();

function show(next: string) {
  if (next === path) return;
  path = next;
  listeners.forEach((l) => l());
}

if (typeof window !== "undefined") {
  window.history.replaceState({ itchPath: "/" }, "");
  // The match page pushes entries of its own without a path: not ours to act on.
  window.addEventListener("popstate", (e) => {
    const target = (e.state as { itchPath?: string } | null)?.itchPath;
    if (target) show(target);
  });
}

// One object for good: pages list it in effect dependencies.
const router = {
  push(to: string) {
    window.history.pushState({ itchPath: to }, "");
    show(to);
  },
  replace(to: string) {
    window.history.replaceState({ itchPath: to }, "");
    show(to);
  },
  back: () => window.history.back(),
};

export const useRouter = () => router;

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};
const getPath = () => path;
export const usePathname = () => useSyncExternalStore(subscribe, getPath, getPath);

/** Only /forest/[id] has a parameter. */
export function useParams<T>(): T {
  const id = usePathname().match(/^\/forest\/(.+)$/)?.[1];
  return { id } as T;
}

export function Link({ href, onClick, ...rest }: AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) {
  const go = (e: MouseEvent<HTMLAnchorElement>) => {
    onClick?.(e);
    if (e.defaultPrevented) return;
    e.preventDefault();
    router.push(href);
  };
  return <a {...rest} href="#" onClick={go} />;
}

type Loaded<P> = ComponentType<P> | { default: ComponentType<P> };

export function dynamic<P extends object>(
  load: () => Promise<Loaded<P>>,
  options: { ssr?: boolean; loading?: ComponentType } = {},
) {
  const Page = lazy(async () => {
    const loaded = await load();
    return "default" in loaded ? loaded : { default: loaded };
  }) as unknown as ComponentType<P>;
  const Loading = options.loading;
  return function Dynamic(props: P) {
    return <Suspense fallback={Loading ? <Loading /> : null}><Page {...props} /></Suspense>;
  };
}
