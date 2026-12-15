import type { TransactionVersion } from "@solana/kit";
import {
  SolanaSignTransaction,
  type SolanaSignTransactionFeature,
  type SolanaSignTransactionInput,
} from "@solana/wallet-standard-features";
import type { AddonError } from "../../../../utils/addons";

/**
 * The parts of a connected wallet adapter used to sign: its name, its public
 * key, and, for Wallet Standard wallets, the wallet it wraps.
 */
export type ConnectedWallet = {
  name: string;
  publicKey: { toBase58(): string } | null;
  wallet?: {
    accounts: readonly SolanaSignTransactionInput["account"][];
    features: object;
  };
};

/**
 * Asks the wallet to sign a wire-format transaction of the given version and
 * returns the signed wire-format transaction.
 *
 * Returns an error, without prompting the user, if the wallet cannot sign
 * transactions of that version or has no connected account.
 */
export async function signWireTransaction(
  wallet: ConnectedWallet,
  wireBytes: Uint8Array,
  version: TransactionVersion,
): Promise<Uint8Array | AddonError> {
  const features: Partial<SolanaSignTransactionFeature> | undefined =
    wallet.wallet?.features;
  const feature = features?.[SolanaSignTransaction];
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

  const address = wallet.publicKey?.toBase58();
  const account = wallet.wallet?.accounts.find(
    (account) =>
      account.address === address &&
      account.features.includes(SolanaSignTransaction),
  );
  if (!account) {
    return { error: `${wallet.name} wallet has no account that can sign` };
  }

  try {
    const [output] = await feature.signTransaction({
      account,
      transaction: wireBytes,
    });
    return output.signedTransaction;
  } catch (error) {
    return { error: "Failed to sign transaction: " + error };
  }
}

function describeVersion(version: TransactionVersion): string {
  return version === "legacy" ? "legacy" : `v${version}`;
}
