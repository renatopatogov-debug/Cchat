import {
  ORDER_STATUS_LABELS,
  SUPPORTED_CHAINS,
  canonicalOrderSeed,
  computeCommitment,
  deriveOrderSecret,
  encodeConfirmDeliveryCall,
  encodeOpenDisputeCall,
  encodeRefundArbiterTimeoutCall,
  encodeRefundBySellerCall,
  encodeRefundTimeoutCall,
  fetchOnchainOrder,
  formatTokenAmount,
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
  type Hex,
  type OfferValidationOptions,
  type OnchainOrder,
  type TestnetEscrowOverride,
  type TokenConfig,
} from "@/lib/escrowClient";

export { ORDER_STATUS_LABELS, SUPPORTED_CHAINS };
export type {
  ChainConfig,
  DeliveryConfirmQr,
  EscrowOfferQr,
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
  encodeConfirmDeliveryCall,
  encodeRefundBySellerCall,
  encodeOpenDisputeCall,
  encodeRefundTimeoutCall,
  encodeRefundArbiterTimeoutCall,
};
