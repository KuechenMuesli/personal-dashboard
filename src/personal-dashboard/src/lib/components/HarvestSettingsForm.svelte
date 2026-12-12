<script lang="ts">
  import { i18n } from '$lib/i18n/i18n.svelte';
  import WidgetTabs from '$lib/components/WidgetTabs.svelte';
  import {
    DEFAULT_CUSTOM_HOURS,
    DEFAULT_WORKING_DAYS,
    HOLIDAY_REGIONS,
    formatMinutes,
    localTodayIso,
    resolveApiWeeklyHours,
    type AbsenceType,
    type CatalogItem,
    type EntryCategory,
    type HarvestSettings,
    type RuleSetting
  } from '$lib/harvestOvertime';
  import { fetchHarvestProfile, HarvestClientError } from '$lib/harvestClient';
  import { CheckCircle2, AlertCircle, Plus, Trash2 } from 'lucide-svelte';

  let {
    id,
    accountId = $bindable(''),
    token = $bindable(''),
    settings = $bindable(),
    apiWeeklyMinutes = null,
    catalogTasks = [],
    catalogProjects = []
  }: {
    id: string;
    accountId: string;
    token: string;
    settings: HarvestSettings;
    apiWeeklyMinutes?: number | null;
    catalogTasks?: CatalogItem[];
    catalogProjects?: CatalogItem[];
  } = $props();

  type SettingsTab = 'connection' | 'schedule' | 'rules' | 'absences';
  let activeTab = $state<SettingsTab>('connection');

  let testing = $state(false);
  let testResult = $state<{ ok: boolean; text: string } | null>(null);

  let newAbsenceFrom = $state(localTodayIso());
  let newAbsenceTo = $state(localTodayIso());
  let newAbsenceType = $state<AbsenceType>('vacation');
  let newAbsenceNote = $state('');

  let newHolidayDate = $state(localTodayIso());
  let newHolidayName = $state('');
  let newHolidayFactor = $state<number>(1);

  let newPeriodFrom = $state(localTodayIso());
  let newPeriodHours = $state<number>(32);

  const isGerman = $derived(i18n.currentLang === 'de');

  const tabOptions = $derived([
    { value: 'connection', label: i18n.t.w.harvest.tabConnection },
    { value: 'schedule', label: i18n.t.w.harvest.tabSchedule },
    { value: 'rules', label: i18n.t.w.harvest.tabRules },
    { value: 'absences', label: i18n.t.w.harvest.tabAbsences }
  ]);

  const customDaysSum = $derived(
    settings.customWeekdayHours.reduce((sum, h) => sum + (Number.isFinite(h) ? h : 0), 0)
  );

  function stopKey(e: KeyboardEvent) {
    e.stopPropagation();
  }

  async function runConnectionTest() {
    testing = true;
    testResult = null;
    try {
      const { user, company } = await fetchHarvestProfile({ accountId, token });
      const name = [user.first_name, user.last_name].filter(Boolean).join(' ') || user.email || 'Harvest';
      const capHours = resolveApiWeeklyHours(user, company);
      const capText =
        capHours !== null
          ? ` · ${i18n.t.w.harvest.apiCapacityDetected.replace(
              '{hours}',
              formatMinutes(Math.round(capHours * 60), settings.timeFormat, { locale: i18n.dateLocale })
            )}`
          : '';
      testResult = {
        ok: true,
        text: `${i18n.t.w.harvest.connectedAs.replace('{name}', name)}${capText}`
      };
    } catch (e) {
      let msg = i18n.t.w.harvest.errorGeneric;
      if (e instanceof HarvestClientError) {
        if (e.kind === 'auth') msg = i18n.t.w.harvest.errorAuth;
        else if (e.kind === 'forbidden') msg = i18n.t.w.harvest.errorForbidden;
        else if (e.kind === 'rate') msg = i18n.t.w.harvest.errorRate;
      }
      testResult = { ok: false, text: msg };
    } finally {
      testing = false;
    }
  }

  function toggleWorkday(index: number) {
    const next = [...settings.workingDays];
    next[index] = !next[index];
    settings = { ...settings, workingDays: next };
  }

  function setCustomDayHour(index: number, value: string) {
    const parsed = Math.max(0, Number(value) || 0);
    const next = [...settings.customWeekdayHours];
    next[index] = parsed;
    settings = { ...settings, customWeekdayHours: next };
  }

  function setRule(kind: 'tasks' | 'projects', itemId: string, value: RuleSetting) {
    const nextMap = { ...settings.rules[kind] };
    if (value === 'default') {
      delete nextMap[itemId];
    } else {
      nextMap[itemId] = value as EntryCategory;
    }
    settings = {
      ...settings,
      rules: {
        ...settings.rules,
        [kind]: nextMap
      }
    };
  }

  function addAbsence() {
    if (!newAbsenceFrom) return;
    const to = newAbsenceTo && newAbsenceTo >= newAbsenceFrom ? newAbsenceTo : newAbsenceFrom;
    const entry = {
      id: typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}`,
      from: newAbsenceFrom,
      to,
      type: newAbsenceType,
      note: newAbsenceNote.trim()
    };
    settings = { ...settings, absences: [...settings.absences, entry] };
    newAbsenceNote = '';
  }

  function removeAbsence(absenceId: string) {
    settings = {
      ...settings,
      absences: settings.absences.filter((a) => a.id !== absenceId)
    };
  }

  function addCustomHoliday() {
    if (!newHolidayDate) return;
    const entry = {
      date: newHolidayDate,
      name: newHolidayName.trim() || i18n.t.w.harvest.typeHoliday,
      factor: newHolidayFactor
    };
    const filtered = settings.customHolidays.filter((h) => h.date !== entry.date);
    settings = {
      ...settings,
      customHolidays: [...filtered, entry].sort((a, b) => a.date.localeCompare(b.date))
    };
    newHolidayName = '';
  }

  function removeCustomHoliday(dateIso: string) {
    settings = {
      ...settings,
      customHolidays: settings.customHolidays.filter((h) => h.date !== dateIso)
    };
  }

  function addSchedulePeriod() {
    if (!newPeriodFrom || !(newPeriodHours > 0)) return;
    const entry = {
      effectiveFrom: newPeriodFrom,
      weeklyHours: Number(newPeriodHours),
      weekdayMode: 'even' as const,
      workingDays: [...DEFAULT_WORKING_DAYS],
      customWeekdayHours: [...DEFAULT_CUSTOM_HOURS]
    };
    const filtered = settings.schedulePeriods.filter((p) => p.effectiveFrom !== entry.effectiveFrom);
    settings = {
      ...settings,
      schedulePeriods: [...filtered, entry].sort((a, b) =>
        a.effectiveFrom.localeCompare(b.effectiveFrom)
      )
    };
  }

  function removeSchedulePeriod(effectiveFrom: string) {
    settings = {
      ...settings,
      schedulePeriods: settings.schedulePeriods.filter((p) => p.effectiveFrom !== effectiveFrom)
    };
  }

  function absenceTypeLabel(type: AbsenceType): string {
    if (type === 'vacation') return i18n.t.w.harvest.typeVacation;
    if (type === 'sick') return i18n.t.w.harvest.typeSick;
    if (type === 'holiday') return i18n.t.w.harvest.typeHoliday;
    if (type === 'comp_time') return i18n.t.w.harvest.typeCompTime;
    return i18n.t.w.harvest.statusCustom;
  }
</script>

<div class="space-y-4">
  <div class="ds-segment w-full">
    <WidgetTabs fullWidth options={tabOptions} bind:selected={activeTab} />
  </div>

  {#if activeTab === 'connection'}
    <div class="space-y-3">
      <div class="space-y-1.5">
        <label for="hv-account-{id}" class="ds-label block">{i18n.t.w.harvest.accountId}</label>
        <input
          id="hv-account-{id}"
          type="text"
          bind:value={accountId}
          placeholder={i18n.t.w.harvest.accountIdPlaceholder}
          class="ds-input"
          onkeydown={stopKey}
        />
      </div>

      <div class="space-y-1.5">
        <label for="hv-token-{id}" class="ds-label block">{i18n.t.w.harvest.token}</label>
        <input
          id="hv-token-{id}"
          type="password"
          autocomplete="new-password"
          bind:value={token}
          placeholder={i18n.t.w.harvest.tokenPlaceholder}
          class="ds-input"
          onkeydown={stopKey}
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

      <div class="flex items-center gap-2 pt-1">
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

  {:else if activeTab === 'schedule'}
    <div class="space-y-4">
      <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div class="space-y-1.5">
          <label for="hv-start-{id}" class="ds-label block">{i18n.t.w.harvest.startDate}</label>
          <input
            id="hv-start-{id}"
            type="date"
            bind:value={settings.startDate}
            class="ds-input"
            onkeydown={stopKey}
          />
        </div>

        <div class="space-y-1.5">
          <label for="hv-initial-{id}" class="ds-label block">{i18n.t.w.harvest.initialBalance}</label>
          <input
            id="hv-initial-{id}"
            type="number"
            step="0.25"
            bind:value={settings.initialBalance}
            class="ds-input ds-numeric"
            onkeydown={stopKey}
          />
          <p class="ds-caption">{i18n.t.w.harvest.initialBalanceHelp}</p>
        </div>
      </div>

      <div class="space-y-2">
        <div class="flex items-center justify-between gap-2">
          <span class="ds-label">{i18n.t.w.harvest.capacitySource}</span>
          {#if apiWeeklyMinutes !== null}
            <span class="ds-caption ds-numeric">
              {i18n.t.w.harvest.apiCapacityDetected.replace(
                '{hours}',
                formatMinutes(apiWeeklyMinutes, settings.timeFormat, { locale: i18n.dateLocale })
              )}
            </span>
          {/if}
        </div>
        <div class="ds-segment w-full">
          <WidgetTabs
            fullWidth
            options={[
              { value: 'api', label: i18n.t.w.harvest.sourceApi },
              { value: 'manual', label: i18n.t.w.harvest.sourceManual }
            ]}
            bind:selected={settings.capacitySource}
          />
        </div>
      </div>

      {#if settings.capacitySource === 'manual'}
        <div class="space-y-1.5">
          <label for="hv-weekly-{id}" class="ds-label block">{i18n.t.w.harvest.manualWeeklyHours}</label>
          <input
            id="hv-weekly-{id}"
            type="number"
            min="0"
            max="80"
            step="0.5"
            bind:value={settings.manualWeeklyHours}
            class="ds-input ds-numeric"
            onkeydown={stopKey}
          />
        </div>
      {/if}

      <div class="space-y-2">
        <span class="ds-label block">{i18n.t.w.harvest.weekdayMode}</span>
        <div class="ds-segment w-full">
          <WidgetTabs
            fullWidth
            options={[
              { value: 'even', label: i18n.t.w.harvest.modeEven },
              { value: 'custom', label: i18n.t.w.harvest.modeCustom }
            ]}
            bind:selected={settings.weekdayMode}
          />
        </div>

        {#if settings.weekdayMode === 'even'}
          <div class="grid grid-cols-7 gap-1.5 pt-1">
            {#each i18n.t.w.harvest.daysShort as dayLabel, idx (idx)}
              <button
                type="button"
                class="ds-tile py-2 text-center text-xs font-semibold"
                aria-pressed={settings.workingDays[idx]}
                onclick={() => toggleWorkday(idx)}
              >
                {dayLabel}
              </button>
            {/each}
          </div>
        {:else}
          <div class="grid grid-cols-7 gap-1.5 pt-1">
            {#each i18n.t.w.harvest.daysShort as dayLabel, idx (idx)}
              <div class="space-y-1 text-center">
                <span class="ds-caption block text-[10px]">{dayLabel}</span>
                <input
                  type="number"
                  min="0"
                  max="24"
                  step="0.25"
                  value={settings.customWeekdayHours[idx]}
                  oninput={(e) => setCustomDayHour(idx, (e.currentTarget as HTMLInputElement).value)}
                  class="ds-input ds-numeric px-1 py-1.5 text-center text-xs"
                  onkeydown={stopKey}
                />
              </div>
            {/each}
          </div>
          <p class="ds-caption ds-numeric text-right">
            Σ {customDaysSum.toFixed(2)} {i18n.t.w.harvest.weeklyHoursShort}
          </p>
        {/if}
      </div>

      <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div class="space-y-1.5">
          <label for="hv-region-{id}" class="ds-label block">{i18n.t.w.harvest.holidayRegion}</label>
          <select id="hv-region-{id}" bind:value={settings.holidayRegion} class="ds-input cursor-pointer">
            {#each HOLIDAY_REGIONS as region (region.code)}
              <option value={region.code}>{isGerman ? region.labelDe : region.labelEn}</option>
            {/each}
          </select>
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
              bind:selected={settings.timeFormat}
            />
          </div>
        </div>
      </div>

      <div class="space-y-1.5">
        <label for="hv-break-{id}" class="ds-label block">{i18n.t.w.harvest.plannedBreak}</label>
        <input
          id="hv-break-{id}"
          type="number"
          min="0"
          max="240"
          step="5"
          bind:value={settings.plannedBreakMinutes}
          class="ds-input ds-numeric"
          onkeydown={stopKey}
        />
        <p class="ds-caption">{i18n.t.w.harvest.plannedBreakHelp}</p>
      </div>

      <div class="space-y-2 pt-1">
        <label class="flex cursor-pointer items-center gap-2 text-sm text-secondary">
          <input type="checkbox" bind:checked={settings.includeToday} class="accent-accent" />
          {i18n.t.w.harvest.includeToday}
        </label>
        <label class="flex cursor-pointer items-center gap-2 text-sm text-secondary">
          <input type="checkbox" bind:checked={settings.includeRunningTimers} class="accent-accent" />
          {i18n.t.w.harvest.includeRunningTimers}
        </label>
      </div>
    </div>

  {:else if activeTab === 'rules'}
    <div class="space-y-4">
      <p class="ds-caption">{i18n.t.w.harvest.rulesHint}</p>

      {#if catalogTasks.length === 0 && catalogProjects.length === 0}
        <div class="ds-well p-4 text-center">
          <p class="ds-caption">{i18n.t.w.harvest.rulesEmpty}</p>
        </div>
      {:else}
        {#if catalogTasks.length > 0}
          <div class="space-y-2">
            <span class="ds-label block">{i18n.t.w.harvest.rulesTasks}</span>
            <div class="space-y-1.5">
              {#each catalogTasks as task (task.id)}
                <div class="flex items-center justify-between gap-2 rounded-lg border border-line bg-fill px-2.5 py-2">
                  <div class="min-w-0 flex-1">
                    <div class="truncate text-xs font-semibold text-primary">{task.name}</div>
                    <div class="ds-caption ds-numeric text-[10px]">
                      {formatMinutes(task.minutes, settings.timeFormat, { locale: i18n.dateLocale })}
                    </div>
                  </div>
                  <select
                    class="ds-input w-auto max-w-[180px] cursor-pointer py-1.5 text-xs"
                    value={settings.rules.tasks[task.id] ?? 'default'}
                    onchange={(e) => setRule('tasks', task.id, (e.currentTarget as HTMLSelectElement).value as RuleSetting)}
                  >
                    <option value="default">{i18n.t.w.harvest.ruleDefault}</option>
                    <option value="work">{i18n.t.w.harvest.ruleWork}</option>
                    <option value="comp_time">{i18n.t.w.harvest.ruleCompTime}</option>
                    <option value="credited_absence">{i18n.t.w.harvest.ruleCredited}</option>
                    <option value="ignore">{i18n.t.w.harvest.ruleIgnore}</option>
                  </select>
                </div>
              {/each}
            </div>
          </div>
        {/if}

        {#if catalogProjects.length > 0}
          <div class="space-y-2">
            <span class="ds-label block">{i18n.t.w.harvest.rulesProjects}</span>
            <div class="space-y-1.5">
              {#each catalogProjects as project (project.id)}
                <div class="flex items-center justify-between gap-2 rounded-lg border border-line bg-fill px-2.5 py-2">
                  <div class="min-w-0 flex-1">
                    <div class="truncate text-xs font-semibold text-primary">{project.name}</div>
                    <div class="ds-caption ds-numeric text-[10px]">
                      {formatMinutes(project.minutes, settings.timeFormat, { locale: i18n.dateLocale })}
                    </div>
                  </div>
                  <select
                    class="ds-input w-auto max-w-[180px] cursor-pointer py-1.5 text-xs"
                    value={settings.rules.projects[project.id] ?? 'default'}
                    onchange={(e) => setRule('projects', project.id, (e.currentTarget as HTMLSelectElement).value as RuleSetting)}
                  >
                    <option value="default">{i18n.t.w.harvest.ruleDefault}</option>
                    <option value="work">{i18n.t.w.harvest.ruleWork}</option>
                    <option value="comp_time">{i18n.t.w.harvest.ruleCompTime}</option>
                    <option value="credited_absence">{i18n.t.w.harvest.ruleCredited}</option>
                    <option value="ignore">{i18n.t.w.harvest.ruleIgnore}</option>
                  </select>
                </div>
              {/each}
            </div>
          </div>
        {/if}
      {/if}
    </div>

  {:else}
    <div class="space-y-5">
      <!-- Abwesenheiten -->
      <div class="space-y-2">
        <span class="ds-label block">{i18n.t.w.harvest.absencesTitle}</span>
        <div class="grid grid-cols-2 gap-2">
          <input type="date" bind:value={newAbsenceFrom} class="ds-input py-1.5 text-xs" onkeydown={stopKey} aria-label={i18n.t.w.harvest.from} />
          <input type="date" bind:value={newAbsenceTo} class="ds-input py-1.5 text-xs" onkeydown={stopKey} aria-label={i18n.t.w.harvest.to} />
        </div>
        <div class="flex gap-2">
          <select bind:value={newAbsenceType} class="ds-input w-auto cursor-pointer py-1.5 text-xs">
            <option value="vacation">{i18n.t.w.harvest.typeVacation}</option>
            <option value="sick">{i18n.t.w.harvest.typeSick}</option>
            <option value="comp_time">{i18n.t.w.harvest.typeCompTime}</option>
            <option value="holiday">{i18n.t.w.harvest.typeHoliday}</option>
          </select>
          <input
            type="text"
            bind:value={newAbsenceNote}
            placeholder={i18n.t.w.harvest.note}
            class="ds-input flex-1 py-1.5 text-xs"
            onkeydown={stopKey}
          />
          <button type="button" class="ds-btn ds-btn-secondary px-2.5 py-1.5 text-xs" onclick={addAbsence} title={i18n.t.w.harvest.addAbsence}>
            <Plus size={14} />
          </button>
        </div>

        {#if settings.absences.length > 0}
          <div class="space-y-1 pt-1">
            {#each settings.absences as item (item.id)}
              <div class="flex items-center justify-between gap-2 rounded-lg border border-line bg-fill px-2.5 py-1.5 text-xs">
                <div class="min-w-0 truncate">
                  <span class="ds-numeric font-semibold text-primary">
                    {item.from}{item.to && item.to !== item.from ? ` – ${item.to}` : ''}
                  </span>
                  <span class="ml-1.5 text-secondary">{absenceTypeLabel(item.type)}</span>
                  {#if item.note}
                    <span class="ml-1 text-muted">· {item.note}</span>
                  {/if}
                </div>
                <button
                  type="button"
                  class="ds-icon-btn h-6 w-6 hover:text-danger"
                  onclick={() => removeAbsence(item.id)}
                  aria-label={i18n.t.delete}
                >
                  <Trash2 size={12} />
                </button>
              </div>
            {/each}
          </div>
        {/if}
      </div>

      <!-- Eigene Feiertage / Halbtage -->
      <div class="space-y-2 border-t border-line pt-3">
        <span class="ds-label block">{i18n.t.w.harvest.customHolidaysTitle}</span>
        <div class="flex flex-wrap gap-2">
          <input type="date" bind:value={newHolidayDate} class="ds-input w-auto py-1.5 text-xs" onkeydown={stopKey} />
          <input
            type="text"
            bind:value={newHolidayName}
            placeholder={i18n.t.w.common.name}
            class="ds-input min-w-[110px] flex-1 py-1.5 text-xs"
            onkeydown={stopKey}
          />
          <select bind:value={newHolidayFactor} class="ds-input w-auto cursor-pointer py-1.5 text-xs">
            <option value={1}>{i18n.t.w.harvest.holidayFull}</option>
            <option value={0.5}>{i18n.t.w.harvest.holidayHalf}</option>
          </select>
          <button type="button" class="ds-btn ds-btn-secondary px-2.5 py-1.5 text-xs" onclick={addCustomHoliday} title={i18n.t.w.harvest.addHoliday}>
            <Plus size={14} />
          </button>
        </div>

        {#if settings.customHolidays.length > 0}
          <div class="space-y-1 pt-1">
            {#each settings.customHolidays as h (h.date)}
              <div class="flex items-center justify-between gap-2 rounded-lg border border-line bg-fill px-2.5 py-1.5 text-xs">
                <div class="min-w-0 truncate">
                  <span class="ds-numeric font-semibold text-primary">{h.date}</span>
                  <span class="ml-1.5 text-secondary">{h.name}</span>
                  <span class="ml-1 text-muted">({h.factor < 1 ? i18n.t.w.harvest.holidayHalf : i18n.t.w.harvest.holidayFull})</span>
                </div>
                <button
                  type="button"
                  class="ds-icon-btn h-6 w-6 hover:text-danger"
                  onclick={() => removeCustomHoliday(h.date)}
                  aria-label={i18n.t.delete}
                >
                  <Trash2 size={12} />
                </button>
              </div>
            {/each}
          </div>
        {/if}
      </div>

      <!-- Vertragsaenderungen -->
      <div class="space-y-2 border-t border-line pt-3">
        <span class="ds-label block">{i18n.t.w.harvest.periodsTitle}</span>
        <div class="flex gap-2">
          <input type="date" bind:value={newPeriodFrom} class="ds-input flex-1 py-1.5 text-xs" onkeydown={stopKey} aria-label={i18n.t.w.harvest.effectiveFrom} />
          <input
            type="number"
            min="1"
            max="80"
            step="0.5"
            bind:value={newPeriodHours}
            class="ds-input ds-numeric w-24 py-1.5 text-xs"
            onkeydown={stopKey}
          />
          <button type="button" class="ds-btn ds-btn-secondary px-2.5 py-1.5 text-xs" onclick={addSchedulePeriod} title={i18n.t.w.harvest.addPeriod}>
            <Plus size={14} />
          </button>
        </div>

        {#if settings.schedulePeriods.length > 0}
          <div class="space-y-1 pt-1">
            {#each settings.schedulePeriods as p (p.effectiveFrom)}
              <div class="flex items-center justify-between gap-2 rounded-lg border border-line bg-fill px-2.5 py-1.5 text-xs">
                <div class="min-w-0 truncate">
                  <span class="ds-numeric font-semibold text-primary">{p.effectiveFrom}</span>
                  <span class="ml-1.5 ds-numeric text-secondary">{p.weeklyHours} {i18n.t.w.harvest.weeklyHoursShort}</span>
                </div>
                <button
                  type="button"
                  class="ds-icon-btn h-6 w-6 hover:text-danger"
                  onclick={() => removeSchedulePeriod(p.effectiveFrom)}
                  aria-label={i18n.t.delete}
                >
                  <Trash2 size={12} />
                </button>
              </div>
            {/each}
          </div>
        {/if}
      </div>
    </div>
  {/if}
</div>
