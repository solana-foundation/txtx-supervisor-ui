import type { Wallets } from "@wallet-standard/app";
import type { Wallet, WalletAccount } from "@wallet-standard/base";
import {
  StandardConnect,
  type StandardConnectFeature,
  StandardDisconnect,
  type StandardDisconnectFeature,
  StandardEvents,
  type StandardEventsFeature,
} from "@wallet-standard/features";

const SELECTED_WALLET_STORAGE_KEY = "txtx_solana_wallet";

/** The state of a {@link SolanaWalletStore}. A new object on every change. */
export type SolanaWalletState = {
  /** Registered wallets that can connect to a Solana chain. */
  wallets: readonly Wallet[];
  /** The connected wallet and account, or `null` when none is connected. */
  connection: { wallet: Wallet; account: WalletAccount } | null;
  /** Whether the wallet picker should be shown. */
  pickerOpen: boolean;
  /** The reason the last connection attempt from the picker failed. */
  connectError: string | null;
};

type WalletFeatures = Partial<
  StandardConnectFeature & StandardDisconnectFeature & StandardEventsFeature
>;

const isSolanaAccount = (account: WalletAccount) =>
  account.chains.some((chain) => chain.startsWith("solana:"));

const isSolanaWallet = (wallet: Wallet) =>
  StandardConnect in wallet.features &&
  wallet.chains.some((chain) => chain.startsWith("solana:"));

/**
 * Tracks Wallet Standard wallets that support Solana, and the one the user
 * connected.
 *
 * The name of the connected wallet is kept in `storage`. When that wallet
 * registers again, for example after a page reload, it is reconnected without
 * prompting the user if the wallet allows it.
 */
export class SolanaWalletStore {
  private state: SolanaWalletState;
  private listeners = new Set<() => void>();
  private stopWatchingConnectedWallet: (() => void) | null = null;
  // Bumped by every connect and disconnect so a wallet that answers late
  // cannot override the user's latest choice.
  private attempt = 0;

  constructor(
    private registry: Wallets,
    private storage: Pick<Storage, "getItem" | "setItem" | "removeItem">,
  ) {
    this.state = {
      wallets: registry.get().filter(isSolanaWallet),
      connection: null,
      pickerOpen: false,
      connectError: null,
    };

    registry.on("register", (...wallets) => {
      this.setState({ wallets: registry.get().filter(isSolanaWallet) });
      wallets.forEach((wallet) => this.restore(wallet));
    });
    registry.on("unregister", (...wallets) => {
      const connected = this.state.connection?.wallet;
      if (connected && wallets.includes(connected)) {
        this.clearConnection();
      }
      this.setState({ wallets: registry.get().filter(isSolanaWallet) });
    });

    this.state.wallets.forEach((wallet) => this.restore(wallet));
  }

  /** Returns the current state. */
  getState = (): SolanaWalletState => this.state;

  /**
   * Calls `listener` after every state change. Returns a function that stops
   * the calls.
   */
  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  openPicker(): void {
    this.setState({ pickerOpen: true, connectError: null });
  }

  closePicker(): void {
    this.setState({ pickerOpen: false });
  }

  /**
   * Asks `wallet` to connect and selects its first Solana account. Closes the
   * picker on success; on failure, keeps it open and sets `connectError`.
   * Does nothing once the wallet answers if `connect` or `disconnect` was
   * called again in the meantime.
   */
  async connect(wallet: Wallet): Promise<void> {
    const attempt = ++this.attempt;
    try {
      const accounts = await this.requestAccounts(wallet, false);
      if (attempt !== this.attempt) return;
      const account = accounts.find(isSolanaAccount);
      if (!account) {
        this.setState({
          connectError: `${wallet.name} did not share a Solana account`,
        });
        return;
      }
      this.setConnection(wallet, account);
      this.storage.setItem(SELECTED_WALLET_STORAGE_KEY, wallet.name);
      this.setState({ pickerOpen: false, connectError: null });
    } catch (error) {
      if (attempt !== this.attempt) return;
      this.setState({
        connectError: `Failed to connect ${wallet.name}: ${error}`,
      });
    }
  }

  /** Disconnects the connected wallet and forgets it. */
  async disconnect(): Promise<void> {
    this.attempt++;
    const wallet = this.state.connection?.wallet;
    this.storage.removeItem(SELECTED_WALLET_STORAGE_KEY);
    this.clearConnection();
    const features = wallet?.features as WalletFeatures | undefined;
    await features?.[StandardDisconnect]?.disconnect();
  }

  private async restore(wallet: Wallet): Promise<void> {
    if (
      this.state.connection ||
      this.storage.getItem(SELECTED_WALLET_STORAGE_KEY) !== wallet.name
    ) {
      return;
    }
    const attempt = this.attempt;
    try {
      const account = (await this.requestAccounts(wallet, true)).find(
        isSolanaAccount,
      );
      if (account && attempt === this.attempt && !this.state.connection) {
        this.setConnection(wallet, account);
      }
    } catch {
      // The user can still connect from the picker.
    }
  }

  private async requestAccounts(
    wallet: Wallet,
    silent: boolean,
  ): Promise<readonly WalletAccount[]> {
    const features = wallet.features as WalletFeatures;
    const { accounts } = await features[StandardConnect]!.connect({ silent });
    // Some wallets only report accounts through `wallet.accounts`.
    return accounts.length > 0 ? accounts : wallet.accounts;
  }

  private setConnection(wallet: Wallet, account: WalletAccount): void {
    this.stopWatchingConnectedWallet?.();
    const features = wallet.features as WalletFeatures;
    this.stopWatchingConnectedWallet =
      features[StandardEvents]?.on("change", ({ accounts }) => {
        if (!accounts) return;
        const current = this.state.connection?.account.address;
        const next =
          accounts.find((account) => account.address === current) ??
          accounts.find(isSolanaAccount);
        if (next) {
          this.setState({ connection: { wallet, account: next } });
        } else {
          this.clearConnection();
        }
      }) ?? null;
    this.setState({ connection: { wallet, account } });
  }

  private clearConnection(): void {
    this.stopWatchingConnectedWallet?.();
    this.stopWatchingConnectedWallet = null;
    this.setState({ connection: null });
  }

  private setState(update: Partial<SolanaWalletState>): void {
    this.state = { ...this.state, ...update };
    this.listeners.forEach((listener) => listener());
  }
}
