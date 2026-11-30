import { Page } from "@/utils/types/page";

export type Candy = {
  _id: string;
  name: string;
  description: string;
  appId: string;
  photo: Photo;
  vendor: string;
  price: number;
  // Stock on hand as last reported by the warehouse. Read-only.
  displayStock: number;
};

export type PaginatedCandyResponse = Page<Candy>;

export type Photo = {
  url: string;
};

export type CandyCreateBody = {
  name: string;
  description: string;
  price: number;
  photo: Photo;
};

export type signedUrlQueryResponse = {
  folder: string;
  api_key: string;
  url: string;
  signature: string;
  timestamp: string;
};
