import { keccak_256 } from "@noble/hashes/sha3.js";
import { bytesToHex, hexToBytes } from "@noble/hashes/utils.js";
import { describe, expect, it } from "vitest";

import { addressFromPrivateKey, type Hex } from "@/lib/escrowClient";
import {
  bigintToRlpBytes,
  encodeErc20AllowanceCall,
  encodeErc20TransferCall,
  extractCreatedOrderId,
  recoverEip1559Sender,
  rlpDecodeAt,
  rlpEncode,
  signEip1559Transaction,
} from "@/lib/evmTx";

// Chave de teste determinística (Hardhat/Foundry #0 — apenas para testes)
const TEST_PRIV = hexToBytes("ac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80");
const EXPECTED_ADDR = "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266";
const RECIPIENT = "0x70997970C51812dc3A010C7d01b50e0d17dc79C8" as Hex;

describe("evmTx (RLP & EIP-1559 local signing)", () => {
  it("encodes canonical RLP integers, strings and nested lists", () => {
    // 0 -> bytes vazios -> 0x80
    expect(rlpEncode(bigintToRlpBytes(0n))).toEqual(Uint8Array.of(0x80));
    // < 0x80 mantém byte único
    expect(rlpEncode(bigintToRlpBytes(15n))).toEqual(Uint8Array.of(0x0f));
    expect(rlpEncode(bigintToRlpBytes(127n))).toEqual(Uint8Array.of(0x7f));
    // >= 0x80 ganha prefixo 0x81
    expect(rlpEncode(bigintToRlpBytes(128n))).toEqual(Uint8Array.of(0x81, 0x80));
    // 1024 = 0x0400 -> [0x82, 0x04, 0x00]
    expect(rlpEncode(bigintToRlpBytes(1024n))).toEqual(Uint8Array.of(0x82, 0x04, 0x00));
    // Lista longa > 55 bytes faz round-trip fiel
    const longPayload = new Uint8Array(64).fill(0xab);
    const encoded = rlpEncode([longPayload, Uint8Array.of(0x01)]);
    expect(encoded[0]).toBe(0xf8);
    const decoded = rlpDecodeAt(encoded);
    expect(Array.isArray(decoded.value)).toBe(true);
    expect(decoded.nextOffset).toBe(encoded.length);
  });

  it("encodes standard ERC-20 transfer(address,uint256) calldata", () => {
    const calldata = encodeErc20TransferCall(RECIPIENT, 25_000_000n);
    // Selector a9059cbb + 32 bytes address + 32 bytes uint256
    expect(calldata.slice(0, 10)).toBe("0xa9059cbb");
    expect(calldata.length).toBe(2 + 8 + 64 + 64);
    expect(calldata.toLowerCase()).toContain(RECIPIENT.slice(2).toLowerCase());
  });

  it("signs an EIP-1559 Base native ETH transfer deterministically and recovers sender", () => {
    expect(addressFromPrivateKey(TEST_PRIV)).toBe(EXPECTED_ADDR);

    const signed = signEip1559Transaction(
      {
        chainId: 8453,
        nonce: 0n,
        maxPriorityFeePerGas: 1_000_000n,
        maxFeePerGas: 10_000_000n,
        gasLimit: 21_000n,
        to: RECIPIENT,
        value: 1_000_000_000_000_000n, // 0.001 ETH
      },
      TEST_PRIV,
    );

    expect(signed.rawTransaction.startsWith("0x02")).toBe(true);
    expect(signed.txHash).toMatch(/^0x[0-9a-f]{64}$/);
    expect(signed.yParity === 0 || signed.yParity === 1).toBe(true);

    const recovered = recoverEip1559Sender(signed.rawTransaction);
    expect(recovered.sender).toBe(EXPECTED_ADDR);
    expect(recovered.chainId).toBe(8453n);
    expect(recovered.nonce).toBe(0n);
    expect(recovered.to).toBe(RECIPIENT);
    expect(recovered.value).toBe(1_000_000_000_000_000n);
  });

  it("signs an EIP-1559 ERC-20 transfer transaction on Base Sepolia and recovers sender", () => {
    const tokenAddr = "0xE9185Ee218cae427aF7B9764A011bb89FeA761B4" as Hex;
    const data = encodeErc20TransferCall(RECIPIENT, 10n ** 18n);

    const signed = signEip1559Transaction(
      {
        chainId: 84532,
        nonce: 7n,
        maxPriorityFeePerGas: 2_000_000n,
        maxFeePerGas: 25_000_000n,
        gasLimit: 65_000n,
        to: tokenAddr,
        value: 0n,
        data,
      },
      TEST_PRIV,
    );

    expect(signed.rawTransaction.startsWith("0x02")).toBe(true);
    const recovered = recoverEip1559Sender(signed.rawTransaction);
    expect(recovered.sender).toBe(EXPECTED_ADDR);
    expect(recovered.chainId).toBe(84532n);
    expect(recovered.nonce).toBe(7n);
    expect(recovered.to).toBe(tokenAddr);
    expect(recovered.value).toBe(0n);
  });

  it("encodes ERC-20 allowance calldata and extracts OrderCreated orderId from receipt logs", () => {
    const escrowAddr = "0x1111111111111111111111111111111111111111" as Hex;
    const allowanceCall = encodeErc20AllowanceCall(EXPECTED_ADDR, escrowAddr);
    // allowance(address,address) selector dd62ed3e + 2 * 32B args
    expect(allowanceCall.slice(0, 10)).toBe("0xdd62ed3e");
    expect(allowanceCall.length).toBe(2 + 8 + 64 + 64);

    const topic0 = `0x${bytesToHex(
      keccak_256(
        new TextEncoder().encode(
          "OrderCreated(uint256,address,address,address,address,uint256,uint64,bytes32)",
        ),
      ),
    )}`;
    const orderIdTopic = `0x${14n.toString(16).padStart(64, "0")}`;

    const extracted = extractCreatedOrderId(
      {
        status: "success",
        blockNumber: 123n,
        gasUsed: 95_000n,
        logs: [
          {
            address: escrowAddr.toLowerCase(),
            topics: [topic0, orderIdTopic],
            data: "0x",
          },
        ],
      },
      escrowAddr,
    );
    expect(extracted).toBe(14n);

    expect(
      extractCreatedOrderId(
        { status: "reverted", blockNumber: 124n, gasUsed: 30_000n, logs: [] },
        escrowAddr,
      ),
    ).toBeNull();
  });
});
