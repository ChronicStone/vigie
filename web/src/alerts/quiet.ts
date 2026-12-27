export const ZONE = Intl.DateTimeFormat().resolvedOptions().timeZone;
export const minuteOf = (at: number) => { const date = new Date(at); return date.getHours() * 60 + date.getMinutes(); };
export const clockOf = (minute: number) => `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`;
/** null: not an hour. 9:30 and 09:30 are both one. */
export function minutesOf(text: string): number | null {
  const [, hour, minute] = text.trim().match(/^(\d{1,2})[:h.](\d{2})$/) ?? [];
  return hour === undefined || Number(hour) > 23 || Number(minute) > 59 ? null : Number(hour) * 60 + Number(minute);
}
export const within = (minute: number, from: number, to: number) => (from <= to ? minute >= from && minute < to : minute >= from || minute < to);
