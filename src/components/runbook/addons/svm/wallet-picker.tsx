import React, { useSyncExternalStore } from "react";
import { XMarkIcon } from "@heroicons/react/20/solid";
import { ModalWrapper } from "../../modal-wrapper";
import useHandleEscapeKey from "../../../../hooks/useHandleEscapeKey";
import type { SolanaWalletStore } from "./wallet-store";

export interface SolanaWalletPicker {
  store: SolanaWalletStore;
}

/** A modal listing installed Solana wallets, shown while the store's picker is open. */
export function SolanaWalletPicker({ store }: SolanaWalletPicker) {
  const { wallets, pickerOpen, connectError } = useSyncExternalStore(
    store.subscribe,
    store.getState,
  );
  const close = () => store.closePicker();

  useHandleEscapeKey(close, [pickerOpen], pickerOpen);

  return (
    <ModalWrapper visible={pickerOpen} onClick={close}>
      <div className="relative w-[320px] border border-zinc-700 bg-zinc-200 text-gray-400 rounded-[16px] text-center p-6">
        <XMarkIcon
          className="absolute top-[12px] right-[12px] w-[20px] cursor-pointer"
          onClick={close}
        />
        <div className="text-emerald-500 text-base font-normal font-gt uppercase mb-5">
          Connect a Solana wallet
        </div>
        {wallets.length === 0 ? (
          <div className="text-sm text-gray-400 px-6 pb-2 leading-[17px]">
            No Solana wallet found. Install a wallet extension that supports
            Wallet Standard, then reload this page.
          </div>
        ) : (
          <div className="flex flex-col gap-1 text-left">
            {wallets.map((wallet) => (
              <button
                key={wallet.name}
                type="button"
                onClick={() => store.connect(wallet)}
                className="flex items-center gap-3 px-3 py-2 rounded-sm border bg-gray-950 border-neutral-800 hover:bg-emerald-950 hover:border-teal-950 hover:text-emerald-500 transition-colors"
              >
                <img src={wallet.icon} alt="" className="w-[24px] h-[24px]" />
                <span className="flex-1">{wallet.name}</span>
              </button>
            ))}
          </div>
        )}
        {connectError ? (
          <div className="text-sm text-rose-400 leading-[17px] mt-4 px-2">
            {connectError}
          </div>
        ) : null}
      </div>
    </ModalWrapper>
  );
}
