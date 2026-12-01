import { t } from "@/i18n";
import {
  enqueueMeshEscrowPacket,
  flushMeshOutbox,
  listAllMeshEscrowItems,
  listPendingMeshEscrowItems,
  registerMeshOutboxAutoSync,
  type MeshEscrowPacket,
  type QueuedMeshEscrowItem,
} from "@/lib/meshOutbox";
import { escrowService, type Hex } from "@/services/escrowService";
import { walletService } from "@/services/walletService";

export type { MeshEscrowPacket, QueuedMeshEscrowItem };

const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000";

/**
 * Fronteira de serviço para a fila persistente offline (IndexedDB) de pacotes Mesh do escrow.
 */
export interface MeshOutboxService {
  enqueue(packet: MeshEscrowPacket): Promise<QueuedMeshEscrowItem>;
  listPending(): Promise<QueuedMeshEscrowItem[]>;
  listAll(): Promise<QueuedMeshEscrowItem[]>;
  submitPacket(
    nostrPubkey: string,
    packet: MeshEscrowPacket,
    pin?: string,
  ): Promise<{ txHash: Hex }>;
  flush(
    submitter: (packet: MeshEscrowPacket) => Promise<{ txHash: string }>,
  ): Promise<{ submitted: number; failed: number }>;
  registerAutoSync(
    submitter: (packet: MeshEscrowPacket) => Promise<{ txHash: string }>,
  ): () => void;
}

/** Implementação padrão apoiada em IndexedDB (`@/lib/meshOutbox`). */
export const meshOutboxService: MeshOutboxService = {
  enqueue: enqueueMeshEscrowPacket,
  listPending: listPendingMeshEscrowItems,
  listAll: listAllMeshEscrowItems,
  async submitPacket(nostrPubkey, packet, pin) {
    const { chain } = escrowService.resolveActiveChainAndTokens(packet.chainId);
    if (!chain) {
      throw new Error(
        t(
          { id: "cchat.escrow.qr.unsupportedChain", defaultMessage: "Unsupported network (chainId={chainId})." },
          { chainId: packet.chainId },
        ),
      );
    }
    if (
      chain.escrowAddress.toLowerCase() === ZERO_ADDRESS ||
      packet.escrow.toLowerCase() !== chain.escrowAddress.toLowerCase()
    ) {
      throw new Error(
        t({
          id: "cchat.escrow.qr.unlistedEscrow",
          defaultMessage: "Escrow contract is not in the official app whitelist.",
        }),
      );
    }

    const data =
      packet.kind === "confirm-delivery"
        ? escrowService.encodeConfirmDeliveryCall(
            BigInt(packet.orderId),
            packet.code,
            packet.salt,
          )
        : escrowService.encodeExtendDeadlineCall({
            orderId: BigInt(packet.orderId),
            newDeadline: packet.newDeadline,
            sigExpiry: packet.sigExpiry,
            buyerSignature: packet.buyerSignature,
          });

    const sent = await walletService.executeContractCall({
      rpcUrl: chain.rpcUrls[0],
      chainId: packet.chainId,
      nostrPubkey,
      pin,
      to: packet.escrow,
      data,
      waitForReceipt: true,
    });
    return { txHash: sent.txHash };
  },
  flush: flushMeshOutbox,
  registerAutoSync: registerMeshOutboxAutoSync,
};
