import { keccak_256 } from "@noble/hashes/sha3.js";
import { bytesToHex, concatBytes, hexToBytes } from "@noble/hashes/utils.js";

import { t } from "@/i18n";
import {
  encodeAddress,
  encodeUint256,
  ensureHex,
  functionSelector,
  isValidAddress,
  normalizeAddress,
  recoverAddressFromEthSig,
  rpcCall,
  signDigestEth,
  strip0x,
  type Hex,
} from "@/lib/escrowClient";

const ORDER_CREATED_TOPIC0 = ensureHex(
  keccak_256(
    new TextEncoder().encode(
      "OrderCreated(uint256,address,address,address,address,uint256,uint64,bytes32)",
    ),
  ),
).toLowerCase();

export type RlpInput = Uint8Array | RlpInput[];

/** Codifica um inteiro não-negativo no formato mínimo big-endian exigido pelo RLP (0n -> bytes vazios). */
export function bigintToRlpBytes(value: bigint): Uint8Array {
  if (value < 0n) {
    throw new Error(
      t({ id: "cchat.evmTx.err.negativeRlp", defaultMessage: "Negative RLP integer is not supported" }),
    );
  }
  if (value === 0n) {
    return new Uint8Array(0);
  }
  const hex = value.toString(16);
  return hexToBytes(hex.length % 2 === 1 ? `0${hex}` : hex);
}

/** Remove bytes 0x00 à esquerda (para normalizar escalares r/s no RLP EIP-2718). */
export function trimLeadingZeros(bytes: Uint8Array): Uint8Array {
  let i = 0;
  while (i < bytes.length && bytes[i] === 0) i++;
  return bytes.slice(i);
}

/** Codificador RLP canônico (Yellow Paper Appendix B) sem dependências externas. */
export function rlpEncode(input: RlpInput): Uint8Array {
  if (input instanceof Uint8Array) {
    const len = input.length;
    if (len === 1 && input[0] < 0x80) {
      return input;
    }
    if (len <= 55) {
      return concatBytes(new Uint8Array([0x80 + len]), input);
    }
    const lenBytes = bigintToRlpBytes(BigInt(len));
    return concatBytes(new Uint8Array([0xb7 + lenBytes.length]), lenBytes, input);
  }

  const payload = concatBytes(...input.map((item) => rlpEncode(item)));
  const len = payload.length;
  if (len <= 55) {
    return concatBytes(new Uint8Array([0xc0 + len]), payload);
  }
  const lenBytes = bigintToRlpBytes(BigInt(len));
  return concatBytes(new Uint8Array([0xf7 + lenBytes.length]), lenBytes, payload);
}

export interface RlpDecodedNode {
  value: Uint8Array | RlpDecodedNode[];
  nextOffset: number;
}

/** Decodificador RLP estrito (usado para auto-auditoria e testes de assinatura EIP-1559). */
export function rlpDecodeAt(data: Uint8Array, offset = 0): RlpDecodedNode {
  if (offset >= data.length) throw new Error("RLP truncado");
  const prefix = data[offset];

  if (prefix <= 0x7f) {
    return { value: data.slice(offset, offset + 1), nextOffset: offset + 1 };
  }
  if (prefix <= 0xb7) {
    const len = prefix - 0x80;
    const start = offset + 1;
    const end = start + len;
    if (end > data.length) throw new Error("RLP string truncada");
    return { value: data.slice(start, end), nextOffset: end };
  }
  if (prefix <= 0xbf) {
    const lenOfLen = prefix - 0xb7;
    const lenStart = offset + 1;
    const lenEnd = lenStart + lenOfLen;
    if (lenEnd > data.length) throw new Error("RLP tamanho longo truncado");
    const len = Number(BigInt(`0x${bytesToHex(data.slice(lenStart, lenEnd))}`));
    const end = lenEnd + len;
    if (end > data.length) throw new Error("RLP payload longo truncado");
    return { value: data.slice(lenEnd, end), nextOffset: end };
  }
  if (prefix <= 0xf7) {
    const len = prefix - 0xc0;
    const start = offset + 1;
    const end = start + len;
    if (end > data.length) throw new Error("RLP lista curta truncada");
    return { value: decodeListItems(data, start, end), nextOffset: end };
  }
  const lenOfLen = prefix - 0xf7;
  const lenStart = offset + 1;
  const lenEnd = lenStart + lenOfLen;
  if (lenEnd > data.length) throw new Error("RLP tamanho de lista longa truncado");
  const len = Number(BigInt(`0x${bytesToHex(data.slice(lenStart, lenEnd))}`));
  const end = lenEnd + len;
  if (end > data.length) throw new Error("RLP lista longa truncada");
  return { value: decodeListItems(data, lenEnd, end), nextOffset: end };
}

function decodeListItems(data: Uint8Array, start: number, end: number): RlpDecodedNode[] {
  const items: RlpDecodedNode[] = [];
  let cursor = start;
  while (cursor < end) {
    const node = rlpDecodeAt(data, cursor);
    items.push(node);
    cursor = node.nextOffset;
  }
  if (cursor !== end) throw new Error("Lista RLP desalinhada");
  return items;
}

export interface Eip1559TxRequest {
  chainId: number;
  nonce: bigint;
  maxPriorityFeePerGas: bigint;
  maxFeePerGas: bigint;
  gasLimit: bigint;
  to: Hex;
  value: bigint;
  data?: Hex;
}

export interface SignedEip1559Tx {
  rawTransaction: Hex;
  txHash: Hex;
  yParity: 0 | 1;
  r: Hex;
  s: Hex;
}

/** Monta e assina localmente uma transação EVM Tipo 2 (EIP-1559). */
export function signEip1559Transaction(
  tx: Eip1559TxRequest,
  privateKey: Uint8Array,
): SignedEip1559Tx {
  if (!Number.isInteger(tx.chainId) || tx.chainId <= 0) {
    throw new Error("chainId inválido");
  }
  if (!isValidAddress(tx.to)) {
    throw new Error(`Endereço de destino inválido: ${tx.to}`);
  }
  if (tx.nonce < 0n || tx.gasLimit <= 0n || tx.value < 0n) {
    throw new Error("Parâmetros de transação inválidos");
  }
  if (tx.maxFeePerGas <= 0n || tx.maxPriorityFeePerGas < 0n || tx.maxPriorityFeePerGas > tx.maxFeePerGas) {
    throw new Error("Taxas EIP-1559 inválidas");
  }

  const dataBytes = tx.data && tx.data !== "0x" ? hexToBytes(strip0x(tx.data)) : new Uint8Array(0);
  const toBytes = hexToBytes(strip0x(normalizeAddress(tx.to)));

  const unsignedFields: RlpInput[] = [
    bigintToRlpBytes(BigInt(tx.chainId)),
    bigintToRlpBytes(tx.nonce),
    bigintToRlpBytes(tx.maxPriorityFeePerGas),
    bigintToRlpBytes(tx.maxFeePerGas),
    bigintToRlpBytes(tx.gasLimit),
    toBytes,
    bigintToRlpBytes(tx.value),
    dataBytes,
    [], // accessList vazio
  ];

  const unsignedEncoded = concatBytes(new Uint8Array([0x02]), rlpEncode(unsignedFields));
  const digest = keccak_256(unsignedEncoded);
  const ethSig = signDigestEth(digest, privateKey);
  const sigBytes = hexToBytes(strip0x(ethSig));

  const rBytes = trimLeadingZeros(sigBytes.slice(0, 32));
  const sBytes = trimLeadingZeros(sigBytes.slice(32, 64));
  const yParity = (sigBytes[64] - 27) as 0 | 1;

  const signedFields: RlpInput[] = [
    ...unsignedFields,
    bigintToRlpBytes(BigInt(yParity)),
    rBytes,
    sBytes,
  ];
  const rawTxBytes = concatBytes(new Uint8Array([0x02]), rlpEncode(signedFields));

  return {
    rawTransaction: ensureHex(rawTxBytes),
    txHash: ensureHex(keccak_256(rawTxBytes)),
    yParity,
    r: ensureHex(sigBytes.slice(0, 32)),
    s: ensureHex(sigBytes.slice(32, 64)),
  };
}

/** Decodifica uma transação EIP-1559 assinada (`0x02...`) e recupera o endereço do remetente. */
export function recoverEip1559Sender(rawTransaction: Hex): {
  sender: Hex;
  chainId: bigint;
  nonce: bigint;
  to: Hex;
  value: bigint;
} {
  const raw = hexToBytes(strip0x(rawTransaction));
  if (raw.length < 2 || raw[0] !== 0x02) {
    throw new Error("Esperado envelope EIP-2718 tipo 0x02");
  }
  const decoded = rlpDecodeAt(raw.slice(1), 0);
  if (!Array.isArray(decoded.value) || decoded.value.length !== 12) {
    throw new Error("Transação EIP-1559 malformada");
  }
  const items = decoded.value;
  const bytesAt = (idx: number): Uint8Array => {
    const item = items[idx].value;
    if (!(item instanceof Uint8Array)) throw new Error("Campo RLP inválido");
    return item;
  };
  const unsignedFields: RlpInput[] = [];
  for (let i = 0; i < 8; i++) unsignedFields.push(bytesAt(i));
  unsignedFields.push([]); // accessList

  const digest = keccak_256(concatBytes(new Uint8Array([0x02]), rlpEncode(unsignedFields)));
  const yParity = bytesAt(9).length === 0 ? 0 : bytesAt(9)[0];
  const rRaw = bytesAt(10);
  const sRaw = bytesAt(11);
  if (rRaw.length > 32 || sRaw.length > 32) throw new Error("Assinatura escalar > 32 bytes");

  const sig65 = new Uint8Array(65);
  sig65.set(rRaw, 32 - rRaw.length);
  sig65.set(sRaw, 64 - sRaw.length);
  sig65[64] = yParity + 27;

  const sender = recoverAddressFromEthSig(digest, ensureHex(sig65));
  const parseUint = (b: Uint8Array) => (b.length === 0 ? 0n : BigInt(`0x${bytesToHex(b)}`));
  return {
    sender,
    chainId: parseUint(bytesAt(0)),
    nonce: parseUint(bytesAt(1)),
    to: normalizeAddress(`0x${bytesToHex(bytesAt(5))}`),
    value: parseUint(bytesAt(6)),
  };
}

/** Codifica calldata `transfer(address,uint256)` para ERC-20. */
export function encodeErc20TransferCall(to: Hex, amount: bigint): Hex {
  if (amount <= 0n) {
    throw new Error("Valor da transferência deve ser maior que zero.");
  }
  return ensureHex(
    concatBytes(
      functionSelector("transfer(address,uint256)"),
      encodeAddress(to),
      encodeUint256(amount),
    ),
  );
}

// ─── JSON-RPC helpers (saldo ETH, allowance, nonce, taxas EIP-1559, broadcast & recibo) ───

export function encodeErc20AllowanceCall(owner: Hex, spender: Hex): Hex {
  return ensureHex(
    concatBytes(
      functionSelector("allowance(address,address)"),
      encodeAddress(owner),
      encodeAddress(spender),
    ),
  );
}

export async function fetchErc20Allowance(
  rpcUrl: string,
  tokenAddress: Hex,
  owner: Hex,
  spender: Hex,
): Promise<bigint> {
  const data = encodeErc20AllowanceCall(owner, spender);
  const result = await rpcCall<Hex>(rpcUrl, "eth_call", [{ to: tokenAddress, data }, "latest"]);
  return result === "0x" ? 0n : BigInt(result);
}

export async function fetchNativeBalance(rpcUrl: string, owner: Hex): Promise<bigint> {
  const result = await rpcCall<Hex>(rpcUrl, "eth_getBalance", [owner, "latest"]);
  return result === "0x" ? 0n : BigInt(result);
}

export async function fetchTransactionCount(rpcUrl: string, owner: Hex): Promise<bigint> {
  try {
    const pending = await rpcCall<Hex>(rpcUrl, "eth_getTransactionCount", [owner, "pending"]);
    return pending === "0x" ? 0n : BigInt(pending);
  } catch {
    const latest = await rpcCall<Hex>(rpcUrl, "eth_getTransactionCount", [owner, "latest"]);
    return latest === "0x" ? 0n : BigInt(latest);
  }
}

export async function fetchEip1559Fees(
  rpcUrl: string,
): Promise<{ maxFeePerGas: bigint; maxPriorityFeePerGas: bigint }> {
  let maxPriorityFeePerGas = 1_000_000n; // 0.001 gwei fallback para L2 Base
  try {
    const tipHex = await rpcCall<Hex>(rpcUrl, "eth_maxPriorityFeePerGas", []);
    const tip = BigInt(tipHex);
    if (tip > 0n) maxPriorityFeePerGas = tip;
  } catch {
    // mantém fallback de L2
  }

  try {
    const block = await rpcCall<{ baseFeePerGas?: Hex } | null>(rpcUrl, "eth_getBlockByNumber", [
      "latest",
      false,
    ]);
    if (block?.baseFeePerGas) {
      const baseFee = BigInt(block.baseFeePerGas);
      const maxFeePerGas = baseFee * 2n + maxPriorityFeePerGas;
      return { maxFeePerGas, maxPriorityFeePerGas };
    }
  } catch {
    // tenta eth_gasPrice abaixo
  }

  const gasPriceHex = await rpcCall<Hex>(rpcUrl, "eth_gasPrice", []);
  const gasPrice = BigInt(gasPriceHex);
  const clampedTip = gasPrice < maxPriorityFeePerGas ? gasPrice : maxPriorityFeePerGas;
  return {
    maxFeePerGas: gasPrice > 0n ? gasPrice * 2n : 10_000_000n,
    maxPriorityFeePerGas: clampedTip,
  };
}

export async function estimateTxGas(
  rpcUrl: string,
  tx: { from: Hex; to: Hex; value?: bigint; data?: Hex },
): Promise<bigint> {
  const payload: Record<string, string> = {
    from: tx.from,
    to: tx.to,
  };
  if (tx.value !== undefined && tx.value > 0n) {
    payload.value = `0x${tx.value.toString(16)}`;
  }
  if (tx.data && tx.data !== "0x") {
    payload.data = tx.data;
  }
  const estHex = await rpcCall<Hex>(rpcUrl, "eth_estimateGas", [payload]);
  const estimated = BigInt(estHex);
  // Margem de 20% contra variação de custo L1/L2 durante inclusão
  return (estimated * 120n + 99n) / 100n;
}

export async function sendRawTransaction(rpcUrl: string, rawTransaction: Hex): Promise<Hex> {
  return rpcCall<Hex>(rpcUrl, "eth_sendRawTransaction", [rawTransaction]);
}

export interface TxReceiptLog {
  address: string;
  topics: string[];
  data: string;
}

export interface TxReceiptSummary {
  status: "success" | "reverted";
  blockNumber: bigint;
  gasUsed: bigint;
  logs: TxReceiptLog[];
}

export async function fetchTransactionReceipt(
  rpcUrl: string,
  txHash: Hex,
): Promise<TxReceiptSummary | null> {
  const rec = await rpcCall<{
    status?: Hex;
    blockNumber?: Hex;
    gasUsed?: Hex;
    logs?: TxReceiptLog[];
  } | null>(rpcUrl, "eth_getTransactionReceipt", [txHash]);
  if (!rec || !rec.blockNumber) return null;
  return {
    status: rec.status === "0x1" ? "success" : "reverted",
    blockNumber: BigInt(rec.blockNumber),
    gasUsed: rec.gasUsed ? BigInt(rec.gasUsed) : 0n,
    logs: Array.isArray(rec.logs) ? rec.logs : [],
  };
}

export async function waitForTransactionReceipt(
  rpcUrl: string,
  txHash: Hex,
  opts: { timeoutMs?: number; intervalMs?: number } = {},
): Promise<TxReceiptSummary | null> {
  const timeoutMs = opts.timeoutMs ?? 28_000;
  const intervalMs = opts.intervalMs ?? 1_200;
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const rec = await fetchTransactionReceipt(rpcUrl, txHash);
    if (rec) return rec;
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
  return null;
}

/** Extrai o `orderId` emitido pelo evento `OrderCreated` no recibo de `createOrder*`. */
export function extractCreatedOrderId(
  receipt: TxReceiptSummary | null | undefined,
  escrowAddress: Hex,
): bigint | null {
  if (!receipt || receipt.status !== "success") return null;
  const targetEscrow = escrowAddress.toLowerCase();
  for (const log of receipt.logs) {
    if (
      log.address?.toLowerCase() === targetEscrow &&
      log.topics?.[0]?.toLowerCase() === ORDER_CREATED_TOPIC0 &&
      log.topics[1]
    ) {
      try {
        return BigInt(log.topics[1]);
      } catch {
        return null;
      }
    }
  }
  return null;
}
