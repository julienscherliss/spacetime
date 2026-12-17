import { BillingOverlay } from './BillingPage';

/** Billing opens as one paper page around clients; see BillingPage. */
export function BillingPanel({ open, onClose }: { open: boolean; onClose: () => void }) {
  return <BillingOverlay open={open} onClose={onClose} />;
}
