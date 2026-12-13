import { formatDisplayDate } from "@/supabase/functions/_shared/display-date";
import { formatCalendarDate } from "@/utils/calendar";

it.each([
    ["2026-12-07", "07/12/2026"], ["2026-12-01", "01/12/2026"], ["2026-01-02", "02/01/2026"],
    ["2027-01-05", "05/01/2027"], ["2028-02-29", "29/02/2028"],
])("formats calendar components %s without timezone conversion", (input, output) => {
    expect(formatDisplayDate(input)).toBe(output);
    expect(input).toMatch(/^\d{4}-\d{2}-\d{2}$/);
});
it("leaves the existing ordinal formatter unchanged", () => {
    expect(formatCalendarDate("2026-12-12")).toBe("Saturday, 12th December 2026");
    expect(["2026-12-31", "2027-01-05"].map(formatDisplayDate).join(" – ")).toBe("31/12/2026 – 05/01/2027");
});
