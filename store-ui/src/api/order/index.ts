import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import Axios from "axios";
import { withAuthRefresh } from "@/utils/auth";
import { useToast } from "@chakra-ui/react";
import { ORDER_RQ } from "@/utils/types/react-query";
import { useRouter } from "next/router";
import {
  Order,
  OrderIdBody,
  OrderCreateBody,
  OrderConfirmBody,
  PaginatedOrderResponse,
} from "./types";
import { useAppDispatch } from "@/store/hooks";
import { clearCart } from "@/store/modules/cart";
import { Status } from "@/utils/types/orders";
// import {
//   Candy,
//   CandyCreateBody as CandyData,
//   PaginatedCandyResponse,
//   signedUrlQueryResponse,
// } from "./types";

const orderServiceBaseUrl =
  process.env.ORDER_SERVICE_BASE_URL || "http://localhost:4002";

const axios = withAuthRefresh(
  Axios.create({
    baseURL: orderServiceBaseUrl,
    //   withCredentials: true,
  })
);

export const useCreateOrderMutation = () => {
  const toast = useToast();
  const dispatch = useAppDispatch();
  const router = useRouter();

  const { data, mutate, isPending } = useMutation<
    any,
    any,
    OrderCreateBody,
    any
  >({
    mutationFn: async (data) => {
      const authToken = localStorage.getItem("auth.token");
      const response = await axios.post(`/order`, data, {
        headers: {
          Authorization: `Bearer ${authToken || ""}`,
        },
      });

      return response.data;
    },

    //   onMutate: () => {

    //   },
    onSuccess() {
      toast({
        title: "Order Placed",
        description: "You have successfully placed an order of candies",
        status: "success",
        duration: 3000,
        isClosable: true,
      });
    },
    onError(error) {
      toast({
        title: "Order Not Placed",
        // The server says why when it can, such as a price that has changed.
        description:
          error?.response?.data?.message ??
          "We could not start the checkout. Please try again.",
        status: "error",
        duration: 3000,
        isClosable: true,
      });
    },
  });

  return {
    data,
    mutate,
    isPending,
  };
};

// Finalizes an order once Stripe reports the payment succeeded. The server is idempotent on
// paymentIntentId, so calling this again for the same payment returns the same order.
export const confirmOrder = async (body: OrderConfirmBody): Promise<Order> => {
  const authToken = localStorage.getItem("auth.token");
  const response = await axios.post(`/order/confirm`, body, {
    headers: {
      Authorization: `Bearer ${authToken || ""}`,
    },
  });

  return response.data;
};

export const usePaginatedOrderQuery = (cursor?: string) => {
  const { data, isLoading } = useQuery<PaginatedOrderResponse>({
    queryKey: [ORDER_RQ.PAGINATED_ORDERS, cursor],
    queryFn: async () => {
      // Get the token from localStorage
      const authToken = localStorage.getItem("auth.token");

      const response = await axios.get("/order/user", {
        headers: {
          Authorization: `Bearer ${authToken || ""}`,
        },
        params: {
          limit: 10,
          cursor,
        },
      });

      return response.data;
    },
  });

  return { data, isLoading };
};

export const useOrderByIdQuery = (id?: string) => {
  const { data, isLoading, refetch } = useQuery<Order>({
    queryKey: [ORDER_RQ.ORDER, id],
    // On a reload the router has no id on the first render.
    enabled: Boolean(id),
    queryFn: async () => {
      const authToken = localStorage.getItem("auth.token");
      const response = await axios.get(`/order/${String(id)}`, {
        headers: {
          Authorization: `Bearer ${authToken || ""}`,
        },
      });

      return response.data;
    },
  });

  return { data, isLoading, refetch };
};

export const useCancelOrderMutation = () => {
  const queryClient = useQueryClient();
  const toast = useToast();
  const { data, mutate, isPending } = useMutation<Order, any, OrderIdBody, any>(
    {
      mutationFn: async (data) => {
        const authToken = localStorage.getItem("auth.token");
        const response = await axios.patch(`/order/${data.id}/cancel`, data, {
          headers: {
            Authorization: `Bearer ${authToken || ""}`,
          },
        });

        return response.data;
      },

      //   onMutate: () => {

      //   },
      onSuccess() {
        // Show the new status (and the order list) without a page reload.
        void queryClient.invalidateQueries({ queryKey: [ORDER_RQ.ORDER] });
        void queryClient.invalidateQueries({
          queryKey: [ORDER_RQ.PAGINATED_ORDERS],
        });
        toast({
          title: "Order cancelled",
          status: "success",
          duration: 3000,
          isClosable: true,
        });
      },
      onError(error) {
        // The order may be cancelled even though the request failed (the refund did not start).
        void queryClient.invalidateQueries({ queryKey: [ORDER_RQ.ORDER] });
        void queryClient.invalidateQueries({
          queryKey: [ORDER_RQ.PAGINATED_ORDERS],
        });
        toast({
          title: "Could not cancel the order",
          description: error?.response?.data?.message,
          status: "error",
          duration: 4000,
          isClosable: true,
        });
      },
    }
  );

  return {
    data,
    mutate,
    isPending,
  };
};

export const usePaginatedOrderQueryAdmin = (cursor?: string) => {
  const { data, isLoading } = useQuery<PaginatedOrderResponse>({
    queryKey: [ORDER_RQ.PAGINATED_ORDERS, "all", cursor],
    queryFn: async () => {
      // Get the token from localStorage
      const authToken = localStorage.getItem("auth.token");

      const response = await axios.get("/order", {
        headers: {
          Authorization: `Bearer ${authToken || ""}`,
        },
        params: {
          limit: 10,
          cursor,
        },
      });

      return response.data;
    },
  });

  return { data, isLoading };
};

export const useOrderStatusMutation = ({
  onSuccess,
}: {
  onSuccess: () => void;
}) => {
  const toast = useToast();
  const { data, mutate, isPending } = useMutation<
    Order,
    any,
    OrderIdBody & { to: Status },
    any
  >({
    mutationFn: async ({ id, to }) => {
      const authToken = localStorage.getItem("auth.token");
      const response = await axios.patch(
        `/order/${id}/status`,
        { to },
        { headers: { Authorization: `Bearer ${authToken || ""}` } }
      );

      return response.data;
    },
    onSuccess,
    onError(error) {
      toast({
        title: "Could not update the order",
        description: error?.response?.data?.message,
        status: "error",
        duration: 4000,
        isClosable: true,
      });
    },
  });

  return {
    data,
    mutate,
    isPending,
  };
};
