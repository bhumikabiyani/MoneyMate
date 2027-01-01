import { useCallback, useEffect, useRef, useState } from 'react';
import {
  LatestLoadController,
  LoadState,
  RunOptions,
  initialLoadState,
} from '../utils/latestLoad';

/**
 * React binding for LatestLoadController: one per data screen.
 * See src/utils/latestLoad.ts for the semantics (stale-response protection,
 * same-key de-duplication, errors kept separate from data).
 */
export function useLatestLoad<T>() {
  const [state, setState] = useState<LoadState<T>>(initialLoadState as LoadState<T>);
  const controllerRef = useRef<LatestLoadController<T> | null>(null);
  if (controllerRef.current === null) {
    controllerRef.current = new LatestLoadController<T>(setState);
  }

  useEffect(() => {
    const controller = controllerRef.current!;
    controller.activate();
    return () => controller.dispose();
  }, []);

  const run = useCallback(
    (key: string, fetcher: () => Promise<T>, opts?: RunOptions) =>
      controllerRef.current!.run(key, fetcher, opts),
    []
  );
  const getState = useCallback(() => controllerRef.current!.getState(), []);

  return { state, run, getState };
}
