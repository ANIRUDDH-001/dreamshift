// Pages that only show when the person opens them (Settings sections, the live browser, the welcome tour, Hire a Bot)
// load with their first opening instead of with the app: the start bundle was over 3 MB. Each keeps its own Suspense,
// so a call site stays a plain <Page .../>. An update that removed an older chunk reloads the page (main.tsx).
// While the app shows its saved copy without a connection (offlinecache.ts), a part that was never kept cannot load:
// the page says so instead of crashing the app, and loads it once the connection is back.
import { Component, Suspense, lazy, type ComponentType, type JSX, type ReactNode } from "react";
import { HireBotSkeleton, ModelsPageSkeleton, SettingsPageSkeleton, UsageSkeleton } from "./skeletons.tsx";
import { t } from "./i18n.ts";
import { offlineCopyShown } from "./offlinecache.ts";
import { failedPart, onceUntilFail } from "./lazyload.ts";

export type PageSkeletonKind = "settings" | "models" | "usage" | "hire";

/** Shimmering page skeleton shown while a lazy-loaded page chunk downloads (docs/ui.md, "Loading and motion"). */
export function PageSkeleton({ label, kind = "settings" }: { label?: string; kind?: PageSkeletonKind } = {}) {
  if (kind === "models") return <ModelsPageSkeleton label={label} />;
  if (kind === "usage") return <UsageSkeleton label={label} />;
  if (kind === "hire") return <HireBotSkeleton label={label} />;
  return <SettingsPageSkeleton label={label} />;
}

export type LazyPage<P extends object> = ((props: P) => JSX.Element) & { preload: () => void };

/** A part that could not load while the app shows its saved copy: a note, and a new try once the app is live again
 *  (`retry`). Any other load error goes on to the app's own error screen (main.tsx), as before. */
class OfflinePart extends Component<{ children: ReactNode; retry: () => void }, { error: unknown }> {
  state: { error: unknown } = { error: null };
  static getDerivedStateFromError(error: unknown) {
    return { error };
  }
  private back = () => {
    if (!this.state.error) return;
    this.props.retry();
    this.setState({ error: null });
  };
  componentDidMount() {
    window.addEventListener("taskdesk:connected", this.back);
  }
  componentWillUnmount() {
    window.removeEventListener("taskdesk:connected", this.back);
  }
  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    if (failedPart(offlineCopyShown()) === "error-screen") throw error;
    return (
      <div className="offline-part" role="status">
        <b>{t("Not available offline")}</b>
        <span>{t("This page opens once Dreamshift is connected again.")}</span>
      </div>
    );
  }
}

export function lazyPage<P extends object>(load: () => Promise<ComponentType<P>>, fallback?: ReactNode): LazyPage<P> {
  // A failed load is tried again next time (React keeps a failed lazy part failed: `retry` makes a new one).
  const loadOnce = onceUntilFail(() => load().then((c) => ({ default: c })));
  let Page = lazy(loadOnce);
  const retry = () => {
    Page = lazy(loadOnce);
  };
  const Lazy = ((props: P) => (
    <OfflinePart retry={retry}>
      <Suspense fallback={fallback ?? <PageSkeleton />}>
        <Page {...(props as P & JSX.IntrinsicAttributes)} />
      </Suspense>
    </OfflinePart>
  )) as LazyPage<P>;
  Lazy.preload = () => {
    void loadOnce().catch(() => {});
  };
  return Lazy;
}
