import { useNostrLogin } from "@nostrify/react/login";
import { Trash2 } from "lucide-react";
import { lazy, Suspense, useState } from "react";

import { LoginArea } from "@/components/auth/LoginArea";
import { KeyBackupSettings } from "@/components/settings/KeyBackupSettings";
import { SettingsGroup, SettingsRow } from "@/components/settings/SettingsSection";
import { SyncSettings } from "@/components/settings/SyncSettings";
import { useCurrentUser } from "@/hooks/useCurrentUser";
import { useIntl } from "@/i18n";

const RequestToVanishDialog = lazy(() =>
  import("@/components/RequestToVanishDialog").then((m) => ({ default: m.RequestToVanishDialog })),
);

/** Settings › Account: who is logged in, their key, sync, and deletion. */
export function AccountSettings() {
  const intl = useIntl();
  const { user } = useCurrentUser();
  const { logins } = useNostrLogin();
  const [deleteOpen, setDeleteOpen] = useState(false);
  // Only nsec logins have a key this client can show/back up.
  const activeLogin = logins[0];

  return (
    <>
      <SettingsGroup
        id="account"
        title={intl.formatMessage({ id: "accountSettings.accounts", defaultMessage: "Accounts" })}
        footer={user
          ? intl.formatMessage({ id: "accountSettings.accountsFooter", defaultMessage: "Switch accounts, add another, or log out." })
          : intl.formatMessage({ id: "accountSettings.accountsFooterLoggedOut", defaultMessage: "Log in to sync your settings and join communities." })}
      >
        <SettingsRow>
          <LoginArea className="w-full flex" />
        </SettingsRow>
      </SettingsGroup>

      {user && activeLogin?.type === "nsec" && (
        <SettingsGroup id="keys" title={intl.formatMessage({ id: "accountSettings.keys", defaultMessage: "Keys" })}>
          <KeyBackupSettings nsec={activeLogin.data.nsec} pubkey={activeLogin.pubkey} />
        </SettingsGroup>
      )}

      {user && <SyncSettings />}

      {user && (
        <SettingsGroup
          id="danger"
          footer={intl.formatMessage({ id: "accountSettings.deleteFooter", defaultMessage: "Permanently remove your identity and request data deletion from relays." })}
        >
          <SettingsRow
            icon={Trash2}
            tone="destructive"
            label={intl.formatMessage({ id: "accountSettings.deleteAccount", defaultMessage: "Delete account" })}
            destructive
            onClick={() => setDeleteOpen(true)}
          />
        </SettingsGroup>
      )}

      {user && (
        <Suspense fallback={null}>
          <RequestToVanishDialog open={deleteOpen} onOpenChange={setDeleteOpen} />
        </Suspense>
      )}
    </>
  );
}
