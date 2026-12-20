import PDFDocument from "pdfkit";

/** The made-up company behind every sample. Its GSTIN has a valid check character and belongs to nobody. */
export const COMPANY = { name: "Example Traders Pvt Ltd", gstin: "27AAAAA0000A1Z2" };

export interface Sample {
  fileName: string;
  /** Each line is one row; cells are drawn separately, as real invoices do. */
  rows: string[][];
}

const at = (date: string, days: number) => new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000);
const long = (d: Date) => d.toLocaleDateString("en-US", { timeZone: "UTC", year: "numeric", month: "long", day: "numeric" });
const short = (d: Date) => d.toLocaleDateString("en-GB", { timeZone: "UTC", year: "numeric", month: "2-digit", day: "2-digit" });

/** A month of software bills for one small company, ending on the given day. The vendors are real, the bills are not. */
export function samples(today: string): Sample[] {
  const start = at(today, -20);
  const end = at(today, 10);
  const top = (vendor: string, number: string) => [
    [vendor],
    ["SAMPLE, not a real invoice"],
    ["Invoice number", number],
    ["Date of issue", long(start)],
    ["Bill to", COMPANY.name],
  ];
  const period = [`${long(start)} - ${long(end)}`];
  return [
    {
      fileName: "slack.pdf",
      rows: [
        ...top("Slack Technologies Limited", "SBIE-1000231"),
        ["Description", "Qty", "Amount"],
        ["Slack Pro, 40 seats", "40", "$290.00"],
        period,
        ["Subtotal", "$290.00"],
        ["Total", "$290.00"],
        ["Amount paid", "$290.00"],
      ],
    },
    {
      fileName: "zoom.pdf",
      rows: [
        ...top("Zoom Video Communications, Inc.", "INV300412345"),
        ["GSTIN", "9917USA29000OS1"],
        ["Zoom Workplace Pro, 15 licenses"],
        period,
        ["Subtotal", "INR 19,500.00"],
        ["IGST 18%", "INR 3,510.00"],
        ["Total", "INR 23,010.00"],
      ],
    },
    {
      fileName: "google-workspace.pdf",
      rows: [
        ["Google Workspace"],
        ["SAMPLE, not a real invoice"],
        ["Tax Invoice"],
        ["Invoice number:", "5100023456"],
        ["Invoice date:", short(start)],
        ["GSTIN:", "06AAACW0000A1ZG"],
        ["Bill to", COMPANY.name],
        ["GSTIN of recipient:", COMPANY.gstin],
        ["Business Standard", "Quantity 45"],
        [`${short(start)} to ${short(end)}`],
        ["Taxable value", "INR 38,880.00"],
        ["IGST (18%)", "INR 6,998.40"],
        ["Total amount due", "INR 45,878.40"],
      ],
    },
    {
      fileName: "freshdesk.pdf",
      rows: [
        ["Freshdesk"],
        ["SAMPLE, not a real invoice"],
        ["Tax Invoice"],
        ["Invoice No.", "FD-26-0098"],
        ["Invoice date", short(start)],
        ["GSTIN", "33AAACF0000A1Z0"],
        ["Bill to", COMPANY.name],
        ["Growth plan, 12 users"],
        [`${short(start)} to ${short(end)}`],
        ["Taxable value", "INR 14,388.00"],
        ["CGST 9%", "INR 1,294.92"],
        ["SGST 9%", "INR 1,294.92"],
        ["Invoice total", "INR 16,977.84"],
      ],
    },
    ...["FG-5521", "FG-4410"].map((number, i): Sample => {
      const from = at(today, i === 0 ? -15 : -46);
      const to = at(today, i === 0 ? 15 : -16);
      const price = i === 0 ? "$240.00" : "$180.00";
      return {
        fileName: i === 0 ? "figma.pdf" : "figma-last-month.pdf",
        rows: [
          ["Figma, Inc."],
          ["SAMPLE, not a real invoice"],
          ["Invoice #", number],
          ["Issue date", long(from)],
          ["Professional, 12 seats"],
          [`${long(from)} - ${long(to)}`],
          ["Subtotal", price],
          ["Total due", price],
        ],
      };
    }),
    {
      // Laid out so that the parser can't finish it: no label it knows next to the date and the total.
      fileName: "miro.pdf",
      rows: [
        ["Miro"],
        ["SAMPLE, not a real invoice"],
        ["Receipt MR-88120"],
        ["Charged on", long(start)],
        ["Team plan for 10 members", "USD 100.00"],
        ["We charged your card", "USD 100.00"],
      ],
    },
  ];
}

export function pdf({ rows }: Pick<Sample, "rows">): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: "A4", margin: 50 });
    const chunks: Buffer[] = [];
    doc.on("data", (c: Buffer) => chunks.push(c));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
    for (const [i, row] of rows.entries()) {
      doc.fontSize(i === 0 ? 18 : 11);
      const y = 60 + i * 26;
      row.forEach((cell, n) => doc.text(cell, n === 0 ? 50 : 230 + n * 110, y, { lineBreak: false }));
    }
    doc.end();
  });
}

const iso = (today: string, days: number) => at(today, days).toISOString().slice(0, 10);

/** A bank export with the rows such files have: the account first, then everything the company paid. */
export const statement = (today: string) =>
  [
    "Account,XXXX1234",
    "",
    "Date,Narration,Debit,Credit",
    `${short(at(today, -18))},"CALENDLY LLC, ATLANTA",1012.00,`,
    `${short(at(today, -17))},SALARY NOVEMBER,842000.00,`,
    `${short(at(today, -12))},ASANA.COM,8900.00,`,
    `${short(at(today, -11))},OFFICE RENT,95000.00,`,
    `${short(at(today, -9))},CLICKUP.COM,6300.00,`,
    `${short(at(today, -4))},ASANA.COM REFUND,,500.00`,
  ].join("\n");

/** A seat export. The counts are made so that Slack, Workspace and Freshdesk have idle seats. */
export const seatExport = (today: string) =>
  [
    "App,Email,Last active",
    ...(
      [
        ["Slack", 40, 27],
        ["Google Workspace", 45, 41],
        ["Freshdesk", 12, 7],
        ["Figma", 12, 12],
      ] as const
    ).flatMap(([app, seats, active]) =>
      Array.from(
        { length: seats },
        (_, i) => `${app},person${i + 1}@example.com,${i < active ? iso(today, -(i % 20)) : i % 2 ? iso(today, -90) : "never"}`,
      ),
    ),
  ].join("\n");
