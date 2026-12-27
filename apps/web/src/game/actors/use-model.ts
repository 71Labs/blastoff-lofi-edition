"use client";
/**
 * useGLTF with a second try. A model that didn't arrive whole (a dropped connection, a damaged copy
 * in the browser's cache) is fetched once more past that cache, and whoever asked keeps waiting;
 * only a second failure is thrown. The cache is drei's own, so everything that asks for the same
 * file shares it.
 */
import { useGLTF } from "@react-three/drei";

type Model = ReturnType<typeof useGLTF<string>>;

interface SecondTry {
  /** Settles (it never rejects) once a fresh copy is in the browser's cache and the failed one is forgotten. */
  ready: Promise<void>;
  done: boolean;
}

const seconds = new Map<string, SecondTry>();

function secondTry(key: string, urls: readonly string[], forget: () => void): SecondTry {
  const fresh = (url: string) => fetch(url, { cache: "reload" }).then((r) => r.arrayBuffer());
  const attempt: SecondTry = {
    done: false,
    // Whatever becomes of it, the loader is asked again: it says what went wrong.
    ready: Promise.allSettled(urls.map(fresh)).then(() => {
      forget();
      attempt.done = true;
    }),
  };
  seconds.set(key, attempt);
  return attempt;
}

/** Suspends while it loads. The same array each time, for a list: the cache goes by the whole list. */
export function useModel(url: string): Model;
export function useModel(urls: string[]): Model[];
export function useModel(input: string | string[]): Model | Model[] {
  try {
    return useGLTF(input as string, false, true) as Model | Model[];
  } catch (thrown) {
    // Still on its way.
    if (typeof (thrown as PromiseLike<unknown> | null)?.then === "function") throw thrown;
    const urls = typeof input === "string" ? [input] : input;
    const key = urls.join("|");
    const attempt = seconds.get(key) ?? secondTry(key, urls, () => useGLTF.clear(input));
    if (!attempt.done) throw attempt.ready;
    throw thrown;
  }
}

/** Starts loading it, so it's there when `useModel` asks. */
export function preloadModel(input: string | string[]): void {
  useGLTF.preload(input, false, true);
}

/** Forgets a model, its failures included, so it's loaded afresh. */
export function clearModel(input: string | string[]): void {
  seconds.delete(typeof input === "string" ? input : input.join("|"));
  useGLTF.clear(input);
}
