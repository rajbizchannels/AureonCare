import React from 'react';

/** Web preview: Stripe's Terminal SDK is native only, so Tap to Pay is never offered here. */
export const tapToPayBuildSupport = (): boolean => false;

export const TapToPayPanel: React.FC<{
  invoiceId: string;
  balanceDue: number;
  money: (v: number) => string;
  onPaid: () => void;
  onClose: () => void;
}> = () => null;
