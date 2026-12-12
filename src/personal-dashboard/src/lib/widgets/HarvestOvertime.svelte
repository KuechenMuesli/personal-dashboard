<script lang="ts">
  import { onMount, getContext, untrack } from 'svelte';
  import { page } from '$app/stores';
  import { i18n } from '$lib/i18n/i18n.svelte';
  import WidgetTabs from '$lib/components/WidgetTabs.svelte';
  import SettingsDialog from '$lib/components/SettingsDialog.svelte';
  import HarvestSettingsForm from '$lib/components/HarvestSettingsForm.svelte';
  import {
    calculateOvertime,
    createDefaultSettings,
    detectCompTimeCandidates,
    estimateTargetFinish,
    formatClockTime,
    formatMinutes,
    localTodayIso,
    normalizeSettings,
    type DayStatus,
    type HarvestCompanyProfile,
    type HarvestRawTimeEntry,
    type HarvestSettings,
    type HarvestUserProfile,
    type TargetFinishEstimate,
    type WeekSummary
  } from '$lib/harvestOvertime';
  import {
    fetchHarvestProfile,
    fetchHarvestTimeEntries,
    HarvestClientError
  } from '$lib/harvestClient';
  import {
    AlertTriangle,
    Check,
    ChevronDown,
    ChevronRight,
    Clock,
    RefreshCw,
    Settings
  } from 'lucide-svelte';

  interface StoredSecret {
    accountId?: string;
    token?: string;
  }

  interface CachedHarvestData {
    user: HarvestUserProfile | null;
    company: HarvestCompanyProfile | null;
    entries: HarvestRawTimeEntry[];
    syncedAt: number;
    syncedFrom: string;
  }

  let {
    id,
    width = 2,
    height = 2,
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

  const COOLDOWN_MS = 2 * 60 * 1000;
  const REFRESH_MS = 10 * 60 * 1000;

  let accountId = $state('');
  let token = $state('');
  let settings = $state<HarvestSettings>(createDefaultSettings());

  let userProfile = $state<HarvestUserProfile | null>(null);
  let companyProfile = $state<HarvestCompanyProfile | null>(null);
  let rawEntries = $state<HarvestRawTimeEntry[]>([]);
  let lastSync = $state(0);

  let isLoading = $state(false);
  let errorMessage = $state<string | null>(null);
  let settingsLoaded = $state(false);
  let credsLoaded = $state(false);

  let pixelWidth = $state(0);
  let activeView = $state<'overview' | 'weeks'>('overview');
  let expandedWeeks = $state<Record<string, boolean>>({});
  let nowMinutes = $state(currentLocalMinutes());

  function currentLocalMinutes(now: Date = new Date()): number {
    return now.getHours() * 60 + now.getMinutes();
  }

  // Reine Sperren fuer den Sync-Effekt -- nicht reaktiv, damit ein fehlgeschlagener
  // Abruf den Effekt nicht sofort wieder ausloest.
  let inFlight = false;
  let attemptedKey = '';
  let attemptedAt = 0;
  let blockedKey: string | null = null;

  const isConfigured = $derived(Boolean(accountId.trim() && token.trim()));
  const syncKey = $derived(
    isConfigured ? `${accountId.trim()}|${token.trim()}|${settings.startDate}` : ''
  );

  // Jede Rasterreihe ist 50px hoch (abzueglich 16px Wrapper-Padding).
  const isRow1 = $derived(height <= 1);
  const isRow2 = $derived(height === 2);
  const isRow3 = $derived(height === 3);
  const isRow4 = $derived(height === 4);
  const hasTabs = $derived(height >= 4);
  const showHeaderTabs = $derived(hasTabs && pixelWidth >= 295);
  const showBottomWarning = $derived(!isRow4 && showHeaderTabs);

  const overtime = $derived.by(() => {
    if (!isConfigured && rawEntries.length === 0) return null;
    return calculateOvertime(rawEntries, settings, userProfile, companyProfile);
  });

  const targetFinish = $derived.by<TargetFinishEstimate | null>(() => {
    if (!overtime) return null;
    const todayIso = overtime.summary.todayIso;
    const todayEntries = rawEntries.filter((e) => (e.spent_date || '').slice(0, 10) === todayIso);
    return estimateTargetFinish({
      todayEntries,
      todayTargetMinutes: overtime.summary.todayTargetMinutes,
      plannedBreakMinutes: settings.plannedBreakMinutes,
      nowMinutes,
      rules: settings.rules
    });
  });

  const smartCompCandidate = $derived.by(() => {
    if (!overtime) return null;
    return detectCompTimeCandidates(overtime.catalog.tasks)[0] ?? null;
  });

  const reversedWeeks = $derived.by(() => {
    if (!overtime) return [] as WeekSummary[];
    return [...overtime.weeks].reverse();
  });

  const viewTabOptions = $derived([
    { value: 'overview', label: i18n.t.w.harvest.tabOverview },
    { value: 'weeks', label: i18n.t.w.harvest.tabWeeks }
  ]);

  const cardTitle = $derived.by(() => {
    if (isLoading && !overtime) return i18n.t.w.common.syncing;
    if (showHeaderTabs && pixelWidth < 400) return i18n.t.w.harvest.shortTitle;
    if (pixelWidth > 0 && pixelWidth < 250) return i18n.t.w.harvest.shortTitle;
    return i18n.t.w.harvest.title;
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
          // Beschaedigter lokaler Eintrag wird ignoriert
        }
      }
    }
    credsLoaded = true;
  });

  $effect(() => {
    const key = syncKey;
    const ready = credsLoaded && settingsLoaded && isConfigured;
    untrack(() => {
      if (ready && key) maybeSync(key);
    });
  });

  onMount(() => {
    loadLocalState();
    settingsLoaded = true;

    const timer = setInterval(() => {
      if (isConfigured && syncKey && syncKey !== blockedKey) {
        syncFromHarvest(syncKey, true);
      }
    }, REFRESH_MS);

    // Minuten-Tick, damit eine laufende Pause ueber die geplante Pausenzeit hinaus
    // das voraussichtliche Soll-Ende live weiterschiebt.
    const clockTimer = setInterval(() => {
      nowMinutes = currentLocalMinutes();
    }, 30_000);

    const onExternalUpdate = () => {
      if (isConfigured && syncKey) refreshNow();
    };
    window.addEventListener('harvest-entries-updated', onExternalUpdate);

    return () => {
      clearInterval(timer);
      clearInterval(clockTimer);
      window.removeEventListener('harvest-entries-updated', onExternalUpdate);
    };
  });

  function loadLocalState() {
    if (typeof localStorage === 'undefined') return;

    const savedSettings = localStorage.getItem(`harvest-settings-${id}`);
    if (savedSettings) {
      try {
        settings = normalizeSettings(JSON.parse(savedSettings) as Partial<HarvestSettings>);
      } catch {
        settings = createDefaultSettings();
      }
    }

    const cachedRaw = localStorage.getItem(`harvest-cache-${id}`);
    if (cachedRaw) {
      try {
        const parsed = JSON.parse(cachedRaw) as CachedHarvestData;
        userProfile = parsed.user ?? null;
        companyProfile = parsed.company ?? null;
        rawEntries = Array.isArray(parsed.entries) ? parsed.entries : [];
        lastSync = parsed.syncedAt || 0;
        if (parsed.syncedFrom === settings.startDate && parsed.syncedAt) {
          attemptedAt = parsed.syncedAt;
        }
      } catch {
        // Veralteter Cache wird beim naechsten Sync ueberschrieben
      }
    }
  }

  function persistSettingsOnly() {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(`harvest-settings-${id}`, JSON.stringify(settings));
  }

  async function saveSettings() {
    settings = normalizeSettings(settings);
    persistSettingsOnly();

    const cleanCreds = { accountId: accountId.trim(), token: token.trim() };
    accountId = cleanCreds.accountId;
    token = cleanCreds.token;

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
        console.error('Failed to save Harvest secret', e);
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
      const nextKey = `${cleanCreds.accountId}|${cleanCreds.token}|${settings.startDate}`;
      syncFromHarvest(nextKey, true);
    }
  }

  function maybeSync(key: string) {
    if (!key || inFlight || key === blockedKey) return;
    if (key === attemptedKey && Date.now() - attemptedAt < COOLDOWN_MS) return;
    if (rawEntries.length > 0 && lastSync > 0 && Date.now() - lastSync < COOLDOWN_MS && attemptedKey === '') {
      attemptedKey = key;
      attemptedAt = lastSync;
      return;
    }
    syncFromHarvest(key, false);
  }

  function describeHarvestError(err: unknown): { message: string; fatal: boolean } {
    if (err instanceof HarvestClientError) {
      if (err.kind === 'auth') return { message: i18n.t.w.harvest.errorAuth, fatal: true };
      if (err.kind === 'forbidden') return { message: i18n.t.w.harvest.errorForbidden, fatal: true };
      if (err.kind === 'rate') return { message: i18n.t.w.harvest.errorRate, fatal: false };
      return { message: err.message || i18n.t.w.harvest.errorGeneric, fatal: false };
    }
    return { message: i18n.t.w.harvest.errorGeneric, fatal: false };
  }

  async function syncFromHarvest(key: string, force: boolean) {
    if (!isConfigured || inFlight) return;
    if (!force && key === blockedKey) return;

    inFlight = true;
    isLoading = true;
    errorMessage = null;
    attemptedKey = key;
    attemptedAt = Date.now();

    const creds = { accountId: accountId.trim(), token: token.trim() };
    const fromDate = settings.startDate;
    const tomorrow = new Date();
    tomorrow.setDate(tomorrow.getDate() + 1);
    const toDate = localTodayIso(tomorrow);

    try {
      const { user, company } = await fetchHarvestProfile(creds);
      const entries = await fetchHarvestTimeEntries(creds, {
        userId: user.id,
        fromDate,
        toDate
      });

      userProfile = user;
      companyProfile = company;
      rawEntries = entries;
      lastSync = Date.now();
      blockedKey = null;

      if (typeof localStorage !== 'undefined') {
        const cachePayload: CachedHarvestData = {
          user,
          company,
          entries,
          syncedAt: lastSync,
          syncedFrom: fromDate
        };
        try {
          localStorage.setItem(`harvest-cache-${id}`, JSON.stringify(cachePayload));
        } catch {
          // Quota voll: Live-Daten bleiben im Speicher verfuegbar
        }
      }
    } catch (err) {
      const info = describeHarvestError(err);
      errorMessage = info.message;
      if (info.fatal) blockedKey = key;
    } finally {
      isLoading = false;
      inFlight = false;
    }
  }

  function refreshNow() {
    if (!isConfigured) return;
    blockedKey = null;
    attemptedAt = 0;
    syncFromHarvest(syncKey, true);
  }

  function toggleIncludeToday() {
    settings = {
      ...settings,
      includeToday: !settings.includeToday
    };
    persistSettingsOnly();
  }

  function applySmartCompRule(taskId: string) {
    settings = {
      ...settings,
      rules: {
        ...settings.rules,
        tasks: {
          ...settings.rules.tasks,
          [taskId]: 'comp_time'
        }
      }
    };
    persistSettingsOnly();
  }

  function toggleWeek(weekKey: string) {
    expandedWeeks = { ...expandedWeeks, [weekKey]: !expandedWeeks[weekKey] };
  }

  function openUnloggedWeeks() {
    const nextExpanded: Record<string, boolean> = { ...expandedWeeks };
    for (const wk of reversedWeeks) {
      if (wk.unloggedWorkdays > 0) {
        nextExpanded[wk.weekKey] = true;
      }
    }
    expandedWeeks = nextExpanded;
    activeView = 'weeks';
  }

  function fmt(minutes: number, signed = false): string {
    return formatMinutes(minutes, settings.timeFormat, {
      signed,
      locale: i18n.dateLocale,
      unit: 'h'
    });
  }

  function fmtPair(actualMinutes: number, targetMinutes: number): string {
    const a = formatMinutes(actualMinutes, settings.timeFormat, {
      locale: i18n.dateLocale,
      unit: ''
    });
    const t = formatMinutes(targetMinutes, settings.timeFormat, {
      locale: i18n.dateLocale,
      unit: 'h'
    });
    return `${a} / ${t}`;
  }

  function fmtShortDate(iso: string): string {
    if (!iso || iso.length < 10) return '—';
    const [, m, d] = iso.slice(0, 10).split('-');
    return i18n.currentLang === 'de' ? `${d}.${m}.` : `${m}/${d}`;
  }

  function fmtEquivDays(daysOff: number): string {
    const absStr = Math.abs(daysOff).toFixed(1);
    const localized = i18n.currentLang === 'de' ? absStr.replace('.', ',') : absStr;
    return daysOff >= 0
      ? i18n.t.w.harvest.equivDaysPositive.replace('{days}', localized)
      : i18n.t.w.harvest.equivDaysNegative.replace('{days}', localized);
  }

  function fmtUnloggedSummary(count: number): string {
    return count === 1
      ? i18n.t.w.harvest.unloggedSummaryOne
      : i18n.t.w.harvest.unloggedSummaryMany.replace('{count}', String(count));
  }

  function fmtFinishClock(minutes: number, withSuffix = false): string {
    const base = formatClockTime(minutes, { hour12: i18n.hour12 });
    const suffix = withSuffix && !i18n.hour12 ? i18n.t.w.harvest.clockSuffix : '';
    return suffix ? `${base} ${suffix}` : base;
  }

  function fmtFinishTooltip(est: TargetFinishEstimate): string {
    if (est.status === 'reached' || est.estimatedEndMinutes === null) {
      return i18n.t.w.harvest.targetReached;
    }
    return i18n.t.w.harvest.estimatedEndTooltip
      .replace('{time}', fmtFinishClock(est.estimatedEndMinutes, true))
      .replace('{taken}', String(est.breakTakenMinutes))
      .replace('{planned}', String(est.plannedBreakMinutes))
      .replace('{remaining}', fmt(est.remainingWorkMinutes));
  }

  function balanceTone(minutes: number): string {
    if (minutes > 0) return 'text-success';
    if (minutes < 0) return 'text-danger';
    return 'text-primary';
  }

  function statusLabel(status: DayStatus): string {
    const h = i18n.t.w.harvest;
    switch (status) {
      case 'working':
        return h.statusWorking;
      case 'weekend':
        return h.statusWeekend;
      case 'holiday':
        return h.statusHoliday;
      case 'half_holiday':
        return h.statusHalfHoliday;
      case 'vacation':
        return h.statusVacation;
      case 'sick':
        return h.statusSick;
      case 'comp_time':
        return h.statusCompTime;
      default:
        return h.statusCustom;
    }
  }
</script>

{#snippet includeTodayToggle(showLabel = true)}
  <button
    type="button"
    role="checkbox"
    aria-checked={settings.includeToday}
    onclick={toggleIncludeToday}
    title={i18n.t.w.harvest.includeToday}
    class="ds-focus inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-sm px-1.5 py-1 text-[11px] font-medium transition-colors hover:bg-fill {settings.includeToday
      ? 'text-secondary hover:text-primary'
      : 'text-muted hover:text-secondary'}"
  >
    <span
      class="flex h-3 w-3 shrink-0 items-center justify-center rounded-[3px] border transition-colors {settings.includeToday
        ? 'border-accent bg-accent text-on-accent'
        : 'border-line-strong bg-sunken'}"
    >
      {#if settings.includeToday}
        <Check size={9} strokeWidth={3} />
      {/if}
    </span>
    {#if showLabel}
      <span>{i18n.t.w.harvest.today}</span>
    {/if}
  </button>
{/snippet}

<div class="h-full w-full" bind:clientWidth={pixelWidth}>
  {#if isRow1}
    <!-- Hoehe 1 (~34px): einzeilige Statuskachel -->
    <div class="ds-card flex h-full w-full items-center justify-between gap-2 overflow-hidden px-3 text-primary">
      {#if !isConfigured && !showSettings}
        <button
          type="button"
          onclick={() => (showSettings = true)}
          class="ds-focus flex h-full w-full items-center justify-center gap-1.5 text-muted transition-colors hover:text-accent"
        >
          <Settings size={13} />
          <span class="ds-label truncate text-inherit">{i18n.t.w.harvest.shortTitle}</span>
        </button>
      {:else if overtime}
        {@const s = overtime.summary}
        <div class="flex min-w-0 items-center gap-2">
          <span class="relative flex shrink-0 items-center text-muted">
            <Clock size={13} />
            {#if s.hasRunningTimer}
              <span class="absolute -top-0.5 -right-0.5 h-1.5 w-1.5 rounded-full bg-success"></span>
            {/if}
          </span>
          {#if pixelWidth >= 200}
            <span class="ds-label truncate">{i18n.t.w.harvest.shortTitle}</span>
          {/if}
        </div>

        <div class="flex shrink-0 items-center gap-2">
          {#if s.unloggedWorkdays > 0}
            <span class="text-warning" title={fmtUnloggedSummary(s.unloggedWorkdays)}>
              <AlertTriangle size={12} />
            </span>
          {/if}
          <span class="ds-numeric text-sm font-semibold tracking-tight {balanceTone(s.currentBalanceMinutes)}">
            {fmt(s.currentBalanceMinutes, true)}
          </span>
          {#if pixelWidth >= 340}
            <span class="ds-caption ds-numeric text-[11px]">{fmtEquivDays(s.equivalentDaysOff)}</span>
          {/if}
          {#if pixelWidth >= 250}
            {@render includeTodayToggle(true)}
          {/if}
          {#if pixelWidth >= 170}
            <button
              type="button"
              class="ds-icon-btn h-5 w-5"
              onclick={refreshNow}
              disabled={isLoading}
              title={i18n.t.w.common.refresh}
            >
              <RefreshCw size={11} class={isLoading ? 'animate-spin' : ''} />
            </button>
          {/if}
        </div>
      {:else}
        <span class="ds-caption truncate">
          {isLoading ? i18n.t.w.common.syncing : i18n.t.w.harvest.noData}
        </span>
      {/if}
    </div>

  {:else if isRow2}
    <!-- Hoehe 2 (~84px): kompakte Saldo-Kachel -->
    <div class="ds-card flex h-full w-full flex-col justify-between overflow-hidden px-3 py-2 text-primary">
      {#if !isConfigured && !showSettings}
        <button
          type="button"
          onclick={() => (showSettings = true)}
          class="ds-focus flex h-full w-full items-center justify-center gap-2 rounded-lg text-muted transition-colors hover:text-accent"
        >
          <Settings size={14} />
          <span class="ds-label truncate text-inherit">
            {i18n.t.w.common.configureWidget.replace('{widget}', i18n.t.w.harvest.shortTitle)}
          </span>
        </button>
      {:else}
        <div class="flex items-center justify-between gap-2">
          <span class="ds-label truncate">{cardTitle}</span>
          <div class="flex shrink-0 items-center gap-1">
            {#if overtime && overtime.summary.unloggedWorkdays > 0}
              <span class="text-warning" title={fmtUnloggedSummary(overtime.summary.unloggedWorkdays)}>
                <AlertTriangle size={11} />
              </span>
            {/if}
            {@render includeTodayToggle(pixelWidth >= 190)}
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
        {:else if overtime}
          {@const s = overtime.summary}
          <div class="min-w-0">
            <div class="flex items-center gap-1.5">
              <span class="ds-numeric truncate text-base font-semibold leading-tight tracking-tight {balanceTone(s.currentBalanceMinutes)}">
                {fmt(s.currentBalanceMinutes, true)}
              </span>
              {#if s.hasRunningTimer}
                <span class="h-1.5 w-1.5 shrink-0 animate-pulse rounded-full bg-success" title={i18n.t.w.harvest.running}></span>
              {/if}
            </div>
            <div class="flex items-center justify-between gap-2">
              <span class="ds-caption ds-numeric truncate text-[11px]">
                {fmtEquivDays(s.equivalentDaysOff)}
              </span>
              {#if targetFinish?.status === 'pending' && targetFinish.estimatedEndMinutes !== null && pixelWidth >= 230}
                <span
                  class="ds-numeric shrink-0 text-[10px] font-medium {targetFinish.breakExceededMinutes > 0 ? 'text-warning' : 'text-secondary'}"
                  title={fmtFinishTooltip(targetFinish)}
                >
                  → {fmtFinishClock(targetFinish.estimatedEndMinutes)}
                </span>
              {/if}
            </div>
          </div>
        {:else}
          <span class="ds-caption truncate">
            {isLoading ? i18n.t.w.common.loading : i18n.t.w.harvest.noData}
          </span>
        {/if}
      {/if}
    </div>

  {:else if isRow3}
    <!-- Hoehe 3 (~134px): Saldo + einzeiliger Woche/Heute-Streifen -->
    <div class="ds-card flex h-full w-full flex-col justify-between overflow-hidden px-3 py-2.5 text-primary">
      {#if !isConfigured && !showSettings}
        <button
          type="button"
          onclick={() => (showSettings = true)}
          class="ds-focus flex h-full w-full items-center justify-center gap-2 rounded-lg text-muted transition-colors hover:text-accent"
        >
          <Settings size={14} />
          <span class="ds-label truncate text-inherit">
            {i18n.t.w.common.configureWidget.replace('{widget}', i18n.t.w.harvest.title)}
          </span>
        </button>
      {:else}
        <div class="flex items-center justify-between gap-2 border-b border-line pb-1.5">
          <span class="ds-label truncate">{cardTitle}</span>
          <div class="flex shrink-0 items-center gap-1">
            {#if overtime && overtime.summary.unloggedWorkdays > 0}
              <span
                class="inline-flex items-center gap-1 text-[10px] font-medium text-warning"
                title={fmtUnloggedSummary(overtime.summary.unloggedWorkdays)}
              >
                <AlertTriangle size={11} />
                {#if pixelWidth >= 280}
                  <span>{i18n.t.w.harvest.unloggedShort.replace('{count}', String(overtime.summary.unloggedWorkdays))}</span>
                {/if}
              </span>
            {/if}
            {@render includeTodayToggle(pixelWidth >= 190)}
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
          <p class="my-auto truncate text-xs text-danger" title={errorMessage}>{errorMessage}</p>
        {:else if overtime}
          {@const s = overtime.summary}
          <div class="flex items-baseline justify-between gap-2">
            <div class="flex min-w-0 items-center gap-1.5">
              <span class="ds-numeric truncate text-lg font-semibold leading-tight tracking-tight {balanceTone(s.currentBalanceMinutes)}">
                {fmt(s.currentBalanceMinutes, true)}
              </span>
              {#if s.hasRunningTimer}
                <span class="h-1.5 w-1.5 shrink-0 animate-pulse rounded-full bg-success" title={i18n.t.w.harvest.running}></span>
              {/if}
            </div>
            <span class="ds-caption ds-numeric shrink-0 text-[11px]">
              {fmtEquivDays(s.equivalentDaysOff)}
            </span>
          </div>

          <div class="flex items-center justify-between gap-2 rounded-lg border border-line bg-fill px-2.5 py-1.5 text-[11px]">
            {#if s.currentWeek}
              <span class="flex min-w-0 items-center gap-1.5">
                <span class="ds-caption truncate text-[10px]">{i18n.t.w.harvest.thisWeek}</span>
                <span class="ds-numeric shrink-0 font-semibold {balanceTone(s.currentWeek.deltaMinutes)}">
                  {fmt(s.currentWeek.deltaMinutes, true)}
                </span>
              </span>
            {/if}
            {#if pixelWidth >= 200}
              <span class="flex shrink-0 items-center gap-1.5">
                <span class="ds-caption text-[10px]">{i18n.t.w.harvest.today}</span>
                <span class="ds-numeric font-semibold text-primary">{fmt(s.todayActualMinutes)}</span>
                {#if targetFinish?.status === 'pending' && targetFinish.estimatedEndMinutes !== null && pixelWidth >= 285}
                  <span
                    class="ds-numeric text-[10px] font-medium {targetFinish.breakExceededMinutes > 0 ? 'text-warning' : 'text-secondary'}"
                    title={fmtFinishTooltip(targetFinish)}
                  >
                    → {fmtFinishClock(targetFinish.estimatedEndMinutes)}
                  </span>
                {:else if targetFinish?.status === 'reached' && pixelWidth >= 260}
                  <span class="text-success" title={i18n.t.w.harvest.targetReached}>
                    <Check size={11} strokeWidth={2.5} />
                  </span>
                {/if}
              </span>
            {/if}
          </div>
        {:else}
          <div class="my-auto text-center">
            <span class="ds-caption">{isLoading ? i18n.t.w.common.loading : i18n.t.w.harvest.noData}</span>
          </div>
        {/if}
      {/if}
    </div>

  {:else}
    <!-- Hoehe 4 (~184px) und Hoehe 5+ (~234px+): kompakte Karte mit Tabs, ohne Scrollen in der Uebersicht -->
    <div class="ds-card flex h-full w-full flex-col overflow-hidden px-3 py-2.5 text-primary">
      {#if !isConfigured && !showSettings}
        <button
          type="button"
          onclick={() => (showSettings = true)}
          class="ds-focus flex h-full w-full items-center justify-center gap-2 rounded-lg text-muted transition-colors hover:text-accent"
        >
          <Settings size={14} />
          <span class="ds-label truncate text-inherit">
            {i18n.t.w.common.configureWidget.replace('{widget}', i18n.t.w.harvest.title)}
          </span>
        </button>
      {:else}
        <div class="mb-2 flex shrink-0 items-center justify-between gap-2 border-b border-line pb-1.5">
          <div class="flex min-w-0 items-center gap-1.5">
            <h2 class="ds-label truncate">{cardTitle}</h2>
            {#if overtime && overtime.summary.unloggedWorkdays > 0 && !showBottomWarning}
              <button
                type="button"
                onclick={openUnloggedWeeks}
                class="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded bg-warning/15 px-1.5 py-0.5 text-[10px] font-medium text-warning transition-colors hover:bg-warning/25"
                title={fmtUnloggedSummary(overtime.summary.unloggedWorkdays)}
              >
                <AlertTriangle size={10} />
                <span>{overtime.summary.unloggedWorkdays}</span>
              </button>
            {/if}
          </div>
          <div class="flex shrink-0 items-center gap-1.5">
            {@render includeTodayToggle(pixelWidth >= 190)}
            <div class="ds-segment shrink-0">
              {#if showHeaderTabs}
                <WidgetTabs options={viewTabOptions} bind:selected={activeView} />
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
        </div>

        {#if errorMessage}
          <div class="ds-alert ds-alert-error mb-2 py-1.5 text-[11px]">{errorMessage}</div>
        {/if}

        {#if !overtime}
          <div class="flex flex-1 flex-col items-center justify-center gap-2 text-center text-muted">
            <Clock size={18} />
            <p class="ds-caption">{isLoading ? i18n.t.w.common.loading : i18n.t.w.harvest.noData}</p>
            {#if !isLoading && isConfigured}
              <button type="button" class="ds-btn ds-btn-secondary px-3 py-1 text-xs" onclick={refreshNow}>
                {i18n.t.w.harvest.syncNow}
              </button>
            {/if}
          </div>
        {:else}
          {@const s = overtime.summary}

          {#if !showHeaderTabs}
            <div class="ds-segment mb-2 w-full shrink-0">
              <WidgetTabs fullWidth options={viewTabOptions} bind:selected={activeView} />
            </div>
          {/if}

          {#if activeView === 'overview'}
            <div class="flex min-h-0 flex-1 flex-col gap-2">
              <!-- Saldo -->
              <div class="flex items-baseline justify-between gap-2 px-0.5">
                <div class="flex min-w-0 items-center gap-1.5">
                  <span class="ds-numeric truncate text-lg font-semibold leading-tight tracking-tight {balanceTone(s.currentBalanceMinutes)}">
                    {fmt(s.currentBalanceMinutes, true)}
                  </span>
                  {#if s.hasRunningTimer}
                    <span class="h-1.5 w-1.5 shrink-0 animate-pulse rounded-full bg-success" title={i18n.t.w.harvest.running}></span>
                  {/if}
                </div>
                <span class="ds-caption ds-numeric shrink-0 text-[11px]">
                  {fmtEquivDays(s.equivalentDaysOff)}
                </span>
              </div>

              <!-- Kompakte Zeilen ueber volle Breite (kein Abschneiden, kein Scrollen) -->
              <div class="divide-y divide-line rounded-lg border border-line bg-fill">
                {#if s.currentWeek}
                  <div class="flex items-center justify-between gap-2 px-2.5 py-1.5 text-xs">
                    <span class="ds-caption shrink-0 text-[11px]">{i18n.t.w.harvest.thisWeek}</span>
                    <div class="flex min-w-0 items-center gap-2 ds-numeric">
                      {#if pixelWidth >= 230}
                        <span class="truncate text-[11px] text-secondary">
                          {fmtPair(s.currentWeek.actualMinutes, s.currentWeek.targetMinutes)}
                        </span>
                      {/if}
                      <span class="shrink-0 font-semibold {balanceTone(s.currentWeek.deltaMinutes)}">
                        {fmt(s.currentWeek.deltaMinutes, true)}
                      </span>
                    </div>
                  </div>
                {/if}

                <div class="flex items-center justify-between gap-2 px-2.5 py-1.5 text-xs">
                  <span class="ds-caption flex shrink-0 items-center gap-1.5 text-[11px]">
                    {i18n.t.w.harvest.today}
                    {#if s.hasRunningTimer}
                      <span class="h-1.5 w-1.5 animate-pulse rounded-full bg-success"></span>
                    {/if}
                  </span>
                  <div class="flex min-w-0 items-center gap-2 ds-numeric">
                    <span
                      class="truncate text-[11px] {targetFinish ? 'text-secondary' : 'font-semibold text-primary'}"
                    >
                      {s.todayTargetMinutes > 0
                        ? fmtPair(s.todayActualMinutes, s.todayTargetMinutes)
                        : fmt(s.todayActualMinutes)}
                    </span>
                    {#if targetFinish?.status === 'pending' && targetFinish.estimatedEndMinutes !== null && pixelWidth >= 230}
                      <span
                        class="shrink-0 font-semibold {targetFinish.breakExceededMinutes > 0 ? 'text-warning' : 'text-primary'}"
                        title={fmtFinishTooltip(targetFinish)}
                      >
                        → {fmtFinishClock(targetFinish.estimatedEndMinutes, pixelWidth >= 310)}
                      </span>
                    {:else if targetFinish?.status === 'reached'}
                      <span
                        class="inline-flex shrink-0 items-center text-success"
                        title={i18n.t.w.harvest.targetReached}
                      >
                        <Check size={12} strokeWidth={2.5} />
                      </span>
                    {/if}
                  </div>
                </div>

                {#if !isRow4}
                  <div class="flex items-center justify-between gap-2 px-2.5 py-1.5 text-xs">
                    <span class="ds-caption shrink-0 text-[11px]">{i18n.t.w.harvest.total}</span>
                    <span class="ds-numeric truncate text-[11px] text-secondary">
                      {fmtPair(s.periodActualMinutes, s.periodTargetMinutes)}
                    </span>
                  </div>
                {/if}
              </div>

              {#if s.unloggedWorkdays > 0 && showBottomWarning}
                <button
                  type="button"
                  onclick={openUnloggedWeeks}
                  class="mt-auto flex w-full shrink-0 cursor-pointer items-center justify-between gap-2 rounded-lg border border-warning/30 bg-warning/10 px-2.5 py-1.5 text-left text-[11px] text-warning transition-colors hover:bg-warning/15"
                >
                  <span class="flex min-w-0 items-center gap-1.5 font-medium">
                    <AlertTriangle size={12} class="shrink-0" />
                    <span class="truncate">{fmtUnloggedSummary(s.unloggedWorkdays)}</span>
                  </span>
                  <ChevronRight size={12} class="shrink-0" />
                </button>
              {:else if smartCompCandidate && showBottomWarning}
                <div class="mt-auto flex shrink-0 items-center justify-between gap-2 rounded-lg border border-accent/30 bg-accent-soft px-2.5 py-1.5 text-[11px]">
                  <span class="truncate text-primary">
                    {i18n.t.w.harvest.smartHintTitle.replace('{task}', smartCompCandidate.name)}
                  </span>
                  <button
                    type="button"
                    class="ds-btn ds-btn-primary shrink-0 px-2 py-0.5 text-[10px]"
                    onclick={() => applySmartCompRule(smartCompCandidate.id)}
                  >
                    {i18n.t.w.harvest.smartHintAction}
                  </button>
                </div>
              {/if}
            </div>

          {:else}
            <!-- Wochen-Detailansicht (scrollbar) -->
            <div class="ds-scroll flex-1 space-y-1.5 overflow-y-auto pr-0.5">
              {#each reversedWeeks as wk (wk.weekKey)}
                {@const isOpen = Boolean(expandedWeeks[wk.weekKey])}
                <div
                  class="overflow-hidden rounded-lg border bg-fill {wk.unloggedWorkdays > 0 ? 'border-warning/35' : 'border-line'}"
                >
                  <button
                    type="button"
                    onclick={() => toggleWeek(wk.weekKey)}
                    class="flex w-full cursor-pointer items-center justify-between gap-2 px-2 py-1.5 text-left transition-colors hover:bg-fill-strong"
                  >
                    <div class="flex min-w-0 items-center gap-1.5">
                      {#if isOpen}
                        <ChevronDown size={12} class="shrink-0 text-muted" />
                      {:else}
                        <ChevronRight size={12} class="shrink-0 text-muted" />
                      {/if}
                      <span class="ds-numeric shrink-0 text-xs font-semibold text-primary">
                        {i18n.t.w.harvest.weekLabel.replace('{week}', String(wk.isoWeek).padStart(2, '0'))}
                      </span>
                      <span class="ds-caption ds-numeric truncate text-[10px]">
                        {fmtShortDate(wk.fromDate)}–{fmtShortDate(wk.toDate)}
                      </span>
                      {#if wk.unloggedWorkdays > 0}
                        <span
                          class="inline-flex shrink-0 items-center gap-1 rounded bg-warning/15 px-1.5 py-0.5 text-[10px] font-medium text-warning"
                          title={fmtUnloggedSummary(wk.unloggedWorkdays)}
                        >
                          <AlertTriangle size={10} />
                          <span>
                            {pixelWidth >= 300
                              ? i18n.t.w.harvest.unloggedShort.replace('{count}', String(wk.unloggedWorkdays))
                              : wk.unloggedWorkdays}
                          </span>
                        </span>
                      {/if}
                    </div>

                    <div class="flex shrink-0 items-center gap-2 text-xs">
                      {#if pixelWidth >= 300}
                        <span class="ds-caption ds-numeric text-[10px]">
                          {fmtPair(wk.actualMinutes, wk.targetMinutes)}
                        </span>
                      {/if}
                      <span class="ds-numeric font-semibold {balanceTone(wk.deltaMinutes)}">
                        {fmt(wk.deltaMinutes, true)}
                      </span>
                    </div>
                  </button>

                  {#if isOpen}
                    <div class="divide-y divide-line border-t border-line bg-sunken/40">
                      {#each [...wk.days].reverse() as day (day.date)}
                        <div
                          class="flex items-center justify-between gap-2 px-2.5 py-1.5 text-[11px] {day.isUnloggedWorkday ? 'bg-warning/10' : ''} {day.status === 'weekend' && day.actualMinutes === 0 ? 'opacity-50' : ''}"
                        >
                          <div class="flex min-w-0 items-center gap-1.5">
                            <span class="ds-numeric w-5 shrink-0 font-semibold {day.isUnloggedWorkday ? 'text-warning' : 'text-secondary'}">
                              {i18n.t.w.harvest.daysShort[day.weekday]}
                            </span>
                            <span class="ds-caption ds-numeric shrink-0 text-[10px]">
                              {fmtShortDate(day.date)}
                            </span>
                            {#if day.isUnloggedWorkday}
                              <span
                                class="inline-flex min-w-0 items-center gap-1 rounded bg-warning/15 px-1.5 py-0.5 text-[9px] font-medium text-warning"
                                title={i18n.t.w.harvest.unloggedDay}
                              >
                                <AlertTriangle size={9} class="shrink-0" />
                                <span class="truncate">{i18n.t.w.harvest.unloggedDay}</span>
                              </span>
                            {:else if day.status !== 'working' && day.status !== 'weekend'}
                              <span class="truncate rounded bg-fill px-1.5 py-0.5 text-[9px] text-secondary">
                                {day.note || statusLabel(day.status)}
                              </span>
                            {/if}
                          </div>
                          <div class="flex shrink-0 items-center gap-2 ds-numeric">
                            {#if pixelWidth >= 280}
                              <span class="text-[10px] text-muted">
                                {fmtPair(day.actualMinutes, day.targetMinutes)}
                              </span>
                            {/if}
                            <span class="w-14 text-right font-semibold {day.isUnloggedWorkday ? 'text-warning' : balanceTone(day.deltaMinutes)}">
                              {fmt(day.deltaMinutes, true)}
                            </span>
                          </div>
                        </div>
                      {/each}
                    </div>
                  {/if}
                </div>
              {/each}
            </div>
          {/if}
        {/if}
      {/if}
    </div>
  {/if}
</div>

<SettingsDialog
  title={i18n.t.w.harvest.settings}
  bind:show={showSettings}
  maxWidth="max-w-[560px]"
  data={[accountId, token, settings]}
  onRevert={(restored) => {
    accountId = restored[0] as string;
    token = restored[1] as string;
    settings = normalizeSettings(restored[2] as Partial<HarvestSettings>);
  }}
  onSave={saveSettings}
>
  <HarvestSettingsForm
    {id}
    bind:accountId
    bind:token
    bind:settings
    apiWeeklyMinutes={overtime?.summary.apiWeeklyMinutes ?? null}
    catalogTasks={overtime?.catalog.tasks ?? []}
    catalogProjects={overtime?.catalog.projects ?? []}
  />
</SettingsDialog>
