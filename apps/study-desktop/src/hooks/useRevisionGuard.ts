import { useCallback, useRef } from "react";

export function useRevisionGuard() {
  const latestRevisionRef = useRef<number>(0);

  const shouldApply = useCallback((revision: number): boolean => {
    if (revision < latestRevisionRef.current) {
      return false;
    }
    latestRevisionRef.current = revision;
    return true;
  }, []);

  const isNewerEvent = useCallback((revision: number): boolean => {
    return revision > latestRevisionRef.current;
  }, []);

  const getLatestRevision = useCallback((): number => {
    return latestRevisionRef.current;
  }, []);

  return {
    latestRevisionRef,
    shouldApply,
    isNewerEvent,
    getLatestRevision,
  };
}
