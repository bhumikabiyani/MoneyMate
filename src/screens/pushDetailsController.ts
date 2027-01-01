export type PushDetailsState = {
  /** Undefined while loading, null when the server does not offer the choice. */
  enabled: boolean | null | undefined;
  saving: boolean;
  error: 'load' | 'save' | null;
};

/** Account › Notifications: switches at once, and switches back if saving fails. */
export function createPushDetailsController({ load, save, onChange }: {
  load(): Promise<boolean | null>; save(enabled: boolean): Promise<void>; onChange(state: PushDetailsState): void;
}) {
  let state: PushDetailsState = { enabled: undefined, saving: false, error: null };
  const set = (next: Partial<PushDetailsState>) => onChange(state = { ...state, ...next });
  return {
    get state() { return state; },
    async load() {
      set({ enabled: undefined, error: null });
      try { set({ enabled: await load() }); } catch { set({ error: 'load' }); }
    },
    async toggle() {
      const before = state.enabled;
      if (typeof before !== 'boolean' || state.saving) return;
      set({ enabled: !before, saving: true, error: null });
      try { await save(!before); set({ saving: false }); } catch { set({ enabled: before, saving: false, error: 'save' }); }
    },
  };
}
