// Neus — AutoSync registration introspection must not escape into core UI
//
// Periodic Background Sync is optional. On Chromium headless shell, the registration
// object exposes periodicSync.getTags(), but calling it can reject with DOMException
// UnknownError. Before the guard, that rejection propagated out of AutoSync.isRegistered()
// while openSettingsModal() was preparing optional status text, so the entire settings
// modal never opened. Registration introspection is display-only information: if it fails,
// AutoSync reports "not registered" (the fail-closed side) and leaves core settings usable.

import { describe, it, expect, vi } from 'vitest';
import { extractFunction, evaluate } from './helpers/from-source.mjs';

function loadIsRegistered(registration, supported = true) {
  const fn = evaluate(extractFunction('isRegistered', '  '), ['isRegistered'], {
    isSupported: async () => supported,
    navigator: { serviceWorker: { ready: Promise.resolve(registration) } },
  }).isRegistered;
  return fn;
}

describe('AutoSync.isRegistered introspection fallback', () => {
  it('treats a getTags rejection as not registered instead of throwing', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const registration = {
      periodicSync: {
        getTags: async () => { throw new DOMException('Unknown error.', 'UnknownError'); },
      },
    };
    const isRegistered = loadIsRegistered(registration);
    await expect(isRegistered()).resolves.toBe(false);
    expect(warn).toHaveBeenCalledOnce();
    warn.mockRestore();
  });

  it('still reports true only when the neus-poll tag is present', async () => {
    const registration = { periodicSync: { getTags: async () => ['neus-poll'] } };
    await expect(loadIsRegistered(registration)()).resolves.toBe(true);
    registration.periodicSync.getTags = async () => ['other-tag'];
    await expect(loadIsRegistered(registration)()).resolves.toBe(false);
  });

  it('does not introspect at all when periodic sync is unsupported', async () => {
    const getTags = vi.fn(async () => ['neus-poll']);
    const isRegistered = loadIsRegistered({ periodicSync: { getTags } }, false);
    await expect(isRegistered()).resolves.toBe(false);
    expect(getTags).not.toHaveBeenCalled();
  });
});
