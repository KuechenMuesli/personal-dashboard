<script lang="ts">
  import { onMount, getContext, untrack } from 'svelte';
  import { page } from '$app/stores';
  import { i18n } from '$lib/i18n/i18n.svelte';
  import WidgetTabs from '$lib/components/WidgetTabs.svelte';
  import SettingsDialog from '$lib/components/SettingsDialog.svelte';
  import {
    calculateDailyBreaks,
    entryDurationMinutes,
    formatMinutes,
    localTodayIso,
    type HarvestCompanyProfile,
    type HarvestRawTimeEntry,
    type HarvestUserProfile,
    type TimeFormat
  } from '$lib/harvestOvertime';
  import {
    createHarvestTimeEntry,
    deleteHarvestTimeEntry,
    fetchHarvestProfile,
    fetchHarvestProjectAssignments,
    fetchHarvestTimeEntries,
    HarvestClientError,
    restartHarvestTimeEntry,
    stopHarvestTimeEntry,
    updateHarvestTimeEntry,
    type HarvestProjectAssignment
  } from '$lib/harvestClient';
  import {
    AlertCircle,
    Check,
    CheckCircle2,
    ChevronRight,
    Clock,
    Copy,
    Play,
    RefreshCw,
    Settings,
    Square,
    Trash2
  } from 'lucide-svelte';

  interface StoredSecret {
    accountId?: string;
    token?: string;
  }

  interface TrackingPrefs {
    timeFormat: TimeFormat;
    lastProjectId: number | null;
    lastTaskId: number | null;
  }

  interface CachedTrackingData {
    user: HarvestUserProfile | null;
    company: HarvestCompanyProfile | null;
    projects: HarvestProjectAssignment[];
    todayEntries: HarvestRawTimeEntry[];
    todayIso: string;
    fetchedAt: number;
  }

  let {
    id,
    width = 2,
    height = 5,
    isEditing = false,
    showSettings = $bindable(false)
  }: {
    id: string;
    width?: number;
    height?: number;
    isEditing?: boolean;
    showSettings?: boolean;
  } = $props();

  const getSecrets = getContext<() => Record<string, StoredSecret | string | undefined>>('secrets');
  const getSecretsLoaded = getContext<() => boolean>('secretsLoaded');

  const COOLDOWN_MS = 60 * 1000;
  const REFRESH_MS = 5 * 60 * 1000;
  const NOTE_DEBOUNCE_MS = 650;

  let accountId = $state('');
  let token = $state('');
  let timeFormat = $state<TimeFormat>('hhmm');

  let userProfile = $state<HarvestUserProfile | null>(null);
  let companyProfile = $state<HarvestCompanyProfile | null>(null);
  let projects = $state<HarvestProjectAssignment[]>([]);
  let todayEntries = $state<HarvestRawTimeEntry[]>([]);
  let entriesFetchedAt = $state(0);

  let selectedProjectId = $state<number | null>(null);
  let selectedTaskId = $state<number | null>(null);
  let noteInput = $state('');
  let startTimeInput = $state('');
  let endTimeInput = $state('');

  let activeTab = $state<'track' | 'entries'>('track');
  let entryToDelete = $state<HarvestRawTimeEntry | null>(null);
  let deleteDialogEl = $state<HTMLDialogElement | null>(null);

  let isLoading = $state(false);
  let isMutating = $state(false);
  let saveState = $state<'idle' | 'saving' | 'saved'>('idle');
  let errorMessage = $state<string | null>(null);
  let settingsLoaded = $state(false);
  let credsLoaded = $state(false);

  let testing = $state(false);
  let testResult = $state<{ ok: boolean; text: string } | null>(null);
  let reusedNotice = $state(false);

  let pixelWidth = $state(0);
  let nowMs = $state(Date.now());

  // Reine Sperren fuer Effekte & Debounce (nicht reaktiv).
  let inFlight = false;
  let attemptedKey = '';
  let attemptedAt = 0;
  let blockedKey: string | null = null;
  let boundRunningId: number | null = null;
  let lastSavedNote = '';
  let noteFocused = false;
  let noteDebounceTimer: ReturnType<typeof setTimeout> | null = null;
  let savedBadgeTimer: ReturnType<typeof setTimeout> | null = null;

  const isConfigured = $derived(Boolean(accountId.trim() && token.trim()));
  const syncKey = $derived(isConfigured ? `${accountId.trim()}|${token.trim()}` : '');

  const isRow1 = $derived(height <= 1);
  const isRow2 = $derived(height === 2);
  const showHeaderTabs = $derived(height >= 3 && pixelWidth >= 230);
  const inlineActionButton = $derived(pixelWidth >= 480);

  const runningEntry = $derived(todayEntries.find((e) => Boolean(e.is_running)) ?? null);
  const stoppedEntries = $derived(todayEntries.filter((e) => !e.is_running));
  const latestEntry = $derived(todayEntries[0] ?? null);

  const runningHasEndTime = $derived(Boolean(runningEntry && endTimeInput));
  const isManualBlock = $derived(!runningEntry && Boolean(startTimeInput && endTimeInput));
  const blockMinutes = $derived.by(() => {
    if (!startTimeInput || !endTimeInput) return null;
    return computeTimeDiffMinutes(startTimeInput, endTimeInput);
  });

  const selectedProject = $derived(
    projects.find((p) => p.project.id === selectedProjectId) ?? null
  );
  const availableTasks = $derived(selectedProject?.task_assignments ?? []);

  const tabOptions = $derived([
    { value: 'track', label: i18n.t.w.harvestTracking.tabTrack },
    {
      value: 'entries',
      label:
        stoppedEntries.length > 0
          ? `${i18n.t.w.harvestTracking.tabEntries} (${stoppedEntries.length})`
          : i18n.t.w.harvestTracking.tabEntries
    }
  ]);

  const projectsByClient = $derived.by(() => {
    const groups = new Map<string, HarvestProjectAssignment[]>();
    for (const item of projects) {
      const clientName = item.client?.name || '—';
      const list = groups.get(clientName) ?? [];
      list.push(item);
      groups.set(clientName, list);
    }
    return [...groups.entries()];
  });

  const existingHarvestCreds = $derived.by(() => {
    const secrets = getSecrets ? getSecrets() : {};
    for (const [serviceId, value] of Object.entries(secrets)) {
      if (serviceId === id || !value || typeof value !== 'object') continue;
      const a = String(value.accountId ?? '').trim();
      const t = String(value.token ?? '').trim();
      if (a && t) return { accountId: a, token: t };
    }
    if (typeof localStorage !== 'undefined') {
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (!k || !k.startsWith('harvest-secret-') || k === `harvest-secret-${id}`) continue;
        try {
          const parsed = JSON.parse(localStorage.getItem(k) || '') as StoredSecret;
          const a = String(parsed.accountId ?? '').trim();
          const t = String(parsed.token ?? '').trim();
          if (a && t) return { accountId: a, token: t };
        } catch {
          // Beschaedigten lokalen Eintrag ueberspringen
        }
      }
    }
    return null;
  });

  const cardTitle = $derived.by(() => {
    if (isLoading && projects.length === 0) return i18n.t.w.common.syncing;
    if (showHeaderTabs && pixelWidth < 340) return i18n.t.w.harvestTracking.shortTitle;
    if (pixelWidth > 0 && pixelWidth < 210) return i18n.t.w.harvestTracking.shortTitle;
    return i18n.t.w.harvestTracking.title;
  });

  const runningSeconds = $derived.by(() => {
    if (!runningEntry) return 0;
    const baseSeconds = Math.round(Number(runningEntry.hours ?? 0) * 3600);
    const delta = entriesFetchedAt > 0 ? Math.max(0, Math.floor((nowMs - entriesFetchedAt) / 1000)) : 0;
    return baseSeconds + delta;
  });

  const todayTotalMinutes = $derived.by(() => {
    let total = 0;
    for (const entry of todayEntries) {
      if (entry.is_running) {
        total += Math.round(runningSeconds / 60);
      } else {
        total += entryDurationMinutes(entry);
      }
    }
    return total;
  });

  const todayBreaks = $derived(calculateDailyBreaks(todayEntries));

  // Loesch-Bestaetigungsdialog oeffnen/schliessen
  $effect(() => {
    if (entryToDelete && deleteDialogEl && !deleteDialogEl.open) {
      deleteDialogEl.showModal();
    } else if (!entryToDelete && deleteDialogEl?.open) {
      deleteDialogEl.close();
    }
  });

  // 1-Sekunden-Tick nur solange wirklich ein Timer laeuft.
  $effect(() => {
    if (!runningEntry) return;
    nowMs = Date.now();
    const timer = setInterval(() => {
      nowMs = Date.now();
    }, 1000);
    return () => clearInterval(timer);
  });

  // Formularfelder automatisch mit dem aktuell laufenden Timer synchronisieren.
  $effect(() => {
    const active = runningEntry;
    untrack(() => {
      if (active && active.id != null) {
        const isNewActive = boundRunningId !== active.id;
        const pid = Number(active.project?.id);
        const tid = Number(active.task?.id);
        if (isNewActive) {
          clearNoteDebounce();
          boundRunningId = active.id;
          if (pid) selectedProjectId = pid;
          if (tid) selectedTaskId = tid;
          noteInput = active.notes || '';
          lastSavedNote = noteInput.trim();
          startTimeInput = toHtmlTimeInput(active.started_time);
          endTimeInput = '';
          saveState = 'idle';
        } else if (!noteFocused && noteDebounceTimer === null) {
          const remoteNote = active.notes || '';
          if (remoteNote !== noteInput) {
            noteInput = remoteNote;
            lastSavedNote = remoteNote.trim();
          }
          if (!endTimeInput) {
            const remoteStart = toHtmlTimeInput(active.started_time);
            if (remoteStart && remoteStart !== startTimeInput) {
              startTimeInput = remoteStart;
            }
          }
        }
      } else if (boundRunningId !== null) {
        clearNoteDebounce();
        boundRunningId = null;
        noteInput = '';
        lastSavedNote = '';
        startTimeInput = '';
        endTimeInput = '';
        saveState = 'idle';
      }
    });
  });

  $effect(() => {
    const secrets = getSecrets ? getSecrets() : {};
    const secretsLoaded = getSecretsLoaded ? getSecretsLoaded() : true;
    if (!secretsLoaded || credsLoaded) return;

    const stored = secrets[id];
    if (stored && typeof stored === 'object') {
      accountId = String(stored.accountId ?? '');
      token = String(stored.token ?? '');
    } else if (typeof localStorage !== 'undefined') {
      const localRaw = localStorage.getItem(`harvest-secret-${id}`);
      if (localRaw) {
        try {
          const parsed = JSON.parse(localRaw) as StoredSecret;
          accountId = String(parsed.accountId ?? '');
          token = String(parsed.token ?? '');
        } catch {
          // Ignorieren
        }
      }
    }
    credsLoaded = true;
  });

  $effect(() => {
    const key = syncKey;
    const ready = credsLoaded && settingsLoaded && isConfigured;
    untrack(() => {
      if (ready && key) maybeLoad(key);
    });
  });

  // Im Leerlauf sicherstellen, dass Projekt & Aufgabe gueltig vorselektiert sind.
  $effect(() => {
    if (projects.length === 0 || runningEntry) return;
    if (selectedProjectId === null || !projects.some((p) => p.project.id === selectedProjectId)) {
      selectedProjectId = projects[0].project.id;
    }
  });

  $effect(() => {
    if (runningEntry) return;
    if (availableTasks.length === 0) {
      selectedTaskId = null;
      return;
    }
    if (selectedTaskId === null || !availableTasks.some((t) => t.task.id === selectedTaskId)) {
      selectedTaskId = availableTasks[0].task.id;
    }
  });

  onMount(() => {
    loadLocalState();
    settingsLoaded = true;

    const timer = setInterval(() => {
      if (isConfigured && syncKey && syncKey !== blockedKey) {
        syncAll(syncKey, true);
      }
    }, REFRESH_MS);

    const onExternalUpdate = () => {
      if (isConfigured && syncKey) syncAll(syncKey, true);
    };
    window.addEventListener('harvest-entries-updated', onExternalUpdate);

    return () => {
      clearInterval(timer);
      clearNoteDebounce();
      if (savedBadgeTimer) clearTimeout(savedBadgeTimer);
      window.removeEventListener('harvest-entries-updated', onExternalUpdate);
    };
  });

  function clearNoteDebounce() {
    if (noteDebounceTimer) {
      clearTimeout(noteDebounceTimer);
      noteDebounceTimer = null;
    }
  }

  function flashSavedState() {
    saveState = 'saved';
    if (savedBadgeTimer) clearTimeout(savedBadgeTimer);
    savedBadgeTimer = setTimeout(() => {
      if (saveState === 'saved') saveState = 'idle';
    }, 1600);
  }

  function loadLocalState() {
    if (typeof localStorage === 'undefined') return;

    const saved = localStorage.getItem(`harvest-tracking-settings-${id}`);
    if (saved) {
      try {
        const parsed = JSON.parse(saved) as Partial<TrackingPrefs>;
        if (parsed.timeFormat === 'decimal' || parsed.timeFormat === 'hhmm') {
          timeFormat = parsed.timeFormat;
        }
        if (typeof parsed.lastProjectId === 'number') selectedProjectId = parsed.lastProjectId;
        if (typeof parsed.lastTaskId === 'number') selectedTaskId = parsed.lastTaskId;
      } catch {
        // Ignorieren
      }
    }

    const cachedRaw = localStorage.getItem(`harvest-cache-${id}`);
    if (cachedRaw) {
      try {
        const parsed = JSON.parse(cachedRaw) as CachedTrackingData;
        userProfile = parsed.user ?? null;
        companyProfile = parsed.company ?? null;
        projects = Array.isArray(parsed.projects) ? parsed.projects : [];
        if (parsed.todayIso === localTodayIso() && Array.isArray(parsed.todayEntries)) {
          todayEntries = parsed.todayEntries;
          entriesFetchedAt = parsed.fetchedAt || 0;
        }
      } catch {
        // Ignorieren
      }
    }
  }

  function persistPrefs() {
    if (typeof localStorage === 'undefined') return;
    const prefs: TrackingPrefs = {
      timeFormat,
      lastProjectId: selectedProjectId,
      lastTaskId: selectedTaskId
    };
    localStorage.setItem(`harvest-tracking-settings-${id}`, JSON.stringify(prefs));
  }

  function persistCache() {
    if (typeof localStorage === 'undefined') return;
    const payload: CachedTrackingData = {
      user: userProfile,
      company: companyProfile,
      projects,
      todayEntries,
      todayIso: localTodayIso(),
      fetchedAt: entriesFetchedAt
    };
    try {
      localStorage.setItem(`harvest-cache-${id}`, JSON.stringify(payload));
    } catch {
      // Quota voll
    }
  }

  async function saveSettings() {
    persistPrefs();

    const cleanCreds = { accountId: accountId.trim(), token: token.trim() };
    accountId = cleanCreds.accountId;
    token = cleanCreds.token;
    reusedNotice = false;
    testResult = null;

    if ($page.data.session) {
      try {
        await fetch('/api/secrets', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ service: id, key: cleanCreds })
        });
        if (typeof localStorage !== 'undefined') {
          localStorage.removeItem(`harvest-secret-${id}`);
        }
      } catch (e) {
        console.error('Failed to save Harvest tracking secret', e);
      }
    } else if (typeof localStorage !== 'undefined') {
      if (cleanCreds.accountId || cleanCreds.token) {
        localStorage.setItem(`harvest-secret-${id}`, JSON.stringify(cleanCreds));
      } else {
        localStorage.removeItem(`harvest-secret-${id}`);
      }
    }

    showSettings = false;
    blockedKey = null;
    attemptedAt = 0;

    if (cleanCreds.accountId && cleanCreds.token) {
      syncAll(`${cleanCreds.accountId}|${cleanCreds.token}`, true);
    }
  }

  function reuseExistingCreds() {
    if (!existingHarvestCreds) return;
    accountId = existingHarvestCreds.accountId;
    token = existingHarvestCreds.token;
    reusedNotice = true;
    testResult = null;
  }

  async function runConnectionTest() {
    testing = true;
    testResult = null;
    try {
      const { user } = await fetchHarvestProfile({ accountId, token });
      const name = [user.first_name, user.last_name].filter(Boolean).join(' ') || user.email || 'Harvest';
      testResult = {
        ok: true,
        text: i18n.t.w.harvest.connectedAs.replace('{name}', name)
      };
    } catch (err) {
      testResult = { ok: false, text: describeError(err).message };
    } finally {
      testing = false;
    }
  }

  function describeError(err: unknown): { message: string; fatal: boolean } {
    if (err instanceof HarvestClientError) {
      if (err.kind === 'auth') return { message: i18n.t.w.harvest.errorAuth, fatal: true };
      if (err.kind === 'forbidden') return { message: i18n.t.w.harvest.errorForbidden, fatal: true };
      if (err.kind === 'rate') return { message: i18n.t.w.harvest.errorRate, fatal: false };
      return { message: err.message || i18n.t.w.harvest.errorGeneric, fatal: false };
    }
    return { message: i18n.t.w.harvest.errorGeneric, fatal: false };
  }

  function maybeLoad(key: string) {
    if (!key || inFlight || key === blockedKey) return;
    if (key === attemptedKey && Date.now() - attemptedAt < COOLDOWN_MS) return;
    syncAll(key, false);
  }

  async function syncAll(key: string, force: boolean) {
    if (!isConfigured || inFlight) return;
    if (!force && key === blockedKey) return;

    inFlight = true;
    isLoading = true;
    errorMessage = null;
    attemptedKey = key;
    attemptedAt = Date.now();

    const creds = { accountId: accountId.trim(), token: token.trim() };
    const today = localTodayIso();

    try {
      const [{ user, company }, assigned] = await Promise.all([
        fetchHarvestProfile(creds),
        fetchHarvestProjectAssignments(creds)
      ]);
      const entries = await fetchHarvestTimeEntries(creds, {
        userId: user.id,
        fromDate: today,
        toDate: today
      });

      userProfile = user;
      companyProfile = company;
      projects = assigned;
      todayEntries = entries;
      entriesFetchedAt = Date.now();
      nowMs = entriesFetchedAt;
      blockedKey = null;
      persistCache();
    } catch (err) {
      const info = describeError(err);
      errorMessage = info.message;
      if (info.fatal) blockedKey = key;
    } finally {
      isLoading = false;
      inFlight = false;
    }
  }

  async function refreshTodayOnly() {
    if (!isConfigured) return;
    const creds = { accountId: accountId.trim(), token: token.trim() };
    const today = localTodayIso();
    const entries = await fetchHarvestTimeEntries(creds, {
      userId: userProfile?.id,
      fromDate: today,
      toDate: today
    });
    todayEntries = entries;
    entriesFetchedAt = Date.now();
    nowMs = entriesFetchedAt;
    persistCache();
  }

  function replaceLocalEntry(updated: HarvestRawTimeEntry) {
    if (updated.id == null) return;
    todayEntries = todayEntries.map((e) => (e.id === updated.id ? updated : e));
    entriesFetchedAt = Date.now();
    nowMs = entriesFetchedAt;
    persistCache();
  }

  function notifyOtherWidgets() {
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('harvest-entries-updated'));
    }
  }

  function refreshNow() {
    if (!isConfigured) return;
    blockedKey = null;
    attemptedAt = 0;
    syncAll(syncKey, true);
  }

  async function handleProjectChange(e: Event) {
    const nextPid = Number((e.currentTarget as HTMLSelectElement).value);
    if (!Number.isFinite(nextPid)) return;
    selectedProjectId = nextPid;

    const proj = projects.find((p) => p.project.id === nextPid);
    const tasks = proj?.task_assignments ?? [];
    let nextTid = selectedTaskId;
    if (!tasks.some((t) => t.task.id === nextTid)) {
      nextTid = tasks[0]?.task.id ?? null;
      selectedTaskId = nextTid;
    }
    persistPrefs();

    if (runningEntry?.id != null && nextTid !== null) {
      await patchRunningEntry(runningEntry.id, { project_id: nextPid, task_id: nextTid });
    }
  }

  async function handleTaskChange(e: Event) {
    const nextTid = Number((e.currentTarget as HTMLSelectElement).value);
    if (!Number.isFinite(nextTid)) return;
    selectedTaskId = nextTid;
    persistPrefs();

    if (runningEntry?.id != null) {
      await patchRunningEntry(runningEntry.id, { task_id: nextTid });
    }
  }

  function handleNoteInput() {
    if (!runningEntry?.id) return;
    clearNoteDebounce();
    const targetId = runningEntry.id;
    noteDebounceTimer = setTimeout(() => {
      noteDebounceTimer = null;
      flushRunningNote(targetId);
    }, NOTE_DEBOUNCE_MS);
  }

  function handleNoteBlur() {
    noteFocused = false;
    if (runningEntry?.id != null) {
      clearNoteDebounce();
      flushRunningNote(runningEntry.id);
    }
  }

  function handleNoteKeydown(e: KeyboardEvent) {
    // Enter bleibt fuer normale Zeilenumbrueche im Freitext; Cmd/Ctrl+Enter startet oder speichert.
    e.stopPropagation();
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      if (runningEntry?.id != null) {
        clearNoteDebounce();
        flushRunningNote(runningEntry.id);
      } else {
        startNewTimer();
      }
    }
  }

  async function flushRunningNote(entryId: number) {
    const trimmed = noteInput.trim();
    if (trimmed === lastSavedNote) return;
    await patchRunningEntry(entryId, { notes: trimmed });
  }

  function toHtmlTimeInput(raw: string | null | undefined): string {
    if (!raw) return '';
    let s = String(raw).trim().toLowerCase();
    let ampm: 'am' | 'pm' | null = null;
    if (s.endsWith('am') || s.endsWith('pm')) {
      ampm = s.slice(-2) as 'am' | 'pm';
      s = s.slice(0, -2).trim();
    }
    const parts = s.split(':');
    if (parts.length !== 2) return '';
    let h = Number(parts[0]);
    const m = Number(parts[1]);
    if (!Number.isInteger(h) || !Number.isInteger(m) || m < 0 || m > 59) return '';
    if (ampm === 'am' && h === 12) h = 0;
    else if (ampm === 'pm' && h !== 12) h += 12;
    if (h < 0 || h > 23) return '';
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
  }

  function toHarvestTimeString(hhmm: string): string {
    const parts = hhmm.split(':');
    if (parts.length !== 2) return hhmm;
    const h = Number(parts[0]);
    const m = Number(parts[1]);
    if (!Number.isInteger(h) || !Number.isInteger(m)) return hhmm;
    if (companyProfile?.clock === '12h') {
      const suffix = h >= 12 ? 'pm' : 'am';
      const h12 = h % 12 === 0 ? 12 : h % 12;
      return `${h12}:${String(m).padStart(2, '0')}${suffix}`;
    }
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
  }

  function computeTimeDiffMinutes(startHhmm: string, endHhmm: string): number | null {
    const s = startHhmm.split(':').map(Number);
    const e = endHhmm.split(':').map(Number);
    if (s.length !== 2 || e.length !== 2 || s.some(Number.isNaN) || e.some(Number.isNaN)) return null;
    let diff = (e[0] * 60 + e[1]) - (s[0] * 60 + s[1]);
    if (diff < 0) diff += 24 * 60;
    return diff;
  }

  async function handleStartTimeChange(e: Event) {
    const val = (e.currentTarget as HTMLInputElement).value;
    startTimeInput = val;
    // Nur die Startzeit einer laufenden Stoppuhr live nachziehen, solange keine Endzeit
    // gesetzt ist -- es wird niemals automatisch gebucht oder gestoppt.
    if (
      runningEntry?.id != null &&
      val &&
      !endTimeInput &&
      companyProfile?.wants_timestamp_timers !== false
    ) {
      await patchRunningEntry(runningEntry.id, { started_time: toHarvestTimeString(val) });
    }
  }

  async function bookRunningEntry(entry: HarvestRawTimeEntry) {
    if (!isConfigured || isMutating || entry.id == null || !endTimeInput) return;
    isMutating = true;
    errorMessage = null;
    clearNoteDebounce();

    const creds = { accountId: accountId.trim(), token: token.trim() };
    try {
      const trimmedNote = noteInput.trim();
      const payload: {
        started_time?: string;
        ended_time?: string;
        notes?: string;
      } = {};
      if (trimmedNote !== lastSavedNote) payload.notes = trimmedNote;

      if (companyProfile?.wants_timestamp_timers !== false) {
        if (startTimeInput) payload.started_time = toHarvestTimeString(startTimeInput);
        payload.ended_time = toHarvestTimeString(endTimeInput);
        await updateHarvestTimeEntry(creds, entry.id, payload);
      } else {
        const diffMins = startTimeInput ? computeTimeDiffMinutes(startTimeInput, endTimeInput) : null;
        const durationPayload: { notes?: string; hours?: number } = {};
        if (payload.notes !== undefined) durationPayload.notes = payload.notes;
        if (diffMins !== null && diffMins > 0) {
          durationPayload.hours = Math.round((diffMins / 60) * 100) / 100;
        }
        if (Object.keys(durationPayload).length > 0) {
          await updateHarvestTimeEntry(creds, entry.id, durationPayload);
        }
        await stopHarvestTimeEntry(creds, entry.id);
      }
      lastSavedNote = trimmedNote;
      await refreshTodayOnly();
      notifyOtherWidgets();
    } catch (err) {
      errorMessage = describeError(err).message;
    } finally {
      isMutating = false;
    }
  }

  async function patchRunningEntry(
    entryId: number,
    payload: {
      project_id?: number;
      task_id?: number;
      notes?: string;
      started_time?: string;
      ended_time?: string;
    }
  ) {
    if (!isConfigured) return;
    saveState = 'saving';
    errorMessage = null;
    const creds = { accountId: accountId.trim(), token: token.trim() };

    try {
      const updated = await updateHarvestTimeEntry(creds, entryId, payload);
      if (payload.notes !== undefined) {
        lastSavedNote = payload.notes;
      }
      replaceLocalEntry(updated);
      flashSavedState();
      notifyOtherWidgets();
    } catch (err) {
      saveState = 'idle';
      errorMessage = describeError(err).message;
    }
  }

  async function startNewTimer() {
    if (!isConfigured || isMutating || selectedProjectId === null || selectedTaskId === null) return;
    isMutating = true;
    errorMessage = null;
    persistPrefs();

    const creds = { accountId: accountId.trim(), token: token.trim() };
    const useTimestamps = companyProfile?.wants_timestamp_timers !== false;
    const payload: {
      project_id: number;
      task_id: number;
      spent_date: string;
      notes?: string;
      hours?: number;
      started_time?: string;
      ended_time?: string;
    } = {
      project_id: selectedProjectId,
      task_id: selectedTaskId,
      spent_date: localTodayIso(),
      notes: noteInput.trim() || undefined
    };

    if (useTimestamps) {
      if (startTimeInput) payload.started_time = toHarvestTimeString(startTimeInput);
      if (endTimeInput) payload.ended_time = toHarvestTimeString(endTimeInput);
    } else if (startTimeInput && endTimeInput) {
      const diffMins = computeTimeDiffMinutes(startTimeInput, endTimeInput);
      if (diffMins !== null && diffMins > 0) {
        payload.hours = Math.round((diffMins / 60) * 100) / 100;
      }
    }

    try {
      await createHarvestTimeEntry(creds, payload);
      if (endTimeInput) {
        noteInput = '';
        startTimeInput = '';
        endTimeInput = '';
      }
      await refreshTodayOnly();
      notifyOtherWidgets();
    } catch (err) {
      errorMessage = describeError(err).message;
    } finally {
      isMutating = false;
    }
  }

  async function stopEntry(entry: HarvestRawTimeEntry) {
    if (!isConfigured || isMutating || entry.id == null) return;
    isMutating = true;
    errorMessage = null;
    clearNoteDebounce();

    const creds = { accountId: accountId.trim(), token: token.trim() };
    try {
      const trimmedNote = noteInput.trim();
      if (entry.is_running && trimmedNote !== lastSavedNote) {
        await updateHarvestTimeEntry(creds, entry.id, { notes: trimmedNote });
        lastSavedNote = trimmedNote;
      }
      await stopHarvestTimeEntry(creds, entry.id);
      await refreshTodayOnly();
      notifyOtherWidgets();
    } catch (err) {
      errorMessage = describeError(err).message;
    } finally {
      isMutating = false;
    }
  }

  async function resumeEntry(entry: HarvestRawTimeEntry) {
    if (!isConfigured || isMutating || entry.id == null) return;
    isMutating = true;
    errorMessage = null;

    const creds = { accountId: accountId.trim(), token: token.trim() };
    try {
      // Accounts mit Start-/Endzeit-Tracking koennen gestoppte Eintraege nicht per
      // /restart fortsetzen -- dort legt Harvest einen neuen Eintrag ab jetzt an.
      if (companyProfile?.wants_timestamp_timers) {
        const pid = Number(entry.project?.id);
        const tid = Number(entry.task?.id);
        if (pid && tid) {
          await createHarvestTimeEntry(creds, {
            project_id: pid,
            task_id: tid,
            spent_date: localTodayIso(),
            notes: entry.notes || undefined
          });
        }
      } else {
        await restartHarvestTimeEntry(creds, entry.id);
      }
      await refreshTodayOnly();
      activeTab = 'track';
      notifyOtherWidgets();
    } catch (err) {
      errorMessage = describeError(err).message;
    } finally {
      isMutating = false;
    }
  }

  function requestDelete(entry: HarvestRawTimeEntry) {
    entryToDelete = entry;
  }

  async function confirmDelete() {
    const target = entryToDelete;
    entryToDelete = null;
    if (!target || !isConfigured || isMutating || target.id == null) return;

    isMutating = true;
    errorMessage = null;
    clearNoteDebounce();

    const creds = { accountId: accountId.trim(), token: token.trim() };
    try {
      await deleteHarvestTimeEntry(creds, target.id);
      await refreshTodayOnly();
      notifyOtherWidgets();
    } catch (err) {
      errorMessage = describeError(err).message;
    } finally {
      isMutating = false;
    }
  }

  function formatLiveSeconds(totalSeconds: number): string {
    const safe = Math.max(0, Math.floor(totalSeconds));
    const h = Math.floor(safe / 3600);
    const m = Math.floor((safe % 3600) / 60);
    const s = safe % 60;
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }

  function fmt(minutes: number): string {
    return formatMinutes(minutes, timeFormat, {
      locale: i18n.dateLocale,
      unit: 'h'
    });
  }

  function formatEntryDeleteDesc(entry: HarvestRawTimeEntry): string {
    const name = [entry.project?.name, entry.task?.name].filter(Boolean).join(' · ') || 'Harvest';
    const dur = entry.is_running
      ? formatLiveSeconds(runningSeconds)
      : fmt(entryDurationMinutes(entry));
    return i18n.t.w.harvestTracking.deleteConfirmDesc
      .replace('{name}', name)
      .replace('{duration}', dur);
  }
</script>

<div class="h-full w-full" bind:clientWidth={pixelWidth}>
  {#if isRow1}
    <!-- Hoehe 1 (~34px): einzeilige Timer-Statusleiste -->
    <div class="ds-card flex h-full w-full items-center justify-between gap-2 overflow-hidden px-3 text-primary">
      {#if !isConfigured && !showSettings}
        <button
          type="button"
          onclick={() => (showSettings = true)}
          class="ds-focus flex h-full w-full items-center justify-center gap-1.5 text-muted transition-colors hover:text-accent"
        >
          <Settings size={13} />
          <span class="ds-label truncate text-inherit">{i18n.t.w.harvestTracking.shortTitle}</span>
        </button>
      {:else if runningEntry}
        <div class="flex min-w-0 items-center gap-2">
          <span class="h-2 w-2 shrink-0 animate-pulse rounded-full bg-success"></span>
          <span class="truncate text-xs font-medium text-primary">
            {runningEntry.project?.name || 'Harvest'}
          </span>
        </div>
        <div class="flex shrink-0 items-center gap-2">
          <span class="ds-numeric text-xs font-semibold text-success">
            {formatLiveSeconds(runningSeconds)}
          </span>
          <button
            type="button"
            onclick={() => stopEntry(runningEntry)}
            disabled={isMutating}
            class="ds-icon-btn h-5 w-5 bg-danger-soft text-danger hover:bg-danger hover:text-on-accent"
            title={i18n.t.w.harvestTracking.stop}
          >
            <Square size={10} fill="currentColor" />
          </button>
        </div>
      {:else}
        <div class="flex min-w-0 items-center gap-2">
          <Clock size={13} class="shrink-0 text-muted" />
          <span class="ds-caption truncate text-xs">
            {todayTotalMinutes > 0 ? `${i18n.t.w.harvestTracking.todayEntries}: ${fmt(todayTotalMinutes)}` : i18n.t.w.harvestTracking.noTimerRunning}
          </span>
        </div>
        {#if latestEntry}
          <button
            type="button"
            onclick={() => resumeEntry(latestEntry)}
            disabled={isMutating}
            class="ds-icon-btn h-5 w-5 bg-accent-soft text-accent hover:bg-accent hover:text-on-accent"
            title={`${i18n.t.w.harvestTracking.resume}: ${latestEntry.project?.name || ''}`}
          >
            <Play size={10} fill="currentColor" />
          </button>
        {:else if selectedProjectId !== null && selectedTaskId !== null}
          <button
            type="button"
            onclick={startNewTimer}
            disabled={isMutating}
            class="ds-icon-btn h-5 w-5 bg-accent-soft text-accent hover:bg-accent hover:text-on-accent"
            title={i18n.t.w.harvestTracking.start}
          >
            <Play size={10} fill="currentColor" />
          </button>
        {/if}
      {/if}
    </div>

  {:else if isRow2}
    <!-- Hoehe 2 (~84px): kompakter Live-Timer oder Schnellstart -->
    <div class="ds-card flex h-full w-full flex-col justify-between overflow-hidden px-3 py-2 text-primary">
      {#if !isConfigured && !showSettings}
        <button
          type="button"
          onclick={() => (showSettings = true)}
          class="ds-focus flex h-full w-full items-center justify-center gap-2 rounded-lg text-muted transition-colors hover:text-accent"
        >
          <Settings size={14} />
          <span class="ds-label truncate text-inherit">
            {i18n.t.w.common.configureWidget.replace('{widget}', i18n.t.w.harvestTracking.shortTitle)}
          </span>
        </button>
      {:else}
        <div class="flex items-center justify-between gap-2">
          <span class="ds-label truncate">{cardTitle}</span>
          <div class="flex shrink-0 items-center gap-1.5">
            <span class="ds-caption ds-numeric text-[10px]">{fmt(todayTotalMinutes)}</span>
            <button
              type="button"
              class="ds-icon-btn h-5 w-5"
              onclick={refreshNow}
              disabled={isLoading || !isConfigured}
              title={i18n.t.w.common.refresh}
            >
              <RefreshCw size={11} class={isLoading ? 'animate-spin' : ''} />
            </button>
          </div>
        </div>

        {#if errorMessage}
          <p class="truncate text-[11px] text-danger" title={errorMessage}>{errorMessage}</p>
        {:else if runningEntry}
          <div class="flex items-center justify-between gap-2">
            <div class="min-w-0">
              <div class="flex items-center gap-1.5">
                <span class="h-1.5 w-1.5 shrink-0 animate-pulse rounded-full bg-success"></span>
                <span class="truncate text-xs font-semibold text-primary">
                  {runningEntry.project?.name || 'Harvest'}
                </span>
              </div>
              <div class="ds-caption truncate text-[10px]">
                {runningEntry.task?.name || ''}{runningEntry.notes ? ` · ${runningEntry.notes}` : ''}
              </div>
            </div>
            <div class="flex shrink-0 items-center gap-1.5">
              <span class="ds-numeric text-sm font-semibold text-success">
                {formatLiveSeconds(runningSeconds)}
              </span>
              <button
                type="button"
                onclick={() => stopEntry(runningEntry)}
                disabled={isMutating}
                class="ds-icon-btn h-6 w-6 bg-danger-soft text-danger hover:bg-danger hover:text-on-accent"
                title={i18n.t.w.harvestTracking.stop}
              >
                <Square size={10} fill="currentColor" />
              </button>
            </div>
          </div>
        {:else if latestEntry}
          <div class="flex items-center justify-between gap-2">
            <div class="min-w-0">
              <div class="truncate text-xs font-medium text-primary">
                {latestEntry.project?.name || 'Harvest'}
              </div>
              <div class="ds-caption truncate text-[10px]">{latestEntry.task?.name || ''}</div>
            </div>
            <button
              type="button"
              onclick={() => resumeEntry(latestEntry)}
              disabled={isMutating}
              class="ds-btn ds-btn-primary shrink-0 rounded-lg px-2.5 py-1 text-xs"
            >
              <Play size={11} fill="currentColor" />
              {#if pixelWidth >= 200}
                <span>{i18n.t.w.harvestTracking.start}</span>
              {/if}
            </button>
          </div>
        {:else}
          <div class="flex items-center justify-between gap-2">
            <span class="ds-caption truncate text-[11px]">{i18n.t.w.harvestTracking.noTimerRunning}</span>
            {#if selectedProjectId !== null && selectedTaskId !== null}
              <button
                type="button"
                onclick={startNewTimer}
                disabled={isMutating}
                class="ds-btn ds-btn-primary shrink-0 rounded-lg px-2.5 py-1 text-xs"
              >
                <Play size={11} fill="currentColor" />
                <span>{i18n.t.w.harvestTracking.start}</span>
              </button>
            {/if}
          </div>
        {/if}
      {/if}
    </div>

  {:else}
    <!-- Hoehe 3+: Zwei aufgeraeumte Tabs (Tracken | Heute), ohne Box-in-Box -->
    <div class="ds-card flex h-full w-full flex-col overflow-hidden px-3.5 py-3 text-primary">
      {#if !isConfigured && !showSettings}
        <button
          type="button"
          onclick={() => (showSettings = true)}
          class="ds-focus flex h-full w-full items-center justify-center gap-2 rounded-md text-muted transition-colors hover:text-accent"
        >
          <Settings size={14} />
          <span class="ds-label truncate text-inherit">
            {i18n.t.w.common.configureWidget.replace('{widget}', i18n.t.w.harvestTracking.title)}
          </span>
        </button>
      {:else}
        <div class="mb-2.5 flex shrink-0 items-center justify-between gap-2 border-b border-line pb-2">
          <div class="flex min-w-0 items-center gap-2">
            <h2 class="ds-label truncate">{cardTitle}</h2>
            {#if runningEntry}
              <span
                class="h-1.5 w-1.5 shrink-0 animate-pulse rounded-full bg-success"
                title={i18n.t.w.harvestTracking.runningLabel}
              ></span>
            {/if}
            {#if pixelWidth >= 380}
              <span class="ds-caption ds-numeric shrink-0 text-[10px]">{fmt(todayTotalMinutes)}</span>
            {/if}
          </div>

          <div class="ds-segment shrink-0">
            {#if showHeaderTabs}
              <WidgetTabs options={tabOptions} bind:selected={activeTab} />
            {/if}
            <button
              type="button"
              class="ds-icon-btn h-5 w-5"
              onclick={refreshNow}
              disabled={isLoading || !isConfigured}
              title={i18n.t.w.common.refresh}
            >
              <RefreshCw size={11} class={isLoading ? 'animate-spin' : ''} />
            </button>
          </div>
        </div>

        {#if !showHeaderTabs}
          <div class="ds-segment mb-2.5 w-full shrink-0">
            <WidgetTabs fullWidth options={tabOptions} bind:selected={activeTab} />
          </div>
        {/if}

        {#if errorMessage}
          <div class="ds-alert ds-alert-error mb-2.5 shrink-0 py-1.5 text-[11px]">{errorMessage}</div>
        {/if}

        {#if activeTab === 'track'}
          {#if projects.length === 0 && !isLoading}
            <div class="ds-well my-auto p-4 text-center">
              <p class="ds-caption">{i18n.t.w.harvestTracking.noProjects}</p>
            </div>
          {:else}
            <div class="flex min-h-0 flex-1 flex-col gap-2.5">
              <!-- Zeile 1: Projekt & Aufgabe -->
              <div class="grid shrink-0 gap-2 {pixelWidth >= 280 ? 'grid-cols-[3fr_2fr]' : 'grid-cols-1'}">
                <select
                  value={selectedProjectId ?? ''}
                  onchange={handleProjectChange}
                  disabled={isLoading || projects.length === 0}
                  aria-label={i18n.t.w.harvestTracking.project}
                  class="ds-input cursor-pointer truncate rounded-sm py-1.5 pr-7 text-xs"
                >
                  {#if projects.length === 0}
                    <option value="">{i18n.t.w.harvestTracking.selectProject}</option>
                  {/if}
                  {#each projectsByClient as [clientName, items] (clientName)}
                    <optgroup label={clientName}>
                      {#each items as item (item.project.id)}
                        <option value={item.project.id}>{item.project.name}</option>
                      {/each}
                    </optgroup>
                  {/each}
                </select>

                <select
                  value={selectedTaskId ?? ''}
                  onchange={handleTaskChange}
                  disabled={isLoading || availableTasks.length === 0}
                  aria-label={i18n.t.w.harvestTracking.task}
                  class="ds-input cursor-pointer truncate rounded-sm py-1.5 pr-7 text-xs"
                >
                  {#if availableTasks.length === 0}
                    <option value="">{i18n.t.w.harvestTracking.selectTask}</option>
                  {/if}
                  {#each availableTasks as t (t.task.id)}
                    <option value={t.task.id}>{t.task.name}</option>
                  {/each}
                </select>
              </div>

              <!-- Zeile 2: Freitext-Kommentar (waechst flexibel mit der Widget-Hoehe) -->
              {#if height >= 4 || pixelWidth >= 280}
                <textarea
                  bind:value={noteInput}
                  rows={2}
                  placeholder={runningEntry
                    ? i18n.t.w.harvestTracking.notesRunningPlaceholder
                    : i18n.t.w.harvestTracking.notesPlaceholder}
                  onfocus={() => (noteFocused = true)}
                  oninput={handleNoteInput}
                  onblur={handleNoteBlur}
                  onkeydown={handleNoteKeydown}
                  class="ds-input ds-scroll block min-h-[44px] w-full flex-1 resize-none rounded-sm py-2 text-xs leading-relaxed"
                ></textarea>
              {/if}

              <!-- Zeile 3: Startzeit bis Endzeit + Aktionsleiste (konstante Hoehe, kein Layout-Sprung) -->
              <div class="flex shrink-0 gap-2 {inlineActionButton ? 'flex-row items-center' : 'flex-col'}">
                <div class="flex min-w-0 flex-1 items-center gap-2">
                  <input
                    type="time"
                    bind:value={startTimeInput}
                    onchange={handleStartTimeChange}
                    onkeydown={(e) => e.stopPropagation()}
                    disabled={isMutating}
                    aria-label={i18n.t.w.harvestTracking.startTime}
                    class="ds-input ds-numeric min-w-0 flex-1 rounded-sm px-2.5 py-1.5 text-xs"
                  />
                  <span class="ds-caption shrink-0 text-[11px]">{i18n.t.w.harvestTracking.timeRangeTo}</span>
                  <input
                    type="time"
                    bind:value={endTimeInput}
                    onkeydown={(e) => e.stopPropagation()}
                    disabled={isMutating}
                    aria-label={i18n.t.w.harvestTracking.endTime}
                    class="ds-input ds-numeric min-w-0 flex-1 rounded-sm px-2.5 py-1.5 text-xs"
                  />
                </div>

                {#if runningEntry && !runningHasEndTime}
                  <!-- Laufende Stoppuhr (gruen) + blauer Buchen-Button -->
                  <div class="flex h-[34px] items-stretch gap-2 {inlineActionButton ? 'shrink-0' : 'w-full'}">
                    <div
                      class="flex min-w-0 flex-1 items-center justify-between gap-2 rounded-sm border border-success/35 bg-success/10 px-2.5 text-success"
                    >
                      <div class="flex min-w-0 items-center gap-2">
                        <span class="h-2 w-2 shrink-0 animate-pulse rounded-full bg-success"></span>
                        <span class="ds-numeric text-xs font-semibold tracking-tight text-success">
                          {formatLiveSeconds(runningSeconds)}
                        </span>
                        {#if saveState === 'saving' && pixelWidth >= 280}
                          <span class="truncate text-[10px] text-success/75">{i18n.t.w.harvestTracking.savingChanges}</span>
                        {:else if saveState === 'saved'}
                          <Check size={11} class="shrink-0 text-success/80" />
                        {/if}
                      </div>
                      <button
                        type="button"
                        onclick={() => requestDelete(runningEntry)}
                        disabled={isMutating}
                        class="ds-icon-btn h-5 w-5 shrink-0 text-success/65 hover:text-danger"
                        title={i18n.t.w.harvestTracking.deleteEntry}
                      >
                        <Trash2 size={11} />
                      </button>
                    </div>
                    <button
                      type="button"
                      onclick={() => stopEntry(runningEntry)}
                      disabled={isMutating}
                      class="ds-btn ds-btn-primary h-full shrink-0 rounded-sm px-3.5 text-xs"
                      title={i18n.t.w.harvestTracking.logEntry}
                    >
                      <Check size={12} />
                      <span>{i18n.t.w.harvestTracking.logEntry}</span>
                    </button>
                  </div>
                {:else if runningEntry && runningHasEndTime}
                  <!-- Zweite Zeit bei laufender Stoppuhr: neutrale Zeitdauer + blauer Buchen-Button -->
                  <div class="flex h-[34px] items-stretch gap-2 {inlineActionButton ? 'shrink-0' : 'w-full'}">
                    <div
                      class="flex min-w-0 flex-1 items-center justify-between gap-2 rounded-sm border border-line bg-sunken px-2.5 text-primary"
                    >
                      <div class="flex min-w-0 items-center gap-1.5">
                        <Clock size={12} class="shrink-0 text-muted" />
                        <span class="ds-numeric truncate text-xs font-semibold text-primary">
                          {blockMinutes !== null ? fmt(blockMinutes) : '--:--'}
                        </span>
                      </div>
                      <button
                        type="button"
                        onclick={() => requestDelete(runningEntry)}
                        disabled={isMutating}
                        class="ds-icon-btn h-5 w-5 shrink-0 opacity-60 hover:text-danger hover:opacity-100"
                        title={i18n.t.w.harvestTracking.deleteEntry}
                      >
                        <Trash2 size={11} />
                      </button>
                    </div>
                    <button
                      type="button"
                      onclick={() => bookRunningEntry(runningEntry)}
                      disabled={isMutating || !startTimeInput}
                      class="ds-btn ds-btn-primary h-full shrink-0 rounded-sm px-3.5 text-xs"
                      title={i18n.t.w.harvestTracking.logEntry}
                    >
                      <Check size={12} />
                      <span>{i18n.t.w.harvestTracking.logEntry}</span>
                    </button>
                  </div>
                {:else if isManualBlock}
                  <!-- Manuelle Buchung (Start & Ende gesetzt): neutrale Zeitdauer + blauer Buchen-Button -->
                  <div class="flex h-[34px] items-stretch gap-2 {inlineActionButton ? 'shrink-0' : 'w-full'}">
                    <div
                      class="flex min-w-0 flex-1 items-center gap-1.5 rounded-sm border border-line bg-sunken px-2.5 text-primary"
                    >
                      <Clock size={12} class="shrink-0 text-muted" />
                      <span class="ds-numeric truncate text-xs font-semibold text-primary">
                        {blockMinutes !== null ? fmt(blockMinutes) : '--:--'}
                      </span>
                    </div>
                    <button
                      type="button"
                      onclick={startNewTimer}
                      disabled={isMutating || selectedProjectId === null || selectedTaskId === null}
                      class="ds-btn ds-btn-primary h-full shrink-0 rounded-sm px-3.5 text-xs"
                      title={i18n.t.w.harvestTracking.logEntry}
                    >
                      <Check size={12} />
                      <span>{i18n.t.w.harvestTracking.logEntry}</span>
                    </button>
                  </div>
                {:else}
                  <!-- Leerlauf: blauer Start-Button -->
                  <button
                    type="button"
                    onclick={startNewTimer}
                    disabled={isMutating || selectedProjectId === null || selectedTaskId === null || (Boolean(endTimeInput) && !startTimeInput)}
                    class="ds-btn ds-btn-primary h-[34px] rounded-sm px-3.5 text-xs {inlineActionButton ? 'shrink-0' : 'w-full'}"
                  >
                    <Play size={11} fill="currentColor" />
                    <span>{i18n.t.w.harvestTracking.start}</span>
                  </button>
                {/if}
              </div>
            </div>
          {/if}

        {:else}
          <!-- Tab: Heutige Buchungen -->
          <div class="flex flex-1 flex-col gap-2 overflow-hidden">
            {#if todayEntries.length > 0}
              <div class="grid shrink-0 gap-2 {todayBreaks.hasTimestamps ? 'grid-cols-2' : 'grid-cols-1'}">
                <div class="flex items-baseline justify-between gap-2 rounded-sm border border-line bg-fill px-2.5 py-1.5">
                  <span class="ds-caption text-[11px]">{i18n.t.w.harvestTracking.bookedToday}</span>
                  <span class="ds-numeric text-xs font-semibold text-primary">
                    {fmt(todayTotalMinutes)}
                  </span>
                </div>
                {#if todayBreaks.hasTimestamps}
                  <div class="flex items-baseline justify-between gap-2 rounded-sm border border-line bg-fill px-2.5 py-1.5">
                    <span class="ds-caption text-[11px]">{i18n.t.w.harvestTracking.breaksToday}</span>
                    <span class="ds-numeric text-xs font-semibold text-secondary">
                      {fmt(todayBreaks.breakMinutes)}
                    </span>
                  </div>
                {/if}
              </div>
            {/if}

            <div class="ds-scroll flex-1 space-y-1.5 overflow-y-auto pr-0.5">
              {#if runningEntry}
                <button
                  type="button"
                  onclick={() => (activeTab = 'track')}
                  class="flex w-full cursor-pointer items-center justify-between gap-2 rounded-sm border border-success/35 bg-success/10 px-3 py-2 text-left text-xs transition-colors hover:bg-success/15"
                >
                  <span class="flex min-w-0 items-center gap-2">
                    <span class="h-2 w-2 shrink-0 animate-pulse rounded-full bg-success"></span>
                    <span class="truncate font-medium text-primary">
                      {runningEntry.project?.name || 'Harvest'}
                    </span>
                  </span>
                  <span class="flex shrink-0 items-center gap-1.5 text-success">
                    <span class="ds-numeric font-semibold">{formatLiveSeconds(runningSeconds)}</span>
                    <ChevronRight size={13} />
                  </span>
                </button>
              {/if}

              {#if stoppedEntries.length === 0}
                {#if !runningEntry}
                  <div class="flex h-full items-center justify-center py-6 text-center">
                    <span class="ds-caption">{i18n.t.w.harvestTracking.noEntriesToday}</span>
                  </div>
                {/if}
              {:else}
                {#each stoppedEntries as entry (entry.id)}
                  <div
                    class="group flex items-center justify-between gap-2 rounded-sm border border-line bg-fill px-3 py-2 text-xs transition-colors hover:border-line-strong"
                  >
                    <div class="min-w-0 flex-1">
                      <div class="truncate font-medium text-primary">
                        {entry.project?.name || '—'}
                      </div>
                      <div class="ds-caption truncate text-[10px]">
                        {#if entry.started_time && entry.ended_time}
                          <span class="ds-numeric">{toHtmlTimeInput(entry.started_time)}–{toHtmlTimeInput(entry.ended_time)}</span>
                          <span> · </span>
                        {/if}
                        {entry.task?.name || '—'}{entry.notes ? ` · ${entry.notes.replace(/\s+/g, ' ')}` : ''}
                      </div>
                    </div>

                    <div class="flex shrink-0 items-center gap-1.5">
                      <span class="ds-numeric text-[11px] font-semibold text-secondary">
                        {fmt(entryDurationMinutes(entry))}
                      </span>

                      <button
                        type="button"
                        onclick={() => resumeEntry(entry)}
                        disabled={isMutating}
                        class="ds-icon-btn h-6 w-6 bg-fill-strong text-secondary hover:bg-accent hover:text-on-accent"
                        title={i18n.t.w.harvestTracking.resume}
                      >
                        <Play size={10} fill="currentColor" />
                      </button>

                      <button
                        type="button"
                        onclick={() => requestDelete(entry)}
                        disabled={isMutating}
                        class="ds-icon-btn h-6 w-6 opacity-60 transition-opacity hover:text-danger hover:opacity-100"
                        title={i18n.t.w.harvestTracking.deleteEntry}
                      >
                        <Trash2 size={11} />
                      </button>
                    </div>
                  </div>
                {/each}
              {/if}
            </div>
          </div>
        {/if}
      {/if}
    </div>
  {/if}
</div>

<!-- Loesch-Bestaetigungsdialog -->
<dialog
  bind:this={deleteDialogEl}
  class="ds-dialog ds-panel m-auto w-[90vw] max-w-sm p-6 text-primary outline-none"
  oncancel={(e) => { e.preventDefault(); entryToDelete = null; }}
>
  {#if entryToDelete}
    <h4 class="mb-2 text-base font-semibold text-primary">
      {i18n.t.w.harvestTracking.deleteConfirmTitle}
    </h4>
    <p class="mb-5 text-sm text-secondary">
      {formatEntryDeleteDesc(entryToDelete)}
    </p>
    <div class="flex justify-end gap-2">
      <button type="button" class="ds-btn ds-btn-ghost" onclick={() => (entryToDelete = null)}>
        {i18n.t.w.common.cancel}
      </button>
      <button type="button" class="ds-btn ds-btn-danger" onclick={confirmDelete}>
        {i18n.t.delete}
      </button>
    </div>
  {/if}
</dialog>

<SettingsDialog
  title={i18n.t.w.harvestTracking.settings}
  bind:show={showSettings}
  data={[accountId, token, timeFormat]}
  onRevert={(restored) => {
    accountId = restored[0] as string;
    token = restored[1] as string;
    timeFormat = restored[2] as TimeFormat;
    reusedNotice = false;
    testResult = null;
  }}
  onSave={saveSettings}
>
  <div class="space-y-4">
    {#if existingHarvestCreds}
      <button
        type="button"
        onclick={reuseExistingCreds}
        class="ds-btn ds-btn-secondary w-full justify-center text-xs"
      >
        <Copy size={13} />
        <span>{i18n.t.w.harvestTracking.reuseCredentials}</span>
      </button>
      {#if reusedNotice}
        <div class="ds-alert ds-alert-success">{i18n.t.w.harvestTracking.reusedNotice}</div>
      {/if}
    {/if}

    <div class="space-y-1.5">
      <label for="hvt-account-{id}" class="ds-label block">{i18n.t.w.harvest.accountId}</label>
      <input
        id="hvt-account-{id}"
        type="text"
        bind:value={accountId}
        placeholder={i18n.t.w.harvest.accountIdPlaceholder}
        class="ds-input"
        onkeydown={(e) => e.stopPropagation()}
      />
    </div>

    <div class="space-y-1.5">
      <label for="hvt-token-{id}" class="ds-label block">{i18n.t.w.harvest.token}</label>
      <input
        id="hvt-token-{id}"
        type="password"
        autocomplete="new-password"
        bind:value={token}
        placeholder={i18n.t.w.harvest.tokenPlaceholder}
        class="ds-input"
        onkeydown={(e) => e.stopPropagation()}
      />
      <p class="ds-caption">
        {i18n.t.w.harvest.tokenHelp}
        <a
          href="https://id.getharvest.com/developers"
          target="_blank"
          rel="noopener noreferrer"
          class="text-accent hover:underline"
        >id.getharvest.com/developers</a>
      </p>
    </div>

    <div class="space-y-1.5">
      <span class="ds-label block">{i18n.t.w.harvest.timeFormat}</span>
      <div class="ds-segment w-full">
        <WidgetTabs
          fullWidth
          options={[
            { value: 'hhmm', label: i18n.t.w.harvest.formatHhmm },
            { value: 'decimal', label: i18n.t.w.harvest.formatDecimal }
          ]}
          bind:selected={timeFormat}
        />
      </div>
    </div>

    <div class="pt-1">
      <button
        type="button"
        class="ds-btn ds-btn-secondary text-xs"
        onclick={runConnectionTest}
        disabled={testing || !accountId.trim() || !token.trim()}
      >
        {testing ? i18n.t.w.harvest.testing : i18n.t.w.harvest.testConnection}
      </button>
    </div>

    {#if testResult}
      <div class="ds-alert flex items-center gap-2 {testResult.ok ? 'ds-alert-success' : 'ds-alert-error'}">
        {#if testResult.ok}
          <CheckCircle2 size={14} class="shrink-0" />
        {:else}
          <AlertCircle size={14} class="shrink-0" />
        {/if}
        <span>{testResult.text}</span>
      </div>
    {/if}
  </div>
</SettingsDialog>
