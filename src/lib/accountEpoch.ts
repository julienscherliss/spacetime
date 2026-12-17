/*
 * Which signed-in account the in-memory billing data belongs to. Switching
 * accounts moves to a new epoch; a load that started under an earlier epoch
 * finishes without writing, so a late response for account B can never land
 * in account A's session.
 */
let epoch = 0;

export function currentAccountEpoch() {
  return epoch;
}

export function nextAccountEpoch() {
  epoch += 1;
  return epoch;
}
