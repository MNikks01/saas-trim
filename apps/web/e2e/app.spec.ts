import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect, test } from "@playwright/test";

// The sample company's files, made fresh so their dates are recent.
const dir = mkdtempSync(path.join(tmpdir(), "saas-trim-"));
execFileSync("node", [path.resolve("../api/demo/files.ts"), dir]);
const pdfs = readdirSync(path.join(dir, "invoices")).map((f) => path.join(dir, "invoices", f));

test("from a folder of invoices to a list of savings", async ({ page }) => {
  test.setTimeout(90_000);
  // Start clean, so the test can run again on the same stack.
  await page.goto("/data");
  await page.getByText("Delete the imported charges and seats").click();
  await page.getByRole("button", { name: "Delete for good" }).click();
  for (;;) {
    await page.goto("/invoices");
    const first = page.locator("tbody a").first();
    if (!(await first.count())) break;
    await first.click();
    await page.getByText("Delete this invoice").click();
    await page.getByRole("button", { name: "Delete for good" }).click();
    await expect(page.getByRole("heading", { name: "Invoices" })).toBeVisible();
  }

  await page.getByLabel(/^Invoices/).setInputFiles(pdfs);
  await page.getByRole("button", { name: "Upload" }).click();
  await expect(page.getByText(`${pdfs.length} invoices added`)).toBeVisible();
  await expect(page.getByText("Reading", { exact: true })).toHaveCount(0, { timeout: 30_000 });
  await expect(page.getByText("Read", { exact: true })).toHaveCount(pdfs.length - 1);

  await page.getByRole("link", { name: "Your data" }).click();
  await page.getByLabel("Your GSTIN").fill("27AAAAA0000A1Z5");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("is not a valid GSTIN")).toBeVisible();
  await expect(page.getByLabel("Your GSTIN")).toHaveValue("27AAAAA0000A1Z5");
  await page.getByLabel("Your GSTIN").fill("27AAAAA0000A1Z2");
  await page.getByLabel("USD").fill("90");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Saved")).toBeVisible();
  await page.getByLabel("Card or bank statement").setInputFiles(path.join(dir, "statement.csv"));
  await page.getByRole("button", { name: "Import statement" }).click();
  await expect(page.getByText("3 software charges in 6 rows, 3 new")).toBeVisible();
  await page.getByLabel("Seat export").setInputFiles(path.join(dir, "seats.csv"));
  await page.getByRole("button", { name: "Import seats" }).click();
  await expect(page.getByText("Seats counted for 4 tools")).toBeVisible();

  await page.getByRole("link", { name: "SaaS Trim" }).click();
  await expect(page.getByRole("heading", { name: "Possible saving a month" }).locator("..")).toContainText("₹61,351");
  await expect(page.getByRole("heading", { name: "GST credit at risk" }).locator("..")).toContainText("₹6,100");
  await expect(page.getByRole("heading", { name: "13 idle seats in Slack" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "ClickUp and Asana do the same job" })).toBeVisible();

  await page.getByRole("link", { name: "Complete them" }).click();
  await page.getByRole("link", { name: "Miro" }).click();
  await page.getByLabel("Invoice date").fill("2026-12-01");
  await page.getByLabel("Before tax").fill("100");
  await page.getByLabel("Tax", { exact: true }).fill("0");
  await page.getByLabel("Total").fill("900");
  await page.getByRole("button", { name: "Save invoice" }).click();
  await expect(page.getByText("do not add up to the total")).toBeVisible();
  await expect(page.getByLabel("Before tax")).toHaveValue("100");
  await page.getByLabel("Total").fill("100");
  await page.getByRole("button", { name: "Save invoice" }).click();
  await expect(page.getByRole("heading", { name: "Invoices" })).toBeVisible();
  await expect(page.getByText("Needs you", { exact: true })).toHaveCount(1);
});

test("a file that is not a PDF is refused by name", async ({ page }) => {
  await page.goto("/invoices");
  await page.getByLabel(/^Invoices/).setInputFiles({ name: "<b>notes.pdf", mimeType: "application/pdf", buffer: Buffer.from("hello") });
  await page.getByRole("button", { name: "Upload" }).click();
  await expect(page.getByText("<b>notes.pdf: The file is not a PDF")).toBeVisible();
});

test("every page sends its security headers", async ({ request }) => {
  const headers = (await request.get("/")).headers();
  expect(headers["x-frame-options"]).toBe("DENY");
  expect(headers["content-security-policy"]).toContain("frame-ancestors");
});
