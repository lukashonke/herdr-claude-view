import { router } from "expo-router";
import { useEffect, useState } from "react";

import { untilText } from "@/lib/time";
import { routes } from "@/navigation";
import { getConnection } from "@/state/connect";
import { useConnectionStatus } from "@/state/hooks";
import { Banner, Icons } from "@/ui";

/** Shows when the link is down: why, when the next try is, and a button to try now. Renders
 *  nothing while online or on the first connect (the screens show skeletons for that). */
export function ConnectionBanner({ className }: { className?: string }) {
  const status = useConnectionStatus();
  const [, tick] = useState(0);
  useEffect(() => {
    if (status.kind !== "offline") return;
    const t = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, [status.kind]);

  if (status.kind === "offline")
    return (
      <Banner
        className={className}
        tone="warning"
        icon={Icons.WifiOff}
        title="Offline"
        message={`${status.reason}. Trying again ${untilText(status.retryAt)}.`}
        action={{ label: "Retry", onPress: () => getConnection()?.reconnectNow() }}
      />
    );
  if (status.kind === "connecting" && status.attempt > 0)
    return <Banner className={className} tone="neutral" icon={Icons.RefreshCw} title="Reconnecting…" message={`Attempt ${status.attempt + 1}. The list may be out of date.`} />;
  if (status.kind === "denied")
    return (
      <Banner
        className={className}
        tone="error"
        title="Pairing no longer valid"
        message={status.reason}
        action={{ label: "Pair again", onPress: () => router.push(routes.pair) }}
      />
    );
  return null;
}
