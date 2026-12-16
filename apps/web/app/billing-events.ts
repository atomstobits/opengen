export const billingFocusTopUpEvent = 'opengen:billing-focus-topup';

export function notifyBillingFocusTopUp(): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent(billingFocusTopUpEvent));
}
