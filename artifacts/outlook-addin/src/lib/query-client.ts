import { QueryClient } from '@tanstack/react-query';

export const queryClient = new QueryClient({ defaultOptions: { queries: { refetchOnWindowFocus: false } } });

/** clear() also cancels in-flight reads so an old identity cannot refill cache. */
export function clearIdentityQueries() {
  queryClient.clear();
}
