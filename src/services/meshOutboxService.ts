import {
  enqueueMeshEscrowPacket,
  flushMeshOutbox,
  listAllMeshEscrowItems,
  listPendingMeshEscrowItems,
  registerMeshOutboxAutoSync,
  type MeshEscrowPacket,
  type QueuedMeshEscrowItem,
} from "@/lib/meshOutbox";

export type { MeshEscrowPacket, QueuedMeshEscrowItem };

/**
 * Fronteira de serviço para a fila persistente offline (IndexedDB) de pacotes Mesh do escrow.
 */
export interface MeshOutboxService {
  enqueue(packet: MeshEscrowPacket): Promise<QueuedMeshEscrowItem>;
  listPending(): Promise<QueuedMeshEscrowItem[]>;
  listAll(): Promise<QueuedMeshEscrowItem[]>;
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
  flush: flushMeshOutbox,
  registerAutoSync: registerMeshOutboxAutoSync,
};
