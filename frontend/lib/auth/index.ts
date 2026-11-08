import type { AuthClient } from "@/lib/auth/client";
import { mockAuthClient } from "@/lib/auth/mock";

/**
 * Chooses the auth implementation once per page load.
 *
 * `NEXT_PUBLIC_AUTH_MODE=http` will select the FastAPI adapter when it lands;
 * until then the demo adapter is the only implementation.
 */
export function getAuthClient(): AuthClient {
  return mockAuthClient;
}
