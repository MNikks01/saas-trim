import { describe, expect, it } from "vitest";
import { parseCsv, readSeats, readStatement } from "../../src/modules/imports/csv.js";
import { seatExport, statement } from "../../demo/samples.ts";

describe("parseCsv", () => {
  it("reads quotes, commas and line breaks inside cells", () => {
    expect(parseCsv('\ufeffa,"b, ""c""\nd",e\r\n\r\nf,,')).toEqual([
      ["a", 'b, "c"\nd', "e"],
      ["f", "", ""],
    ]);
  });
  it("refuses a quote that never ends", () => expect(() => parseCsv('a,"b')).toThrow("never closed"));
});

describe("readStatement", () => {
  it("keeps only software, and no refunds", () => {
    const { charges, rows } = readStatement(statement("2026-12-20"));
    expect(rows).toBe(6);
    expect(charges.map((c) => c.toolId)).toEqual(["calendly", "asana", "clickup"]);
    expect(charges[1]).toEqual({ toolId: "asana", chargedOn: "2026-12-08", currency: "INR", amount: 890000 });
  });
  it("works out which sign is spending", () => {
    const csv =
      "Date,Description,Amount,Currency\n2026-12-01,FIGMA,-10.00,USD\n2026-12-02,FIGMA REFUND,10.00,USD\n2026-12-03,RENT,-500,INR";
    expect(readStatement(csv).charges).toEqual([{ toolId: "figma", chargedOn: "2026-12-01", currency: "USD", amount: 1000 }]);
    const credit = "Date,Description,Amount\n2026-12-01,FIGMA,10.00\n2026-12-02,FIGMA,10.00 Cr\n2026-12-03,FIGMA,-4";
    expect(readStatement(credit).charges).toHaveLength(1);
  });
  it("counts rows it could not read", () => expect(readStatement("Date,Details,Amount\nsoon,FIGMA,10").unreadable).toBe(1));
  it("says which columns it needs", () => expect(() => readStatement("a,b\n1,2")).toThrow("date, description, amount"));
});

describe("readSeats", () => {
  const active = (d: string) => d >= "2026-11-20";
  it("counts people once and keeps no names", () => {
    const { seats, unknownTools } = readSeats(
      "App,Email,Last login\nSlack,a@x.in,2026-12-01\nslack,A@x.in,never\nSlack,b@x.in,\nBox,c@x.in,2026-01-01\nOwnTool,d@x.in,2026-12-01",
      active,
    );
    expect(seats).toEqual([
      { toolId: "slack", assigned: 2, active: 1 },
      { toolId: "box", assigned: 1, active: 0 },
    ]);
    expect(unknownTools).toEqual(["OwnTool"]);
  });
  it("does not call a person idle because of a date it can't read", () => {
    expect(() => readSeats("App,Email,Last active\nSlack,a@x.in,yesterday", active)).toThrow('"yesterday"');
  });
  it("reads the sample", () =>
    expect(readSeats(seatExport("2026-12-20"), active).seats[0]).toEqual({ toolId: "slack", assigned: 40, active: 27 }));
});
