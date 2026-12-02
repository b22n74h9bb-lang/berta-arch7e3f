/**
 * Is this token still the current session for that user?
 *
 * A JWT that cannot be revoked is a password that never stops working: logout
 * cleared the browser cookie and left the token valid until its own expiry, and
 * the expiry was a year. The user row carries a generation; logging out bumps
 * it, and every token minted before the bump stops verifying here.
 *
 * A token with no generation predates this check. It is treated as *not*
 * current on purpose: honouring it would keep year-long tokens alive, which is
 * the thing being fixed. Everyone signs in once more, and that is the cost.
 */
export function sessionIsCurrent(input: {
  tokenGeneration: number | undefined;
  userGeneration: number;
}): boolean {
  const { tokenGeneration, userGeneration } = input;
  if (typeof tokenGeneration !== "number" || !Number.isInteger(tokenGeneration)) return false;
  if (!Number.isInteger(userGeneration) || userGeneration < 1) return false;
  return tokenGeneration === userGeneration;
}
