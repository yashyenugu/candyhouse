import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import Axios from "axios";
import { storeSession, withAuthRefresh } from "@/utils/auth";
import { useToast } from "@chakra-ui/react";
import { USER_RQ } from "@/utils/types/react-query";
import { useRouter } from "next/router";
import { Role } from "@/utils/types/user";
import {
  LoginRegisterResponse,
  LoginData,
  VerifyResponse,
  RegisterData,
} from "./types";

const userServiceBaseUrl =
  process.env.USER_SERVICE_BASE_URL || "http://localhost:4000";

const axios = withAuthRefresh(
  Axios.create({
    baseURL: userServiceBaseUrl,
    //   withCredentials: true,
  })
);

// The server's explanation when it refused for too many attempts.
const rateLimitMessage = (error: unknown): string | undefined =>
  Axios.isAxiosError<{ message?: string }>(error) &&
  error.response?.status === 429
    ? error.response.data?.message
    : undefined;

export const useLoginMutation = () => {
  const queryClient = useQueryClient();
  const toast = useToast();
  const router = useRouter();

  const { data, mutate, isPending } = useMutation<
    LoginRegisterResponse,
    any,
    LoginData,
    any
  >({
    mutationFn: async (data) => {
      const response = await axios.post(`/users/login`, data);

      return response.data;
    },

    onMutate: () => {
      toast.closeAll();
    },
    onSuccess: (data) => {
      queryClient.setQueryData([USER_RQ.LOGGED_IN_USER_QUERY], data);
      storeSession(data);
      let redirect;
      if (data.user.role === Role.User) {
        redirect = "/store";
      } else if (data.user.role === Role.Admin) {
        redirect = "/admin/dashboard";
      } else {
        redirect = "/vendor/dashboard";
      }
      router.replace(redirect);
    },
    onError: (error) => {
      toast({
        title: "Unable to log you in",
        // Too many attempts says nothing about whether the password was right.
        description: rateLimitMessage(error) ?? "Please check your credentials",
        status: "error",
        duration: 9000,
        isClosable: true,
        position: "top",
      });
    },
  });

  return {
    data,
    mutate,
    isPending,
  };
};

const useSignupMutation = (
  endpoint: "/users/register" | "/users/register-vendor"
) => {
  const queryClient = useQueryClient();
  const toast = useToast();
  const router = useRouter();

  const { data, mutate, isPending } = useMutation<
    LoginRegisterResponse,
    any,
    RegisterData,
    any
  >({
    mutationFn: async (data) => {
      const response = await axios.post(endpoint, data);

      return response.data;
    },

    onMutate: () => {
      toast.closeAll();
    },
    onSuccess: (data) => {
      queryClient.setQueryData([USER_RQ.LOGGED_IN_USER_QUERY], data);
      storeSession(data);
      let redirect;
      if (data.user.role === Role.User) {
        redirect = "/store";
      } else if (data.user.role === Role.Admin) {
        redirect = "/admin/dashboard";
      } else {
        redirect = "/vendor/dashboard";
      }
      router.replace(redirect);
    },
    onError: (error) => {
      toast({
        title: "Unable to register",
        description: rateLimitMessage(error) ?? "Please try again later",
        status: "error",
        duration: 9000,
        isClosable: true,
        position: "top",
      });
    },
  });

  return {
    data,
    mutate,
    isPending,
  };
};

// The endpoint decides the role of the new account; the client does not send one.
export const useRegisterMutation = () => useSignupMutation("/users/register");

export const useVendorRegisterMutation = () =>
  useSignupMutation("/users/register-vendor");

// const useLogoutMutation = () => {
//   const queryClient = useQueryClient();
//   const { data, mutate, isPending } = useMutation({
//     mutationFn: async () => {
//       //   const res = await axios({
//       //     url: "/auth/logout",
//       //     method: "post",
//       //   });
//       //   return res.data;
//     },
//     onSuccess() {
//       queryClient.setQueryData([USER_RQ.LOGGED_IN_USER_QUERY], null);
//     },
//   });

//   return {
//     data,
//     mutate,
//     isPending,
//   };
// };

export const useLoggedInUserQuery = () => {
  const { data, isPending } = useQuery<VerifyResponse>({
    queryKey: [USER_RQ.LOGGED_IN_USER_QUERY],
    // A 401 means "not logged in", an answer, not a failure to retry for several seconds.
    retry: false,
    queryFn: async () => {
      // Get the token from localStorage
      const authToken = localStorage.getItem("auth.token");

      // Make the GET request to /users/verify with the token
      const response = await axios.get("/users/verify", {
        headers: {
          Authorization: `Bearer ${authToken || ""}`,
        },
      });

      return response.data;
    },
  });

  return { data, isLoading: isPending };
};
