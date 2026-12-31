"use client";
/**
 * Storm Calls (docs/plans/deepbook-predict.md): will Bitcoin settle above the line? You call it for
 * points, and the server decides (server/calls). Everything here can fail without touching the rest
 * of the hub: with no price there's a sentence and nothing to press, and where the feature is off
 * the panel goes.
 */
import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import type { Call, Side, YourCalls } from "@/server/calls/calls";
import type { Market, MarketsAnswer } from "@/server/calls/markets";
import { ApiError, api, openSheet, useAccount } from "../../account";
import { cx } from "../cx";
import { formatClock } from "../format";
import { Action } from "../components/Kit";
import { SegmentedControl } from "../components/Segmented";
import { CALLS_A_DAY, callOn, lastLine, lastResult, lineFor, momentOf, newerOf, pays, percents, picture, settling, usd, withSample, type Length, type Moment, type Sample } from "./storm-calls";
import styles from "./storm-calls.module.css";

const LENGTHS = [
  { value: "one", label: "1 minute" },
  { value: "five", label: "5 minutes" },
] as const;

const LOOK_EVERY_MS = 3_000;
/** While the price can't be had. */
const REST_EVERY_MS = 5_000;

const STOPPED: Record<Exclude<Moment, "open">, string> = {
  loading: "Getting the line…",
  unreachable: "We can’t get a live price right now, so calls are closed. The games don’t need it.",
  between: "The next line is on its way.",
  closed: "Calls are closed on this one.",
  decided: "This one’s as good as decided. Wait for the next line.",
  paused: "This line isn’t taking calls.",
};

export function StormCalls() {
  const { account, status } = useAccount();
  const panel = useRef<HTMLElement>(null);
  const [answer, setAnswer] = useState<MarketsAnswer | null>(null);
  const [yours, setYours] = useState<YourCalls | null>(null);
  const [samples, setSamples] = useState<Sample[]>([]);
  const [length, setLength] = useState<Length>("one");
  const [off, setOff] = useState(false);
  const [sending, setSending] = useState<Side | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(0);

  // The server's clock: the furthest ahead it has been seen, since an answer can only be late.
  const ahead = useRef(-Infinity);
  const serverNow = useCallback(() => Date.now() + (Number.isFinite(ahead.current) ? ahead.current : 0), []);
  const setClock = useCallback((serverMs: number) => {
    ahead.current = Math.max(ahead.current, serverMs - Date.now());
  }, []);

  // The lines, while the panel is on screen.
  useEffect(() => {
    if (off) return;
    let gone = false;
    let seen = false;
    let looking = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const look = async () => {
      clearTimeout(timer);
      if (gone || looking || !seen || document.hidden) return;
      looking = true;
      let next = LOOK_EVERY_MS;
      try {
        const { nowMs: at, ...lines } = await api.callLines();
        if (gone) return;
        setClock(at);
        setAnswer((before) => ({ ...lines, last: newerOf(before?.last ?? null, lines.last) }));
        const soonest = lines.markets[0];
        if (soonest) setSamples((before) => withSample(before, soonest));
        if (lines.state === "unreachable") next = REST_EVERY_MS;
      } catch (error) {
        if (gone) return;
        if (error instanceof ApiError && error.status === 404) return setOff(true);
        setAnswer((before) => ({ state: "unreachable", markets: [], last: before?.last ?? null }));
        next = REST_EVERY_MS;
      } finally {
        looking = false;
      }
      timer = setTimeout(look, next);
    };
    const observer = new IntersectionObserver(([entry]) => {
      seen = entry?.isIntersecting ?? false;
      void look();
    });
    if (panel.current) observer.observe(panel.current);
    const back = () => void look();
    document.addEventListener("visibilitychange", back);
    const clock = setInterval(() => setNowMs(serverNow()), 500);
    return () => {
      gone = true;
      clearTimeout(timer);
      clearInterval(clock);
      observer.disconnect();
      document.removeEventListener("visibilitychange", back);
    };
  }, [off, serverNow, setClock]);

  // Yours: when you arrive, and while one is settling.
  const id = account?.id;
  const current = useRef(id);
  current.current = id;
  const lookAtYours = useCallback(async () => {
    try {
      const { nowMs: at, yours: mine } = await api.yourCalls();
      if (current.current !== id) return;
      setClock(at);
      setYours(mine);
    } catch {
      // It asks again while a call is open; until then what's here stands.
    }
  }, [id, setClock]);
  useEffect(() => {
    setYours(null);
    setProblem(null);
    if (id) void lookAtYours();
  }, [id, lookAtYours]);
  const waiting = settling(yours, nowMs);
  useEffect(() => {
    if (!waiting) return;
    let wait = 2_000;
    let timer = setTimeout(function again() {
      if (!document.hidden) void lookAtYours();
      wait = Math.min(wait * 1.5, 30_000);
      timer = setTimeout(again, wait);
    }, wait);
    return () => clearTimeout(timer);
  }, [waiting, lookAtYours]);

  // A new day brings new calls.
  const resetsMs = yours?.resetsMs;
  const newDay = resetsMs !== undefined && nowMs >= resetsMs;
  useEffect(() => {
    if (newDay) void lookAtYours();
  }, [newDay, lookAtYours]);

  const market = answer ? lineFor(answer.markets, length, nowMs || Infinity) : null;
  const moment = nowMs === 0 ? "loading" : momentOf(answer, market, nowMs);
  const marketId = market?.id;
  useEffect(() => setProblem(null), [marketId]);

  const call = async (side: Side) => {
    if (!market || sending || moment !== "open") return;
    setSending(side);
    setProblem(null);
    try {
      const { nowMs: at, yours: mine } = await api.makeCall(market.id, side);
      setClock(at);
      setYours(mine);
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) openSheet();
      setProblem(error instanceof Error ? error.message : "That didn’t go through. Try again.");
      // It may have landed before the line dropped.
      void lookAtYours();
    } finally {
      setSending(null);
    }
  };

  if (off) return null;
  const mine = callOn(yours, market);
  const result = lastResult(yours);
  return (
    <section ref={panel} id="storm-calls" aria-labelledby="storm-calls-title" className={styles.panel}>
      <div className={styles.about}>
        <h2 id="storm-calls-title" className={styles.title}>
          Storm Calls
        </h2>
        <p className={styles.small}>For points only. There’s nothing to win.</p>
        <SegmentedControl name="storm-length" legend="Which line" hideLegend options={LENGTHS} value={length} onChange={setLength} className={styles.lengths} />
      </div>

      <Line market={moment === "unreachable" ? null : market} moment={moment} nowMs={nowMs} samples={samples} />

      <div className={styles.act}>
        {mine ? (
          <p className={styles.yours}>
            <strong>You called {mine.side}</strong> at {Math.round(mine.chance * 100)}%. It pays {mine.pays} points if you’re right.
          </p>
        ) : status === "signed-out" && moment !== "loading" && moment !== "unreachable" ? (
          <div className={styles.join}>
            <p className={styles.small}>Sign in to call it. You get {CALLS_A_DAY} calls a day.</p>
            <Action tone="secondary" block aria-haspopup="dialog" onClick={openSheet}>
              Sign in
            </Action>
          </div>
        ) : yours?.left === 0 ? (
          <p className={styles.yours}>
            <strong>That’s all {CALLS_A_DAY} calls for today.</strong> You get more at {new Date(yours.resetsMs).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}.
          </p>
        ) : (
          <>
            {moment !== "loading" && moment !== "unreachable" && moment !== "between" ? (
              <div className={styles.buttons}>
                <CallButton side="up" market={market} open={moment === "open"} sending={sending} onCall={call} />
                <CallButton side="down" market={market} open={moment === "open"} sending={sending} onCall={call} />
              </div>
            ) : null}
            {moment !== "open" ? (
              <p role="status" className={styles.small}>
                {STOPPED[moment]}
              </p>
            ) : null}
          </>
        )}
        {problem ? (
          <p role="alert" className={styles.problem}>
            {problem}
          </p>
        ) : null}
      </div>

      <div className={styles.score}>
        {account && yours ? (
          <dl className={styles.numbers}>
            <div>
              <dt>Points</dt>
              <dd>{yours.points}</dd>
            </div>
            <div>
              <dt>Calls left</dt>
              <dd>{yours.left}</dd>
            </div>
          </dl>
        ) : null}
        <div role="status" className={styles.news}>
          {waiting ? <p>Your call is settling…</p> : result?.result ? <Result call={result} /> : answer?.last ? <p>{lastLine(answer.last)}</p> : null}
        </div>
        <p className={styles.credit}>Live prices from DeepBook Predict on Sui</p>
      </div>
    </section>
  );
}

function Line({ market, moment, nowMs, samples }: { market: Market | null; moment: Moment; nowMs: number; samples: Sample[] }) {
  if (!market) {
    return (
      <div className={styles.line}>
        <p className={styles.question}>Where does Bitcoin go next?</p>
        <div className={cx(styles.track, styles.empty)} />
      </div>
    );
  }
  const drawn = picture(samples, market.line);
  const chance = percents(market);
  return (
    <div className={styles.line}>
      <p className={styles.question}>
        <span>
          Bitcoin above <strong>{usd(market.line)}</strong>?
        </span>
        <span className={styles.clock} data-late={moment === "closed" || undefined}>
          <span className="sr-only">Settles in </span>
          {formatClock((market.expiryMs - nowMs) / 1000)}
        </span>
      </p>
      <div className={styles.track} aria-hidden="true">
        {drawn ? (
          <>
            <svg viewBox="0 0 100 40" preserveAspectRatio="none">
              <line x1="0" x2="100" y1={drawn.lineY} y2={drawn.lineY} className={styles.beat} />
              <path d={drawn.path} className={styles.path} />
            </svg>
            <span className={styles.tip} style={{ insetInlineStart: `${drawn.tip.x}%`, insetBlockStart: `${(drawn.tip.y / 40) * 100}%` }} />
          </>
        ) : null}
      </div>
      <div className={styles.chances}>
        <span>Up {chance.up}%</span>
        <span className={styles.split} aria-hidden="true" style={{ "--up": `${chance.up}%` } as CSSProperties} />
        <span>Down {chance.down}%</span>
      </div>
      <p className={styles.small}>
        Now at <span className={styles.price}>{usd(market.price)}</span>
      </p>
    </div>
  );
}

function CallButton({ side, market, open, sending, onCall }: { side: Side; market: Market | null; open: boolean; sending: Side | null; onCall: (side: Side) => void }) {
  const blocked = !open || !market || sending !== null;
  return (
    <Action
      tone="secondary"
      block
      aria-disabled={blocked || undefined}
      aria-busy={sending === side || undefined}
      caption={
        <>
          <Arrow side={side} />
          {open && market ? `Pays ${pays(market[side])}` : "Closed"}
        </>
      }
      onClick={() => {
        if (!blocked) onCall(side);
      }}
    >
      {sending === side ? "Calling…" : side === "up" ? "Call up" : "Call down"}
    </Action>
  );
}

const Arrow = ({ side }: { side: Side }) => (
  <svg viewBox="0 0 24 24" aria-hidden="true" className={styles.arrow} fill="none" stroke="currentColor" strokeWidth="5" strokeLinecap="round" strokeLinejoin="round">
    <path d={side === "up" ? "M12 20V5M5 11l7-7 7 7" : "M12 4v15M5 13l7 7 7-7"} />
  </svg>
);

function Result({ call: { side, line, result } }: { call: Call }) {
  if (!result) return null;
  return (
    <p>
      <strong data-right={result.right || undefined}>{result.right ? `Right call: ${result.points} points.` : "Wrong call."}</strong> You said {side} from {usd(line)} and it settled at {usd(result.price)}.
    </p>
  );
}
