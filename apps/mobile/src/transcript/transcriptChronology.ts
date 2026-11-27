import type { WorkspaceMessage } from '../workspace/workspaceTypes';

export type TranscriptChronology = {
  dividerLabel?: string;
  timeLabel?: string;
  focusedTimeLabel?: string;
};

export function transcriptChronology(messages: WorkspaceMessage[], now = new Date()): TranscriptChronology[] {
  let previousDay = '';
  return messages.map((message) => {
    const date = transcriptTimestamp(message.timestamp);
    if (!date) return {};
    const day = localDayKey(date);
    const dividerLabel = day !== previousDay ? transcriptDayLabel(date, now) : undefined;
    previousDay = day;
    return {
      ...(dividerLabel ? { dividerLabel } : {}),
      timeLabel: transcriptTimeLabel(date),
      focusedTimeLabel: `${monthDayLabel(date)}, ${transcriptTimeLabel(date)}`,
    };
  });
}

export function transcriptTimestamp(value: string | undefined) {
  if (!value) return null;
  const numeric = Number(value);
  const date = Number.isFinite(numeric)
    ? new Date(Math.abs(numeric) < 100_000_000_000 ? numeric * 1000 : numeric)
    : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function transcriptDayLabel(date: Date, now: Date) {
  const delta = dayOrdinal(now) - dayOrdinal(date);
  if (delta === 0) return 'Today';
  if (delta === 1) return 'Yesterday';
  const sameYear = date.getFullYear() === now.getFullYear();
  return sameYear ? formattedDay(date, true) : `${monthDayLabel(date)}, ${date.getFullYear()}`;
}

function transcriptTimeLabel(date: Date) { return `${two(date.getHours())}:${two(date.getMinutes())}`; }
function monthDayLabel(date: Date) { return formattedDay(date, false); }
const DAY_LABEL_LIMIT = 512;
const dayLabels = new Map<string, string>();
/** The platform builds a formatter per call, and each publication labels every
 * message. A label depends only on its local day, so each day is formatted once. */
function formattedDay(date: Date, weekday: boolean) {
  const key = `${weekday ? 'w' : 'd'}${localDayKey(date)}`;
  let label = dayLabels.get(key);
  if (label === undefined) {
    label = date.toLocaleDateString(undefined, { ...(weekday ? { weekday: 'short' as const } : {}), month: 'short', day: 'numeric' });
    dayLabels.set(key, label);
    if (dayLabels.size > DAY_LABEL_LIMIT) dayLabels.delete(dayLabels.keys().next().value!);
  }
  return label;
}
function localDayKey(date: Date) { return `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`; }
function dayOrdinal(date: Date) { return Math.floor(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86_400_000); }
function two(value: number) { return String(value).padStart(2, '0'); }
