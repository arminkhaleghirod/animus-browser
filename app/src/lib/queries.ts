import { keepPreviousData, QueryClient, useQuery, type UseQueryResult } from "@tanstack/react-query";
import { ApiError, call } from "./api";
import type { Args, CommandName, Result } from "./api-types";

// The lore database never changes while the app runs, so results never go stale.
export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: Infinity,
      gcTime: 30 * 60 * 1000,
      refetchOnWindowFocus: false,
      retry: (failures, err) => err instanceof ApiError && err.code === "bridge-offline" && failures < 2,
    },
  },
});

interface Options {
  enabled?: boolean;
  /** Keep showing the previous result while new arguments load (lists, search). */
  keep?: boolean;
}

/** Run a read-only core command and cache the answer. */
export function useLore<C extends CommandName>(cmd: C, args: Args<C>, opts: Options = {}): UseQueryResult<Result<C>, ApiError> {
  return useQuery<Result<C>, ApiError>({
    queryKey: [cmd, args],
    queryFn: () => call(cmd, args),
    enabled: opts.enabled ?? true,
    placeholderData: opts.keep ? keepPreviousData : undefined,
  });
}

export function prefetchLore<C extends CommandName>(cmd: C, args: Args<C>): Promise<void> {
  return queryClient.prefetchQuery({ queryKey: [cmd, args], queryFn: () => call(cmd, args) });
}
