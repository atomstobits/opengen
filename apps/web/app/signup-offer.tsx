'use client';

import { createContext, useContext, useId } from 'react';
import type { PublicSignup, WebPromotionBannerSummary } from './edition-contract';
import {
  generationSignupLabel,
  hasGenerationOffer,
  noCardNote,
  signupLabel,
} from './signup-offer-copy';

export { generationSignupLabel, hasGenerationOffer, noCardNote, signupLabel };

const SignupContext = createContext<PublicSignup | undefined>(undefined);
export const PublicSignupProvider = SignupContext.Provider;
export function usePublicSignup() {
  return useContext(SignupContext);
}

// Keep the account and model restrictions available at the point of signup.
export function SignupNote({ offer }: { offer: WebPromotionBannerSummary | null }) {
  const id = useId();
  if (!offer) return <span className="generation-signup-note">{noCardNote}</span>;
  return (
    <span className="generation-signup-note">
      <button type="button" popoverTarget={id} aria-label={noCardNote + ' · Offer details'}>
        {noCardNote}
        <svg
          aria-hidden="true"
          width="14"
          height="14"
          viewBox="0 0 20 20"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinecap="round"
        >
          <circle cx="10" cy="10" r="8" />
          <path d="M10 9v5m0-8v.25" />
        </svg>
      </button>
      <span id={id} popover="auto" className="generation-signup-details">
        <strong>{offer.headline}</strong>
        {offer.detail}
      </span>
    </span>
  );
}
