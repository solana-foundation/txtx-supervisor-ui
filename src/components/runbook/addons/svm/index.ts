import { Addon, AddonError } from "../../../../utils/addons";

import { createElement, Fragment } from "react";
import { createSolanaRpc } from "@solana/kit";
import { getWallets } from "@wallet-standard/app";
import {
  getStorageKey,
  storePublicKeyInLocalStorage,
} from "../../../../utils/helpers";
import {
  decodeTransactionPayload,
  encodeTransactionPayload,
  inspectTransaction,
  setRecentBlockhash,
  TransactionPayload,
} from "./codec";
import { getWireTransactionSigner } from "./signer";
import { SolanaWalletPicker } from "./wallet-picker";
import { SolanaWalletStore } from "./wallet-store";

const NAMESPACE = "svm";
const MAINNET_ENDPOINT = "https://api.mainnet-beta.solana.com";

const withoutTrailingSlash = (url: string) =>
  url.endsWith("/") ? url.slice(0, -1) : url;

export default class SolanaAddon implements Addon {
  private wallets: SolanaWalletStore;
  private rpcApiUrl: string;

  constructor(rpcApiUrl: string) {
    this.wallets = new SolanaWalletStore(getWallets(), localStorage);
    this.rpcApiUrl = rpcApiUrl;
  }

  public injectProvider(inner: React.ReactNode): React.ReactElement {
    return createElement(
      Fragment,
      null,
      inner,
      createElement(SolanaWalletPicker, { store: this.wallets }),
    );
  }

  public subscribe(listener: () => void): () => void {
    return this.wallets.subscribe(listener);
  }

  public connectWallet(): void {
    if (this.wallets.getState().connection) {
      return;
    }
    this.wallets.openPicker();
  }

  public disconnectWallet(): void {
    this.wallets.disconnect().catch((error) => {
      console.error("Failed to disconnect Solana wallet", error);
    });
  }

  public isWalletConnected(): boolean {
    return this.wallets.getState().connection !== null;
  }

  public getAddress(networkId: string): string | AddonError {
    const connection = this.wallets.getState().connection;
    if (!connection) {
      return { error: "cannot get address; wallet not connected" };
    }
    return connection.account.address;
  }

  public async getPublicKey(
    networkId: string,
    address: string,
    message: string,
  ): Promise<string | AddonError> {
    const connection = this.wallets.getState().connection;
    if (!connection) {
      return { error: "cannot get address; wallet not connected" };
    }
    // A Solana address is the base58-encoded public key.
    const pubKey = connection.account.address;
    storePublicKeyInLocalStorage(getStorageKey(NAMESPACE), address, pubKey);
    return pubKey;
  }

  public signMessage(
    networkId: string,
    address: string,
    message: string,
  ): Promise<string | AddonError> {
    throw new Error("Method not implemented.");
  }

  public async signTransaction(
    txHex: string,
    signerAddress: string,
    networkId: string,
  ): Promise<string | AddonError> {
    const connection = this.wallets.getState().connection;
    if (!connection) {
      return { error: "cannot get address; wallet not connected" };
    }

    let payload: TransactionPayload;
    let version, isPartiallySigned;
    try {
      payload = decodeTransactionPayload(txHex);
      ({ version, isPartiallySigned } = inspectTransaction(payload.wireBytes));
    } catch (error) {
      return { error: "Failed to decode transaction: " + error };
    }

    // Resolved before the blockhash request so that a wallet that cannot sign
    // this transaction is reported as such, whatever the state of the RPC.
    const sign = getWireTransactionSigner(connection, version);
    if ("error" in sign) {
      return sign;
    }

    let unsignedTx = payload.wireBytes;
    // If this transaction has already been partially signed, it has to keep the
    // blockhash those signatures cover. If not, use one that was just fetched
    // from the network to make sure it's as recent as possible.
    if (!isPartiallySigned) {
      try {
        const { value } = await createSolanaRpc(this.rpcApiUrl)
          .getLatestBlockhash()
          .send();
        unsignedTx = setRecentBlockhash(unsignedTx, value.blockhash);
      } catch (error) {
        if (
          withoutTrailingSlash(this.rpcApiUrl) ===
          withoutTrailingSlash(MAINNET_ENDPOINT)
        ) {
          return {
            error: `Failed to get latest blockhash. The default RPC endpoint (${MAINNET_ENDPOINT}) does not allow requests from localhost. Configure your runbook manifest (txtx.yml) with an alternate RPC endpoint for mainnet deployments.`,
          };
        }
        return {
          error: "Failed to get latest blockhash; RPC error: " + error,
        };
      }
    }

    const signed = await sign(unsignedTx);
    if ("error" in signed) {
      return signed;
    }
    try {
      return encodeTransactionPayload(signed, payload.encoding);
    } catch (error) {
      return { error: "Failed to encode signed transaction: " + error };
    }
  }

  public sendTransaction(
    txHex: string,
    signerAddress: string,
    _networkId: string,
  ): Promise<string | AddonError> {
    throw new Error("Method not implemented.");
  }
}
