import { Loader2, ShieldCheck, Wallet } from "lucide-react";
import { nip19 } from "nostr-tools";
import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";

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
import { common, FormattedMessage, useIntl } from "@/i18n";
import { encodeChatEscrowOffer, encodeChatEscrowOrder } from "@/lib/chatEscrow";
import { SUPPORTED_CHAINS, escrowService } from "@/services/escrowService";
import { walletService, type EvmWalletSummary } from "@/services/walletService";

const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000";

export function RequestEscrowDialog({
  open,
  onOpenChange,
  onSendMessage,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSendMessage: (messageText: string) => Promise<void>;
}) {
  const intl = useIntl();
  const navigate = useNavigate();
  const { user } = useCurrentUser();

  const [mode, setMode] = useState<"offer" | "order">("offer");
  const [chainId, setChainId] = useState<number>(8453);
  const [tokenIndex, setTokenIndex] = useState(0);
  const [amount, setAmount] = useState("25.00");
  const [hours, setHours] = useState("48");
  const [orderIdInput, setOrderIdInput] = useState("1");
  const [pin, setPin] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [walletSummary, setWalletSummary] = useState<EvmWalletSummary | null>(null);

  useEffect(() => {
    if (!open || !user) return;
    let active = true;
    void walletService.getStoredSummary(user.pubkey).then((res) => {
      if (active) setWalletSummary(res);
    });
    return () => {
      active = false;
    };
  }, [open, user]);

  const { chain, tokens } = useMemo(
    () => escrowService.resolveActiveChainAndTokens(chainId),
    [chainId],
  );
  const selectedToken = tokens[tokenIndex] ?? tokens[0];
  const escrowConfigured = chain.escrowAddress.toLowerCase() !== ZERO_ADDRESS;

  const handleSubmit = async () => {
    if (!user) return;
    if (!escrowConfigured) {
      toast({
        title: intl.formatMessage({
          id: "cchat.wallet.noEscrowTitle",
          defaultMessage: "Escrow contract not configured",
        }),
        description: intl.formatMessage({
          id: "cchat.wallet.noEscrowBody",
          defaultMessage: "Enter the deployed DeliveryEscrow address in the Backup tab before generating the QR.",
        }),
        variant: "destructive",
      });
      return;
    }

    setSubmitting(true);
    try {
      if (mode === "order") {
        const cleanId = orderIdInput.replace(/\D/g, "");
        if (!cleanId || BigInt(cleanId) <= 0n) {
          throw new Error(
            intl.formatMessage({
              id: "cchat.escrow.invalidOrderId",
              defaultMessage: "Enter a valid on-chain Order ID.",
            }),
          );
        }
        const token = encodeChatEscrowOrder({
          v: 1,
          type: "escrow-order",
          chainId,
          escrow: chain.escrowAddress,
          orderId: cleanId,
        });
        await onSendMessage(token);
        onOpenChange(false);
        return;
      }

      if (!selectedToken) {
        throw new Error(
          intl.formatMessage({
            id: "cchat.wallet.noTokenTitle",
            defaultMessage: "No token configured on this network",
          }),
        );
      }

      const minor = escrowService.parseTokenAmount(amount, selectedToken.decimals);
      if (minor <= 0n) {
        throw new Error(
          intl.formatMessage({
            id: "cchat.escrow.qr.zeroAmount",
            defaultMessage: "Order amount must be greater than zero.",
          }),
        );
      }
      const deliveryHours = Math.max(1, Number(hours) || 48);
      const now = Math.floor(Date.now() / 1000);

      const signed = await walletService.signEscrowOfferWithPin({
        nostrPubkey: user.pubkey,
        pin,
        buildOffer: (sellerAddress) => ({
          v: 2,
          type: "escrow-offer",
          chainId,
          escrow: chain.escrowAddress,
          token: selectedToken.address,
          tokenSymbol: selectedToken.symbol,
          decimals: selectedToken.decimals,
          amount: minor.toString(),
          seller: sellerAddress,
          sellerNpub: nip19.npubEncode(user.pubkey),
          arbiter: ZERO_ADDRESS,
          deadline: now + deliveryHours * 3600,
          exp: now + 900,
        }),
      });

      const tokenStr = encodeChatEscrowOffer(signed);
      await onSendMessage(tokenStr);
      setPin("");
      onOpenChange(false);
    } catch (e) {
      toast({
        title: intl.formatMessage({
          id: "cchat.escrow.requestFailedTitle",
          defaultMessage: "Failed to prepare escrow message",
        }),
        description: e instanceof Error ? e.message : String(e),
        variant: "destructive",
      });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-sm">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-base">
            <ShieldCheck className="size-4 text-emerald-500" />
            <FormattedMessage
              id="cchat.escrow.dialogTitle"
              defaultMessage="Escrow Payment / Order"
            />
          </DialogTitle>
          <DialogDescription>
            <FormattedMessage
              id="cchat.escrow.dialogDescription"
              defaultMessage="Sign a non-custodial QR v2 payment offer or share an active on-chain order directly in chat."
            />
          </DialogDescription>
        </DialogHeader>

        {!walletSummary && mode === "offer" ? (
          <div className="space-y-3 py-1">
            <p className="text-xs text-muted-foreground">
              <FormattedMessage
                id="cchat.escrow.dialogNoWallet"
                defaultMessage="Create or import your local EVM wallet before requesting an escrow payment."
              />
            </p>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
                {intl.formatMessage(common.cancel)}
              </Button>
              <Button
                type="button"
                onClick={() => {
                  onOpenChange(false);
                  navigate("/wallet");
                }}
              >
                <Wallet className="size-4 mr-1.5" />
                <FormattedMessage
                  id="cchat.escrow.openWalletButton"
                  defaultMessage="Open Wallet"
                />
              </Button>
            </DialogFooter>
          </div>
        ) : (
          <form
            className="space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              void handleSubmit();
            }}
          >
            <div className="flex gap-2">
              <Button
                type="button"
                size="sm"
                variant={mode === "offer" ? "default" : "outline"}
                className="flex-1"
                onClick={() => setMode("offer")}
              >
                <FormattedMessage
                  id="cchat.escrow.modeRequestPayment"
                  defaultMessage="Request Payment"
                />
              </Button>
              <Button
                type="button"
                size="sm"
                variant={mode === "order" ? "default" : "outline"}
                className="flex-1"
                onClick={() => setMode("order")}
              >
                <FormattedMessage
                  id="cchat.escrow.modeShareOrder"
                  defaultMessage="Share Order #"
                />
              </Button>
            </div>

            <div className="flex gap-2">
              {Object.values(SUPPORTED_CHAINS).map((c) => (
                <Button
                  key={c.chainId}
                  type="button"
                  size="sm"
                  variant={chainId === c.chainId ? "secondary" : "ghost"}
                  className="flex-1"
                  onClick={() => {
                    setChainId(c.chainId);
                    setTokenIndex(0);
                  }}
                >
                  {c.name}
                </Button>
              ))}
            </div>

            {mode === "offer" ? (
              <>
                {tokens.length > 1 && (
                  <div className="flex gap-2">
                    {tokens.map((tok, idx) => (
                      <Button
                        key={tok.address}
                        type="button"
                        size="sm"
                        variant={tokenIndex === idx ? "default" : "outline"}
                        className="flex-1"
                        onClick={() => setTokenIndex(idx)}
                      >
                        {tok.symbol}
                      </Button>
                    ))}
                  </div>
                )}

                <div className="grid grid-cols-2 gap-2">
                  <Input
                    value={amount}
                    onChange={(e) => setAmount(e.target.value)}
                    placeholder={intl.formatMessage({
                      id: "cchat.wallet.amountPlaceholder",
                      defaultMessage: "Amount (e.g. 25.00)",
                    })}
                  />
                  <Input
                    value={hours}
                    onChange={(e) => setHours(e.target.value)}
                    placeholder={intl.formatMessage({
                      id: "cchat.wallet.deadlineHoursPlaceholder",
                      defaultMessage: "Deadline (hours)",
                    })}
                  />
                </div>

                <Input
                  type="password"
                  value={pin}
                  onChange={(e) => setPin(e.target.value)}
                  placeholder={intl.formatMessage({
                    id: "cchat.wallet.pinSignEscrowPlaceholder",
                    defaultMessage: "Your PIN (to sign QR / derive code)",
                  })}
                />
              </>
            ) : (
              <Input
                value={orderIdInput}
                onChange={(e) => setOrderIdInput(e.target.value.replace(/\D/g, ""))}
                inputMode="numeric"
                placeholder={intl.formatMessage({
                  id: "cchat.escrow.orderIdPlaceholder",
                  defaultMessage: "On-chain Order ID (e.g. 1)",
                })}
              />
            )}

            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                disabled={submitting}
                onClick={() => onOpenChange(false)}
              >
                {intl.formatMessage(common.cancel)}
              </Button>
              <Button
                type="submit"
                disabled={
                  submitting ||
                  !escrowConfigured ||
                  (mode === "offer" && pin.trim().length < 4)
                }
              >
                {submitting && <Loader2 className="size-4 mr-1.5 animate-spin" />}
                <FormattedMessage
                  id="cchat.escrow.sendToChatButton"
                  defaultMessage="Send to Chat"
                />
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
