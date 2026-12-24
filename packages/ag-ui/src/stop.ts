/** The one signal that ends a run's request, whoever ends it. */
export interface RunSignal {
  readonly signal: AbortSignal;
  /** Ends the request. The first reason stands. Without one, the run was stopped. */
  end(reason?: Error): void;
  /** The run has settled: stop listening to the page. */
  release(): void;
}

/** Opens the signal for one run. The page going away, by any kind of navigation, ends it too. */
export function openRunSignal(): RunSignal {
  const controller = new AbortController();
  const leave = () => controller.abort();
  // Outside a browser there is no page to leave.
  globalThis.addEventListener?.('pagehide', leave);
  return {
    signal: controller.signal,
    end: reason => controller.abort(reason),
    release: () => globalThis.removeEventListener?.('pagehide', leave),
  };
}
