import { AlertTriangle, Check, Copy, Loader2, ShieldCheck, Wallet } from "lucide-react";
import { nip19 } from "nostr-tools";
import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";

import { EscrowOrderCard } from "@/components/chat/EscrowOrderCard";
import { Button } from "@/components/ui/button";
import { useCurrentUser } from "@/hooks/useCurrentUser";
import { useEscrowExecutor } from "@/hooks/useEscrowExecutor";
import { toast } from "@/hooks/useToast";
import { FormattedMessage, useIntl } from "@/i18n";
import {
  encodeChatEscrowOrder,
  parseChatEscrowOffer,
  parseChatEscrowOrder,
} from "@/lib/chatEscrow";
import { writeClipboardText } from "@/lib/clipboard";
import { cn } from "@/lib/utils";
import {
  escrowService,
  type Hex,
} from "@/services/escrowService";
import { walletService, type EvmWalletSummary } from "@/services/walletService";

const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000";

function useLocalEvmSummary(): EvmWalletSummary | null {
  const { user } = useCurrentUser();
  const [summary, setSummary] = useState<EvmWalletSummary | null>(null);

  useEffect(() => {
    let active = true;
    if (!user) {
      setSummary(null);
      return;
    }
    void walletService.getStoredSummary(user.pubkey).then((res) => {
      if (active) setSummary(res);
    });
    return () => {
      active = false;
    };
  }, [user]);

  return summary;
}

export function ChatEscrowOfferEmbed({
  raw,
  authorPubkey,
  className,
}: {
  raw: string;
  authorPubkey?: string;
  className?: string;
}) {
  const intl = useIntl();
  const navigate = useNavigate();
  const { user } = useCurrentUser();
  const walletSummary = useLocalEvmSummary();

  const parsedOffer = useMemo(() => parseChatEscrowOffer(raw), [raw]);

  const validation = useMemo(() => {
    if (!parsedOffer) return null;
    const expectedSellerNpub = authorPubkey ? nip19.npubEncode(authorPubkey) : undefined;
    return escrowService.parseAndValidateOffer(JSON.stringify(parsedOffer), {
      expectedSellerNpub,
    });
  }, [authorPubkey, parsedOffer]);

  const { executeCalldata, payOffer, busyAction, pinDialog } = useEscrowExecutor(
    parsedOffer?.chainId ?? 8453,
  );

  const [lockedOrder, setLockedOrder] = useState<{
    orderId: bigint;
    buyerSecret: { code: string; salt: Hex; commitment: Hex };
  } | null>(null);
  const [copiedOrder, setCopiedOrder] = useState(false);

  if (!parsedOffer || !validation) {
    return <span className="break-all">{raw}</span>;
  }

  const { chain } = escrowService.resolveActiveChainAndTokens(parsedOffer.chainId);
  const isSellerSelf =
    !!walletSummary && walletSummary.address.toLowerCase() === parsedOffer.seller.toLowerCase();

  const handlePay = async () => {
    try {
      const res = await payOffer(
        parsedOffer,
        validation.ok ? validation.token.symbol : parsedOffer.tokenSymbol,
      );
      if (!res) return;
      if (res.orderId !== null) {
        setLockedOrder({
          orderId: res.orderId,
          buyerSecret: res.buyerSecret,
        });
      }
    } catch (e) {
      toast({
        title: intl.formatMessage({
          id: "cchat.escrow.payErrorTitle",
          defaultMessage: "Failed to pay escrow offer",
        }),
        description: e instanceof Error ? e.message : String(e),
        variant: "destructive",
      });
    }
  };

  if (lockedOrder) {
    const orderToken = encodeChatEscrowOrder({
      v: 1,
      type: "escrow-order",
      chainId: parsedOffer.chainId,
      escrow: parsedOffer.escrow as Hex,
      orderId: lockedOrder.orderId.toString(),
    });

    return (
      <div className={cn("my-1.5 space-y-2", className)} onClick={(e) => e.stopPropagation()}>
        <EscrowOrderCard
          chainId={parsedOffer.chainId}
          escrowAddress={parsedOffer.escrow as Hex}
          orderId={lockedOrder.orderId}
          myAddress={walletSummary?.address}
          nostrPubkey={user?.pubkey}
          buyerSecret={lockedOrder.buyerSecret}
          onExecuteCalldata={executeCalldata}
        />
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => {
            void writeClipboardText(orderToken).then(() => {
              setCopiedOrder(true);
              setTimeout(() => setCopiedOrder(false), 1800);
            });
          }}
        >
          {copiedOrder ? <Check className="size-3.5 mr-1.5" /> : <Copy className="size-3.5 mr-1.5" />}
          <FormattedMessage
            id="cchat.escrow.copyOrderTokenButton"
            defaultMessage="Copy Order Link for Chat"
          />
        </Button>
        {pinDialog}
      </div>
    );
  }

  return (
    <div
      className={cn(
        "relative block max-w-sm w-full rounded-2xl border border-border bg-secondary/40 p-3.5 my-1.5 space-y-2.5",
        className,
      )}
      onClick={(e) => e.stopPropagation()}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <ShieldCheck className="size-4 text-emerald-500 shrink-0" />
          <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            <FormattedMessage
              id="cchat.escrow.chatOfferBadge"
              defaultMessage="Escrow Offer (QR v2)"
            />
          </span>
        </div>
        <span className="rounded-full bg-background/70 px-2 py-0.5 text-[11px] font-medium">
          {chain.name}
        </span>
      </div>

      <div className="space-y-0.5">
        <p className="text-lg font-bold tracking-tight">
          {escrowService.formatTokenAmount(BigInt(parsedOffer.amount), parsedOffer.decimals)}{" "}
          {validation.ok ? validation.token.symbol : parsedOffer.tokenSymbol}
        </p>
        <p className="text-[11px] text-muted-foreground font-mono">
          {parsedOffer.seller.slice(0, 8)}…{parsedOffer.seller.slice(-6)}
        </p>
        <p className="text-[11px] text-muted-foreground">
          <FormattedMessage
            id="cchat.escrow.deadline"
            defaultMessage="Deadline: {date}"
            values={{ date: new Date(parsedOffer.deadline * 1000).toLocaleString() }}
          />
        </p>
      </div>

      {!validation.ok ? (
        <div className="flex items-start gap-2 rounded-lg bg-destructive/10 p-2 text-xs text-destructive">
          <AlertTriangle className="size-4 shrink-0 mt-0.5" />
          <span>{validation.reason}</span>
        </div>
      ) : !walletSummary ? (
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="w-full"
          onClick={() => navigate("/wallet")}
        >
          <Wallet className="size-3.5 mr-1.5" />
          <FormattedMessage
            id="cchat.escrow.setupWalletToPayButton"
            defaultMessage="Set up EVM Wallet to Pay"
          />
        </Button>
      ) : isSellerSelf ? (
        <p className="text-[11px] text-muted-foreground">
          <FormattedMessage
            id="cchat.escrow.sellerSelfNotice"
            defaultMessage="Payment request signed by your wallet. Waiting for buyer."
          />
        </p>
      ) : (
        <Button
          type="button"
          size="sm"
          className="w-full"
          disabled={busyAction}
          onClick={() => void handlePay()}
        >
          {busyAction ? (
            <Loader2 className="size-4 mr-1.5 animate-spin" />
          ) : (
            <ShieldCheck className="size-4 mr-1.5" />
          )}
          <FormattedMessage
            id="cchat.escrow.payAndLockButton"
            defaultMessage="Pay & Lock in Escrow"
          />
        </Button>
      )}

      {pinDialog}
    </div>
  );
}

export function ChatEscrowOrderEmbed({
  raw,
  className,
}: {
  raw: string;
  className?: string;
}) {
  const { user } = useCurrentUser();
  const walletSummary = useLocalEvmSummary();
  const orderRef = useMemo(() => parseChatEscrowOrder(raw), [raw]);

  const { executeCalldata, pinDialog } = useEscrowExecutor(orderRef?.chainId ?? 8453);

  if (!orderRef) {
    return <span className="break-all">{raw}</span>;
  }

  const { chain } = escrowService.resolveActiveChainAndTokens(orderRef.chainId);
  const trustedEscrow =
    chain.escrowAddress.toLowerCase() !== ZERO_ADDRESS &&
    orderRef.escrow.toLowerCase() === chain.escrowAddress.toLowerCase();

  if (!trustedEscrow) {
    return (
      <div
        className={cn(
          "flex items-start gap-2 rounded-xl bg-destructive/10 p-3 text-xs text-destructive max-w-sm my-1.5",
          className,
        )}
        onClick={(e) => e.stopPropagation()}
      >
        <AlertTriangle className="size-4 shrink-0 mt-0.5" />
        <span>
          <FormattedMessage
            id="cchat.escrow.untrustedChatOrder"
            defaultMessage="Escrow order references an unlisted or unconfigured contract on this device."
          />
        </span>
      </div>
    );
  }

  return (
    <div className={cn("my-1.5", className)} onClick={(e) => e.stopPropagation()}>
      <EscrowOrderCard
        chainId={orderRef.chainId}
        escrowAddress={orderRef.escrow}
        orderId={BigInt(orderRef.orderId)}
        myAddress={walletSummary?.address}
        nostrPubkey={user?.pubkey}
        onExecuteCalldata={executeCalldata}
      />
      {pinDialog}
    </div>
  );
}
