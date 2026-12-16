import "server-only";
import { createApi, requestForwarding } from "./api";
import { apiUrl } from "./server-env";

/** Calls the API's public link routes: no sign-in, with the customer's address for rate limits. */
export const publicApi: ReturnType<typeof createApi> = (method, path, body) =>
  createApi({
    baseUrl: apiUrl(),
    token: async () => undefined,
    forward: requestForwarding,
  })(method, path, body);
