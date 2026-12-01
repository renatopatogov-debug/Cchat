import { z } from "zod";

import {
  EscrowOfferQrSchema,
  type EscrowOfferQr,
  type Hex,
} from "@/lib/escrowClient";

export const CHAT_ESCROW_OFFER_PREFIX = "CCHAT_ESCROW_OFFER:";
export const CHAT_ESCROW_ORDER_PREFIX = "CCHAT_ESCROW_ORDER:";

/** Safe token body for inline message tokenization (matches base64url chars only). */
export const CHAT_ESCROW_PATTERN = "CCHAT_ESCROW_(?:OFFER|ORDER):[A-Za-z0-9_-]{16,}";

export const ChatEscrowOrderRefSchema = z.object({
  v: z.literal(1),
  type: z.literal("escrow-order"),
  chainId: z.number().int().positive(),
  escrow: z.string().regex(/^0x[0-9a-fA-F]{40}$/),
  orderId: z.string().regex(/^\d+$/),
});

export type ChatEscrowOrderRef = Omit<z.infer<typeof ChatEscrowOrderRefSchema>, "escrow"> & {
  escrow: Hex;
};

const ENCODER = new TextEncoder();
const DECODER = new TextDecoder();

function encodeBase64UrlJson(value: unknown): string {
  const bytes = ENCODER.encode(JSON.stringify(value));
  let bin = "";
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function decodeBase64UrlJson(encoded: string): unknown | null {
  try {
    const padded = encoded.replace(/-/g, "+").replace(/_/g, "/");
    const padLen = (4 - (padded.length % 4)) % 4;
    const bin = atob(`${padded}${"=".repeat(padLen)}`);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) {
      bytes[i] = bin.charCodeAt(i);
    }
    return JSON.parse(DECODER.decode(bytes));
  } catch {
    return null;
  }
}

export function encodeChatEscrowOffer(offer: EscrowOfferQr): string {
  return `${CHAT_ESCROW_OFFER_PREFIX}${encodeBase64UrlJson(offer)}`;
}

export function encodeChatEscrowOrder(ref: ChatEscrowOrderRef): string {
  return `${CHAT_ESCROW_ORDER_PREFIX}${encodeBase64UrlJson(ref)}`;
}

export function parseChatEscrowOffer(raw: string): EscrowOfferQr | null {
  const trimmed = raw.trim();
  let parsed: unknown = null;
  if (trimmed.startsWith(CHAT_ESCROW_OFFER_PREFIX)) {
    parsed = decodeBase64UrlJson(trimmed.slice(CHAT_ESCROW_OFFER_PREFIX.length));
  } else if (trimmed.startsWith("{")) {
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      return null;
    }
  }
  const res = EscrowOfferQrSchema.safeParse(parsed);
  return res.success ? res.data : null;
}

export function parseChatEscrowOrder(raw: string): ChatEscrowOrderRef | null {
  const trimmed = raw.trim();
  if (!trimmed.startsWith(CHAT_ESCROW_ORDER_PREFIX)) return null;
  const parsed = decodeBase64UrlJson(trimmed.slice(CHAT_ESCROW_ORDER_PREFIX.length));
  const res = ChatEscrowOrderRefSchema.safeParse(parsed);
  if (!res.success) return null;
  return {
    ...res.data,
    escrow: res.data.escrow as Hex,
  };
}

/** Converts a chat `CCHAT_ESCROW_OFFER:` token to raw JSON when pasted into WalletPage. */
export function unwrapEscrowScanInput(rawText: string): string {
  const trimmed = rawText.trim();
  if (!trimmed.startsWith(CHAT_ESCROW_OFFER_PREFIX)) return rawText;
  const offer = parseChatEscrowOffer(trimmed);
  return offer ? JSON.stringify(offer) : rawText;
}
