import { secp256k1 } from "@noble/curves/secp256k1.js";
import { generateSecretKey, getPublicKey, nip19 } from "nostr-tools";
import { describe, expect, it } from "vitest";

import {
  CHAT_ESCROW_PATTERN,
  encodeChatEscrowOffer,
  encodeChatEscrowOrder,
  parseChatEscrowOffer,
  parseChatEscrowOrder,
  unwrapEscrowScanInput,
} from "./chatEscrow";
import {
  addressFromPrivateKey,
  parseTokenAmount,
  signEscrowOffer,
  type Hex,
} from "./escrowClient";

describe("chatEscrow (inline chat offer & order tokens)", () => {
  it("encodes and parses valid QR v2 offers cleanly with CCHAT_ESCROW_OFFER prefix and raw JSON", () => {
    const sellerSk = secp256k1.utils.randomSecretKey();
    const nostrSk = generateSecretKey();
    const now = 1_800_000_000;

    const offer = signEscrowOffer(
      {
        v: 2,
        type: "escrow-offer",
        chainId: 8453,
        escrow: "0x1111111111111111111111111111111111111111",
        token: "0xE9185Ee218cae427aF7B9764A011bb89FeA761B4",
        tokenSymbol: "BRZ",
        decimals: 18,
        amount: parseTokenAmount("12.50", 18).toString(),
        seller: addressFromPrivateKey(sellerSk),
        sellerNpub: nip19.npubEncode(getPublicKey(nostrSk)),
        arbiter: "0x0000000000000000000000000000000000000000",
        deadline: now + 86400,
        exp: now + 900,
      },
      sellerSk,
    );

    const token = encodeChatEscrowOffer(offer);
    expect(token.startsWith("CCHAT_ESCROW_OFFER:")).toBe(true);
    expect(parseChatEscrowOffer(token)).toEqual(offer);
    expect(parseChatEscrowOffer(JSON.stringify(offer))).toEqual(offer);
    expect(JSON.parse(unwrapEscrowScanInput(token))).toEqual(offer);

    const msgText = `Follow payment link:\n${token}\nThanks!`;
    const regex = new RegExp(CHAT_ESCROW_PATTERN, "giu");
    const matches = [...msgText.matchAll(regex)];
    expect(matches).toHaveLength(1);
    expect(matches[0]?.[0]).toBe(token);
  });

  it("encodes and parses order references and rejects malformed tokens", () => {
    const ref = {
      v: 1 as const,
      type: "escrow-order" as const,
      chainId: 84532,
      escrow: "0x2222222222222222222222222222222222222222" as Hex,
      orderId: "42",
    };

    const encoded = encodeChatEscrowOrder(ref);
    expect(encoded.startsWith("CCHAT_ESCROW_ORDER:")).toBe(true);
    expect(parseChatEscrowOrder(encoded)).toEqual(ref);

    const regex = new RegExp(CHAT_ESCROW_PATTERN, "giu");
    expect([...`Order ref: ${encoded}`.matchAll(regex)].map((m) => m[0])).toEqual([encoded]);

    expect(parseChatEscrowOffer("CCHAT_ESCROW_OFFER:not_valid_base64")).toBeNull();
    expect(parseChatEscrowOrder("CCHAT_ESCROW_ORDER:not_valid_base64")).toBeNull();
  });
});
