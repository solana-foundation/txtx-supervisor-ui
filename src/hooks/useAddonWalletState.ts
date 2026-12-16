import { useSyncExternalStore } from "react";
import addonManager from "../utils/addons-initializer";

/**
 * Re-renders the calling component whenever an addon reports a wallet change,
 * so reads such as `addonManager.isWalletConnected` stay current.
 */
export default function useAddonWalletState(): void {
  useSyncExternalStore(
    addonManager.subscribeToWalletState,
    addonManager.getWalletStateVersion,
  );
}
