// Writes the sample company's files, to try the product with: node apps/api/demo/files.ts <folder>
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { pdf, samples, seatExport, statement } from "./samples.ts";

const dir = process.argv[2];
if (!dir) {
  console.error("usage: node demo/files.ts <folder>");
  process.exit(1);
}
const today = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
await mkdir(path.join(dir, "invoices"), { recursive: true });
for (const s of samples(today)) await writeFile(path.join(dir, "invoices", s.fileName), await pdf(s));
await writeFile(path.join(dir, "statement.csv"), statement(today));
await writeFile(path.join(dir, "seats.csv"), seatExport(today));
