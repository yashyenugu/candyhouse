import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import Axios from "axios";
import { withAuthRefresh } from "@/utils/auth";
import { useToast } from "@chakra-ui/react";
import { ORDER_RQ } from "@/utils/types/react-query";
import { PaginatedShipmentResponse, Shipment, ShipmentStatus } from "./types";

const axios = withAuthRefresh(
  Axios.create({
    baseURL: process.env.ORDER_SERVICE_BASE_URL || "http://localhost:4002",
  })
);

const auth = () => ({
  Authorization: `Bearer ${localStorage.getItem("auth.token") || ""}`,
});

export const useShipmentsQuery = (cursor?: string, status?: ShipmentStatus) =>
  useQuery<PaginatedShipmentResponse>({
    queryKey: [ORDER_RQ.SHIPMENTS, cursor, status],
    queryFn: async () =>
      (
        await axios.get("/shipments", {
          headers: auth(),
          params: { cursor, limit: 10, status },
        })
      ).data,
  });

export const useShipmentByIdQuery = (id?: string) =>
  useQuery<Shipment>({
    queryKey: [ORDER_RQ.SHIPMENTS, "one", id],
    enabled: Boolean(id),
    queryFn: async () =>
      (await axios.get(`/shipments/${id ?? ""}`, { headers: auth() })).data,
  });

// Shared by the shipment mutations: refresh every shipment list, and report the outcome.
const useShipmentMutation = <TBody>(
  request: (body: TBody) => Promise<Shipment>,
  successTitle: string
) => {
  const queryClient = useQueryClient();
  const toast = useToast();

  return useMutation<Shipment, any, TBody>({
    mutationFn: request,
    onSuccess() {
      void queryClient.invalidateQueries({ queryKey: [ORDER_RQ.SHIPMENTS] });
      toast({
        title: successTitle,
        status: "success",
        duration: 3000,
        isClosable: true,
      });
    },
    onError(error) {
      toast({
        title: "That did not work",
        description: error?.response?.data?.message,
        status: "error",
        duration: 5000,
        isClosable: true,
      });
    },
  });
};

export const useCreateShipmentMutation = () =>
  useShipmentMutation<{ candyId: string; expectedQty: number }>(
    async (body) =>
      (await axios.post("/shipments", body, { headers: auth() })).data,
    "Shipment filed"
  );

export const useReceiveShipmentMutation = () =>
  useShipmentMutation<{ id: string; receivedQty: number; notes?: string }>(
    async ({ id, ...body }) =>
      (await axios.post(`/shipments/${id}/receive`, body, { headers: auth() }))
        .data,
    "Shipment received"
  );

export const useRejectShipmentMutation = () =>
  useShipmentMutation<{ id: string; notes: string }>(
    async ({ id, ...body }) =>
      (await axios.post(`/shipments/${id}/reject`, body, { headers: auth() }))
        .data,
    "Shipment rejected"
  );
