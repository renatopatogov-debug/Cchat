import {
  ESCROW_STATUS_MESSAGES,
  ORDER_STATUS_LABELS,
  SUPPORTED_CHAINS,
  canonicalOrderSeed,
  computeCommitment,
  deriveOrderSecret,
  encodeApproveCall,
  encodeConfirmDeliveryCall,
  encodeCreateOrderCall,
  encodeCreateOrderWithPermitCall,
  encodeExtendDeadlineCall,
  encodeOpenDisputeCall,
  encodeRefundArbiterTimeoutCall,
  encodeRefundBySellerCall,
  encodeRefundTimeoutCall,
  fetchOnchainOrder,
  formatTokenAmount,
  getEscrowStatusLabel,
  getTestnetOverride,
  isValidAddress,
  parseAndValidateEscrowOffer,
  parseDeliveryConfirmQr,
  parseTokenAmount,
  resolveActiveChainAndTokens,
  saveTestnetOverride,
  signEscrowOffer,
  type ChainConfig,
  type DeliveryConfirmQr,
  type EscrowOfferQr,
  type EscrowOrderStatus,
  type Hex,
  type OfferValidationOptions,
  type OnchainOrder,
  type TestnetEscrowOverride,
  type TokenConfig,
} from "@/lib/escrowClient";

export { ESCROW_STATUS_MESSAGES, ORDER_STATUS_LABELS, SUPPORTED_CHAINS };
export type {
  ChainConfig,
  DeliveryConfirmQr,
  EscrowOfferQr,
  EscrowOrderStatus,
  Hex,
  OfferValidationOptions,
  OnchainOrder,
  TestnetEscrowOverride,
  TokenConfig,
};

/**
 * Fronteira de serviço para operações de escrow on-chain, QR v2 (EIP-712) e códigos de entrega.
 */
export interface EscrowService {
  getSupportedChains(): ChainConfig[];
  getTestnetOverride(): TestnetEscrowOverride | null;
  saveTestnetOverride(override: TestnetEscrowOverride): void;
  resolveActiveChainAndTokens(chainId: number): { chain: ChainConfig; tokens: TokenConfig[] };
  getStatusLabel(status: EscrowOrderStatus | number): string;
  isValidAddress(addr: string): addr is Hex;
  canonicalOrderSeed(params: {
    chainId: number;
    escrow: string;
    seller: string;
    token: string;
    amount: bigint | string;
    deliveryDeadline: number;
  }): string;
  deriveOrderSecret(
    walletSecretKey: Uint8Array,
    orderSeed: string,
  ): { code: string; salt: Hex; commitment: Hex };
  computeCommitment(code: string, salt: Hex): Hex;
  signOffer(
    offerWithoutSig: Omit<EscrowOfferQr, "sig">,
    sellerPrivateKey: Uint8Array,
  ): EscrowOfferQr;
  parseAndValidateOffer(
    rawJson: string,
    options?: OfferValidationOptions,
  ): { ok: true; offer: EscrowOfferQr; token: TokenConfig } | { ok: false; reason: string };
  parseDeliveryConfirmQr(
    rawJson: string,
    nowSec?: number,
  ): { ok: true; payload: DeliveryConfirmQr } | { ok: false; reason: string };
  fetchOnchainOrder(rpcUrl: string, escrowAddress: Hex, orderId: bigint): Promise<OnchainOrder>;
  parseTokenAmount(decimalText: string, decimals: number): bigint;
  formatTokenAmount(minorUnits: bigint, decimals: number, displayDecimals?: number): string;
  encodeApproveCall(spender: Hex, amount: bigint): Hex;
  encodeCreateOrderCall(params: {
    seller: Hex;
    arbiter: Hex;
    token: Hex;
    amount: bigint;
    deliveryDeadline: number;
    codeCommitment: Hex;
  }): Hex;
  encodeCreateOrderWithPermitCall(params: {
    seller: Hex;
    arbiter: Hex;
    token: Hex;
    amount: bigint;
    deliveryDeadline: number;
    codeCommitment: Hex;
    permitDeadline: number;
    v: number;
    r: Hex;
    s: Hex;
  }): Hex;
  encodeExtendDeadlineCall(params: {
    orderId: bigint;
    newDeadline: number;
    sigExpiry: number;
    buyerSignature: Hex;
  }): Hex;
  encodeConfirmDeliveryCall(orderId: bigint, code: string, salt: Hex): Hex;
  encodeRefundBySellerCall(orderId: bigint): Hex;
  encodeOpenDisputeCall(orderId: bigint): Hex;
  encodeRefundTimeoutCall(orderId: bigint): Hex;
  encodeRefundArbiterTimeoutCall(orderId: bigint): Hex;
}

/** Implementação padrão delegando ao cliente EIP-712 / ABI on-chain em `@/lib/escrowClient`. */
export const escrowService: EscrowService = {
  getSupportedChains: () => Object.values(SUPPORTED_CHAINS),
  getTestnetOverride,
  saveTestnetOverride,
  resolveActiveChainAndTokens,
  getStatusLabel: getEscrowStatusLabel,
  isValidAddress,
  canonicalOrderSeed,
  deriveOrderSecret,
  computeCommitment,
  signOffer: signEscrowOffer,
  parseAndValidateOffer: parseAndValidateEscrowOffer,
  parseDeliveryConfirmQr,
  fetchOnchainOrder,
  parseTokenAmount,
  formatTokenAmount,
  encodeApproveCall,
  encodeCreateOrderCall,
  encodeCreateOrderWithPermitCall,
  encodeExtendDeadlineCall,
  encodeConfirmDeliveryCall,
  encodeRefundBySellerCall,
  encodeOpenDisputeCall,
  encodeRefundTimeoutCall,
  encodeRefundArbiterTimeoutCall,
};
