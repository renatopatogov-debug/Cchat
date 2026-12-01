# Camada `src/services/` — Fronteiras de Domínio

A pasta `src/services/` desacopla as telas React da implementação criptográfica e de transporte subjacente (`src/lib/*`), permitindo substituir provedores ou criar mocks em testes sem tocar na UI.

## Serviços Implementados (Domínio Financeiro & Offline)

| Serviço | Interface | Implementação Padrão | Responsabilidade |
| --- | --- | --- | --- |
| [walletService.ts](../src/services/walletService.ts) | `WalletService` | `walletService` → `@/lib/evmWallet`, `@/lib/escrowClient` | Criação/derivação (`nsec` HKDF), armazenamento AES-GCM/Keystore, backup cifrado e saldo ERC-20 (`BRZ`/`USDC`/`mBRZ`). |
| [escrowService.ts](../src/services/escrowService.ts) | `EscrowService` | `escrowService` → `@/lib/escrowClient` | Configuração de redes/whitelist, assinatura e validação QR v2 (EIP-712), derivação determinística do código de 6 dígitos, leitura on-chain e codificação de calldata. |
| [meshOutboxService.ts](../src/services/meshOutboxService.ts) | `MeshOutboxService` | `meshOutboxService` → `@/lib/meshOutbox` | Enfileiramento persistente em IndexedDB e sincronização automática de pacotes de entrega quando o dispositivo reconecta. |

### Consumidores Atuais
- [WalletPage.tsx](../src/pages/WalletPage.tsx)
- [EscrowOrderCard.tsx](../src/components/chat/EscrowOrderCard.tsx)

---

## Contratos Futuros (Sem Reescrever Hooks Agora)

Os fluxos de mensageria e grupos privados hoje operam diretamente via hooks reativos do Nostr / Concord + React Query (`useDmList`, `useCommunityList`, `useChannelMessages`, `useMeshTransport`, etc.). Como esses hooks já mantêm assinaturas de relay e cache reativo otimizados, **não** devem ser encapsulados à força em classes nesta etapa.

Caso futuramente seja necessário isolar ou alternar backends de mensageria (ex.: testes determinísticos de tela ou novos transportes), recomenda-se seguir as fronteiras abaixo como adaptadores sobre os hooks existentes:

### `ChatService` (DM & Mesh)
- **Conversas:** listar conversas diretas com ordenação e filtro (`all`, `unread`, `mesh`), resolver peer ativo e contagem de não lidas.
- **Mensagens 1:1:** assinar timeline NIP-17/NIP-44 + fallback Bluetooth Mesh (`useMeshTransport`), enviar texto/anexo cifrado e marcar leitura.
- **Chamadas 1:1:** iniciar, aceitar, encerrar e observar estado de chamada direta (`DmCallProvider`).

### `CommunityService` (Grupos Privados / Concord)
- **Grupos e Subgrupos:** listar grupos aceitos, listar canais de texto e canais de chamada de voz (`view === "voice"`), e criar novos subgrupos/canais.
- **Mensageria em Grupo:** ler timeline criptografada com rotação de chaves de grupo, enviar mensagens, buscar mensagens e gerenciar permissões/silenciamento (`canPost`, `timedOut`, `paused`).
- **Membros & Convites:** listar papéis (`owner`, `admin`, `moderator`), gerar/revogar convites privados e sair de um grupo.
- **Chamadas de Voz no Canal:** consultar presença em voz e entrar/sair da sala do subgrupo.
