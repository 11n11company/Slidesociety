import React from 'react';

const STATUS_STYLES = {
  // Green (Success / Captured / Delivered / Approved / In Stock)
  CAPTURED: { bg: 'bg-[#dcfce7]', dot: 'bg-[#16a34a]' },
  DELIVERED: { bg: 'bg-[#dcfce7]', dot: 'bg-[#16a34a]' },
  PAID: { bg: 'bg-[#dcfce7]', dot: 'bg-[#16a34a]' },
  COMPLETED: { bg: 'bg-[#dcfce7]', dot: 'bg-[#16a34a]' },
  APPROVED: { bg: 'bg-[#dcfce7]', dot: 'bg-[#16a34a]' },
  ACTIVE: { bg: 'bg-[#dcfce7]', dot: 'bg-[#16a34a]' },
  SENT: { bg: 'bg-[#dcfce7]', dot: 'bg-[#16a34a]' },
  IN_STOCK: { bg: 'bg-[#dcfce7]', dot: 'bg-[#16a34a]' },

  // Blue (Confirmed / Processing / Shipped / Generated)
  CONFIRMED: { bg: 'bg-[#dbeafe]', dot: 'bg-[#2563eb]' },
  AUTHORIZED: { bg: 'bg-[#dbeafe]', dot: 'bg-[#2563eb]' },
  PROCESSING: { bg: 'bg-[#dbeafe]', dot: 'bg-[#2563eb]' },
  FABRICATING: { bg: 'bg-[#dbeafe]', dot: 'bg-[#2563eb]' },
  READY_TO_SHIP: { bg: 'bg-[#dbeafe]', dot: 'bg-[#2563eb]' },
  SHIPPED: { bg: 'bg-[#dbeafe]', dot: 'bg-[#2563eb]' },
  IN_TRANSIT: { bg: 'bg-[#dbeafe]', dot: 'bg-[#2563eb]' },
  OUT_FOR_DELIVERY: { bg: 'bg-[#dbeafe]', dot: 'bg-[#2563eb]' },
  GENERATED: { bg: 'bg-[#dbeafe]', dot: 'bg-[#2563eb]' },

  // Amber (Pending / Ready for Dispatch / Low Stock)
  PENDING: { bg: 'bg-[#fef3c7]', dot: 'bg-[#d97706]' },
  PENDING_PAYMENT: { bg: 'bg-[#fef3c7]', dot: 'bg-[#d97706]' },
  CREATED: { bg: 'bg-[#fef3c7]', dot: 'bg-[#d97706]' },
  READY_FOR_DISPATCH: { bg: 'bg-[#fef3c7]', dot: 'bg-[#d97706]' },
  LOW_STOCK: { bg: 'bg-[#fef3c7]', dot: 'bg-[#d97706]' },

  // Red (Cancelled / Failed / Rejected / Out of Stock)
  CANCELLED: { bg: 'bg-[#fee2e2]', dot: 'bg-[#dc2626]' },
  FAILED: { bg: 'bg-[#fee2e2]', dot: 'bg-[#dc2626]' },
  REJECTED: { bg: 'bg-[#fee2e2]', dot: 'bg-[#dc2626]' },
  DELIVERY_FAILED: { bg: 'bg-[#fee2e2]', dot: 'bg-[#dc2626]' },
  RETURN_TO_SENDER: { bg: 'bg-[#fee2e2]', dot: 'bg-[#dc2626]' },
  REFUNDED: { bg: 'bg-[#fee2e2]', dot: 'bg-[#dc2626]' },
  OUT_OF_STOCK: { bg: 'bg-[#fee2e2]', dot: 'bg-[#dc2626]' }
};

export function formatStatusLabel(status) {
  if (!status) return 'Pending';
  return String(status)
    .replace(/_/g, ' ')
    .toLowerCase()
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

/**
 * Clean pill status badge with colored indicator dot and dark Title Case text.
 */
export default function StatusBadge({ status, label, prefix = '' }) {
  const key = String(status || 'PENDING').toUpperCase();
  const style = STATUS_STYLES[key] || { bg: 'bg-slate-100', dot: 'bg-slate-500' };
  const displayLabel = label || formatStatusLabel(key);

  return (
    <span
      className={`inline-flex items-center gap-2 px-3 py-1 rounded-full text-xs font-semibold text-slate-900 whitespace-nowrap ${style.bg}`}
    >
      <span className={`w-2 h-2 rounded-full shrink-0 ${style.dot}`} />
      <span>{prefix ? `${prefix}${displayLabel}` : displayLabel}</span>
    </span>
  );
}
