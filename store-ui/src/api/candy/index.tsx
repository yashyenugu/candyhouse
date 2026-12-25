import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import Axios from "axios";
import { withAuthRefresh } from "@/utils/auth";
import { useToast } from "@chakra-ui/react";
import { useRouter } from "next/router";
import { PRODUCT_RQ } from "@/utils/types/react-query";
import {
  Candy,
  CandyCreateBody as CandyData,
  PaginatedCandyResponse,
  signedUrlQueryResponse,
} from "./types";

const productServiceBaseUrl =
  process.env.PRODUCT_SERVICE_BASE_URL || "http://localhost:4001";

const axios = withAuthRefresh(
  Axios.create({
    baseURL: productServiceBaseUrl,
    //   withCredentials: true,
  })
);

export type CandyFilters = {
  q?: string;
  minPrice?: number;
  maxPrice?: number;
  inStockOnly?: boolean;
};

export const usePaginatedCandyQuery = (
  cursor?: string,
  filters: CandyFilters = {}
) => {
  const { data, isLoading } = useQuery<PaginatedCandyResponse>({
    queryKey: [PRODUCT_RQ.PAGINATED_CANDIES, cursor, filters],
    queryFn: async () => {
      // Get the token from localStorage
      const authToken = localStorage.getItem("auth.token");

      const response = await axios.get("/candy", {
        headers: {
          Authorization: `Bearer ${authToken || ""}`,
        },
        params: {
          limit: 10,
          cursor,
          ...filters,
        },
      });

      return response.data;
    },
  });

  return { data, isLoading };
};

export const usePaginatedCandyQueryVendor = (cursor?: string) => {
  const { data, isLoading } = useQuery<PaginatedCandyResponse>({
    queryKey: [PRODUCT_RQ.VENDOR, PRODUCT_RQ.PAGINATED_CANDIES, cursor],
    queryFn: async () => {
      // Get the token from localStorage
      const authToken = localStorage.getItem("auth.token");

      const response = await axios.get("/candy/vendor", {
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

// The vendor's whole catalog (up to 100), for pickers.
export const useVendorCatalogQuery = () =>
  useQuery<PaginatedCandyResponse>({
    queryKey: [PRODUCT_RQ.VENDOR, "catalog"],
    queryFn: async () => {
      const authToken = localStorage.getItem("auth.token");
      const response = await axios.get("/candy/vendor", {
        headers: { Authorization: `Bearer ${authToken || ""}` },
        params: { limit: 100 },
      });
      return response.data;
    },
  });

export const useCandyByIdQuery = (id?: string) => {
  const { data, isLoading } = useQuery<Candy>({
    queryKey: [PRODUCT_RQ.CANDY, id],
    // On a reload the router has no id on the first render.
    enabled: Boolean(id),
    queryFn: async () => {
      const response = await axios.get(`/candy/${String(id)}`, {});

      return response.data;
    },
  });

  return { data, isLoading };
};

export const useCreateCandyMutation = () => {
  const toast = useToast();
  const router = useRouter();
  const { data, mutate, isPending } = useMutation<Candy, any, CandyData, any>({
    mutationFn: async (data) => {
      const authToken = localStorage.getItem("auth.token");
      const response = await axios.post(`/candy`, data, {
        headers: {
          Authorization: `Bearer ${authToken || ""}`,
        },
      });

      return response.data;
    },

    //   onMutate: () => {

    //   },
    onSuccess: () => {
      toast({
        title: "Candy created",
        description: "Your candy is now listed in the store.",
        status: "success",
        duration: 4000,
        isClosable: true,
      });
      void router.push("/vendor/dashboard");
    },
    onError: (error) => {
      toast({
        title: "Could not create candy",
        description:
          error?.response?.data?.message ??
          "Something went wrong. A candy with this name may already exist.",
        status: "error",
        duration: 5000,
        isClosable: true,
      });
    },
    //   onError: (error) => {

    //   },
  });

  return {
    data,
    mutate,
    isPending,
  };
};

export const useUpdateCandyMutation = (id: string) => {
  const toast = useToast();
  const queryClient = useQueryClient();
  const { data, mutateAsync, isPending } = useMutation<
    Candy,
    any,
    CandyData,
    any
  >({
    mutationFn: async (data) => {
      const authToken = localStorage.getItem("auth.token");
      const response = await axios.patch(`/candy/${id}`, data, {
        headers: {
          Authorization: `Bearer ${authToken || ""}`,
        },
      });

      return response.data;
    },
    onSuccess: async () => {
      toast({
        title: "Candy updated",
        status: "success",
        duration: 4000,
        isClosable: true,
      });
      // Waited on, so the form closes onto the saved values.
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: [PRODUCT_RQ.CANDY] }),
        queryClient.invalidateQueries({ queryKey: [PRODUCT_RQ.VENDOR] }),
      ]);
    },
    onError: (error) => {
      toast({
        title: "Could not update candy",
        description: error?.response?.data?.message ?? "Something went wrong.",
        status: "error",
        duration: 5000,
        isClosable: true,
      });
    },
  });

  return {
    data,
    mutateAsync,
    isPending,
  };
};

export const useSignedUrlQuery = () => {
  const { refetch } = useQuery<signedUrlQueryResponse>({
    queryKey: ["SignedUrl"],
    queryFn: async () => {
      const authToken = localStorage.getItem("auth.token");
      const response = await axios.get("/image", {
        headers: { Authorization: `Bearer ${authToken || ""}` },
      });
      return response.data;
    },
    enabled: false,
  });

  return {
    refetch,
  };
};
