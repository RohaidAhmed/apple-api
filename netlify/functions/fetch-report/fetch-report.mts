import jwt from "jsonwebtoken";
import fetch from "node-fetch";
import zlib from "zlib";

const ISSUER_ID = process.env.ISSUER_ID;
const KEY_ID = process.env.KEY_ID;
const PRIVATE_KEY = process.env.PRIVATE_KEY!.replace(/\\n/g, "\n");
const REQUEST_ID = process.env.ANALYTICS_REQUEST_ID; // store the known request ID in env

function generateToken(): string {
  const now = Math.floor(Date.now() / 1000);
  return jwt.sign(
    { iss: ISSUER_ID, exp: now + 20 * 60, aud: "appstoreconnect-v1" },
    PRIVATE_KEY,
    { algorithm: "ES256", header: { alg: "ES256", kid: KEY_ID, typ: "JWT" } }
  );
}

async function appleGet(url: string, token: string): Promise<any> {
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
  });
  if (!res.ok) throw new Error(`Apple API ${res.status}: ${await res.text()}`);
  return res.json();
}

// ====== Paginate through ALL reports ======
async function getAllReports(token: string, requestId: string): Promise<any[]> {
  const all: any[] = [];
  let url: string | null =
    `https://api.appstoreconnect.apple.com/v1/analyticsReportRequests/${requestId}/reports?limit=50`;

  while (url) {
    const data = await appleGet(url, token);
    all.push(...(data.data ?? []));
    url = data.links?.next ?? null; // follow next cursor until exhausted
  }

  return all;
}

// ====== Get latest instance for a report ======
async function getLatestInstance(token: string, reportId: string): Promise<string | null> {
  const data = await appleGet(
    `https://api.appstoreconnect.apple.com/v1/analyticsReports/${reportId}/instances?limit=1`,
    token
  );
  return data.data?.[0]?.id ?? null;
}

// ====== Download and parse all segments for an instance ======
async function downloadInstance(token: string, instanceId: string): Promise<any[]> {
  const segData = await appleGet(
    `https://api.appstoreconnect.apple.com/v1/analyticsReportInstances/${instanceId}/segments`,
    token
  );

  const allRows: any[] = [];
  for (const seg of segData.data ?? []) {
    const dlUrl = seg.attributes?.url;
    if (!dlUrl) continue;
    try {
      const res = await fetch(dlUrl, { headers: { Authorization: `Bearer ${token}` } });
      const buf = await res.buffer();
      let text: string;
      try { text = zlib.gunzipSync(buf).toString("utf8"); }
      catch { text = buf.toString("utf8"); }
      allRows.push(...parseTSV(text));
    } catch (e) {
      console.error("Segment download failed:", e);
    }
  }
  return allRows;
}

function parseTSV(text: string): any[] {
  if (!text?.trim()) return [];
  const lines = text.trim().split("\n");
  if (lines.length < 2) return [];
  const headers = lines[0].split("\t").map(h => h.trim());
  return lines.slice(1).map(line => {
    const values = line.split("\t");
    return headers.reduce((obj: any, h, i) => {
      obj[h] = values[i]?.trim() ?? "";
      return obj;
    }, {});
  });
}

// ====== Delete report request after fetching ======
async function deleteReportRequest(token: string, requestId: string): Promise<void> {
  const res = await fetch(
    `https://api.appstoreconnect.apple.com/v1/analyticsReportRequests/${requestId}`,
    {
      method: "DELETE",
      headers: { Authorization: `Bearer ${token}` },
    }
  );
  if (!res.ok && res.status !== 404) {
    console.warn(`Failed to delete request ${requestId}: ${res.status}`);
  }
}

// ====== Which reports we care about (matched by name substring) ======
const WANTED_REPORTS = [
  { key: "downloads", match: "App Downloads Standard" },
  { key: "installs", match: "App Store Installation and Deletion Standard" },
  { key: "sessions", match: "App Sessions Standard" },
  { key: "discovery", match: "App Store Discovery and Engagement Standard" },
];

export const handler = async (event: any) => {
  const headers = {
    "Access-Control-Allow-Origin": "*",
    "Content-Type": "application/json",
  };

  if (event.httpMethod === "OPTIONS") return { statusCode: 200, headers, body: "" };

  try {
    const token = generateToken();
    const requestId = REQUEST_ID!;

    // 1. Get all reports (paginated)
    const allReports = await getAllReports(token, requestId);

    // 2. Find the ones we want by name
    const matched: Record<string, string> = {}; // key -> reportId
    for (const wanted of WANTED_REPORTS) {
      const found = allReports.find(r => r.attributes?.name === wanted.match);
      if (found) matched[wanted.key] = found.id;
      else console.warn(`Report not found: ${wanted.match}`);
    }

    // 3. Get latest instance for each matched report (in parallel)
    const instanceEntries = await Promise.all(
      Object.entries(matched).map(async ([key, reportId]) => {
        const instanceId = await getLatestInstance(token, reportId);
        return [key, instanceId] as [string, string | null];
      })
    );

    // 4. Download all instances (in parallel)
    const rowEntries = await Promise.all(
      instanceEntries
        .filter(([, instanceId]) => instanceId !== null)
        .map(async ([key, instanceId]) => {
          const rows = await downloadInstance(token, instanceId!);
          return [key, rows] as [string, any[]];
        })
    );

    const data: Record<string, any[]> = Object.fromEntries(rowEntries);

    await deleteReportRequest(token, requestId);

    // 5. Return raw + column names for debugging
    return {
      statusCode: 200,
      headers,
      body: JSON.stringify({
        status: "ready",
        meta: {
          totalReportsAvailable: allReports.length,
          matchedReports: Object.fromEntries(
            Object.entries(matched).map(([k, v]) => [k, v])
          ),
        },
        // Column names from each report
        columns: Object.fromEntries(
          Object.entries(data).map(([k, rows]) => [k, rows[0] ? Object.keys(rows[0]) : []])
        ),
        // Sample rows
        samples: Object.fromEntries(
          Object.entries(data).map(([k, rows]) => [k, rows.slice(0, 3)])
        ),
      }),
    };

  } catch (error: any) {
    return {
      statusCode: 500,
      headers,
      body: JSON.stringify({ error: error.message }),
    };
  }
};



// import jwt from "jsonwebtoken";
// import fetch from "node-fetch";
// import zlib from "zlib";

// const ISSUER_ID = process.env.ISSUER_ID;
// const KEY_ID = process.env.KEY_ID;
// const PRIVATE_KEY = process.env.PRIVATE_KEY!.replace(/\\n/g, "\n");

// function generateToken(): string {
//   const now = Math.floor(Date.now() / 1000);
//   return jwt.sign(
//     { iss: ISSUER_ID, exp: now + 20 * 60, aud: "appstoreconnect-v1" },
//     PRIVATE_KEY,
//     { algorithm: "ES256", header: { alg: "ES256", kid: KEY_ID, typ: "JWT" } }
//   );
// }

// async function appleGet(url: string, token: string) {
//   const res = await fetch(url, {
//     headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
//   });
//   if (!res.ok) throw new Error(`Apple API ${res.status}: ${await res.text()}`);
//   return res.json() as Promise<any>;
// }

// // function parseTSV(text: string): any[] {
// //   const lines = text.trim().split("\n");
// //   if (lines.length < 2) return [];
// //   const headers = lines[0].split("\t").map((h) => h.trim());
// //   return lines.slice(1).map((line) => {
// //     const values = line.split("\t");
// //     return headers.reduce((obj: any, h, i) => {
// //       obj[h] = values[i]?.trim() ?? "";
// //       return obj;
// //     }, {});
// //   });
// // }

// // async function downloadSegments(token: string, reportId: string): Promise<any[]> {
// //   const segData = await appleGet(
// //     `https://api.appstoreconnect.apple.com/v1/analyticsReports/${reportId}/segments`,
// //     token
// //   );
// //   const allRows: any[] = [];
// //   for (const seg of segData.data ?? []) {
// //     const dlUrl = seg.attributes?.url;
// //     if (!dlUrl) continue;
// //     const res = await fetch(dlUrl, { headers: { Authorization: `Bearer ${token}` } });
// //     const buf = await res.buffer();
// //     const text = zlib.gunzipSync(buf).toString("utf8");
// //     allRows.push(...parseTSV(text));
// //   }
// //   return allRows;
// // }

// function parseTSV(text: string): any[] {
//   if (!text || typeof text !== "string") return [];
//   const lines = text.trim().split("\n");
//   if (lines.length < 2) return [];
//   const headers = lines[0].split("\t").map((h) => h.trim());
//   return lines.slice(1).map((line) => {
//     const values = line.split("\t");
//     return headers.reduce((obj: any, h, i) => {
//       obj[h] = values[i]?.trim() ?? "";
//       return obj;
//     }, {});
//   });
// }

// // async function downloadSegments(token: string, reportId: string): Promise<any[]> {
// //   const segData = await appleGet(
// //     `https://api.appstoreconnect.apple.com/v1/analyticsReports/${reportId}/segments`,
// //     token
// //   );
// //   const allRows: any[] = [];
// //   for (const seg of segData.data ?? []) {
// //     const dlUrl = seg.attributes?.url;
// //     if (!dlUrl) continue;
// //     try {
// //       const res = await fetch(dlUrl, { headers: { Authorization: `Bearer ${token}` } });
// //       const buf = await res.buffer();

// //       let text: string;
// //       try {
// //         text = zlib.gunzipSync(buf).toString("utf8");
// //       } catch {
// //         // Not gzipped, use raw
// //         text = buf.toString("utf8");
// //       }

// //       console.log("Segment sample:", text.slice(0, 300)); // debug
// //       allRows.push(...parseTSV(text));
// //     } catch (e) {
// //       console.error("Failed to download segment:", seg.id, e);
// //     }
// //   }
// //   return allRows;
// // }

// // GET /functions/fetch-report?requestId=xxx
// // Returns structured stats: { impressions, pageViews, downloads, proceeds, crashes, byTerritory, bySource }
// // export const handler = async (event: any) => {
// //   const headers = {
// //     "Access-Control-Allow-Origin": "*",
// //     "Access-Control-Allow-Headers": "Content-Type",
// //     "Content-Type": "application/json",
// //   };

// //   if (event.httpMethod === "OPTIONS") {
// //     return { statusCode: 200, headers, body: "" };
// //   }

// //   const requestId = event.queryStringParameters?.requestId;
// //   if (!requestId) {
// //     return { statusCode: 400, headers, body: JSON.stringify({ error: "Missing requestId" }) };
// //   }

// //   try {
// //     const token = generateToken();

// //     // Check if reports are ready
// //     const reportsData = await appleGet(
// //       `https://api.appstoreconnect.apple.com/v1/analyticsReportRequests/${requestId}/reports`,
// //       token
// //     );

// //     if (!reportsData.data || reportsData.data.length === 0) {
// //       return {
// //         statusCode: 202,
// //         headers,
// //         body: JSON.stringify({ status: "pending", message: "Reports not ready yet, poll again shortly." }),
// //       };
// //     }

// //     // Download all relevant reports
// //     const WANTED = ["APP_STORE_DISCOVERY", "APP_STORE_ENGAGEMENT", "APP_STORE_COMMERCE", "APP_USAGE"];
// //     const rawResults: Record<string, any[]> = {};

// //     for (const report of reportsData.data) {
// //       const name: string = report.attributes?.name ?? "";
// //       if (WANTED.some((w) => name.includes(w))) {
// //         rawResults[name] = await downloadSegments(token, report.id);
// //       }
// //     }

// //     // ---- Aggregate stats ----
// //     const sum = (rows: any[], col: string) =>
// //       rows.reduce((acc, r) => acc + (parseFloat(r[col]) || 0), 0);

// //     const discoveryRows = Object.entries(rawResults)
// //       .filter(([k]) => k.includes("APP_STORE_DISCOVERY"))
// //       .flatMap(([, v]) => v);

// //     const engagementRows = Object.entries(rawResults)
// //       .filter(([k]) => k.includes("APP_STORE_ENGAGEMENT"))
// //       .flatMap(([, v]) => v);

// //     const commerceRows = Object.entries(rawResults)
// //       .filter(([k]) => k.includes("APP_STORE_COMMERCE"))
// //       .flatMap(([, v]) => v);

// //     const usageRows = Object.entries(rawResults)
// //       .filter(([k]) => k.includes("APP_USAGE"))
// //       .flatMap(([, v]) => v);

// //     // By Territory (from engagement rows)
// //     const byTerritory: Record<string, number> = {};
// //     for (const r of engagementRows) {
// //       const territory = r["territory"] || r["Territory"] || "Unknown";
// //       const units = parseFloat(r["units"] || r["Units"] || r["totalDownloads"] || "0") || 0;
// //       byTerritory[territory] = (byTerritory[territory] || 0) + units;
// //     }
// //     const topTerritories = Object.entries(byTerritory)
// //       .sort((a, b) => b[1] - a[1])
// //       .slice(0, 10)
// //       .map(([territory, downloads]) => ({ territory, downloads }));

// //     // By Source (from discovery rows)
// //     const bySource: Record<string, number> = {};
// //     for (const r of discoveryRows) {
// //       const source = r["source"] || r["Source"] || r["appReferrerName"] || "Unknown";
// //       const units = parseFloat(r["units"] || r["impressions"] || "0") || 0;
// //       bySource[source] = (bySource[source] || 0) + units;
// //     }
// //     const topSources = Object.entries(bySource)
// //       .sort((a, b) => b[1] - a[1])
// //       .slice(0, 6)
// //       .map(([source, count]) => ({ source, count }));

// //     const totalDownloads = sum(engagementRows, "units") || sum(engagementRows, "totalDownloads");
// //     const totalImpressions = sum(discoveryRows, "impressions") || sum(discoveryRows, "totalImpressions");
// //     const totalPageViews = sum(discoveryRows, "pageViews") || sum(discoveryRows, "productPageViews");
// //     const totalProceeds = sum(commerceRows, "proceeds") || sum(commerceRows, "developerProceeds");
// //     const totalCrashes = sum(usageRows, "crashes") || sum(usageRows, "totalCrashes");
// //     const conversionRate = totalImpressions > 0 ? (totalDownloads / totalImpressions) * 100 : 0;

// //     return {
// //       statusCode: 200,
// //       headers,
// //       body: JSON.stringify({
// //         status: "ready",
// //         debug_report_names: reportsData.data.map((r: any) => ({
// //             id: r.id,
// //             name: r.attributes?.name,
// //             category: r.attributes?.category,
// //         })),
// //         stats: {
// //           impressions: Math.round(totalImpressions),
// //           pageViews: Math.round(totalPageViews),
// //           downloads: Math.round(totalDownloads),
// //           proceeds: parseFloat(totalProceeds.toFixed(2)),
// //           crashes: Math.round(totalCrashes),
// //           conversionRate: parseFloat(conversionRate.toFixed(2)),
// //         },
// //         byTerritory: topTerritories,
// //         bySource: topSources,
// //         // Raw data if needed for charting
// //         raw: rawResults,
// //       }),
// //     };
// //   } catch (error: any) {
// //     return {
// //       statusCode: 500,
// //       headers,
// //       body: JSON.stringify({ error: error.message }),
// //     };
// //   }
// // };

// async function downloadSegments(token: string, reportId: string): Promise<any[]> {
//   // Step 1: get instances (not segments)
//   const instancesData = await appleGet(
//     `https://api.appstoreconnect.apple.com/v1/analyticsReports/${reportId}/instances`,
//     token
//   );

//   if (!instancesData.data || instancesData.data.length === 0) {
//     console.log(`No instances for report ${reportId}`);
//     return [];
//   }

//   // Step 2: get segments from the most recent instance
//   const latestInstance = instancesData.data[0];
//   const segmentsData = await appleGet(
//     `https://api.appstoreconnect.apple.com/v1/analyticsReportInstances/${latestInstance.id}/segments`,
//     token
//   );

//   const allRows: any[] = [];
//   for (const seg of segmentsData.data ?? []) {
//     const dlUrl = seg.attributes?.url;
//     if (!dlUrl) continue;
//     try {
//       const res = await fetch(dlUrl, { headers: { Authorization: `Bearer ${token}` } });
//       const buf = await res.buffer();

//       let text: string;
//       try {
//         text = zlib.gunzipSync(buf).toString("utf8");
//       } catch {
//         text = buf.toString("utf8");
//       }

//       allRows.push(...parseTSV(text));
//     } catch (e) {
//       console.error("Segment download failed:", e);
//     }
//   }
//   return allRows;
// }

// const REPORT_IDS = {
//   downloads: "r3-6c431fda-a4d5-42cc-9a98-73a5147af9d1",
//   installs: "r6-6c431fda-a4d5-42cc-9a98-73a5147af9d1",
//   sessions: "r8-6c431fda-a4d5-42cc-9a98-73a5147af9d1",
//   discovery: "r14-6c431fda-a4d5-42cc-9a98-73a5147af9d1",
// };


// export const handler = async (event: any) => {
//   const headers = {
//     "Access-Control-Allow-Origin": "*",
//     "Content-Type": "application/json",
//   };

//   if (event.httpMethod === "OPTIONS") return { statusCode: 200, headers, body: "" };

//   try {
//     const token = "eyJhbGciOiJFUzI1NiIsInR5cCI6IkpXVCIsImtpZCI6IjhTWkJXNEdBSDYifQ.eyJpc3MiOiI2OWE2ZGU4Ni1kNmRmLTQ3ZTMtZTA1My01YjhjN2MxMWE0ZDEiLCJleHAiOjE3NzMxMjc4NzUsImF1ZCI6ImFwcHN0b3JlY29ubmVjdC12MSIsImlhdCI6MTc3MzEyNjY3NX0.A2XmwSlKbFzez1MbcWXm49aTIICmD-9yOM5IFL6sSWv0BD09AhgdMU_RskMQxy1zlHRfPo7aHu7wM1EPbfirEg";

//     // Fetch all 4 reports in parallel
//     const [downloadRows, installRows, sessionRows, discoveryRows] = await Promise.all([
//       downloadSegments(token, REPORT_IDS.downloads),
//       downloadSegments(token, REPORT_IDS.installs),
//       downloadSegments(token, REPORT_IDS.sessions),
//       downloadSegments(token, REPORT_IDS.discovery),
//     ]);

//     // DEBUG: return raw column names so we can see what fields exist
//     return {
//       statusCode: 200,
//       headers,
//       body: JSON.stringify({
//         status: "ready",
//         debug: {
//           downloadCols: downloadRows[0] ? Object.keys(downloadRows[0]) : [],
//           installCols: installRows[0] ? Object.keys(installRows[0]) : [],
//           sessionCols: sessionRows[0] ? Object.keys(sessionRows[0]) : [],
//           discoveryCols: discoveryRows[0] ? Object.keys(discoveryRows[0]) : [],
//           downloadSample: downloadRows.slice(0, 2),
//           discoverySample: discoveryRows.slice(0, 2),
//         }
//       }),
//     };

//   } catch (error: any) {
//     return {
//       statusCode: 500,
//       headers,
//       body: JSON.stringify({ error: error.message }),
//     };
//   }
// };