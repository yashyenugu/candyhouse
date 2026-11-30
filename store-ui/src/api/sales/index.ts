import { useQuery } from "@tanstack/react-query";
import Axios from "axios";
import { withAuthRefresh } from "@/utils/auth";
import { ORDER_RQ } from "@/utils/types/react-query";

export type SalesRow = {
  candy: string;
  name: string;
  unitsSold: number;
  revenue: number;
  onHand: number;
  // Units sold on each of the last 30 days, oldest first.
  daily: number[];
};

const axios = withAuthRefresh(
  Axios.create({
    baseURL: process.env.ORDER_SERVICE_BASE_URL || "http://localhost:4002",
  })
);

// from and to are YYYY-MM-DD; empty means unbounded.
export const useVendorSalesQuery = (from: string, to: string) =>
  useQuery<SalesRow[]>({
    queryKey: [ORDER_RQ.SALES, from, to],
    queryFn: async () =>
      (
        await axios.get("/sales/vendor", {
          headers: {
            Authorization: `Bearer ${localStorage.getItem("auth.token") || ""}`,
          },
          params: { from: from || undefined, to: to || undefined },
        })
      ).data,
  });
