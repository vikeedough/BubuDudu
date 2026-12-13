import { formatDisplayDate } from "./display-date.ts";

for (const [input, expected] of [
    ["2026-12-07", "07/12/2026"], ["2026-12-01", "01/12/2026"],
    ["2026-01-02", "02/01/2026"], ["2027-01-05", "05/01/2027"],
    ["2028-02-29", "29/02/2028"],
]) {
    Deno.test(`display-only calendar date ${input}`, () => {
        if (formatDisplayDate(input) !== expected) throw new Error("Incorrect display date");
    });
}
