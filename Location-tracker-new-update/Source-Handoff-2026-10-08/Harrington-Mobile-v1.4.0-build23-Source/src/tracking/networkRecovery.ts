import NetInfo from "@react-native-community/netinfo";

// Recover on a usable connection or transport handover, not every signal update.
export function subscribeNetworkRecovery(ready: () => boolean, recover: () => Promise<unknown>) {
  let previous = "";
  let disposed = false;
  const unsubscribe = NetInfo.addEventListener((network) => {
    const usable = network.isConnected === true && network.isInternetReachable !== false;
    const next = usable ? String(network.type) : "offline";
    if (next === previous) return;
    previous = next;
    if (!disposed && usable && ready()) void recover().catch(() => undefined);
  });
  return () => { disposed = true; unsubscribe(); };
}
