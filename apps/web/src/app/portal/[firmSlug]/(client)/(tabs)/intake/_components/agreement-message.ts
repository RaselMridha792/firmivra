// The agreement message on the review step: plain functions, so they have unit tests.

/** Submit found no agreement loaded; cleared once it loads. */
export const AGREEMENT_NOT_LOADED = "The agreement couldn't be loaded. Please try again.";

/**
 * Intake guide A (#74): "couldn't be loaded" is about the load, so it goes once the agreement
 * arrives (a retry, or the refetch Submit started) instead of staying over the loaded agreement.
 * Any other message (a missing signature, say) stays until the client fixes it.
 */
export function agreementMessage(error: string, loaded: boolean): string {
  return error === AGREEMENT_NOT_LOADED && loaded ? '' : error;
}
