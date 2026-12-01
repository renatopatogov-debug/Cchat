import { fetchTokenBalance as fetchErc20Balance, type Hex } from "@/lib/escrowClient";
import {
  createDerivedEvmWalletFromNsec,
  createEncryptedEvmWallet,
  exportEncryptedWalletBackup,
  getStoredWalletSummary,
  restoreFromEncryptedBackup,
  unlockEvmPrivateKey,
  type EvmWalletSummary,
} from "@/lib/evmWallet";

export type { EvmWalletSummary, Hex };

/**
 * Contrato de alto nível para ciclo de vida da carteira EVM não-custodial
 * e consultas básicas de saldo sem acoplar a UI às APIs criptográficas diretas.
 */
export interface WalletService {
  getStoredSummary(nostrPubkey: string): Promise<EvmWalletSummary | null>;
  createEncrypted(nostrPubkey: string, pin: string): Promise<EvmWalletSummary>;
  createDerivedFromNsec(
    nostrPubkey: string,
    nsecOrSecret: string | Uint8Array,
    pin: string,
  ): Promise<EvmWalletSummary>;
  unlockPrivateKey(nostrPubkey: string, pin: string): Promise<Uint8Array>;
  exportEncryptedBackup(
    nostrPubkey: string,
    unlockPin: string,
    backupPassword: string,
  ): Promise<string>;
  restoreFromBackup(
    nostrPubkey: string,
    backupJson: string,
    backupPassword: string,
    newPin: string,
  ): Promise<EvmWalletSummary>;
  fetchTokenBalance(rpcUrl: string, tokenAddress: Hex, owner: Hex): Promise<bigint>;
}

/** Implementação padrão baseada em AES-GCM + Keystore local e JSON-RPC direto. */
export const walletService: WalletService = {
  getStoredSummary: getStoredWalletSummary,
  createEncrypted: createEncryptedEvmWallet,
  createDerivedFromNsec: createDerivedEvmWalletFromNsec,
  unlockPrivateKey: unlockEvmPrivateKey,
  exportEncryptedBackup: exportEncryptedWalletBackup,
  restoreFromBackup: restoreFromEncryptedBackup,
  fetchTokenBalance: fetchErc20Balance,
};
