import { Photo } from "@/api/candy/types";
import { Page } from "@/utils/types/page";

export type Order = {
  _id: string;
  user: string;
  status: string;
  items: (OrderDataItem & { _id: string })[];
  address: string;
  price: number;
  paymentId: string;
};

export type OrderDataItem = {
  candy: string;
  qty: number;
  description: string;
  name: string;
  photo: Photo;
  price: number;
};

export type OrderCreateItem = {
  candy: string;
  qty: number;
  name: string;
  price: number;
  description: string;
  photo: { url: string };
};
export type OrderCreateBody = {
  items: OrderCreateItem[];
  address: string;
};
export type OrderConfirmBody = OrderCreateBody & {
  paymentIntentId: string;
};

export type PaginatedOrderResponse = Page<Order>;

export type OrderIdBody = {
  id: string;
};
