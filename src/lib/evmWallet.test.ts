// @vitest-environment jsdom
import { keccak_256 } from "@noble/hashes/sha3.js";
import { generateSecretKey, getPublicKey, nip19 } from "nostr-tools";
import { beforeEach, describe, expect, it } from "vitest";

import { recoverAddressFromEthSig } from "./escrowClient";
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
  removeEvmWallet,
  restoreFromEncryptedBackup,
  signWithStoredWallet,
  unlockEvmPrivateKey,
} from "./evmWallet";

const TEST_PUBKEY = "a".repeat(64);

describe("evmWallet (AES-GCM & HKDF nsec derivation)", () => {
  beforeEach(async () => {
    localStorage.clear();
    await removeEvmWallet(TEST_PUBKEY);
  });

  it("derives the exact same EVM wallet address from the same nsec across devices", async () => {
    const nostrSk = generateSecretKey();
    const pubkey = getPublicKey(nostrSk);
    const nsec = nip19.nsecEncode(nostrSk);

    const w1 = await createDerivedEvmWalletFromNsec(pubkey, nsec, "1234");
    await removeEvmWallet(pubkey);
    const w2 = await createDerivedEvmWalletFromNsec(pubkey, nsec, "9876");

    expect(w1.address).toBe(w2.address);
    expect(w1.mode).toBe("nsec-derived");
  });

  it("creates encrypted wallet, rejects wrong PIN, signs and restores backup", async () => {
    const created = await createEncryptedEvmWallet(TEST_PUBKEY, "1234");
    expect(created.address).toMatch(/^0x[0-9a-fA-F]{40}$/);

    const summary = await getStoredWalletSummary(TEST_PUBKEY);
    expect(summary?.address).toBe(created.address);

    const rawStored = localStorage.getItem(`armada:evm-wallet:v1:${TEST_PUBKEY}`) ?? "";
    expect(rawStored).toContain("pin-aes-gcm");
    expect(rawStored).not.toContain("privateKey");

    await expect(unlockEvmPrivateKey(TEST_PUBKEY, "9999")).rejects.toThrow();

    const digest = keccak_256(new TextEncoder().encode("test-digest"));
    const signed = await signWithStoredWallet(TEST_PUBKEY, "1234", digest);
    expect(recoverAddressFromEthSig(digest, signed.signature)).toBe(created.address);

    const backup = await exportEncryptedWalletBackup(TEST_PUBKEY, "1234", "senha-forte");
    await removeEvmWallet(TEST_PUBKEY);
    expect(await getStoredWalletSummary(TEST_PUBKEY)).toBeNull();

    const restored = await restoreFromEncryptedBackup(
      TEST_PUBKEY,
      backup,
      "senha-forte",
      "5678",
    );
    expect(restored.address).toBe(created.address);
  });

  it("enforces strong PINs, distinct backup passwords and updates PIN cleanly", async () => {
    expect(evaluatePinStrength("1234").meetsPolicy).toBe(false);
    expect(evaluatePinStrength("111111").meetsPolicy).toBe(false);
    expect(evaluatePinStrength("123456").meetsPolicy).toBe(false);
    expect(evaluatePinStrength("849205").meetsPolicy).toBe(true);
    expect(evaluateBackupPasswordStrength("short").meetsPolicy).toBe(false);
    expect(evaluateBackupPasswordStrength("Cchat#2026!").score).toBe(3);

    await expect(
      createEncryptedEvmWallet(TEST_PUBKEY, "123456", { strictPin: true }),
    ).rejects.toThrow();

    const created = await createEncryptedEvmWallet(TEST_PUBKEY, "849205", { strictPin: true });
    await expect(
      exportEncryptedWalletBackup(TEST_PUBKEY, "849205", "849205", { requireDistinctPassword: true }),
    ).rejects.toThrow();

    const rotated = await changeWalletPin(TEST_PUBKEY, "849205", "917364");
    expect(rotated.address).toBe(created.address);
    await expect(unlockEvmPrivateKey(TEST_PUBKEY, "849205")).rejects.toThrow();
    const priv = await unlockEvmPrivateKey(TEST_PUBKEY, "917364");
    expect(priv).toHaveLength(32);
    priv.fill(0);
  });

  it("caches volatile RAM session keys on opt-in and isolates/clears them cleanly", async () => {
    await createEncryptedEvmWallet(TEST_PUBKEY, "849205", { strictPin: true });
    expect(hasEvmSessionKey(TEST_PUBKEY)).toBe(false);

    const unlocked = await unlockEvmPrivateKey(TEST_PUBKEY, "849205", { cacheSession: true });
    expect(hasEvmSessionKey(TEST_PUBKEY)).toBe(true);

    const copy = getEvmSessionKeyCopy(TEST_PUBKEY);
    expect(copy).not.toBeNull();
    expect(copy).toEqual(unlocked);
    copy?.fill(0);
    unlocked.fill(0);

    // Zeroing external buffer must NOT erase the volatile cache until cleared explicitly.
    const secondCopy = getEvmSessionKeyCopy(TEST_PUBKEY);
    expect(secondCopy?.some((b) => b !== 0)).toBe(true);
    secondCopy?.fill(0);

    clearEvmSessionKey(TEST_PUBKEY);
    expect(hasEvmSessionKey(TEST_PUBKEY)).toBe(false);

    const reunlocked = await unlockEvmPrivateKey(TEST_PUBKEY, "849205", { cacheSession: true });
    reunlocked.fill(0);
    expect(hasEvmSessionKey(TEST_PUBKEY)).toBe(true);
    await removeEvmWallet(TEST_PUBKEY);
    expect(hasEvmSessionKey(TEST_PUBKEY)).toBe(false);
  });
});
