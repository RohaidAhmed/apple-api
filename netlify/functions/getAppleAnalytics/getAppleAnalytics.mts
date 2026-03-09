/**
 * Fetch Apple App Store Connect analytics using TypeScript
 * Requires: Issuer ID, Key ID, and .p8 private key
 */

import fs from "fs";
// import path from "path";
import jwt from "jsonwebtoken";
import fetch from "node-fetch";

// ====== CONFIGURATION ======
const ISSUER_ID = process.env.ISSUER_ID; // From App Store Connect
const KEY_ID = process.env.KEY_ID;       // From App Store Connect
const PRIVATE_KEY_PATH = "AuthKey_8SZBW4GAH6.p8"; // Path to .p8 file
// const PRIVATE_KEY_PATH = path.join(__dirname, "AuthKey_" + process.env.KEY_ID + ".p8"); // Path to .p8 file

// Read private key
// const PRIVATE_KEY = fs.readFileSync(PRIVATE_KEY_PATH, "utf8");
const PRIVATE_KEY = process.env.PRIVATE_KEY?.replace(/\\n/g, "\n") || ""; // Handle newlines in env variable

// ====== GENERATE JWT TOKEN ======
function generateToken(): string {
    const now = Math.floor(Date.now() / 1000);
    const payload = {
        iss: ISSUER_ID,
        exp: now + (20 * 60), // Token valid for 20 minutes
        aud: "appstoreconnect-v1"
    };

    return jwt.sign(payload, PRIVATE_KEY, {
        algorithm: "ES256",
        header: {
            alg: "ES256",
            kid: KEY_ID,
            typ: "JWT"
        }
    });
}

// ====== FETCH ANALYTICS ======
export const handler = async (event: any, context: any) => {
    try {
        const token = generateToken();

        const appId = process.env.APPLE_ID;
        const url = `https://api.appstoreconnect.apple.com/v1/apps/${appId}/appStoreVersions`;

        const response = await fetch(url, {
            method: "GET",
            headers: {
                Authorization: `Bearer ${token}`,
                "Content-Type": "application/json",
            },
        });

        if (!response.ok) {
            return {
                statusCode: response.status,
                body: JSON.stringify({ error: `API Error: ${response.status} ${response.statusText}` }),
            };
        }

        const data = await response.json();

        return {
            statusCode: 200,
            body: JSON.stringify(data),
        };

    } catch (error) {
        console.error("Error fetching analytics:", error);
        return {
            statusCode: 500,
            body: JSON.stringify({ error: "Internal server error" }),
        };
    }
};
