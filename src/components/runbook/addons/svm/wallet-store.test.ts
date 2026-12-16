import { describe, expect, it, vi } from "vitest";
import type { Wallets } from "@wallet-standard/app";
import type { Wallet, WalletAccount } from "@wallet-standard/base";
import { SolanaWalletStore } from "./wallet-store";

function account(address: string): WalletAccount {
  return {
    address,
    publicKey: new Uint8Array(32),
    chains: ["solana:mainnet"],
    features: ["solana:signTransaction"],
  };
}

function fakeWallet(name: string, accounts: WalletAccount[]) {
  let onChange: ((props: { accounts?: WalletAccount[] }) => void) | null = null;
  const connect = vi.fn().mockResolvedValue({ accounts });
  const disconnect = vi.fn().mockResolvedValue(undefined);
  const wallet: Wallet = {
    version: "1.0.0",
    name,
    icon: "data:image/svg+xml;base64,",
    chains: ["solana:mainnet"],
    accounts: [],
    features: {
      "standard:connect": { version: "1.0.0", connect },
      "standard:disconnect": { version: "1.0.0", disconnect },
      "standard:events": {
        version: "1.0.0",
        on: (_event: string, listener: typeof onChange) => {
          onChange = listener;
          return () => (onChange = null);
        },
      },
    },
  };
  return {
    wallet,
    connect,
    disconnect,
    emitChange: (accounts: WalletAccount[]) => onChange?.({ accounts }),
  };
}

function fakeRegistry(initial: Wallet[] = []) {
  const wallets = [...initial];
  const listeners: Record<string, ((...wallets: Wallet[]) => void)[]> = {
    register: [],
    unregister: [],
  };
  const registry = {
    get: () => wallets,
    on: (event: "register" | "unregister", listener: () => void) => {
      listeners[event].push(listener);
      return () => {};
    },
    register: () => () => {},
  } as unknown as Wallets;
  return {
    registry,
    register(wallet: Wallet) {
      wallets.push(wallet);
      listeners.register.forEach((listener) => listener(wallet));
    },
  };
}

function memoryStorage(initial: Record<string, string> = {}) {
  const items = new Map(Object.entries(initial));
  return {
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, value),
    removeItem: (key: string) => void items.delete(key),
  };
}

describe("SolanaWalletStore", () => {
  it("silently reconnects the previously selected wallet when it registers after a reload", async () => {
    const phantom = fakeWallet("Phantom", [account("A")]);
    const { registry, register } = fakeRegistry();
    const store = new SolanaWalletStore(
      registry,
      memoryStorage({ txtx_solana_wallet: "Phantom" }),
    );

    register(phantom.wallet);
    await vi.waitFor(() => expect(store.getState().connection).not.toBeNull());

    expect(phantom.connect).toHaveBeenCalledWith({ silent: true });
    expect(store.getState().connection?.account.address).toBe("A");
  });

  it("follows the account the user switches to in the wallet", async () => {
    const phantom = fakeWallet("Phantom", [account("A")]);
    const store = new SolanaWalletStore(
      fakeRegistry([phantom.wallet]).registry,
      memoryStorage(),
    );
    await store.connect(phantom.wallet);

    phantom.emitChange([account("B")]);

    expect(store.getState().connection?.account.address).toBe("B");
  });

  it("keeps the picker open with the reason when the user rejects the connection", async () => {
    const phantom = fakeWallet("Phantom", [account("A")]);
    phantom.connect.mockRejectedValue(new Error("User rejected"));
    const storage = memoryStorage();
    const store = new SolanaWalletStore(
      fakeRegistry([phantom.wallet]).registry,
      storage,
    );
    store.openPicker();

    await store.connect(phantom.wallet);

    expect(store.getState()).toMatchObject({
      connection: null,
      pickerOpen: true,
      connectError: "Failed to connect Phantom: Error: User rejected",
    });
    expect(storage.getItem("txtx_solana_wallet")).toBeNull();
  });

  it("keeps the latest wallet choice when an earlier choice answers later", async () => {
    const slow = fakeWallet("Slow", [account("A")]);
    let answerSlow!: (value: { accounts: WalletAccount[] }) => void;
    slow.connect.mockReturnValue(
      new Promise((resolve) => (answerSlow = resolve)),
    );
    const fast = fakeWallet("Fast", [account("B")]);
    const storage = memoryStorage();
    const store = new SolanaWalletStore(
      fakeRegistry([slow.wallet, fast.wallet]).registry,
      storage,
    );

    const slowConnect = store.connect(slow.wallet);
    await store.connect(fast.wallet);
    answerSlow({ accounts: [account("A")] });
    await slowConnect;

    expect(store.getState().connection?.wallet).toBe(fast.wallet);
    expect(storage.getItem("txtx_solana_wallet")).toBe("Fast");
  });

  it("stays disconnected when a pending connection answers after disconnect", async () => {
    const phantom = fakeWallet("Phantom", [account("A")]);
    let answer!: (value: { accounts: WalletAccount[] }) => void;
    phantom.connect.mockReturnValue(
      new Promise((resolve) => (answer = resolve)),
    );
    const storage = memoryStorage();
    const store = new SolanaWalletStore(
      fakeRegistry([phantom.wallet]).registry,
      storage,
    );

    const pending = store.connect(phantom.wallet);
    await store.disconnect();
    answer({ accounts: [account("A")] });
    await pending;

    expect(store.getState().connection).toBeNull();
    expect(storage.getItem("txtx_solana_wallet")).toBeNull();
  });

  it("forgets the wallet on disconnect so it is not reconnected on reload", async () => {
    const phantom = fakeWallet("Phantom", [account("A")]);
    const storage = memoryStorage();
    const store = new SolanaWalletStore(
      fakeRegistry([phantom.wallet]).registry,
      storage,
    );
    await store.connect(phantom.wallet);
    expect(storage.getItem("txtx_solana_wallet")).toBe("Phantom");

    await store.disconnect();

    expect(store.getState().connection).toBeNull();
    expect(storage.getItem("txtx_solana_wallet")).toBeNull();
    expect(phantom.disconnect).toHaveBeenCalled();
  });
});
