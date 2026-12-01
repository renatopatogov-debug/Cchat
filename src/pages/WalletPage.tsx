import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowUpRight,
  Bell,
  Bluetooth,
  Camera,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  KeyRound,
  Loader2,
  QrCode,
  RefreshCw,
  Send,
  Settings,
  Settings2,
  ShieldCheck,
  Upload,
  Wallet,
  X,
} from "lucide-react";
import { nip19 } from "nostr-tools";
import { useCallback, useContext, useEffect, useMemo, useRef, useState, type ChangeEvent } from "react";
import { useNavigate } from "react-router-dom";

import { EscrowOrderCard } from "@/components/chat/EscrowOrderCard";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PillTabs, type PillTab } from "@/components/ui/pill-tabs";
import { QRCodeCanvas } from "@/components/ui/qrcode";
import { useCurrentUser } from "@/hooks/useCurrentUser";
import { useEscrowExecutor } from "@/hooks/useEscrowExecutor";
import { toast } from "@/hooks/useToast";
import { common, FormattedMessage, useIntl } from "@/i18n";
import { unwrapEscrowScanInput } from "@/lib/chatEscrow";
import { downloadBinaryFile, savedDescription } from "@/lib/downloadFile";
import { SettingsOverlayContext } from "@/lib/settingsOverlay";
import {
  SUPPORTED_CHAINS,
  escrowService,
  type EscrowOfferQr,
  type Hex,
} from "@/services/escrowService";
import {
  meshOutboxService,
  type QueuedMeshEscrowItem,
} from "@/services/meshOutboxService";
import {
  walletService,
  type EvmWalletSummary,
  type SecretStrength,
  type TransferAsset,
  type TransferFeeEstimate,
  type TxReceiptSummary,
} from "@/services/walletService";

type WalletTabId = "balance" | "escrow" | "backup";

interface BarcodeDetectorLike {
  detect(source: HTMLVideoElement): Promise<Array<{ rawValue?: string }>>;
}

function getBarcodeDetectorCtor(): (new (opts: { formats: string[] }) => BarcodeDetectorLike) | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as {
    BarcodeDetector?: new (opts: { formats: string[] }) => BarcodeDetectorLike;
  };
  return w.BarcodeDetector ?? null;
}

function SecretStrengthMeter({
  value,
  strength,
  kind,
}: {
  value: string;
  strength: SecretStrength;
  kind: "pin" | "password";
}) {
  if (!value.trim()) return null;

  const barColors = [
    strength.score >= 1 ? (strength.score === 1 ? "bg-amber-500" : "bg-emerald-500") : "bg-destructive",
    strength.score >= 2 ? "bg-emerald-500" : "bg-muted",
    strength.score >= 3 ? "bg-emerald-500" : "bg-muted",
  ];

  return (
    <div className="space-y-1">
      <div className="grid grid-cols-3 gap-1">
        {barColors.map((cls, idx) => (
          <div key={idx} className={`h-1 rounded-full transition-colors ${cls}`} />
        ))}
      </div>
      <p className={`text-[11px] ${strength.meetsPolicy ? "text-muted-foreground" : "text-destructive"}`}>
        {!strength.meetsPolicy ? (
          strength.reason === "repeated" ? (
            <FormattedMessage
              id="cchat.wallet.strengthRepeated"
              defaultMessage="Avoid repeating the same character."
            />
          ) : strength.reason === "sequential" ? (
            <FormattedMessage
              id="cchat.wallet.strengthSequential"
              defaultMessage="Avoid simple sequences like 123456."
            />
          ) : kind === "pin" ? (
            <FormattedMessage
              id="cchat.wallet.strengthPinShort"
              defaultMessage="Use at least 6 characters."
            />
          ) : (
            <FormattedMessage
              id="cchat.wallet.strengthPasswordShort"
              defaultMessage="Use at least 8 characters."
            />
          )
        ) : strength.score === 3 ? (
          <FormattedMessage id="cchat.wallet.strengthStrong" defaultMessage="Strong protection" />
        ) : strength.score === 2 ? (
          <FormattedMessage id="cchat.wallet.strengthFair" defaultMessage="Good protection" />
        ) : (
          <FormattedMessage
            id="cchat.wallet.strengthBasic"
            defaultMessage="Acceptable — longer with letters & numbers is stronger."
          />
        )}
      </p>
    </div>
  );
}

function QrCameraScanner({
  onDetected,
  onClose,
}: {
  onDetected: (raw: string) => void;
  onClose: () => void;
}) {
  const intl = useIntl();
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [camError, setCamError] = useState<string | null>(null);

  useEffect(() => {
    const DetectorCtor = getBarcodeDetectorCtor();
    if (!DetectorCtor || !navigator.mediaDevices?.getUserMedia) {
      setCamError(
        intl.formatMessage({
          id: "cchat.wallet.qrScannerUnsupported",
          defaultMessage: "Native scanner unavailable in this browser; paste the JSON payload below.",
        }),
      );
      return;
    }

    let active = true;
    let stream: MediaStream | null = null;
    let rafId = 0;
    const detector = new DetectorCtor({ formats: ["qr_code"] });

    (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: "environment" },
          audio: false,
        });
        if (!active) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play();
        }

        const scanFrame = async () => {
          if (!active) return;
          if (videoRef.current && videoRef.current.readyState >= 2) {
            try {
              const codes = await detector.detect(videoRef.current);
              const hit = codes.find((c) => typeof c.rawValue === "string" && c.rawValue.length > 0);
              if (hit?.rawValue) {
                onDetected(hit.rawValue);
                return;
              }
            } catch {
              // ignora frame intermediário
            }
          }
          rafId = requestAnimationFrame(() => void scanFrame());
        };

        rafId = requestAnimationFrame(() => void scanFrame());
      } catch (e) {
        if (active) {
          setCamError(
            e instanceof Error
              ? e.message
              : intl.formatMessage({
                  id: "cchat.wallet.cameraDenied",
                  defaultMessage: "Camera permission denied.",
                }),
          );
        }
      }
    })();

    return () => {
      active = false;
      if (rafId) cancelAnimationFrame(rafId);
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, [intl, onDetected]);

  return (
    <div className="rounded-xl border border-border bg-muted/40 p-3 space-y-2">
      <div className="flex items-center justify-between">
        <span className="text-xs font-medium">
          <FormattedMessage
            id="cchat.wallet.pointCameraHint"
            defaultMessage="Point camera at the QR v2 code"
          />
        </span>
        <Button type="button" size="icon" variant="ghost" onClick={onClose}>
          <X className="size-4" />
        </Button>
      </div>
      {camError ? (
        <p className="text-xs text-destructive">{camError}</p>
      ) : (
        <video
          ref={videoRef}
          playsInline
          muted
          className="w-full max-h-60 rounded-lg bg-black object-cover"
        />
      )}
    </div>
  );
}

export function WalletPage() {
  const intl = useIntl();
  const navigate = useNavigate();
  const settings = useContext(SettingsOverlayContext);
  const { user } = useCurrentUser();
  const [chainId, setChainId] = useState<number>(8453);
  const [activeTab, setActiveTab] = useState<WalletTabId>("balance");
  const [overrideVersion, setOverrideVersion] = useState(0);
  const [walletSummary, setWalletSummary] = useState<EvmWalletSummary | null>(null);

  // Setup / PIN / Backup & Troca de PIN
  const [pin, setPin] = useState("");
  const [nsecInput, setNsecInput] = useState("");
  const [restoreJson, setRestoreJson] = useState("");
  const [restorePwd, setRestorePwd] = useState("");
  const [backupUnlockPin, setBackupUnlockPin] = useState("");
  const [backupPassword, setBackupPassword] = useState("");
  const [oldPinInput, setOldPinInput] = useState("");
  const [newPinInput, setNewPinInput] = useState("");
  const restoreFileInputRef = useRef<HTMLInputElement | null>(null);

  // Saldos (ETH nativo para gás + tokens ERC-20)
  const [ethRawBalance, setEthRawBalance] = useState<bigint | null>(null);
  const [tokenRawBalances, setTokenRawBalances] = useState<Record<string, bigint>>({});
  const [balances, setBalances] = useState<Record<string, string>>({});
  const [loadingBalances, setLoadingBalances] = useState(false);

  // Envio de ativos (S10c)
  const [selectedAssetKey, setSelectedAssetKey] = useState<string>("ETH");
  const [sendTo, setSendTo] = useState("");
  const [sendAmount, setSendAmount] = useState("");
  const [sendPin, setSendPin] = useState("");
  const [feeEstimate, setFeeEstimate] = useState<TransferFeeEstimate | null>(null);
  const [estimatingFee, setEstimatingFee] = useState(false);
  const [sendingTx, setSendingTx] = useState(false);
  const [lastTx, setLastTx] = useState<{
    hash: Hex;
    explorerUrl: string;
    receipt: TxReceiptSummary | null;
  } | null>(null);

  // Configuração Base Sepolia (Remix deploy)
  const initialOv = useMemo(() => escrowService.getTestnetOverride(), []);
  const [testnetEscrowInput, setTestnetEscrowInput] = useState<string>(
    initialOv?.escrowAddress ?? "",
  );
  const [testnetTokenInput, setTestnetTokenInput] = useState<string>(
    initialOv?.mockTokenAddress ?? "",
  );

  // Vendedor: Gerar QR v2 de oferta
  const [offerAmount, setOfferAmount] = useState("25.00");
  const [offerHours, setOfferHours] = useState("48");
  const [generatedOffer, setGeneratedOffer] = useState<EscrowOfferQr | null>(null);

  // Comprador / Leitor: Validar QR v2 (câmera ou texto)
  const [cameraOpen, setCameraOpen] = useState(false);
  const [scannedInput, setScannedInput] = useState("");
  const [scanStatus, setScanStatus] = useState<string | null>(null);
  const [validatedOffer, setValidatedOffer] = useState<EscrowOfferQr | null>(null);
  const [previewOrderId, setPreviewOrderId] = useState("1");
  const [derivedPreview, setDerivedPreview] = useState<{
    code: string;
    salt: Hex;
    commitment: Hex;
  } | null>(null);

  // Fila persistente Bluetooth Mesh
  const [meshItems, setMeshItems] = useState<QueuedMeshEscrowItem[]>([]);

  const { chain, tokens: chainTokens } = useMemo(
    () => {
      void overrideVersion;
      return escrowService.resolveActiveChainAndTokens(chainId);
    },
    [chainId, overrideVersion],
  );

  const sendAssetOptions = useMemo<TransferAsset[]>(
    () => [
      { kind: "native", symbol: "ETH", decimals: 18 },
      ...chainTokens.map((tok) => ({
        kind: "erc20" as const,
        address: tok.address,
        symbol: tok.symbol,
        decimals: tok.decimals,
      })),
    ],
    [chainTokens],
  );

  const activeSendAsset = useMemo(
    () =>
      sendAssetOptions.find((a) => a.symbol === selectedAssetKey) ??
      sendAssetOptions[0],
    [selectedAssetKey, sendAssetOptions],
  );

  useEffect(() => {
    setFeeEstimate(null);
  }, [chainId, selectedAssetKey, sendTo, sendAmount]);

  const loadWalletAndQueue = useCallback(async () => {
    if (!user) return;
    const summary = await walletService.getStoredSummary(user.pubkey);
    setWalletSummary(summary);
    const items = await meshOutboxService.listAll();
    setMeshItems(items);
  }, [user]);

  useEffect(() => {
    void loadWalletAndQueue();
  }, [loadWalletAndQueue]);

  const refreshBalances = useCallback(async () => {
    if (!walletSummary) return;
    setLoadingBalances(true);
    try {
      const next: Record<string, string> = {};
      const nextRaw: Record<string, bigint> = {};
      try {
        const ethRaw = await walletService.fetchNativeBalance(chain.rpcUrls[0], walletSummary.address);
        setEthRawBalance(ethRaw);
        next.ETH = escrowService.formatTokenAmount(ethRaw, 18, 6);
      } catch {
        setEthRawBalance(null);
        next.ETH = "—";
      }

      for (const tok of chainTokens) {
        try {
          const raw = await walletService.fetchTokenBalance(
            chain.rpcUrls[0],
            tok.address,
            walletSummary.address,
          );
          nextRaw[tok.symbol] = raw;
          next[tok.symbol] = escrowService.formatTokenAmount(raw, tok.decimals);
        } catch {
          next[tok.symbol] = "—";
        }
      }
      setTokenRawBalances(nextRaw);
      setBalances(next);
    } finally {
      setLoadingBalances(false);
    }
  }, [walletSummary, chain, chainTokens]);

  useEffect(() => {
    void refreshBalances();
  }, [refreshBalances]);

  // Acompanha confirmação da última transação enviada até minerar
  useEffect(() => {
    if (!lastTx || lastTx.receipt) return;
    let active = true;
    const poll = async () => {
      try {
        const rec = await walletService.fetchTransactionReceipt(chain.rpcUrls[0], lastTx.hash);
        if (!active || !rec) return;
        setLastTx((prev) => (prev && prev.hash === lastTx.hash ? { ...prev, receipt: rec } : prev));
        void refreshBalances();
      } catch {
        // segue tentando até o próximo tick
      }
    };
    const timer = window.setInterval(() => void poll(), 4000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [lastTx, chain.rpcUrls, refreshBalances]);

  const createPinStrength = useMemo(() => walletService.evaluatePinStrength(pin), [pin]);
  const backupPwdStrength = useMemo(
    () => walletService.evaluateBackupPasswordStrength(backupPassword),
    [backupPassword],
  );
  const newPinStrength = useMemo(() => walletService.evaluatePinStrength(newPinInput), [newPinInput]);
  const sendPinStrength = useMemo(() => walletService.evaluatePinStrength(sendPin), [sendPin]);

  const { executeCalldata, payOffer, busyAction: escrowBusy, pinDialog } = useEscrowExecutor(
    chainId,
    pin,
  );
  const [flushingMesh, setFlushingMesh] = useState(false);

  const walletTabs: readonly PillTab<WalletTabId>[] = useMemo(
    () => [
      {
        id: "balance",
        label: intl.formatMessage({ id: "cchat.wallet.tabBalance", defaultMessage: "Balance" }),
        icon: Wallet,
      },
      {
        id: "escrow",
        label: intl.formatMessage({ id: "cchat.wallet.tabEscrow", defaultMessage: "Escrow" }),
        icon: QrCode,
      },
      {
        id: "backup",
        label: intl.formatMessage({ id: "cchat.wallet.tabBackup", defaultMessage: "Backup" }),
        icon: ShieldCheck,
      },
    ],
    [intl],
  );

  const handleSaveTestnetConfig = () => {
    if (
      !escrowService.isValidAddress(testnetEscrowInput) ||
      !escrowService.isValidAddress(testnetTokenInput)
    ) {
      toast({
        title: intl.formatMessage({
          id: "cchat.wallet.invalidAddressTitle",
          defaultMessage: "Invalid address",
        }),
        description: intl.formatMessage({
          id: "cchat.wallet.invalidAddressBody",
          defaultMessage: "Enter both 0x… addresses generated in Remix (DeliveryEscrow and MockBRZ).",
        }),
        variant: "destructive",
      });
      return;
    }
    escrowService.saveTestnetOverride({
      escrowAddress: testnetEscrowInput,
      mockTokenAddress: testnetTokenInput,
      mockTokenDecimals: 18,
    });
    setOverrideVersion((v) => v + 1);
    toast({
      title: intl.formatMessage({
        id: "cchat.wallet.testnetSaved",
        defaultMessage: "Base Sepolia addresses saved!",
      }),
    });
  };

  const handleCreateWallet = async () => {
    if (!user) return;
    try {
      const created = nsecInput.trim()
        ? await walletService.createDerivedFromNsec(user.pubkey, nsecInput.trim(), pin, {
            strictPin: true,
          })
        : await walletService.createEncrypted(user.pubkey, pin, { strictPin: true });
      setWalletSummary(created);
      setPin("");
      setNsecInput("");
      toast({
        title: intl.formatMessage({
          id: "cchat.wallet.walletReadyTitle",
          defaultMessage: "Wallet ready",
        }),
        description:
          created.mode === "nsec-derived"
            ? intl.formatMessage({
                id: "cchat.wallet.walletReadyDerived",
                defaultMessage: "Derived from your nsec (automatically recoverable with your Nostr key).",
              })
            : intl.formatMessage(
                {
                  id: "cchat.wallet.walletReadyLocal",
                  defaultMessage: "Address {prefix}… saved with AES-GCM.",
                },
                { prefix: created.address.slice(0, 10) },
              ),
      });
    } catch (e) {
      toast({
        title: intl.formatMessage({
          id: "cchat.wallet.createErrorTitle",
          defaultMessage: "Failed to create wallet",
        }),
        description: e instanceof Error ? e.message : String(e),
        variant: "destructive",
      });
    }
  };

  const handleExportBackup = async (asFile: boolean) => {
    if (!user || !walletSummary) return;
    try {
      const backup = await walletService.exportEncryptedBackup(
        user.pubkey,
        backupUnlockPin,
        backupPassword,
        { requireDistinctPassword: true },
      );
      if (asFile) {
        const filename = `cchat-wallet-backup-${walletSummary.address.slice(2, 10)}.json`;
        const location = await downloadBinaryFile(
          filename,
          new TextEncoder().encode(backup),
          "application/json",
        );
        toast({
          title: intl.formatMessage({
            id: "cchat.wallet.backupFileSavedTitle",
            defaultMessage: "Encrypted backup file saved",
          }),
          description: savedDescription(location),
        });
      } else {
        await navigator.clipboard?.writeText(backup);
        toast({
          title: intl.formatMessage({
            id: "cchat.wallet.backupCopiedTitle",
            defaultMessage: "Encrypted backup copied",
          }),
          description: intl.formatMessage({
            id: "cchat.wallet.backupCopiedBody",
            defaultMessage: "Keep this JSON in a safe place. It requires your backup password to restore.",
          }),
        });
      }
      setBackupUnlockPin("");
      setBackupPassword("");
    } catch (e) {
      toast({
        title: intl.formatMessage({
          id: "cchat.wallet.backupFailedTitle",
          defaultMessage: "Backup failed",
        }),
        description: e instanceof Error ? e.message : String(e),
        variant: "destructive",
      });
    }
  };

  const handleRestoreFilePick = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    try {
      const text = await file.text();
      setRestoreJson(text.trim());
    } catch {
      toast({
        title: intl.formatMessage({
          id: "cchat.wallet.restoreErrorTitle",
          defaultMessage: "Failed to restore",
        }),
        variant: "destructive",
      });
    }
  };

  const handleRestoreBackup = async () => {
    if (!user) return;
    try {
      const restored = await walletService.restoreFromBackup(
        user.pubkey,
        restoreJson,
        restorePwd,
        pin,
        { strictPin: true },
      );
      setWalletSummary(restored);
      setRestoreJson("");
      setRestorePwd("");
      setPin("");
      setActiveTab("balance");
      toast({
        title: intl.formatMessage({
          id: "cchat.wallet.restoredTitle",
          defaultMessage: "Wallet restored",
        }),
        description: restored.address,
      });
    } catch (e) {
      toast({
        title: intl.formatMessage({
          id: "cchat.wallet.restoreErrorTitle",
          defaultMessage: "Failed to restore",
        }),
        description: e instanceof Error ? e.message : String(e),
        variant: "destructive",
      });
    }
  };

  const handleChangePin = async () => {
    if (!user) return;
    try {
      await walletService.changePin(user.pubkey, oldPinInput, newPinInput);
      setOldPinInput("");
      setNewPinInput("");
      toast({
        title: intl.formatMessage({
          id: "cchat.wallet.pinChangedTitle",
          defaultMessage: "PIN updated",
        }),
      });
    } catch (e) {
      toast({
        title: intl.formatMessage({
          id: "cchat.wallet.pinChangeFailedTitle",
          defaultMessage: "Couldn't change PIN",
        }),
        description: e instanceof Error ? e.message : String(e),
        variant: "destructive",
      });
    }
  };

  const handleEstimateTransfer = async () => {
    if (!walletSummary) return;
    setEstimatingFee(true);
    try {
      const amount = escrowService.parseTokenAmount(sendAmount, activeSendAsset.decimals);
      const est = await walletService.estimateTransfer({
        rpcUrl: chain.rpcUrls[0],
        from: walletSummary.address,
        to: sendTo.trim(),
        asset: activeSendAsset,
        amount,
      });
      setFeeEstimate(est);
    } catch (e) {
      setFeeEstimate(null);
      toast({
        title: intl.formatMessage({
          id: "cchat.wallet.estimateFailedTitle",
          defaultMessage: "Could not estimate fee",
        }),
        description: e instanceof Error ? e.message : String(e),
        variant: "destructive",
      });
    } finally {
      setEstimatingFee(false);
    }
  };

  const handleSendTransfer = async () => {
    if (!user || !walletSummary) return;
    setSendingTx(true);
    try {
      const amount = escrowService.parseTokenAmount(sendAmount, activeSendAsset.decimals);
      const res = await walletService.sendTransfer({
        rpcUrl: chain.rpcUrls[0],
        chainId,
        nostrPubkey: user.pubkey,
        pin: sendPin,
        to: sendTo.trim(),
        asset: activeSendAsset,
        amount,
        requireStrongPin: true,
      });
      setLastTx({
        hash: res.txHash,
        explorerUrl: `${chain.explorerUrl}/tx/${res.txHash}`,
        receipt: null,
      });
      setSendAmount("");
      setSendPin("");
      setFeeEstimate(null);
      toast({
        title: intl.formatMessage({
          id: "cchat.wallet.txSentTitle",
          defaultMessage: "Transaction submitted",
        }),
        description: res.txHash,
      });
      void refreshBalances();
    } catch (e) {
      toast({
        title: intl.formatMessage({
          id: "cchat.wallet.txFailedTitle",
          defaultMessage: "Transfer failed",
        }),
        description: e instanceof Error ? e.message : String(e),
        variant: "destructive",
      });
    } finally {
      setSendingTx(false);
    }
  };

  const handleFillMaxSend = () => {
    if (activeSendAsset.kind === "native") {
      if (ethRawBalance === null) return;
      const reserve = feeEstimate ? feeEstimate.estimatedFeeWei : 200_000_000_000_000n;
      const spendable = ethRawBalance > reserve ? ethRawBalance - reserve : 0n;
      setSendAmount(escrowService.formatTokenAmount(spendable, 18, 6));
      return;
    }
    const raw = tokenRawBalances[activeSendAsset.symbol];
    if (raw === undefined) return;
    setSendAmount(escrowService.formatTokenAmount(raw, activeSendAsset.decimals, activeSendAsset.decimals === 6 ? 6 : 4).replace(/\.?0+$/, "") || "0");
  };

  const handleGenerateOfferQr = async () => {
    if (!user || !walletSummary) return;
    const primaryToken = chainTokens[0];
    if (!primaryToken) {
      toast({
        title: intl.formatMessage({
          id: "cchat.wallet.noTokenTitle",
          defaultMessage: "No token configured on this network",
        }),
        description: intl.formatMessage({
          id: "cchat.wallet.noTokenBody",
          defaultMessage: "If you are on Base Sepolia, fill in the Remix addresses in the Backup tab.",
        }),
        variant: "destructive",
      });
      return;
    }
    if (chain.escrowAddress === "0x0000000000000000000000000000000000000000") {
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
    try {
      const priv = await walletService.unlockPrivateKey(user.pubkey, pin, { cacheSession: true });
      try {
        const now = Math.floor(Date.now() / 1000);
        const hours = Math.max(1, Number(offerHours) || 48);
        const minor = escrowService.parseTokenAmount(offerAmount, primaryToken.decimals);
        const signed = escrowService.signOffer(
          {
            v: 2,
            type: "escrow-offer",
            chainId,
            escrow: chain.escrowAddress,
            token: primaryToken.address,
            tokenSymbol: primaryToken.symbol,
            decimals: primaryToken.decimals,
            amount: minor.toString(),
            seller: walletSummary.address,
            sellerNpub: nip19.npubEncode(user.pubkey),
            arbiter: "0x0000000000000000000000000000000000000000",
            deadline: now + hours * 3600,
            exp: now + 900,
          },
          priv,
        );
        setGeneratedOffer(signed);
      } finally {
        priv.fill(0);
      }
    } catch (e) {
      toast({
        title: intl.formatMessage({
          id: "cchat.wallet.pinToSignTitle",
          defaultMessage: "Enter your PIN to sign the offer",
        }),
        description: e instanceof Error ? e.message : String(e),
        variant: "destructive",
      });
    }
  };

  const handlePayValidatedOffer = async () => {
    if (!validatedOffer) return;
    try {
      const res = await payOffer(validatedOffer);
      if (!res) return;
      setDerivedPreview(res.buyerSecret);
      if (res.orderId !== null) {
        setPreviewOrderId(res.orderId.toString());
      }
      await loadWalletAndQueue();
      void refreshBalances();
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

  const handleFlushMeshQueue = async () => {
    if (!user) return;
    if (!walletService.hasSessionKey(user.pubkey) && pin.trim().length < 4) {
      toast({
        title: intl.formatMessage({
          id: "cchat.wallet.unlockToFlushTitle",
          defaultMessage: "Enter your PIN to settle the offline queue",
        }),
        description: intl.formatMessage({
          id: "cchat.wallet.unlockToFlushBody",
          defaultMessage: "Type your wallet PIN in the Escrow PIN field above, then tap Settle Queue.",
        }),
        variant: "destructive",
      });
      return;
    }
    setFlushingMesh(true);
    try {
      if (!walletService.hasSessionKey(user.pubkey)) {
        await walletService.unlockSession(user.pubkey, pin);
      }
      const res = await meshOutboxService.flush((pkt) =>
        meshOutboxService.submitPacket(user.pubkey, pkt),
      );
      await loadWalletAndQueue();
      void refreshBalances();
      toast({
        title: intl.formatMessage(
          {
            id: "cchat.wallet.meshFlushedTitle",
            defaultMessage: "Queue processed: {submitted} sent, {failed} failed",
          },
          { submitted: res.submitted, failed: res.failed },
        ),
        variant: res.failed > 0 ? "destructive" : "default",
      });
    } catch (e) {
      toast({
        title: intl.formatMessage({
          id: "cchat.wallet.meshFlushErrorTitle",
          defaultMessage: "Failed to settle offline queue",
        }),
        description: e instanceof Error ? e.message : String(e),
        variant: "destructive",
      });
    } finally {
      setFlushingMesh(false);
    }
  };

  const validateRawPayload = useCallback(
    async (rawText: string) => {
      setValidatedOffer(null);
      setDerivedPreview(null);

      const trimmed = rawText.trim();
      if (!trimmed) return;

      const delivery = escrowService.parseDeliveryConfirmQr(trimmed);
      if (delivery.ok) {
        await meshOutboxService.enqueue({
          kind: "confirm-delivery",
          chainId: delivery.payload.chainId,
          escrow: delivery.payload.escrow as Hex,
          orderId: delivery.payload.orderId,
          code: delivery.payload.code,
          salt: delivery.payload.salt as Hex,
        });
        await loadWalletAndQueue();
        setScanStatus(
          intl.formatMessage(
            {
              id: "cchat.wallet.qrDeliveryValidated",
              defaultMessage: "Delivery QR #{id} validated and saved to persistent settlement queue.",
            },
            { id: delivery.payload.orderId },
          ),
        );
        return;
      }

      const offerRes = escrowService.parseAndValidateOffer(unwrapEscrowScanInput(trimmed), {
        expectedChainId: chainId,
      });
      if (offerRes.ok) {
        setValidatedOffer(offerRes.offer);
        setScanStatus(
          intl.formatMessage(
            {
              id: "cchat.wallet.qrOfferValid",
              defaultMessage: "Valid offer: {amount} {symbol}",
            },
            {
              amount: escrowService.formatTokenAmount(
                BigInt(offerRes.offer.amount),
                offerRes.token.decimals,
              ),
              symbol: offerRes.token.symbol,
            },
          ),
        );
        if (user && pin.length >= 4) {
          try {
            const priv = await walletService.unlockPrivateKey(user.pubkey, pin, { cacheSession: true });
            try {
              const seed = escrowService.canonicalOrderSeed({
                chainId: offerRes.offer.chainId,
                escrow: offerRes.offer.escrow,
                seller: offerRes.offer.seller,
                token: offerRes.offer.token,
                amount: offerRes.offer.amount,
                deliveryDeadline: offerRes.offer.deadline,
              });
              setDerivedPreview(escrowService.deriveOrderSecret(priv, seed));
            } finally {
              priv.fill(0);
            }
          } catch {
            // PIN ainda não digitado
          }
        }
        return;
      }

      setScanStatus(
        intl.formatMessage(
          {
            id: "cchat.wallet.qrRejected",
            defaultMessage: "Rejected: {reason}",
          },
          { reason: offerRes.reason },
        ),
      );
    },
    [chainId, intl, loadWalletAndQueue, pin, user],
  );

  const testnetNeedsSetup =
    chainId === 84532 && chain.escrowAddress === "0x0000000000000000000000000000000000000000";

  return (
    <div className="flex flex-1 flex-col min-h-0 bg-background safe-area-top">
      <header className="relative h-12 touch:h-[3.25rem] mx-gutter mt-1 sidebar:mt-3 px-2 sidebar:px-3 flex items-center gap-2 shrink-0 rounded-2xl bg-chrome">
        <div className="size-8 rounded-xl bg-primary/15 text-primary flex items-center justify-center shrink-0">
          <Wallet className="size-4" />
        </div>
        <h1 className="min-w-0 flex-1 text-sm font-semibold truncate leading-tight">
          <FormattedMessage
            id="cchat.wallet.title"
            defaultMessage="Wallet & Deliveries (BRZ)"
          />
        </h1>
        <Button
          type="button"
          size="icon"
          variant="ghost"
          className="rounded-full size-8 touch:size-10 shrink-0 sidebar:hidden"
          aria-label={intl.formatMessage({
            id: "cchat.nav.notifications",
            defaultMessage: "Notifications",
          })}
          onClick={() => navigate("/notifications")}
        >
          <Bell className="size-4" />
        </Button>
        <Button
          type="button"
          size="icon"
          variant="ghost"
          className="rounded-full size-8 touch:size-10 shrink-0 sidebar:hidden"
          aria-label={intl.formatMessage(common.settings)}
          onClick={() => settings.show()}
        >
          <Settings className="size-4" />
        </Button>
      </header>

      <div className="flex-1 min-h-0 overflow-y-auto px-4 pt-3 pb-8 md:p-6 sidebar:pb-6 space-y-5">
        <div className="max-w-3xl mx-auto space-y-5">
          {/* Subtítulo e Seletor de Rede */}
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <p className="text-xs text-muted-foreground">
              <FormattedMessage
                id="cchat.wallet.subtitle"
                defaultMessage="Non-custodial • On-chain escrow with delivery code • QR v2"
              />
            </p>
            <div className="flex flex-wrap gap-2">
              {Object.values(SUPPORTED_CHAINS).map((c) => (
                <Button
                  key={c.chainId}
                  type="button"
                  size="sm"
                  variant={chainId === c.chainId ? "default" : "outline"}
                  onClick={() => setChainId(c.chainId)}
                >
                  {c.name}
                </Button>
              ))}
            </div>
          </div>

          {/* Setup inicial ou Fluxo em Abas */}
          {!walletSummary ? (
            <div className="rounded-xl border border-border bg-card p-5 space-y-4">
              <div className="flex items-center gap-2">
                <KeyRound className="size-5 text-primary" />
                <h2 className="font-semibold">
                  <FormattedMessage
                    id="cchat.wallet.setupTitle"
                    defaultMessage="Create or Restore Local Crypto Wallet"
                  />
                </h2>
              </div>
              <p className="text-xs text-muted-foreground">
                <FormattedMessage
                  id="cchat.wallet.setupBody"
                  defaultMessage="Your key never leaves this device and is encrypted with AES-GCM + Keystore. Optionally enter your {nsec} to derive a wallet deterministically linked to your Nostr account."
                  values={{ nsec: <code>nsec</code> }}
                />
              </p>
              <Input
                type="password"
                value={nsecInput}
                onChange={(e) => setNsecInput(e.target.value)}
                placeholder={intl.formatMessage({
                  id: "cchat.wallet.nsecPlaceholder",
                  defaultMessage: "Optional: your nsec1... (for automatic Nostr key recovery)",
                })}
              />
              <div className="space-y-2">
                <div className="flex flex-wrap gap-2">
                  <Input
                    type="password"
                    value={pin}
                    onChange={(e) => setPin(e.target.value)}
                    placeholder={intl.formatMessage({
                      id: "cchat.wallet.createPinStrongPlaceholder",
                      defaultMessage: "Create strong PIN (min. 6 characters)",
                    })}
                    className="max-w-xs"
                  />
                  <Button
                    type="button"
                    disabled={!createPinStrength.meetsPolicy}
                    onClick={() => void handleCreateWallet()}
                  >
                    {nsecInput.trim() ? (
                      <FormattedMessage
                        id="cchat.wallet.deriveButton"
                        defaultMessage="Derive from my nsec"
                      />
                    ) : (
                      <FormattedMessage
                        id="cchat.wallet.createButton"
                        defaultMessage="Create New Wallet"
                      />
                    )}
                  </Button>
                </div>
                <SecretStrengthMeter value={pin} strength={createPinStrength} kind="pin" />
              </div>

              <div className="pt-3 border-t border-border space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-xs font-medium">
                    <FormattedMessage
                      id="cchat.wallet.restoreHeading"
                      defaultMessage="Or restore encrypted backup:"
                    />
                  </p>
                  <input
                    ref={restoreFileInputRef}
                    type="file"
                    accept=".json,application/json"
                    className="hidden"
                    onChange={(ev) => void handleRestoreFilePick(ev)}
                  />
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={() => restoreFileInputRef.current?.click()}
                  >
                    <Upload className="size-3.5 mr-1.5" />
                    <FormattedMessage
                      id="cchat.wallet.importBackupFile"
                      defaultMessage="Import .json file"
                    />
                  </Button>
                </div>
                <Input
                  value={restoreJson}
                  onChange={(e) => setRestoreJson(e.target.value)}
                  placeholder={intl.formatMessage({
                    id: "cchat.wallet.restoreJsonPlaceholder",
                    defaultMessage: "Paste backup JSON or import .json above",
                  })}
                />
                <div className="flex flex-wrap gap-2">
                  <Input
                    type="password"
                    value={restorePwd}
                    onChange={(e) => setRestorePwd(e.target.value)}
                    placeholder={intl.formatMessage({
                      id: "cchat.wallet.restorePwdPlaceholder",
                      defaultMessage: "Backup password",
                    })}
                    className="max-w-xs"
                  />
                  <Button
                    type="button"
                    variant="outline"
                    disabled={!restoreJson.trim() || !restorePwd || !createPinStrength.meetsPolicy}
                    onClick={() => void handleRestoreBackup()}
                  >
                    <Upload className="size-4 mr-1.5" />
                    <FormattedMessage
                      id="cchat.wallet.restoreButton"
                      defaultMessage="Restore Backup"
                    />
                  </Button>
                </div>
              </div>
            </div>
          ) : (
            <>
              <PillTabs<WalletTabId>
                tabs={walletTabs}
                value={activeTab}
                onChange={setActiveTab}
                fill
              />

              {testnetNeedsSetup && activeTab !== "backup" && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/30 bg-amber-500/5 px-3.5 py-2.5 text-xs">
                  <span className="text-amber-400">
                    <FormattedMessage
                      id="cchat.wallet.testnetBanner"
                      defaultMessage="Base Sepolia contracts are not configured yet."
                    />
                  </span>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => setActiveTab("backup")}
                  >
                    <FormattedMessage
                      id="cchat.wallet.testnetOpenSettings"
                      defaultMessage="Configure in Backup & Network"
                    />
                  </Button>
                </div>
              )}

              {activeTab === "balance" && (
                <div className="space-y-4">
                  {/* Endereço & Saldos (ETH Gás + ERC-20) */}
                  <div className="rounded-xl border border-border bg-card p-5 space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <p className="text-xs text-muted-foreground">
                          {walletSummary.mode === "nsec-derived" ? (
                            <FormattedMessage
                              id="cchat.wallet.addressLabelDerived"
                              defaultMessage="Your address on {chain} (derived from nsec)"
                              values={{ chain: chain.name }}
                            />
                          ) : (
                            <FormattedMessage
                              id="cchat.wallet.addressLabelLocal"
                              defaultMessage="Your address on {chain} (local key)"
                              values={{ chain: chain.name }}
                            />
                          )}
                        </p>
                        <div className="flex items-center gap-2 mt-1">
                          <code className="text-xs md:text-sm font-mono bg-muted px-2 py-1 rounded break-all">
                            {walletSummary.address}
                          </code>
                          <Button
                            type="button"
                            size="icon"
                            variant="ghost"
                            onClick={() => {
                              void navigator.clipboard?.writeText(walletSummary.address);
                              toast({
                                title: intl.formatMessage({
                                  id: "cchat.wallet.addressCopied",
                                  defaultMessage: "Address copied",
                                }),
                              });
                            }}
                          >
                            <Copy className="size-4" />
                          </Button>
                        </div>
                      </div>
                      <Button type="button" size="sm" variant="outline" onClick={() => void refreshBalances()}>
                        <RefreshCw className={`size-4 mr-1.5 ${loadingBalances ? "animate-spin" : ""}`} />
                        <FormattedMessage
                          id="cchat.wallet.refreshBalance"
                          defaultMessage="Refresh Balance"
                        />
                      </Button>
                    </div>

                    <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
                      <div className="rounded-lg bg-muted/40 border border-border/60 p-3">
                        <p className="text-xs text-muted-foreground">
                          <FormattedMessage id="cchat.wallet.ethGasLabel" defaultMessage="ETH (Gas)" />
                        </p>
                        <p className="text-lg font-bold mt-0.5 tabular-nums">{balances.ETH ?? "0.000000"}</p>
                      </div>
                      {chainTokens.map((tok) => (
                        <div key={tok.address} className="rounded-lg bg-muted/40 border border-border/60 p-3">
                          <p className="text-xs text-muted-foreground">{tok.symbol}</p>
                          <p className="text-lg font-bold mt-0.5 tabular-nums">{balances[tok.symbol] ?? "0.00"}</p>
                        </div>
                      ))}
                      {chainTokens.length === 0 && (
                        <p className="text-xs text-muted-foreground col-span-full">
                          <FormattedMessage
                            id="cchat.wallet.testnetEmptyTokens"
                            defaultMessage="Save the Base Sepolia deploy addresses in Backup & Network to display MockBRZ balance."
                          />
                        </p>
                      )}
                    </div>

                    {ethRawBalance === 0n && (
                      <div className="flex items-start gap-2 rounded-lg border border-amber-500/30 bg-amber-500/5 p-3 text-xs text-amber-400">
                        <AlertTriangle className="size-4 shrink-0 mt-0.5" />
                        <span>
                          <FormattedMessage
                            id="cchat.wallet.zeroGasNotice"
                            defaultMessage="You have 0 ETH on {chain}. Add a small amount of ETH to pay network gas fees when sending tokens or interacting with escrow."
                            values={{ chain: chain.name }}
                          />
                        </span>
                      </div>
                    )}
                  </div>

                  {/* Receber direto via QR & Enviar On-Chain */}
                  <div className="grid md:grid-cols-2 gap-4">
                    {/* QR de Recebimento Direto */}
                    <div className="rounded-xl border border-border bg-card p-5 space-y-3 flex flex-col items-center text-center">
                      <div className="flex items-center gap-2 self-start">
                        <ArrowDownLeft className="size-5 text-emerald-500" />
                        <h2 className="font-semibold text-sm">
                          <FormattedMessage
                            id="cchat.wallet.directReceiveHeading"
                            defaultMessage="Receive Direct (ETH / Tokens)"
                          />
                        </h2>
                      </div>
                      <div className="rounded-lg bg-white p-2.5">
                        <QRCodeCanvas value={walletSummary.address} size={156} />
                      </div>
                      <p className="text-[11px] text-muted-foreground">
                        <FormattedMessage
                          id="cchat.wallet.directReceiveHint"
                          defaultMessage="Scan to send ETH, BRZ or USDC directly on {chain}."
                          values={{ chain: chain.name }}
                        />
                      </p>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="w-full"
                        onClick={() => {
                          void navigator.clipboard?.writeText(walletSummary.address);
                          toast({
                            title: intl.formatMessage({
                              id: "cchat.wallet.addressCopied",
                              defaultMessage: "Address copied",
                            }),
                          });
                        }}
                      >
                        <Copy className="size-3.5 mr-1.5" />
                        <FormattedMessage id="cchat.wallet.copyAddressButton" defaultMessage="Copy 0x Address" />
                      </Button>
                    </div>

                    {/* Enviar ETH / BRZ / USDC */}
                    <div className="rounded-xl border border-border bg-card p-5 space-y-3">
                      <div className="flex items-center gap-2">
                        <Send className="size-5 text-primary" />
                        <h2 className="font-semibold text-sm">
                          <FormattedMessage
                            id="cchat.wallet.sendHeading"
                            defaultMessage="Send ETH / Tokens"
                          />
                        </h2>
                      </div>

                      <div className="flex flex-wrap gap-1.5">
                        {sendAssetOptions.map((asset) => (
                          <Button
                            key={asset.symbol}
                            type="button"
                            size="sm"
                            variant={activeSendAsset.symbol === asset.symbol ? "default" : "outline"}
                            onClick={() => setSelectedAssetKey(asset.symbol)}
                          >
                            {asset.symbol}
                          </Button>
                        ))}
                      </div>

                      <Input
                        value={sendTo}
                        onChange={(e) => setSendTo(e.target.value)}
                        placeholder={intl.formatMessage({
                          id: "cchat.wallet.sendToPlaceholder",
                          defaultMessage: "Recipient address (0x...)",
                        })}
                      />

                      <div className="flex gap-2">
                        <Input
                          value={sendAmount}
                          onChange={(e) => setSendAmount(e.target.value)}
                          placeholder={intl.formatMessage(
                            {
                              id: "cchat.wallet.sendAmountPlaceholder",
                              defaultMessage: "Amount ({symbol})",
                            },
                            { symbol: activeSendAsset.symbol },
                          )}
                          className="flex-1"
                        />
                        <Button type="button" variant="secondary" size="sm" onClick={handleFillMaxSend}>
                          <FormattedMessage id="cchat.wallet.maxButton" defaultMessage="Max" />
                        </Button>
                      </div>

                      <div className="space-y-1.5">
                        <Input
                          type="password"
                          value={sendPin}
                          onChange={(e) => setSendPin(e.target.value)}
                          placeholder={intl.formatMessage({
                            id: "cchat.wallet.sendPinPlaceholder",
                            defaultMessage: "Wallet PIN to sign (min. 6 characters)",
                          })}
                        />
                        {sendPin.length > 0 && !sendPinStrength.meetsPolicy && (
                          <p className="text-[11px] text-amber-400">
                            <FormattedMessage
                              id="cchat.wallet.sendWeakPinHint"
                              defaultMessage="Transfers require a strong PIN (6+ chars). Upgrade in Backup if needed."
                            />
                          </p>
                        )}
                      </div>

                      {feeEstimate && (
                        <div className="rounded-lg bg-muted/50 px-3 py-2 text-xs flex items-center justify-between">
                          <span className="text-muted-foreground">
                            <FormattedMessage id="cchat.wallet.estimatedGasFee" defaultMessage="Est. network fee:" />
                          </span>
                          <span className="font-mono">
                            ~{escrowService.formatTokenAmount(feeEstimate.estimatedFeeWei, 18, 6)} ETH
                          </span>
                        </div>
                      )}

                      <div className="flex gap-2">
                        <Button
                          type="button"
                          variant="outline"
                          disabled={estimatingFee || !sendTo.trim() || !sendAmount.trim()}
                          onClick={() => void handleEstimateTransfer()}
                        >
                          {estimatingFee && <Loader2 className="size-4 mr-1.5 animate-spin" />}
                          <FormattedMessage id="cchat.wallet.estimateButton" defaultMessage="Estimate Fee" />
                        </Button>
                        <Button
                          type="button"
                          className="flex-1"
                          disabled={sendingTx || !sendTo.trim() || !sendAmount.trim() || !sendPin.trim()}
                          onClick={() => void handleSendTransfer()}
                        >
                          {sendingTx && <Loader2 className="size-4 mr-1.5 animate-spin" />}
                          <FormattedMessage
                            id="cchat.wallet.sendButton"
                            defaultMessage="Sign & Send"
                          />
                        </Button>
                      </div>

                      {lastTx && (
                        <div className="rounded-lg border border-border bg-muted/40 p-2.5 text-xs space-y-1">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-medium">
                              {!lastTx.receipt ? (
                                <FormattedMessage
                                  id="cchat.wallet.txPending"
                                  defaultMessage="Confirming on-chain…"
                                />
                              ) : lastTx.receipt.status === "success" ? (
                                <FormattedMessage
                                  id="cchat.wallet.txConfirmed"
                                  defaultMessage="Confirmed in block #{block}"
                                  values={{ block: lastTx.receipt.blockNumber.toString() }}
                                />
                              ) : (
                                <FormattedMessage
                                  id="cchat.wallet.txReverted"
                                  defaultMessage="Transaction reverted on-chain"
                                />
                              )}
                            </span>
                            <a
                              href={lastTx.explorerUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 text-primary hover:underline shrink-0"
                            >
                              <span>Explorer</span>
                              <ExternalLink className="size-3" />
                            </a>
                          </div>
                          <p className="font-mono text-[11px] truncate text-muted-foreground">{lastTx.hash}</p>
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              )}

              {activeTab === "escrow" && (
                <div className="space-y-4">
                  <div className="grid md:grid-cols-2 gap-4">
                    {/* Gerar Cobrança */}
                    <div className="rounded-xl border border-border bg-card p-5 space-y-3">
                      <div className="flex items-center gap-2">
                        <ArrowDownLeft className="size-5 text-emerald-500" />
                        <h2 className="font-semibold text-sm">
                          <FormattedMessage
                            id="cchat.wallet.receiveHeading"
                            defaultMessage="Receive with Escrow (QR v2)"
                          />
                        </h2>
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <Input
                          value={offerAmount}
                          onChange={(e) => setOfferAmount(e.target.value)}
                          placeholder={intl.formatMessage({
                            id: "cchat.wallet.amountPlaceholder",
                            defaultMessage: "Amount (e.g. 25.00)",
                          })}
                        />
                        <Input
                          value={offerHours}
                          onChange={(e) => setOfferHours(e.target.value)}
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
                      <Button type="button" className="w-full" onClick={() => void handleGenerateOfferQr()}>
                        <QrCode className="size-4 mr-1.5" />
                        <FormattedMessage
                          id="cchat.wallet.generateQrButton"
                          defaultMessage="Generate Signed QR (EIP-712)"
                        />
                      </Button>
                      {generatedOffer && (
                        <div className="flex flex-col items-center gap-2 pt-2">
                          <div className="rounded-lg bg-white p-2">
                            <QRCodeCanvas value={JSON.stringify(generatedOffer)} size={180} />
                          </div>
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            onClick={() => {
                              void navigator.clipboard?.writeText(JSON.stringify(generatedOffer));
                              toast({
                                title: intl.formatMessage({
                                  id: "cchat.wallet.qrPayloadCopied",
                                  defaultMessage: "QR v2 payload copied",
                                }),
                              });
                            }}
                          >
                            <Copy className="size-3.5 mr-1.5" />
                            <FormattedMessage
                              id="cchat.wallet.copyPayloadButton"
                              defaultMessage="Copy Payload for Chat"
                            />
                          </Button>
                        </div>
                      )}
                    </div>

                    {/* Ler / Validar QR v2 */}
                    <div className="rounded-xl border border-border bg-card p-5 space-y-3">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <ArrowUpRight className="size-5 text-primary" />
                          <h2 className="font-semibold text-sm">
                            <FormattedMessage
                              id="cchat.wallet.scanHeading"
                              defaultMessage="Scan or Paste QR v2"
                            />
                          </h2>
                        </div>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() => setCameraOpen((o) => !o)}
                        >
                          <Camera className="size-3.5 mr-1.5" />
                          {cameraOpen ? (
                            <FormattedMessage id="cchat.wallet.closeCamera" defaultMessage="Close" />
                          ) : (
                            <FormattedMessage id="cchat.wallet.openCamera" defaultMessage="Camera" />
                          )}
                        </Button>
                      </div>

                      {cameraOpen && (
                        <QrCameraScanner
                          onDetected={(raw) => {
                            setCameraOpen(false);
                            setScannedInput(raw);
                            void validateRawPayload(raw);
                          }}
                          onClose={() => setCameraOpen(false)}
                        />
                      )}

                      <Input
                        value={scannedInput}
                        onChange={(e) => setScannedInput(e.target.value)}
                        placeholder={intl.formatMessage({
                          id: "cchat.wallet.pasteQrPlaceholder",
                          defaultMessage: "Or paste the QR v2 JSON",
                        })}
                      />
                      <Button
                        type="button"
                        className="w-full"
                        onClick={() => void validateRawPayload(scannedInput)}
                      >
                        <ShieldCheck className="size-4 mr-1.5" />
                        <FormattedMessage
                          id="cchat.wallet.validateQrButton"
                          defaultMessage="Validate Whitelist & Signature"
                        />
                      </Button>
                      {scanStatus && (
                        <p className="text-xs rounded-lg bg-muted p-2.5 text-foreground">{scanStatus}</p>
                      )}
                      {validatedOffer && (
                        <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/5 p-3 text-xs space-y-2">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-semibold text-foreground">
                              {escrowService.formatTokenAmount(
                                BigInt(validatedOffer.amount),
                                validatedOffer.decimals,
                              )}{" "}
                              {validatedOffer.tokenSymbol}
                            </span>
                            <span className="font-mono text-[11px] text-muted-foreground">
                              {validatedOffer.seller.slice(0, 8)}…{validatedOffer.seller.slice(-4)}
                            </span>
                          </div>
                          {derivedPreview && (
                            <div className="space-y-1">
                              <div className="flex items-center gap-1.5 font-semibold text-emerald-500">
                                <CheckCircle2 className="size-4" />
                                <span>
                                  <FormattedMessage
                                    id="cchat.wallet.derivedCodeReady"
                                    defaultMessage="Deterministic code ready (recoverable on any device):"
                                  />
                                </span>
                              </div>
                              <p className="font-mono">
                                <FormattedMessage
                                  id="cchat.wallet.derivedCodeLine"
                                  defaultMessage="Code: {code}"
                                  values={{ code: derivedPreview.code }}
                                />
                              </p>
                              <p className="font-mono truncate">Commit: {derivedPreview.commitment}</p>
                            </div>
                          )}
                          <Button
                            type="button"
                            size="sm"
                            className="w-full"
                            disabled={escrowBusy}
                            onClick={() => void handlePayValidatedOffer()}
                          >
                            {escrowBusy ? (
                              <Loader2 className="size-4 mr-1.5 animate-spin" />
                            ) : (
                              <ShieldCheck className="size-4 mr-1.5" />
                            )}
                            <FormattedMessage
                              id="cchat.escrow.payAndLockButton"
                              defaultMessage="Pay & Lock in Escrow"
                            />
                          </Button>
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Consulta rápida de pedido on-chain */}
                  <div className="rounded-xl border border-border bg-card p-5 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <h2 className="font-semibold text-sm">
                        <FormattedMessage
                          id="cchat.wallet.lookupOrderHeading"
                          defaultMessage="Look Up On-Chain Order"
                        />
                      </h2>
                      <Input
                        value={previewOrderId}
                        onChange={(e) => setPreviewOrderId(e.target.value.replace(/\D/g, "") || "1")}
                        className="w-28"
                        placeholder="Order ID"
                      />
                    </div>
                    <EscrowOrderCard
                      chainId={chainId}
                      escrowAddress={chain.escrowAddress}
                      orderId={BigInt(previewOrderId || "1")}
                      myAddress={walletSummary.address}
                      nostrPubkey={user?.pubkey}
                      buyerSecret={derivedPreview ?? undefined}
                      onExecuteCalldata={executeCalldata}
                    />
                  </div>

                  {/* Fila Offline Bluetooth Mesh */}
                  <div className="rounded-xl border border-border bg-card p-5 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <Bluetooth className="size-5 text-sky-400" />
                        <h2 className="font-semibold text-sm">
                          <FormattedMessage
                            id="cchat.wallet.meshQueueHeading"
                            defaultMessage="Persistent Bluetooth Mesh Queue ({count})"
                            values={{ count: meshItems.length }}
                          />
                        </h2>
                      </div>
                      {meshItems.some((item) => item.status === "pending") && (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={flushingMesh}
                          onClick={() => void handleFlushMeshQueue()}
                        >
                          {flushingMesh && <Loader2 className="size-3.5 mr-1.5 animate-spin" />}
                          <FormattedMessage
                            id="cchat.wallet.settleQueueButton"
                            defaultMessage="Settle Queue"
                          />
                        </Button>
                      )}
                    </div>
                    {meshItems.length === 0 ? (
                      <p className="text-xs text-muted-foreground">
                        <FormattedMessage
                          id="cchat.wallet.meshQueueEmpty"
                          defaultMessage="No pending delivery or deadline-extension packets on disk."
                        />
                      </p>
                    ) : (
                      <div className="space-y-2">
                        {meshItems.map((item) => (
                          <div
                            key={item.dedupKey}
                            className="flex items-center justify-between rounded-lg bg-muted/40 p-2.5 text-xs"
                          >
                            <div>
                              <p className="font-medium">
                                <FormattedMessage
                                  id="cchat.wallet.meshQueueItemTitle"
                                  defaultMessage="{kind} • Order #{id}"
                                  values={{ kind: item.packet.kind, id: item.packet.orderId }}
                                />
                              </p>
                              <p className="text-muted-foreground">
                                <FormattedMessage
                                  id="cchat.wallet.meshQueueItemStatus"
                                  defaultMessage="Status: {status}"
                                  values={{ status: item.status }}
                                />
                              </p>
                            </div>
                            <code className="text-[11px]">
                              {item.txHash ??
                                intl.formatMessage({
                                  id: "cchat.wallet.awaitingNetwork",
                                  defaultMessage: "awaiting network",
                                })}
                            </code>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              )}

              {activeTab === "backup" && (
                <div className="space-y-4">
                  {/* Exportar Backup Cifrado com Senha Separada + Download .json */}
                  <div className="rounded-xl border border-border bg-card p-5 space-y-3">
                    <div className="flex items-center gap-2">
                      <Download className="size-5 text-primary" />
                      <h2 className="font-semibold text-sm">
                        <FormattedMessage
                          id="cchat.wallet.exportHeading"
                          defaultMessage="Export Encrypted Backup (.json)"
                        />
                      </h2>
                    </div>
                    <p className="text-xs text-muted-foreground">
                      <FormattedMessage
                        id="cchat.wallet.exportDescription"
                        defaultMessage="Protect your exported file with an exclusive backup password different from your daily unlock PIN."
                      />
                    </p>
                    <div className="grid md:grid-cols-2 gap-2">
                      <Input
                        type="password"
                        value={backupUnlockPin}
                        onChange={(e) => setBackupUnlockPin(e.target.value)}
                        placeholder={intl.formatMessage({
                          id: "cchat.wallet.unlockPinPlaceholder",
                          defaultMessage: "Current unlock PIN",
                        })}
                      />
                      <Input
                        type="password"
                        value={backupPassword}
                        onChange={(e) => setBackupPassword(e.target.value)}
                        placeholder={intl.formatMessage({
                          id: "cchat.wallet.backupPasswordPlaceholder",
                          defaultMessage: "Exclusive backup password (min. 8 chars)",
                        })}
                      />
                    </div>
                    <SecretStrengthMeter value={backupPassword} strength={backupPwdStrength} kind="password" />
                    {backupPassword.trim().length > 0 && backupPassword.trim() === backupUnlockPin.trim() && (
                      <p className="text-xs text-destructive">
                        <FormattedMessage
                          id="cchat.wallet.backupPasswordMustDiffer"
                          defaultMessage="Backup password must be different from your unlock PIN."
                        />
                      </p>
                    )}
                    <div className="flex flex-wrap gap-2">
                      <Button
                        type="button"
                        disabled={
                          !backupUnlockPin.trim() ||
                          !backupPwdStrength.meetsPolicy ||
                          backupPassword.trim() === backupUnlockPin.trim()
                        }
                        onClick={() => void handleExportBackup(true)}
                      >
                        <Download className="size-4 mr-1.5" />
                        <FormattedMessage
                          id="cchat.wallet.downloadBackupButton"
                          defaultMessage="Download .json Backup"
                        />
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        disabled={
                          !backupUnlockPin.trim() ||
                          !backupPwdStrength.meetsPolicy ||
                          backupPassword.trim() === backupUnlockPin.trim()
                        }
                        onClick={() => void handleExportBackup(false)}
                      >
                        <Copy className="size-4 mr-1.5" />
                        <FormattedMessage
                          id="cchat.wallet.exportBackupButton"
                          defaultMessage="Copy Encrypted JSON"
                        />
                      </Button>
                    </div>
                  </div>

                  {/* Alterar / Fortalecer PIN */}
                  <div className="rounded-xl border border-border bg-card p-5 space-y-3">
                    <div className="flex items-center gap-2">
                      <KeyRound className="size-5 text-primary" />
                      <h2 className="font-semibold text-sm">
                        <FormattedMessage
                          id="cchat.wallet.changePinHeading"
                          defaultMessage="Change / Strengthen Unlock PIN"
                        />
                      </h2>
                    </div>
                    <div className="grid md:grid-cols-2 gap-2">
                      <Input
                        type="password"
                        value={oldPinInput}
                        onChange={(e) => setOldPinInput(e.target.value)}
                        placeholder={intl.formatMessage({
                          id: "cchat.wallet.currentPinPlaceholder",
                          defaultMessage: "Current PIN",
                        })}
                      />
                      <Input
                        type="password"
                        value={newPinInput}
                        onChange={(e) => setNewPinInput(e.target.value)}
                        placeholder={intl.formatMessage({
                          id: "cchat.wallet.newPinPlaceholder",
                          defaultMessage: "New strong PIN (min. 6 chars)",
                        })}
                      />
                    </div>
                    <SecretStrengthMeter value={newPinInput} strength={newPinStrength} kind="pin" />
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      disabled={!oldPinInput.trim() || !newPinStrength.meetsPolicy}
                      onClick={() => void handleChangePin()}
                    >
                      <FormattedMessage
                        id="cchat.wallet.changePinButton"
                        defaultMessage="Update Wallet PIN"
                      />
                    </Button>
                  </div>

                  {/* Configuração rápida Base Sepolia (Remix deploy — recolhido nesta aba) */}
                  <div className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-5 space-y-3">
                    <div className="flex items-center gap-2 text-amber-400">
                      <Settings2 className="size-4" />
                      <h2 className="text-sm font-semibold">
                        <FormattedMessage
                          id="cchat.wallet.testnetHeading"
                          defaultMessage="Configure Test Contracts (Remix Deploy on Base Sepolia)"
                        />
                      </h2>
                    </div>
                    <div className="grid md:grid-cols-2 gap-2">
                      <Input
                        value={testnetEscrowInput}
                        onChange={(e) => setTestnetEscrowInput(e.target.value.trim())}
                        placeholder={intl.formatMessage({
                          id: "cchat.wallet.escrowAddressPlaceholder",
                          defaultMessage: "DeliveryEscrow address (0x...)",
                        })}
                      />
                      <Input
                        value={testnetTokenInput}
                        onChange={(e) => setTestnetTokenInput(e.target.value.trim())}
                        placeholder={intl.formatMessage({
                          id: "cchat.wallet.mockTokenPlaceholder",
                          defaultMessage: "MockBRZ address (0x...)",
                        })}
                      />
                    </div>
                    <Button type="button" size="sm" variant="secondary" onClick={handleSaveTestnetConfig}>
                      <FormattedMessage
                        id="cchat.wallet.saveTestnetButton"
                        defaultMessage="Save Testnet Addresses"
                      />
                    </Button>
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      </div>
      {pinDialog}
    </div>
  );
}
