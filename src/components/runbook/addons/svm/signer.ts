import type { TransactionVersion } from "@solana/kit";
import {
  SolanaSignTransaction,
  type SolanaSignTransactionFeature,
} from "@solana/wallet-standard-features";
import type { Wallet, WalletAccount } from "@wallet-standard/base";
import type { AddonError } from "../../../../utils/addons";

/** A Wallet Standard wallet and the account of it that the user connected. */
export type ConnectedWallet = {
  wallet: Pick<Wallet, "name" | "features">;
  account: WalletAccount;
};

/** Signs a wire-format transaction and returns the signed wire-format transaction. */
export type WireTransactionSigner = (
  wireBytes: Uint8Array,
) => Promise<Uint8Array | AddonError>;

/**
 * Returns a function that asks the wallet to sign wire-format transactions of
 * the given version.
 *
 * Returns an error instead if the wallet or the connected account cannot sign
 * transactions of that version. The wallet is not prompted until the returned
 * function is called.
 */
export function getWireTransactionSigner(
  { wallet, account }: ConnectedWallet,
  version: TransactionVersion,
): WireTransactionSigner | AddonError {
  const features: Partial<SolanaSignTransactionFeature> = wallet.features;
  const feature = features[SolanaSignTransaction];
  if (!feature) {
    return {
      error: `signTransaction not implemented by ${wallet.name} wallet`,
    };
  }
  if (!feature.supportedTransactionVersions.includes(version)) {
    return {
      error: `${wallet.name} wallet does not support ${describeVersion(version)} transactions. Update ${wallet.name} to its latest version, or connect a wallet that supports them.`,
    };
  }

  if (!account.features.includes(SolanaSignTransaction)) {
    return {
      error: `${wallet.name} wallet cannot sign with account ${account.address}`,
    };
  }

  return async (wireBytes) => {
    try {
      const [output] = await feature.signTransaction({
        account,
        transaction: wireBytes,
      });
      return output.signedTransaction;
    } catch (error) {
      return { error: "Failed to sign transaction: " + error };
    }
  };
}

function describeVersion(version: TransactionVersion): string {
  return version === "legacy" ? "legacy" : `v${version}`;
}
