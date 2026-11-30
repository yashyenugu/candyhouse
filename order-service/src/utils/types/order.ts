export enum Status {
  Placed = 'placed',
  Packed = 'packed',
  Shipped = 'shipped',
  Delivered = 'delivered',
  Cancelled = 'cancelled',
  RefundPending = 'refund_pending',
  Refunded = 'refunded',
  // Legacy name for "placed", tolerated until scripts/migrate-order-status has run everywhere.
  Pending = 'pending',
}
