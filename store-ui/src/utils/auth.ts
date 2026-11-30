import Axios, { type AxiosInstance } from "axios";

const ACCESS_KEY = "auth.token";
const REFRESH_KEY = "auth.refresh";

const userServiceBaseUrl =
  process.env.USER_SERVICE_BASE_URL || "http://localhost:4000";

type Session = { accessToken: string; refreshToken: string };

export const storeSession = ({ accessToken, refreshToken }: Session) => {
  localStorage.setItem(ACCESS_KEY, accessToken);
  localStorage.setItem(REFRESH_KEY, refreshToken);
};

export const clearSession = () => {
  localStorage.removeItem(ACCESS_KEY);
  localStorage.removeItem(REFRESH_KEY);
};

// Tells the server to revoke the sign-in, then forgets it here either way.
export const signOut = async () => {
  const refreshToken = localStorage.getItem(REFRESH_KEY);
  clearSession();
  if (refreshToken) {
    await Axios.post(`${userServiceBaseUrl}/users/logout`, {
      refreshToken,
    }).catch(() => undefined);
  }
};

// Returns true if there is now a newer access token than the one that failed.
const exchange = async (failedToken: string): Promise<boolean> => {
  const current = localStorage.getItem(ACCESS_KEY);
  // Another request or tab already refreshed.
  if (current && current !== failedToken) return true;

  const refreshToken = localStorage.getItem(REFRESH_KEY);
  if (!refreshToken) return false;
  try {
    const { data } = await Axios.post<Session>(
      `${userServiceBaseUrl}/users/refresh`,
      { refreshToken }
    );
    storeSession(data);
    return true;
  } catch (error) {
    // Only a refusal ends the session; a network problem leaves it to be tried again.
    if (Axios.isAxiosError(error) && error.response?.status === 401) {
      clearSession();
      window.location.assign("/login");
    }
    return false;
  }
};

// A refresh token works once, so only one refresh may run at a time: here, and across tabs where
// the browser supports locks.
let refreshing: Promise<boolean> | undefined;
const refresh = (failedToken: string) => {
  refreshing ??= (
    typeof navigator !== "undefined" && navigator.locks
      ? (navigator.locks.request("auth.refresh", () =>
          exchange(failedToken)
        ) as Promise<boolean>)
      : exchange(failedToken)
  ).finally(() => (refreshing = undefined));
  return refreshing;
};

// When a request is refused because the access token expired, get a new one and send it again.
export const withAuthRefresh = (instance: AxiosInstance): AxiosInstance => {
  instance.interceptors.response.use(undefined, async (error) => {
    const config = Axios.isAxiosError(error)
      ? (error.config as typeof error.config & { retried?: boolean })
      : undefined;
    // Signed-out visitors have no refresh token: their 401 is simply the answer.
    if (
      !config ||
      error.response?.status !== 401 ||
      config.retried ||
      !localStorage.getItem(REFRESH_KEY)
    ) {
      throw error;
    }

    const failedToken = String(config.headers.Authorization ?? "").replace(
      "Bearer ",
      ""
    );
    if (!(await refresh(failedToken))) throw error;

    config.retried = true;
    config.headers.Authorization = `Bearer ${
      localStorage.getItem(ACCESS_KEY) ?? ""
    }`;
    return instance(config);
  });
  return instance;
};
