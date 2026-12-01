import { Loader2, ShieldCheck } from "lucide-react";
import { useCallback, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { useCurrentUser } from "@/hooks/useCurrentUser";
import { toast } from "@/hooks/useToast";
import { common, defineMessage, FormattedMessage, useIntl } from "@/i18n";

const msgSignInRequired = defineMessage({
  id: "cchat.escrow.signInRequired",
  defaultMessage: "Sign in to execute this on-chain action.",
});
import {
  escrowService,
  type EscrowOfferQr,
  type Hex,
} from "@/services/escrowService";
import { walletService, type PayAndLockResult } from "@/services/walletService";

type PendingRequest =
  | {
      kind: "call";
      chainId: number;
      to: Hex;
      data: Hex;
      label: string;
      resolve: () => void;
    }
  | {
      kind: "pay";
      offer: EscrowOfferQr;
      tokenSymbol?: string;
      label: string;
      resolve: (res: PayAndLockResult | null) => void;
    };

/**
 * Shared non-custodial transaction executor for `<EscrowOrderCard>`, `WalletPage`, and chat embeds.
 * Uses the in-memory session key when already unlocked, or prompts for the wallet PIN in a modal.
 */
export function useEscrowExecutor(defaultChainId: number, ambientPin = "") {
  const { user } = useCurrentUser();
  const intl = useIntl();

  const [pending, setPending] = useState<PendingRequest | null>(null);
  const [modalPin, setModalPin] = useState("");
  const [modalError, setModalError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [busyAction, setBusyAction] = useState(false);
  const settledRef = useRef(false);

  const explorerTxUrl = useCallback((chainId: number, txHash: Hex) => {
    const { chain } = escrowService.resolveActiveChainAndTokens(chainId);
    return `${chain.explorerUrl.replace(/\/$/, "")}/tx/${txHash}`;
  }, []);

  const runContractCall = useCallback(
    async (
      targetChainId: number,
      to: Hex,
      data: Hex,
      label: string,
      pinOverride?: string,
    ): Promise<void> => {
      if (!user) {
        throw new Error(intl.formatMessage(msgSignInRequired));
      }
      const { chain } = escrowService.resolveActiveChainAndTokens(targetChainId);
      const res = await walletService.executeContractCall({
        rpcUrl: chain.rpcUrls[0],
        chainId: targetChainId,
        nostrPubkey: user.pubkey,
        pin: pinOverride,
        to,
        data,
        waitForReceipt: true,
      });

      toast({
        title: intl.formatMessage(
          {
            id: "cchat.escrow.txSubmittedTitle",
            defaultMessage: "{action} confirmed",
          },
          { action: label },
        ),
        description: `${res.txHash.slice(0, 14)}… • ${explorerTxUrl(targetChainId, res.txHash)}`,
      });
    },
    [explorerTxUrl, intl, user],
  );

  const runPayOffer = useCallback(
    async (
      offer: EscrowOfferQr,
      pinOverride?: string,
      tokenSymbol?: string,
    ): Promise<PayAndLockResult> => {
      if (!user) {
        throw new Error(intl.formatMessage(msgSignInRequired));
      }
      const { chain, tokens } = escrowService.resolveActiveChainAndTokens(offer.chainId);
      const resolvedSymbol =
        tokenSymbol ??
        tokens.find((tok) => tok.address.toLowerCase() === offer.token.toLowerCase())?.symbol ??
        offer.tokenSymbol;

      const res = await walletService.payAndLockEscrowOffer({
        rpcUrl: chain.rpcUrls[0],
        nostrPubkey: user.pubkey,
        pin: pinOverride,
        offer,
        tokenSymbol: resolvedSymbol,
      });

      toast({
        title:
          res.orderId !== null
            ? intl.formatMessage(
                {
                  id: "cchat.escrow.orderCreatedTitle",
                  defaultMessage: "Escrow Order #{id} locked!",
                },
                { id: res.orderId.toString() },
              )
            : intl.formatMessage({
                id: "cchat.escrow.orderTxSentTitle",
                defaultMessage: "Escrow creation transaction sent!",
              }),
        description: `${res.txHash.slice(0, 14)}… • ${explorerTxUrl(offer.chainId, res.txHash)}`,
      });
      return res;
    },
    [explorerTxUrl, intl, user],
  );

  const executeCalldata = useCallback(
    async (to: Hex, data: Hex, label: string, overrideChainId?: number): Promise<void> => {
      const targetChainId = overrideChainId ?? defaultChainId;
      if (!user) {
        throw new Error(intl.formatMessage(msgSignInRequired));
      }

      const trimmedAmbient = ambientPin.trim();
      const canUseAmbientOrSession =
        walletService.hasSessionKey(user.pubkey) || trimmedAmbient.length >= 4;

      if (canUseAmbientOrSession) {
        setBusyAction(true);
        try {
          await runContractCall(
            targetChainId,
            to,
            data,
            label,
            walletService.hasSessionKey(user.pubkey) ? undefined : trimmedAmbient,
          );
          return;
        } finally {
          setBusyAction(false);
        }
      }

      return new Promise<void>((resolve) => {
        settledRef.current = false;
        setModalPin("");
        setModalError(null);
        setPending({
          kind: "call",
          chainId: targetChainId,
          to,
          data,
          label,
          resolve,
        });
      });
    },
    [ambientPin, defaultChainId, intl, runContractCall, user],
  );

  const payOffer = useCallback(
    async (offer: EscrowOfferQr, tokenSymbol?: string): Promise<PayAndLockResult | null> => {
      if (!user) {
        throw new Error(intl.formatMessage(msgSignInRequired));
      }

      const trimmedAmbient = ambientPin.trim();
      if (trimmedAmbient.length >= 4) {
        setBusyAction(true);
        try {
          return await runPayOffer(offer, trimmedAmbient, tokenSymbol);
        } finally {
          setBusyAction(false);
        }
      }

      const actionLabel = intl.formatMessage({
        id: "cchat.escrow.payAndLockButton",
        defaultMessage: "Pay & Lock in Escrow",
      });

      return new Promise<PayAndLockResult | null>((resolve) => {
        settledRef.current = false;
        setModalPin("");
        setModalError(null);
        setPending({
          kind: "pay",
          offer,
          tokenSymbol,
          label: actionLabel,
          resolve,
        });
      });
    },
    [ambientPin, intl, runPayOffer, user],
  );

  const handleCloseModal = useCallback(() => {
    if (!pending || submitting) return;
    if (!settledRef.current) {
      settledRef.current = true;
      if (pending.kind === "pay") pending.resolve(null);
      else pending.resolve();
    }
    setPending(null);
    setModalPin("");
    setModalError(null);
  }, [pending, submitting]);

  const handleConfirmModal = useCallback(async () => {
    if (!pending || submitting) return;
    setSubmitting(true);
    setModalError(null);
    try {
      if (pending.kind === "call") {
        await runContractCall(
          pending.chainId,
          pending.to,
          pending.data,
          pending.label,
          modalPin,
        );
        settledRef.current = true;
        pending.resolve();
      } else {
        const result = await runPayOffer(pending.offer, modalPin, pending.tokenSymbol);
        settledRef.current = true;
        pending.resolve(result);
      }
      setPending(null);
      setModalPin("");
    } catch (e) {
      setModalError(e instanceof Error ? e.message : String(e));
    } finally {
      setSubmitting(false);
    }
  }, [modalPin, pending, runContractCall, runPayOffer, submitting]);

  const pinDialog = (
    <Dialog
      open={Boolean(pending)}
      onOpenChange={(open) => {
        if (!open) handleCloseModal();
      }}
    >
      <DialogContent className="max-w-sm">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-base">
            <ShieldCheck className="size-4 text-primary" />
            <span>{pending?.label}</span>
          </DialogTitle>
          <DialogDescription>
            <FormattedMessage
              id="cchat.escrow.pinModalDesc"
              defaultMessage="Enter your local EVM wallet PIN to sign and broadcast this Base transaction."
            />
          </DialogDescription>
        </DialogHeader>

        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            void handleConfirmModal();
          }}
        >
          <Input
            type="password"
            autoFocus
            value={modalPin}
            onChange={(e) => setModalPin(e.target.value)}
            placeholder={intl.formatMessage({
              id: "cchat.wallet.pinSignEscrowPlaceholder",
              defaultMessage: "Your PIN (to sign QR / derive code)",
            })}
            disabled={submitting}
          />
          {modalError && (
            <p className="text-xs rounded-lg bg-destructive/10 text-destructive px-2.5 py-2">
              {modalError}
            </p>
          )}
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={submitting}
              onClick={handleCloseModal}
            >
              {intl.formatMessage(common.cancel)}
            </Button>
            <Button type="submit" disabled={submitting || modalPin.trim().length < 4}>
              {submitting && <Loader2 className="size-4 mr-1.5 animate-spin" />}
              <FormattedMessage
                id="cchat.escrow.pinModalConfirm"
                defaultMessage="Sign & Send"
              />
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );

  return {
    executeCalldata,
    payOffer,
    busyAction: busyAction || submitting,
    pinDialog,
  };
}
