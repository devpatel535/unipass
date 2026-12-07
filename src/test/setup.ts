/**
 * Test environment.
 *
 * Node 22 provides WebCrypto and structuredClone on globalThis; IndexedDB it
 * does not, so Dexie runs against fake-indexeddb. btoa/atob exist in Node but
 * are asserted here, because a missing one would surface as a corrupt vault
 * rather than a clear failure.
 */

import 'fake-indexeddb/auto';

if (typeof globalThis.crypto?.subtle === 'undefined') {
  throw new Error('WebCrypto is unavailable; these tests require Node 20 or newer.');
}
if (typeof globalThis.btoa !== 'function' || typeof globalThis.atob !== 'function') {
  throw new Error('btoa/atob are unavailable in this runtime.');
}
