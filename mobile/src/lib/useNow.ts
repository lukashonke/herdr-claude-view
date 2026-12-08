import { useEffect, useState } from "react";
import { AppState } from "react-native";

/**
 * The current time, re-read every `everyMs` while the caller is mounted and when the app comes
 * back to the foreground, for relative times that tick ("now" -> "1m").
 */
export function useNow(everyMs = 30_000): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), everyMs);
    const sub = AppState.addEventListener("change", (s) => s === "active" && setNow(Date.now()));
    return () => {
      clearInterval(t);
      sub.remove();
    };
  }, [everyMs]);
  return now;
}
