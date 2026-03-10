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

async function createRequestId(token: string): Promise<string> {

  const createRes = await fetch(
    "https://api.appstoreconnect.apple.com/v1/analyticsReportRequests",
    {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        data: {
          type: "analyticsReportRequests",
          attributes: { accessType: "ONGOING" },
          relationships: {
            app: { data: { type: "apps", id: process.env.APPLE_ID } },
          },
        },
      }),
    }
  );

  if (!createRes.ok) throw new Error(`Create failed: ${await createRes.text()}`);
  const created: any = await createRes.json();
  return created.data.id;
}

export const handler = async (event: any) => {
  const headers = {
    "Access-Control-Allow-Origin": "*",
    "Content-Type": "application/json",
  };

  if (event.httpMethod === "OPTIONS") return { statusCode: 200, headers, body: "" };

  try {
    const token = generateToken();
    const requestId = await createRequestId(token);

    return {
      statusCode: 200,
      headers,
      body: JSON.stringify({ requestId }),
    };
  } catch (error: any) {
    return {
      statusCode: 500,
      headers,
      body: JSON.stringify({ error: error.message }),
    };
  }
};






// POST /functions/create-report
// Returns: { requestId: string }
// export const handler = async (event: any) => {
//   const headers = {
//     "Access-Control-Allow-Origin": "*",
//     "Access-Control-Allow-Headers": "Content-Type",
//     "Content-Type": "application/json",
//   };

//   if (event.httpMethod === "OPTIONS") {
//     return { statusCode: 200, headers, body: "" };
//   }

//   try {
//     const token = generateToken();

//     // First, check if a request already exists
//     const existingRes = await fetch(
//       `https://api.appstoreconnect.apple.com/v1/analyticsReportRequests?filter[app]=${APP_ID}`,
//       {
//         headers: {
//           Authorization: `Bearer ${token}`,
//           "Content-Type": "application/json",
//         },
//       }
//     );

//     const existingData: any = await existingRes.json();

//     // return {
//     //   statusCode: 200,
//     //   headers,
//     //   body: JSON.stringify({ debug: existingData }),
//     // };

//     if (existingData.data && existingData.data.length > 0) {
//       // Reuse the existing request ID
//       const requestId = existingData.data[0].id;
//       return {
//         statusCode: 200,
//         headers,
//         body: JSON.stringify({ requestId, reused: true }),
//       };
//     }

//     // No existing request — create a new one
//     const res = await fetch("https://api.appstoreconnect.apple.com/v1/analyticsReportRequests", {
//       method: "POST",
//       headers: {
//         Authorization: `Bearer ${token}`,
//         "Content-Type": "application/json",
//       },
//       body: JSON.stringify({
//         data: {
//           type: "analyticsReportRequests",
//           attributes: { accessType: "ONE_TIME_SNAPSHOT" },
//           relationships: {
//             app: { data: { type: "apps", id: APP_ID } },
//           },
//         },
//       }),
//     });

//     if (!res.ok) {
//       const errText = await res.text();
//       return { statusCode: res.status, headers, body: JSON.stringify({ error: errText }) };
//     }

//     const data: any = await res.json();
//     return {
//       statusCode: 200,
//       headers,
//       body: JSON.stringify({ requestId: data.data.id, reused: false }),
//     };

//   } catch (error: any) {
//     return {
//       statusCode: 500,
//       headers,
//       body: JSON.stringify({ error: error.message }),
//     };
//   }
// };

// export const handler = async (event: any) => {
//   const headers = {
//     "Access-Control-Allow-Origin": "*",
//     "Access-Control-Allow-Headers": "Content-Type",
//     "Content-Type": "application/json",
//   };

//   try {
//     const token = "eyJhbGciOiJFUzI1NiIsInR5cCI6IkpXVCIsImtpZCI6IjhTWkJXNEdBSDYifQ.eyJpc3MiOiI2OWE2ZGU4Ni1kNmRmLTQ3ZTMtZTA1My01YjhjN2MxMWE0ZDEiLCJleHAiOjE3NzMxMjc4NzUsImF1ZCI6ImFwcHN0b3JlY29ubmVjdC12MSIsImlhdCI6MTc3MzEyNjY3NX0.A2XmwSlKbFzez1MbcWXm49aTIICmD-9yOM5IFL6sSWv0BD09AhgdMU_RskMQxy1zlHRfPo7aHu7wM1EPbfirEg";

//     const logs: string[] = [];

//     const existingRes = await fetch(`https://api.appstoreconnect.apple.com/v1/analyticsReportRequests`, {
//       headers: { Authorization: `Bearer ${token}` },
//     });

//     logs.push(`GET status: ${existingRes.status}`);
//     const existingData: any = await existingRes.json();
//     logs.push(`GET body: ${JSON.stringify(existingData)}`);

//     return {
//       statusCode: 200,
//       headers,
//       body: JSON.stringify({ requestId: "6c431fda-a4d5-42cc-9a98-73a5147af9d1" }),
//     };
//     // const res = await fetch(
//     //   `https://api.appstoreconnect.apple.com/v1/analyticsReportRequests`,
//     //   {
//     //     headers: {
//     //       Authorization: `Bearer ${token}`,
//     //       "Content-Type": "application/json",
//     //     },
//     //   }
//     // );

//     // const data: any = await res.json();

//     // // Just return everything — we'll find the right ID from here
//     // return {
//     //   statusCode: 200,
//     //   headers,
//     //   body: JSON.stringify(data),
//     // };

//   } catch (error: any) {
//     return {
//       statusCode: 500,
//       headers,
//       body: JSON.stringify({ error: error.message }),
//     };
//   }
// };