import { useApi } from './api';

/** Whether the signed-in person's latest captain application was declined while they have no active captain profile. */
export function useDeclinedCaptainApplication(enabled: boolean): boolean {
  return useApi<{ declined: boolean }>(enabled ? '/captain/application' : null).data?.declined === true;
}
