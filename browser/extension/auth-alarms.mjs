// Alarms wake a suspended background; no hidden tab or perpetual keepalive.
export function authAlarms(alarms, auth, now = Date.now) {
  async function sync() {
    const state = await auth.status();
    if (state.connected)
      await alarms.create("facet-github-expiry", { when: state.expiresAt });
    else await alarms.clear("facet-github-expiry");
    if (state.pending)
      await alarms.create("facet-github-login", {
        when: Math.min(
          state.pending.expiresAt,
          now() + Math.max(30, state.pending.interval) * 1000,
        ),
      });
    else await alarms.clear("facet-github-login");
    return state;
  }
  async function handle(alarm) {
    if (!["facet-github-login", "facet-github-expiry"].includes(alarm.name))
      return;
    try {
      const state = await auth.status();
      if (alarm.name === "facet-github-login" && state.pending)
        await auth.poll();
      // status expires only the current credential, so an old alarm cannot revoke a new login.
    } finally {
      await sync();
    }
  }
  return { sync, handle };
}
