// k6 run -e BASE_URL=http://localhost:3000 -e API_KEY=trim_... apps/api/load/k6.js   (after load/seed.sql, on a scratch database)
// Raise RATE_LIMIT_PER_MINUTE and UPLOAD_RATE_LIMIT_PER_MINUTE first: every request comes from one address and one key.
// People reading the report and the invoices, while new PDF invoices come in and the worker reads them without a model.
import http from "k6/http";
import encoding from "k6/encoding";
import exec from "k6/execution";
import { check, sleep } from "k6";
import { Trend } from "k6/metrics";

const BASE = __ENV.BASE_URL || "http://localhost:3000";
const tagged = (name) => ({
  headers: { authorization: `Bearer ${__ENV.API_KEY}`, "content-type": "application/json" },
  tags: { name },
});
const finished = new Trend("invoice_read", true);

export const options = {
  scenarios: {
    readers: {
      executor: "ramping-vus",
      exec: "reader",
      stages: [
        { duration: "10s", target: 20 },
        { duration: "30s", target: 20 },
        { duration: "5s", target: 0 },
      ],
    },
    uploads: { executor: "constant-arrival-rate", exec: "upload", rate: 5, timeUnit: "1s", duration: "40s", preAllocatedVUs: 30 },
  },
  thresholds: {
    http_req_failed: ["rate<0.01"],
    "http_req_duration{name:report}": ["p(95)<400"],
    "http_req_duration{name:invoices}": ["p(95)<200"],
    "http_req_duration{name:invoice}": ["p(95)<200"],
    "http_req_duration{name:upload}": ["p(95)<200"],
    invoice_read: ["p(95)<5000"],
    checks: ["rate>0.99"],
  },
};

const ok = (name) => ({ [`${name} 200`]: (r) => r.status === 200 });
export function reader() {
  check(http.get(`${BASE}/v1/report`, tagged("report")), ok("report"));
  const list = http.get(`${BASE}/v1/invoices?limit=20&offset=${Math.floor(Math.random() * 90) * 20}`, tagged("invoices"));
  check(list, ok("invoices"));
  check(http.get(`${BASE}/v1/invoices/${list.json("invoices.0.id")}`, tagged("invoice")), ok("invoice"));
  sleep(1);
}

function pdf(number) {
  const rows = [
    "Keka",
    `Invoice number ${number}`,
    "Invoice date 2026-12-01",
    "5 users",
    "Taxable value INR 1,000.00",
    "IGST 18% INR 180.00",
    "Total INR 1,180.00",
  ];
  const text = `BT /F1 12 Tf 50 700 Td 20 TL ${rows.map((r) => `(${r}) Tj T*`).join(" ")} ET`;
  return `%PDF-1.4
1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj
2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj
3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 600 800]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>endobj
4 0 obj<</Length ${text.length}>>stream
${text}
endstream endobj
5 0 obj<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>endobj
trailer<</Root 1 0 R>>
%%EOF`;
}

export function upload() {
  const start = Date.now();
  const body = { fileName: "load.pdf", pdf: encoding.b64encode(pdf(`K-${start}-${exec.scenario.iterationInTest}`)) };
  const res = http.post(`${BASE}/v1/invoices`, JSON.stringify(body), tagged("upload"));
  check(res, { "upload 202": (r) => r.status === 202 });
  let status = "queued";
  for (let i = 0; i < 50 && status === "queued"; i++) {
    sleep(0.2);
    status = http.get(`${BASE}/v1/invoices/${res.json("id")}`, tagged("invoice")).json("status");
  }
  check(status, { "invoice read": (s) => s === "ready" });
  finished.add(Date.now() - start);
}
