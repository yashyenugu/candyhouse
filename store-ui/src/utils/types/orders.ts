export enum Status {
  Placed = "placed",
  Packed = "packed",
  Shipped = "shipped",
  Delivered = "delivered",
  Cancelled = "cancelled",
  RefundPending = "refund_pending",
  Refunded = "refunded",
}

// The normal path of an order through the warehouse.
export const FULFILMENT_STEPS = [
  Status.Placed,
  Status.Packed,
  Status.Shipped,
  Status.Delivered,
];

// Orders created before the status was renamed still say "pending".
export const normalizeStatus = (status: string): Status =>
  status === "pending" ? Status.Placed : (status as Status);

// What an admin can do next. The server enforces the same rules.
export const ADMIN_ACTIONS: Record<Status, { to: Status; label: string }[]> = {
  [Status.Placed]: [
    { to: Status.Packed, label: "Mark packed" },
    { to: Status.Cancelled, label: "Cancel order" },
  ],
  [Status.Packed]: [
    { to: Status.Shipped, label: "Mark shipped" },
    { to: Status.Cancelled, label: "Cancel order" },
  ],
  [Status.Shipped]: [{ to: Status.Delivered, label: "Mark delivered" }],
  [Status.Delivered]: [],
  [Status.Cancelled]: [
    { to: Status.RefundPending, label: "Mark refund pending" },
  ],
  [Status.RefundPending]: [{ to: Status.Refunded, label: "Mark refunded" }],
  [Status.Refunded]: [],
};
