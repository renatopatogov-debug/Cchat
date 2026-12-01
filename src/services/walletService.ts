import {
  canonicalOrderSeed,
  deriveOrderSecret,
  encodeApproveCall,
  encodeCreateOrderCall,
  fetchTokenBalance as fetchErc20Balance,
  isValidAddress,
  normalizeAddress,
  signEscrowOffer,
  type EscrowOfferQr,
  type Hex,
} from "@/lib/escrowClient";
import {
  encodeErc20TransferCall,
  estimateTxGas,
  extractCreatedOrderId,
  fetchEip1559Fees,
  fetchErc20Allowance,
  fetchNativeBalance,
  fetchTransactionCount,
  fetchTransactionReceipt,
  sendRawTransaction,
  signEip1559Transaction,
  waitForTransactionReceipt,
  type TxReceiptSummary,
} from "@/lib/evmTx";
import {
  changeWalletPin,
  clearEvmSessionKey,
  createDerivedEvmWalletFromNsec,
  createEncryptedEvmWallet,
  evaluateBackupPasswordStrength,
  evaluatePinStrength,
  exportEncryptedWalletBackup,
  getEvmSessionKeyCopy,
  getStoredWalletSummary,
  hasEvmSessionKey,
  restoreFromEncryptedBackup,
  unlockEvmPrivateKey,
  type EvmWalletSummary,
  type SecretStrength,
} from "@/lib/evmWallet";
import { t } from "@/i18n";

export type { EvmWalletSummary, Hex, SecretStrength, TxReceiptSummary };

export type TransferAsset =
  | { kind: "native"; symbol: "ETH"; decimals: 18 }
  | { kind: "erc20"; address: Hex; symbol: string; decimals: number };

export interface TransferFeeEstimate {
  gasLimit: bigint;
  maxFeePerGas: bigint;
  maxPriorityFeePerGas: bigint;
  estimatedFeeWei: bigint;
  nativeBalanceWei: bigint;
  txTo: Hex;
  txValue: bigint;
  txData?: Hex;
}

export interface SentTransferResult {
  txHash: Hex;
  nonce: bigint;
  gasLimit: bigint;
  maxFeePerGas: bigint;
  estimatedFeeWei: bigint;
}

export interface SentContractCallResult extends SentTransferResult {
  receipt: TxReceiptSummary | null;
}

export interface PayAndLockResult {
  orderId: bigint | null;
  txHash: Hex;
  approveTxHash?: Hex;
  receipt: TxReceiptSummary | null;
  buyerSecret: { code: string; salt: Hex; commitment: Hex };
}

/**
 * Contrato de alto nível para ciclo de vida da carteira EVM não-custodial,
 * consultas de saldo (ETH + ERC-20) e envio auditável on-chain sem acoplar a UI às primitivas de cripto.
 */
export interface WalletService {
  getStoredSummary(nostrPubkey: string): Promise<EvmWalletSummary | null>;
  evaluatePinStrength(pin: string): SecretStrength;
  evaluateBackupPasswordStrength(password: string): SecretStrength;
  hasSessionKey(nostrPubkey: string): boolean;
  unlockSession(nostrPubkey: string, pin: string): Promise<EvmWalletSummary>;
  clearSessionKey(nostrPubkey?: string): void;
  createEncrypted(
    nostrPubkey: string,
    pin: string,
    opts?: { strictPin?: boolean },
  ): Promise<EvmWalletSummary>;
  createDerivedFromNsec(
    nostrPubkey: string,
    nsecOrSecret: string | Uint8Array,
    pin: string,
    opts?: { strictPin?: boolean },
  ): Promise<EvmWalletSummary>;
  unlockPrivateKey(
    nostrPubkey: string,
    pin: string,
    opts?: { cacheSession?: boolean },
  ): Promise<Uint8Array>;
  changePin(nostrPubkey: string, currentPin: string, newPin: string): Promise<EvmWalletSummary>;
  exportEncryptedBackup(
    nostrPubkey: string,
    unlockPin: string,
    backupPassword: string,
    opts?: { requireDistinctPassword?: boolean },
  ): Promise<string>;
  restoreFromBackup(
    nostrPubkey: string,
    backupJson: string,
    backupPassword: string,
    newPin: string,
    opts?: { strictPin?: boolean },
  ): Promise<EvmWalletSummary>;
  fetchNativeBalance(rpcUrl: string, owner: Hex): Promise<bigint>;
  fetchTokenBalance(rpcUrl: string, tokenAddress: Hex, owner: Hex): Promise<bigint>;
  estimateTransfer(params: {
    rpcUrl: string;
    from: Hex;
    to: string;
    asset: TransferAsset;
    amount: bigint;
  }): Promise<TransferFeeEstimate>;
  sendTransfer(params: {
    rpcUrl: string;
    chainId: number;
    nostrPubkey: string;
    pin: string;
    to: string;
    asset: TransferAsset;
    amount: bigint;
    requireStrongPin?: boolean;
  }): Promise<SentTransferResult>;
  signEscrowOfferWithPin(params: {
    nostrPubkey: string;
    pin: string;
    buildOffer: (sellerAddress: Hex) => Omit<EscrowOfferQr, "sig">;
  }): Promise<EscrowOfferQr>;
  executeContractCall(params: {
    rpcUrl: string;
    chainId: number;
    nostrPubkey: string;
    pin?: string;
    to: Hex;
    data: Hex;
    value?: bigint;
    waitForReceipt?: boolean;
    requireStrongPin?: boolean;
  }): Promise<SentContractCallResult>;
  payAndLockEscrowOffer(params: {
    rpcUrl: string;
    nostrPubkey: string;
    pin?: string;
    offer: EscrowOfferQr;
    tokenSymbol?: string;
    requireStrongPin?: boolean;
  }): Promise<PayAndLockResult>;
  fetchTransactionReceipt(rpcUrl: string, txHash: Hex): Promise<TxReceiptSummary | null>;
}

async function prepareTransferPayload(params: {
  rpcUrl: string;
  from: Hex;
  to: string;
  asset: TransferAsset;
  amount: bigint;
}): Promise<TransferFeeEstimate> {
  if (!isValidAddress(params.to)) {
    throw new Error(
      t({ id: "cchat.wallet.err.invalidDestAddress", defaultMessage: "Invalid destination EVM address." }),
    );
  }
  if (params.amount <= 0n) {
    throw new Error(
      t({
        id: "cchat.wallet.err.amountZero",
        defaultMessage: "Transfer amount must be greater than zero.",
      }),
    );
  }
  const dest = normalizeAddress(params.to);
  const txTo = params.asset.kind === "native" ? dest : normalizeAddress(params.asset.address);
  const txValue = params.asset.kind === "native" ? params.amount : 0n;
  const txData =
    params.asset.kind === "erc20" ? encodeErc20TransferCall(dest, params.amount) : undefined;

  const [nativeBalanceWei, tokenBalance] = await Promise.all([
    fetchNativeBalance(params.rpcUrl, params.from),
    params.asset.kind === "erc20"
      ? fetchErc20Balance(params.rpcUrl, txTo, params.from)
      : Promise.resolve(0n),
  ]);

  if (params.asset.kind === "native" && nativeBalanceWei < params.amount) {
    throw new Error(
      t({
        id: "cchat.wallet.err.insufficientEthAmount",
        defaultMessage: "Insufficient ETH balance for this transfer amount.",
      }),
    );
  }
  if (params.asset.kind === "erc20" && tokenBalance < params.amount) {
    throw new Error(
      t(
        {
          id: "cchat.wallet.err.insufficientToken",
          defaultMessage: "Insufficient {symbol} balance for this transfer.",
        },
        { symbol: params.asset.symbol },
      ),
    );
  }

  const [{ maxFeePerGas, maxPriorityFeePerGas }, gasLimit] = await Promise.all([
    fetchEip1559Fees(params.rpcUrl),
    estimateTxGas(params.rpcUrl, {
      from: params.from,
      to: txTo,
      value: txValue,
      data: txData,
    }),
  ]);

  const estimatedFeeWei = gasLimit * maxFeePerGas;
  if (nativeBalanceWei < txValue + estimatedFeeWei) {
    throw new Error(
      t({
        id: "cchat.wallet.err.insufficientEthGas",
        defaultMessage: "Insufficient ETH balance to cover the amount and network gas fee.",
      }),
    );
  }

  return {
    gasLimit,
    maxFeePerGas,
    maxPriorityFeePerGas,
    estimatedFeeWei,
    nativeBalanceWei,
    txTo,
    txValue,
    txData,
  };
}

function assertStrongPinIfRequired(pin: string | undefined, requireStrongPin: boolean): void {
  if (!requireStrongPin || pin === undefined) return;
  const strength = evaluatePinStrength(pin);
  if (!strength.meetsPolicy) {
    throw new Error(
      t({
        id: "cchat.wallet.err.weakPinBlocked",
        defaultMessage:
          "For security, update your PIN to at least 6 strong characters in the Backup tab before sending funds.",
      }),
    );
  }
}

async function resolveSigningKey(
  nostrPubkey: string,
  pin?: string,
): Promise<Uint8Array> {
  if (pin !== undefined && pin.length > 0) {
    return unlockEvmPrivateKey(nostrPubkey, pin, { cacheSession: true });
  }
  const sessionKey = getEvmSessionKeyCopy(nostrPubkey);
  if (!sessionKey) {
    throw new Error(
      t({
        id: "cchat.wallet.err.walletLocked",
        defaultMessage: "Wallet is locked. Enter your PIN to sign and broadcast this transaction.",
      }),
    );
  }
  return sessionKey;
}

async function signAndBroadcastRaw(params: {
  rpcUrl: string;
  chainId: number;
  priv: Uint8Array;
  nonce: bigint;
  gasLimit: bigint;
  maxFeePerGas: bigint;
  maxPriorityFeePerGas: bigint;
  to: Hex;
  value: bigint;
  data?: Hex;
}): Promise<SentTransferResult> {
  const signed = signEip1559Transaction(
    {
      chainId: params.chainId,
      nonce: params.nonce,
      maxPriorityFeePerGas: params.maxPriorityFeePerGas,
      maxFeePerGas: params.maxFeePerGas,
      gasLimit: params.gasLimit,
      to: params.to,
      value: params.value,
      data: params.data,
    },
    params.priv,
  );
  const txHash = await sendRawTransaction(params.rpcUrl, signed.rawTransaction);
  return {
    txHash,
    nonce: params.nonce,
    gasLimit: params.gasLimit,
    maxFeePerGas: params.maxFeePerGas,
    estimatedFeeWei: params.gasLimit * params.maxFeePerGas,
  };
}

async function executePreparedCallWithKey(params: {
  rpcUrl: string;
  chainId: number;
  from: Hex;
  priv: Uint8Array;
  to: Hex;
  data: Hex;
  value?: bigint;
  waitForReceipt?: boolean;
}): Promise<SentContractCallResult> {
  const txValue = params.value ?? 0n;
  const target = normalizeAddress(params.to);
  const [nativeBalanceWei, { maxFeePerGas, maxPriorityFeePerGas }, gasLimit, nonce] =
    await Promise.all([
      fetchNativeBalance(params.rpcUrl, params.from),
      fetchEip1559Fees(params.rpcUrl),
      estimateTxGas(params.rpcUrl, {
        from: params.from,
        to: target,
        value: txValue,
        data: params.data,
      }),
      fetchTransactionCount(params.rpcUrl, params.from),
    ]);

  const estimatedFeeWei = gasLimit * maxFeePerGas;
  if (nativeBalanceWei < txValue + estimatedFeeWei) {
    throw new Error(
      t({
        id: "cchat.wallet.err.insufficientGasOnly",
        defaultMessage: "Insufficient ETH balance to cover the network gas fee.",
      }),
    );
  }

  const sent = await signAndBroadcastRaw({
    rpcUrl: params.rpcUrl,
    chainId: params.chainId,
    priv: params.priv,
    nonce,
    gasLimit,
    maxFeePerGas,
    maxPriorityFeePerGas,
    to: target,
    value: txValue,
    data: params.data,
  });

  const receipt = params.waitForReceipt
    ? await waitForTransactionReceipt(params.rpcUrl, sent.txHash)
    : null;
  if (receipt?.status === "reverted") {
    throw new Error(
      t(
        {
          id: "cchat.wallet.err.txReverted",
          defaultMessage: "On-chain transaction reverted (tx: {txHash}).",
        },
        { txHash: sent.txHash },
      ),
    );
  }

  return { ...sent, receipt };
}

/** Implementação padrão baseada em AES-GCM + Keystore local, EIP-1559 e JSON-RPC direto. */
export const walletService: WalletService = {
  getStoredSummary: getStoredWalletSummary,
  evaluatePinStrength,
  evaluateBackupPasswordStrength,
  hasSessionKey: hasEvmSessionKey,
  async unlockSession(nostrPubkey, pin) {
    const summary = await getStoredWalletSummary(nostrPubkey);
    if (!summary) {
      throw new Error(
        t({ id: "cchat.wallet.err.noLocalWallet", defaultMessage: "No local wallet configured." }),
      );
    }
    const priv = await unlockEvmPrivateKey(nostrPubkey, pin, { cacheSession: true });
    priv.fill(0);
    return summary;
  },
  clearSessionKey: clearEvmSessionKey,
  createEncrypted: createEncryptedEvmWallet,
  createDerivedFromNsec: createDerivedEvmWalletFromNsec,
  unlockPrivateKey: unlockEvmPrivateKey,
  changePin: (nostrPubkey, currentPin, newPin) =>
    changeWalletPin(nostrPubkey, currentPin, newPin, { strictPin: true }),
  exportEncryptedBackup: exportEncryptedWalletBackup,
  restoreFromBackup: restoreFromEncryptedBackup,
  fetchNativeBalance,
  fetchTokenBalance: fetchErc20Balance,
  estimateTransfer: prepareTransferPayload,
  async sendTransfer(params) {
    assertStrongPinIfRequired(params.pin, params.requireStrongPin !== false);
    const summary = await getStoredWalletSummary(params.nostrPubkey);
    if (!summary) {
      throw new Error(
        t({ id: "cchat.wallet.err.noLocalWallet", defaultMessage: "No local wallet configured." }),
      );
    }

    const prepared = await prepareTransferPayload({
      rpcUrl: params.rpcUrl,
      from: summary.address,
      to: params.to,
      asset: params.asset,
      amount: params.amount,
    });
    const nonce = await fetchTransactionCount(params.rpcUrl, summary.address);

    const priv = await unlockEvmPrivateKey(params.nostrPubkey, params.pin, { cacheSession: true });
    try {
      return await signAndBroadcastRaw({
        rpcUrl: params.rpcUrl,
        chainId: params.chainId,
        priv,
        nonce,
        gasLimit: prepared.gasLimit,
        maxFeePerGas: prepared.maxFeePerGas,
        maxPriorityFeePerGas: prepared.maxPriorityFeePerGas,
        to: prepared.txTo,
        value: prepared.txValue,
        data: prepared.txData,
      });
    } finally {
      priv.fill(0);
    }
  },
  async signEscrowOfferWithPin(params) {
    const summary = await getStoredWalletSummary(params.nostrPubkey);
    if (!summary) {
      throw new Error(
        t({ id: "cchat.wallet.err.noLocalWallet", defaultMessage: "No local wallet configured." }),
      );
    }
    const priv = await unlockEvmPrivateKey(params.nostrPubkey, params.pin, { cacheSession: true });
    try {
      const unsigned = params.buildOffer(summary.address);
      return signEscrowOffer(unsigned, priv);
    } finally {
      priv.fill(0);
    }
  },
  async executeContractCall(params) {
    assertStrongPinIfRequired(params.pin, params.requireStrongPin === true);
    const summary = await getStoredWalletSummary(params.nostrPubkey);
    if (!summary) {
      throw new Error(
        t({ id: "cchat.wallet.err.noLocalWallet", defaultMessage: "No local wallet configured." }),
      );
    }
    const priv = await resolveSigningKey(params.nostrPubkey, params.pin);
    try {
      return await executePreparedCallWithKey({
        rpcUrl: params.rpcUrl,
        chainId: params.chainId,
        from: summary.address,
        priv,
        to: params.to,
        data: params.data,
        value: params.value,
        waitForReceipt: params.waitForReceipt,
      });
    } finally {
      priv.fill(0);
    }
  },
  async payAndLockEscrowOffer(params) {
    assertStrongPinIfRequired(params.pin, params.requireStrongPin !== false);
    const summary = await getStoredWalletSummary(params.nostrPubkey);
    if (!summary) {
      throw new Error(
        t({ id: "cchat.wallet.err.noLocalWallet", defaultMessage: "No local wallet configured." }),
      );
    }
    const nowSec = Math.floor(Date.now() / 1000);
    if (params.offer.exp <= nowSec || params.offer.deadline <= nowSec) {
      throw new Error(
        t({
          id: "cchat.wallet.err.invalidOffer",
          defaultMessage: "Escrow offer has expired or has a past deadline.",
        }),
      );
    }

    const priv = await resolveSigningKey(params.nostrPubkey, params.pin);
    try {
      const tokenAddr = normalizeAddress(params.offer.token);
      const escrowAddr = normalizeAddress(params.offer.escrow);
      const sellerAddr = normalizeAddress(params.offer.seller);
      const arbiterAddr = normalizeAddress(params.offer.arbiter);
      const amount = BigInt(params.offer.amount);

      const seed = canonicalOrderSeed({
        chainId: params.offer.chainId,
        escrow: escrowAddr,
        seller: sellerAddr,
        token: tokenAddr,
        amount,
        deliveryDeadline: params.offer.deadline,
      });
      const buyerSecret = deriveOrderSecret(priv, seed);

      const [tokenBalance, allowance] = await Promise.all([
        fetchErc20Balance(params.rpcUrl, tokenAddr, summary.address),
        fetchErc20Allowance(params.rpcUrl, tokenAddr, summary.address, escrowAddr),
      ]);

      if (tokenBalance < amount) {
        throw new Error(
          t(
            {
              id: "cchat.wallet.err.insufficientToken",
              defaultMessage: "Insufficient {symbol} balance for this transfer.",
            },
            { symbol: params.tokenSymbol ?? params.offer.tokenSymbol },
          ),
        );
      }

      let approveTxHash: Hex | undefined;
      if (allowance < amount) {
        const approveData = encodeApproveCall(escrowAddr, amount);
        const approveRes = await executePreparedCallWithKey({
          rpcUrl: params.rpcUrl,
          chainId: params.offer.chainId,
          from: summary.address,
          priv,
          to: tokenAddr,
          data: approveData,
          waitForReceipt: true,
        });
        approveTxHash = approveRes.txHash;
        if (!approveRes.receipt || approveRes.receipt.status !== "success") {
          throw new Error(
            t({
              id: "cchat.wallet.err.approvePending",
              defaultMessage: "Token approval did not confirm in time. Try paying again.",
            }),
          );
        }
      }

      const createData = encodeCreateOrderCall({
        seller: sellerAddr,
        arbiter: arbiterAddr,
        token: tokenAddr,
        amount,
        deliveryDeadline: params.offer.deadline,
        codeCommitment: buyerSecret.commitment,
      });
      const createRes = await executePreparedCallWithKey({
        rpcUrl: params.rpcUrl,
        chainId: params.offer.chainId,
        from: summary.address,
        priv,
        to: escrowAddr,
        data: createData,
        waitForReceipt: true,
      });

      const orderId = extractCreatedOrderId(createRes.receipt, escrowAddr);
      return {
        orderId,
        txHash: createRes.txHash,
        approveTxHash,
        receipt: createRes.receipt,
        buyerSecret,
      };
    } finally {
      priv.fill(0);
    }
  },
  fetchTransactionReceipt,
};
