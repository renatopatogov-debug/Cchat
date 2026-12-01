import { ArrowLeft } from "lucide-react";
import { Link } from "react-router-dom";

import { Button } from "@/components/ui/button";
import { useBackOrHome } from "@/hooks/useBackOrHome";
import { FormattedMessage, common, useIntl } from "@/i18n";
import { APP_NAME } from "@/lib/platform";

/** Beta status, local safety controls, and upstream source reference. */
export function SupportPage() {
  const intl = useIntl();
  const back = useBackOrHome();
  const github = (chunks: React.ReactNode) => (
    <a
      href="https://github.com/soapbox-pub/armada"
      target="_blank"
      rel="noopener noreferrer"
      className="text-primary hover:underline"
    >
      {chunks}
    </a>
  );

  return (
    <main className="flex-1 min-w-0 flex flex-col safe-area-top">
      <header className="relative h-12 touch:h-[3.25rem] mx-gutter mt-1 sidebar:mt-3 w-[calc(100%-2*var(--gutter))] max-w-2xl sm:mx-auto px-2 sidebar:px-3 flex items-center gap-1.5 shrink-0 rounded-2xl bg-chrome">
        <Button variant="ghost" size="icon" className="size-9 shrink-0" aria-label={intl.formatMessage(common.back)} onClick={back}>
          <ArrowLeft className="size-5" />
        </Button>
        <h1 className="font-semibold truncate leading-tight">
          <FormattedMessage id="supportPage.title" defaultMessage="Safety & Beta Status" />
        </h1>
      </header>

      <div className="flex-1 min-h-0 overflow-y-auto safe-area-bottom">
        <article className="max-w-2xl mx-auto px-4 sm:px-6 pb-16 pt-3 space-y-6 text-sm text-foreground/90 leading-relaxed">
          <section className="space-y-2">
            <h2 className="text-base font-bold text-foreground">
              <FormattedMessage id="supportPage.beta.heading" defaultMessage="Beta Release" />
            </h2>
            <p>
              <FormattedMessage
                id="supportPage.beta.body"
                defaultMessage="{appName} is currently in beta and has no active support channel yet. You can review the upstream open-source codebase and documentation on <github>GitHub</github>."
                values={{ appName: APP_NAME, github }}
              />
            </p>
          </section>

          <section className="space-y-2">
            <h2 className="text-base font-bold text-foreground">
              <FormattedMessage id="supportPage.safety.heading" defaultMessage="Staying Safe" />
            </h2>
            <p>
              <FormattedMessage
                id="supportPage.safety.intro"
                defaultMessage="Every message and profile has tools for dealing with unwanted content:"
              />
            </p>
            <ul className="list-disc list-inside space-y-1 ml-2">
              <li>
                <FormattedMessage
                  id="supportPage.safety.report"
                  defaultMessage="<strong>Report</strong> a message or person from its menu. In a community, the report goes to its moderators, who can remove the content and remove the member."
                  values={{ strong: (chunks) => <strong>{chunks}</strong> }}
                />
              </li>
              <li>
                <FormattedMessage
                  id="supportPage.safety.block"
                  defaultMessage="<strong>Block</strong> a person to hide their messages, reactions, notifications and profile everywhere in {appName}. They are never told. Review blocked people in Settings › Blocked people."
                  values={{ strong: (chunks) => <strong>{chunks}</strong>, appName: APP_NAME }}
                />
              </li>
              <li>
                <FormattedMessage
                  id="supportPage.safety.hide"
                  defaultMessage="<strong>Hide</strong> any single message to remove it from your view immediately."
                  values={{ strong: (chunks) => <strong>{chunks}</strong> }}
                />
              </li>
              <li>
                <FormattedMessage
                  id="supportPage.safety.mute"
                  defaultMessage="<strong>Mute words</strong> in Settings › Muted words to hide every message that contains them."
                  values={{ strong: (chunks) => <strong>{chunks}</strong> }}
                />
              </li>
            </ul>
          </section>

          <section className="space-y-2">
            <h2 className="text-base font-bold text-foreground">
              <FormattedMessage id="supportPage.account.heading" defaultMessage="Your Account" />
            </h2>
            <p>
              <FormattedMessage
                id="supportPage.account.body"
                defaultMessage="Your account is a secret key that only you hold. Nobody, including us, can recover it if it is lost, so back it up from Settings › Keys. To delete your account, use Settings › Delete account."
              />
            </p>
          </section>

          <section className="space-y-2">
            <h2 className="text-base font-bold text-foreground">
              <FormattedMessage id="supportPage.policies.heading" defaultMessage="Policies" />
            </h2>
            <p>
              <FormattedMessage
                id="supportPage.policies.body"
                defaultMessage="Read the <terms>Terms of Service</terms> and the <privacy>Privacy Policy</privacy>."
                values={{
                  terms: (chunks) => <Link to="/terms" className="text-primary hover:underline">{chunks}</Link>,
                  privacy: (chunks) => <Link to="/privacy" className="text-primary hover:underline">{chunks}</Link>,
                }}
              />
            </p>
          </section>
        </article>
      </div>
    </main>
  );
}
