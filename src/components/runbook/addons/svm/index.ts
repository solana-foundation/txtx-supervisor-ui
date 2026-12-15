import { Addon, AddonError } from "../../../../utils/addons";

import { createElement, Fragment } from "react";
import { createSolanaRpc } from "@solana/kit";
import { Adapter } from "@solana/wallet-adapter-base";
import { SolanaConnect } from "solana-connect";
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

const SOLANA_WALLET_STORAGE_KEY = "txtx_solana_wallet";
const NAMESPACE = "svm";
const MAINNET_ENDPOINT = "https://api.mainnet-beta.solana.com";

const withoutTrailingSlash = (url: string) =>
  url.endsWith("/") ? url.slice(0, -1) : url;

const storeSelectedSolanaWallet = (wallet: Adapter | null) => {
  if (!wallet) {
    localStorage.removeItem(SOLANA_WALLET_STORAGE_KEY);
  } else {
    localStorage.setItem(SOLANA_WALLET_STORAGE_KEY, wallet.name);
  }
};

export default class SolanaAddon implements Addon {
  private solConnect: SolanaConnect;
  private rpcApiUrl: string;

  constructor(rpcApiUrl: string) {
    this.solConnect = new SolanaConnect();

    this.solConnect.onWalletChange(storeSelectedSolanaWallet);

    let wallet = localStorage.getItem(SOLANA_WALLET_STORAGE_KEY);
    if (wallet) {
      this.solConnect.activeWallet = wallet;
      this.solConnect.getWallet()?.connect();
    }
    this.rpcApiUrl = rpcApiUrl;
  }

  public injectProvider(inner: React.ReactNode): React.ReactElement {
    return createElement(Fragment, null, inner);
  }

  public connectWallet(): void {
    const wallet = this.solConnect.getWallet();

    if (wallet) {
      if (wallet.connected) {
        return;
      }
    }
    this.solConnect.openMenu();
  }

  public disconnectWallet(): void {
    this.solConnect.getWallet()?.disconnect();
  }

  public isWalletConnected(): boolean {
    const isConnected = this.solConnect.getWallet()?.connected ?? false;
    if (isConnected) {
      return isConnected;
    }
    this.solConnect.getWallet()?.connect();
    return this.solConnect.getWallet()?.connected ?? false;
  }

  public getAddress(networkId: string): string | AddonError {
    let wallet = this.solConnect.getWallet();
    if (!wallet) {
      return { error: "cannot get address; wallet not connected" };
    }
    let pubKey = wallet.publicKey?.toString();
    if (!pubKey) {
      wallet.connect();
      wallet = this.solConnect.getWallet();
      pubKey = wallet?.publicKey?.toString();
      if (!pubKey) {
        return { error: "cannot get address; wallet had not public key" };
      }
    }

    return pubKey;
  }

  public async getPublicKey(
    networkId: string,
    address: string,
    message: string,
  ): Promise<string | AddonError> {
    const wallet = this.solConnect.getWallet();

    if (!wallet) {
      return { error: "cannot get address; wallet not connected" };
    }
    const pubKey = wallet.publicKey?.toString();
    if (!pubKey) {
      return { error: "wallet had not public key" };
    }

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
    const wallet = this.solConnect.getWallet();
    if (!wallet) {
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
    const sign = getWireTransactionSigner(wallet, version);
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
