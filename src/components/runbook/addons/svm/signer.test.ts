import { describe, expect, it, vi } from "vitest";
import { ConnectedWallet, signWireTransaction } from "./signer";

const ADDRESS = "GmaDrppBC7P5ARKV8g3djiwP89vz1jLK23V2GBjuAEGB";

function connectedWallet(
  supportedTransactionVersions: ("legacy" | 0 | 1)[],
  signTransaction = vi.fn(),
): ConnectedWallet {
  return {
    name: "Test",
    publicKey: { toBase58: () => ADDRESS },
    wallet: {
      accounts: [
        {
          address: ADDRESS,
          publicKey: new Uint8Array(32),
          chains: ["solana:mainnet"],
          features: ["solana:signTransaction"],
        },
      ],
      features: {
        "solana:signTransaction": {
          version: "1.0.0",
          supportedTransactionVersions,
          signTransaction,
        },
      },
    },
  };
}

describe("signWireTransaction", () => {
  it("rejects a v1 transaction without prompting when the wallet lacks v1 support", async () => {
    const signTransaction = vi.fn();
    const wallet = connectedWallet(["legacy", 0], signTransaction);

    const result = await signWireTransaction(wallet, new Uint8Array([1]), 1);

    expect(result).toEqual({
      error:
        "Test wallet does not support v1 transactions. Update Test to its latest version, or connect a wallet that supports them.",
    });
    expect(signTransaction).not.toHaveBeenCalled();
  });

  it("signs with the connected account when the wallet supports the version", async () => {
    const signedTransaction = new Uint8Array([2]);
    const signTransaction = vi.fn().mockResolvedValue([{ signedTransaction }]);
    const wallet = connectedWallet(["legacy", 0, 1], signTransaction);
    const transaction = new Uint8Array([1]);

    const result = await signWireTransaction(wallet, transaction, 1);

    expect(result).toBe(signedTransaction);
    expect(signTransaction).toHaveBeenCalledWith({
      account: wallet.wallet?.accounts[0],
      transaction,
    });
  });

  it("reports a wallet rejection as an error", async () => {
    const signTransaction = vi
      .fn()
      .mockRejectedValue(new Error("User rejected"));
    const wallet = connectedWallet(["legacy", 0, 1], signTransaction);

    const result = await signWireTransaction(wallet, new Uint8Array([1]), 1);

    expect(result).toEqual({
      error: "Failed to sign transaction: Error: User rejected",
    });
  });
});
