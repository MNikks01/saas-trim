import { describe, expect, it } from "vitest";
import { day, money, plural, rupees, toMinor } from "@/lib/format";

describe("format", () => {
  it("shows the day itself, whatever the server's clock", () => expect(day("2026-12-01")).toBe("1 Dec 2026"));
  it("writes money the Indian way", () => {
    expect(rupees(12_345_678)).toBe("₹1,23,457");
    expect(money(12_345_650, "INR")).toBe("₹1,23,456.50");
    expect(money(29_000, "USD")).toBe("$290");
  });
  it("reads typed amounts, and refuses what is not one", () => {
    expect([toMinor("1,23,456.5"), toMinor("0"), toMinor("19.99")]).toEqual([12_345_650, 0, 1999]);
    for (const bad of ["", "-1", "1.234", "12a", "1e5"]) expect(toMinor(bad)).toBeNull();
  });
  it("counts in words", () => expect([plural(1, "seat"), plural(120_000, "seat")]).toEqual(["1 seat", "1,20,000 seats"]));
});
