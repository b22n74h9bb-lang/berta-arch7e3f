import { useState } from "react";
import { ArrowRight, ExternalLink, LoaderCircle, ShieldCheck } from "lucide-react";
import { BertaMark } from "@/components/BertaMark";
import {
  LOGIN_PROVIDERS,
  OWNER_GATEWAY_CONSOLE_URL,
  oauthReasonFromSearch,
  type LoginProviderOption,
} from "@contracts/login";
import { oauthMessage } from "@contracts/oauth";

function oauthReasonFromLocation(): string | null {
  if (typeof window === "undefined") return null;
  return oauthReasonFromSearch(window.location.search);
}

export default function Login() {
  const [pendingId, setPendingId] = useState<LoginProviderOption["id"] | null>(null);
  const notice = oauthMessage(oauthReasonFromLocation());

  const startSignIn = (provider: LoginProviderOption) => {
    if (pendingId) return;
    setPendingId(provider.id);
    window.location.assign(provider.href);
  };

  return (
    <main className="login-shell">
      <div className="scanlines" aria-hidden="true" />
      <section className="login-card" aria-labelledby="login-heading">
        <div className="login-card__brand">
          <BertaMark size={64} />
          <span className="micro-label">ARCH7E3F / OWNER CONSOLE</span>
          <h1 id="login-heading">Sign in to Berta</h1>
          <p className="login-card__lead">
            Phone-first mission control for voice, approvals, and bounded sandbox monitoring.
          </p>
        </div>

        {notice ? (
          <div className="login-notice" role="status" aria-live="polite">
            <ShieldCheck size={16} aria-hidden="true" />
            <span>{notice}</span>
          </div>
        ) : null}

        <div className="login-providers">
          {LOGIN_PROVIDERS.map((provider) => {
            const isPending = pendingId === provider.id;
            const btnClass = [
              "button",
              "button--large",
              "login-provider__button",
              provider.primary ? "button--primary" : "button--secondary",
            ].join(" ");
            return (
              <div key={provider.id} className="login-provider">
                <button
                  type="button"
                  className={btnClass}
                  disabled={pendingId !== null}
                  onClick={() => startSignIn(provider)}
                >
                  {isPending ? (
                    <>
                      <LoaderCircle size={17} className="spin" aria-hidden="true" />
                      <span>{provider.pendingLabel}</span>
                    </>
                  ) : (
                    <>
                      <span>{provider.label}</span>
                      <ArrowRight size={16} aria-hidden="true" />
                    </>
                  )}
                </button>
                <p className="login-provider__hint">
                  <strong>{provider.roleLabel}</strong> · {provider.hint}
                </p>
              </div>
            );
          })}
        </div>

        <div className="login-gateway">
          <span className="micro-label">DIRECT GATEWAY CONSOLE</span>
          <p>Owner gateway password sign-in is live on port 8443.</p>
          <a
            className="text-link"
            href={OWNER_GATEWAY_CONSOLE_URL}
            rel="noopener noreferrer"
          >
            Open gateway console (:8443)
            <ExternalLink size={14} aria-hidden="true" />
          </a>
        </div>
      </section>
    </main>
  );
}
