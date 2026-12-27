"use client";
/**
 * Owns GPU resources built in a useMemo: `attach` runs when the component mounts with them,
 * `release` when it lets them go (unmounts, or builds new ones). The release waits a tick, and
 * is called off if the same resources mount again at once, as React's StrictMode does in
 * development (mount, clean up, mount): disposing a BatchedMesh there would leave a mesh in the
 * scene with its buffers gone.
 */
import { useEffect, useRef } from "react";

export function useOwned<T>(value: T, attach: (value: T) => void, release: (value: T) => void): void {
  const pending = useRef<{ value: T; timer: ReturnType<typeof setTimeout> } | null>(null);
  const callbacks = useRef({ attach, release });
  callbacks.current = { attach, release };
  useEffect(() => {
    const queued = pending.current;
    if (queued && queued.value === value) {
      clearTimeout(queued.timer);
      pending.current = null;
    }
    callbacks.current.attach(value);
    return () => {
      const { release: free } = callbacks.current;
      const timer = setTimeout(() => {
        if (pending.current?.value === value) pending.current = null;
        free(value);
      }, 0);
      pending.current = { value, timer };
    };
  }, [value]);
}
