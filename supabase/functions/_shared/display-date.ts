// Presentation only. Never parse this result back into storage/business dates.
// Reorder ISO calendar components directly; no device timezone conversion.
export function formatDisplayDate(date: string): string {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
    if (!match) throw new Error("Expected an ISO calendar date.");
    return `${match[3]}/${match[2]}/${match[1]}`;
}
