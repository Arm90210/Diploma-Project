// Counted nouns: "1 track", "2 tracks", "0 tracks". English only, like the rest of the interface.
export const noun = (n: number, singular: string, plural = `${singular}s`) => n === 1 ? singular : plural;
export const count = (n: number, singular: string, plural?: string) => `${n} ${noun(n, singular, plural)}`;
// File sizes as people read them: "12 KB" below a megabyte, "4.3 MB" above.
export const fileSize = (bytes: number) => bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;
