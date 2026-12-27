/**
 * Quiets the one three.js warning the game can't act on: @react-three/fiber (9.8.x) makes a
 * THREE.Clock for every Canvas, and three r183+ warns that Clock is deprecated each time.
 * Everything else three logs still reaches the console. Remove this once fiber uses
 * THREE.Timer. Imported for its side effect by the modules that mount a game Canvas, so it
 * stays in the 3D chunks; installing it again is a no-op.
 */
import { getConsoleFunction, setConsoleFunction } from "three";

const CLOCK_DEPRECATED = /^THREE\.Clock: This module has been deprecated/;

type ConsoleFunction = (type: "log" | "warn" | "error", message: string, ...params: unknown[]) => void;

const installed = new WeakSet<ConsoleFunction>();

function install(): void {
  const previous = getConsoleFunction() as ConsoleFunction | null;
  if (previous && installed.has(previous)) return;
  const filter: ConsoleFunction = (type, message, ...params) => {
    if (type === "warn" && CLOCK_DEPRECATED.test(message)) return;
    if (previous) previous(type, message, ...params);
    else console[type](message, ...params);
  };
  installed.add(filter);
  setConsoleFunction(filter);
}

install();
