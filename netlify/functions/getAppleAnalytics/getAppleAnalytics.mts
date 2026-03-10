import fs from "fs";
import path from "path";
import jwt from "jsonwebtoken";
import fetch from "node-fetch";

const ISSUER_ID = process.env.ISSUER_ID;
const KEY_ID = process.env.KEY_ID;
const PRIVATE_KEY = process.env.PRIVATE_KEY!.replace(/\\n/g, "\n");
const APP_ID = process.env.APPLE_ID;

function generateToken(): string {
    const now = Math.floor(Date.now() / 1000);
    return jwt.sign(
        { iss: ISSUER_ID, exp: now + 20 * 60, aud: "appstoreconnect-v1" },
        PRIVATE_KEY,
        { algorithm: "ES256", header: { alg: "ES256", kid: KEY_ID, typ: "JWT" } }
    );
}

async function appleGet(url: string, token: string) {
    const res = await fetch(url, {
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    });
    if (!res.ok) throw new Error(`${res.status}: ${await res.text()}`);
    return res.json();
}

// ====== STEP 1: Create report request ======
async function requestReport(token: string): Promise<string> {
    const res = await fetch("https://api.appstoreconnect.apple.com/v1/analyticsReportRequests", {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({
            data: {
                type: "analyticsReportRequests",
                attributes: { accessType: "ONE_TIME_SNAPSHOT" },
                relationships: {
                    app: { data: { type: "apps", id: APP_ID } },
                },
            },
        }),
    });
    if (!res.ok) throw new Error(`Request failed: ${await res.text()}`);
    const data: any = await res.json();
    return data.data.id; // report request ID
}

// ====== STEP 2: Poll until reports are ready ======
async function waitForReports(token: string, requestId: string): Promise<any[]> {
    const url = `https://api.appstoreconnect.apple.com/v1/analyticsReportRequests/${requestId}/reports`;
    for (let i = 0; i < 10; i++) {
        const data: any = await appleGet(url, token);
        if (data.data && data.data.length > 0) return data.data;
        await new Promise(r => setTimeout(r, 3000)); // wait 3s between polls
    }
    throw new Error("Reports not ready after polling");
}

// ====== STEP 3: Download and parse report segments ======
async function downloadReport(token: string, reportId: string): Promise<any[]> {
    // Get segments
    const segmentsUrl = `https://api.appstoreconnect.apple.com/v1/analyticsReports/${reportId}/segments`;
    const segments: any = await appleGet(segmentsUrl, token);

    const allRows: any[] = [];
    for (const segment of segments.data) {
        const downloadUrl = segment.attributes.url;
        const res = await fetch(downloadUrl, {
            headers: { Authorization: `Bearer ${token}` },
        });
        const buffer = await res.buffer();
        const zlib = await import("zlib");
        const text = zlib.gunzipSync(buffer).toString("utf8");

        // Parse TSV
        const lines = text.trim().split("\n");
        const headers = lines[0].split("\t").map((h: string) => h.trim());
        const rows = lines.slice(1).map(line => {
            const values = line.split("\t");
            return headers.reduce((obj: any, h, i) => {
                obj[h] = values[i]?.trim();
                return obj;
            }, {});
        });
        allRows.push(...rows);
    }
    return allRows;
}

// ====== MAIN HANDLER ======
export const handler = async (event: any, context: any) => {
    try {
        const token = generateToken();

        // Step 1: request
        const requestId = await requestReport(token);

        // Step 2: wait for reports list
        const reports = await waitForReports(token, requestId);

        // Filter to the reports you want
        const wantedTypes = [
            "APP_STORE_DISCOVERY",      // impressions, product page views
            "APP_STORE_ENGAGEMENT",     // downloads, conversion rate
            "APP_STORE_COMMERCE",       // proceeds
            "APP_USAGE",                // sessions, crashes
        ];

        const results: any = {};

        for (const report of reports) {
            const reportName: string = report.attributes.name;
            if (wantedTypes.some(t => reportName.includes(t))) {
                const rows = await downloadReport(token, report.id);
                results[reportName] = rows;
            }
        }

        return {
            statusCode: 200,
            body: JSON.stringify(results),
        };

    } catch (error: any) {
        return {
            statusCode: 500,
            body: JSON.stringify({ error: error.message }),
        };
    }
};