import React, { useState } from 'react';

export const SCHEDULE_PRESETS = [
  { id: 'none', label: 'Run manually only', cron: null },
  { id: 'hourly', label: 'Every hour', cron: '0 * * * *' },
  { id: 'every6h', label: 'Every 6 hours', cron: '0 */6 * * *' },
  { id: 'daily', label: 'Every day at 09:00', cron: '0 9 * * *' },
  { id: 'weekly', label: 'Every Monday at 09:00', cron: '0 9 * * 1' },
  { id: 'custom', label: 'Custom (cron expression)', cron: undefined },
];

export function browserTimezone() {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}

function presetFor(cron) {
  if (!cron) return 'none';
  return SCHEDULE_PRESETS.find((p) => p.cron === cron)?.id || 'custom';
}

/**
 * Picks when a job runs on its own. Presets cover the common cases; "Custom"
 * accepts any 5-part cron expression (the server validates it and enforces a
 * minimum interval).
 */
export function ScheduleField({ schedule, timezone, onChange }) {
  const [preset, setPreset] = useState(() => presetFor(schedule));
  const tz = timezone || browserTimezone();

  const choosePreset = (id) => {
    setPreset(id);
    const p = SCHEDULE_PRESETS.find((x) => x.id === id);
    if (id === 'custom') onChange(schedule || '', tz);
    else onChange(p.cron, tz);
  };

  return (
    <div className="space-y-2">
      <label htmlFor="schedule-preset" className="block text-sm font-medium text-slate-700">
        Schedule
      </label>
      <select
        id="schedule-preset"
        value={preset}
        onChange={(e) => choosePreset(e.target.value)}
        className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-brand-600"
      >
        {SCHEDULE_PRESETS.map((p) => (
          <option key={p.id} value={p.id}>
            {p.label}
          </option>
        ))}
      </select>

      {preset === 'custom' && (
        <div>
          <label htmlFor="schedule-cron" className="block text-xs font-medium text-slate-700 mb-1">
            Cron expression
          </label>
          <input
            id="schedule-cron"
            type="text"
            value={schedule || ''}
            onChange={(e) => onChange(e.target.value || '', tz)}
            placeholder="minute hour day month weekday, e.g. 30 7 * * 1-5"
            aria-describedby="schedule-help"
            className="w-full px-3 py-2 text-sm font-mono bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-brand-600 placeholder:text-slate-500"
          />
        </div>
      )}

      {preset !== 'none' && (
        <p id="schedule-help" className="text-xs text-slate-500">
          Times are in <strong>{tz}</strong>. Scheduled runs always fetch fresh pages, and a run is skipped if the
          previous one is still going. Runs must be at least 15 minutes apart.
        </p>
      )}
    </div>
  );
}
