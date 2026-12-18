// Formatting shared by Music Pulse and Community Pulse.
export const GENRE_COLOR: Record<string, string> = { Electronic: '#3987e5', Ambient: '#d95926', Jazz: '#199e70', Indie: '#c98500', 'Hip-Hop': '#d55181', Classical: '#0ca30c' };
export const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', timeZone: 'UTC' });
// Windows are half-open [start, end): the last included day is end − 1 day.
export const span = (window: { start: string; end: string }) => `${day(window.start)} – ${day(new Date(new Date(window.end).getTime() - 86_400_000).toISOString())} (UTC)`;
export const percent = (value: number) => `${(value * 100).toFixed(value < 0.1 ? 1 : 0)}%`;
