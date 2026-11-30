import { Page } from "@/utils/types/page";

export type ShipmentStatus = "pending" | "received" | "rejected";

export type Shipment = {
  _id: string;
  candyId: string;
  candyName?: string;
  vendorId: string;
  expectedQty: number;
  receivedQty?: number;
  status: ShipmentStatus;
  notes?: string;
  createdAt: string;
  receivedAt?: string;
};

export type PaginatedShipmentResponse = Page<Shipment>;
