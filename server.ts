import dotenv from "dotenv"
dotenv.config({ path: ".env.local" })

import express from "express";
import { createServer as createViteServer } from "vite";
import path from "path";
import cookieParser from "cookie-parser";
import { getOAuth2Client, SCOPES } from "./src/lib/google-calendar.ts";
import { google } from "googleapis";
import { GoogleGenerativeAI, SchemaType } from "@google/generative-ai";

async function startServer() {
  const app = express();
  const PORT = 3000;

  app.use(express.json());
  app.use(cookieParser());

  const getRedirectUri = () => {
    return `${process.env.APP_URL}/api/auth/callback`;
  };

  // Auth Routes
  app.get("/api/auth/url", (req, res) => {
    const oauth2Client = getOAuth2Client(getRedirectUri());
    const url = oauth2Client.generateAuthUrl({
      access_type: "offline",
      scope: SCOPES,
      prompt: "consent",
    });
    res.json({ url });
  });

  app.get("/api/auth/callback", async (req, res) => {
    const { code } = req.query;
    if (!code) return res.status(400).send("No code provided");

    try {
      const oauth2Client = getOAuth2Client(getRedirectUri());
      const { tokens } = await oauth2Client.getToken(code as string);
      
      res.cookie("google_tokens", JSON.stringify(tokens), {
        httpOnly: true,
        secure: false,
        sameSite: "lax",
        maxAge: 30 * 24 * 60 * 60 * 1000, // 30 days
      });

      res.send(`
        <html>
          <body>
            <script>
              if (window.opener) {
                window.opener.postMessage({ type: 'OAUTH_AUTH_SUCCESS' }, '*');
                window.close();
              } else {
                window.location.href = '/';
              }
            </script>
            <p>Authentication successful. This window should close automatically.</p>
          </body>
        </html>
      `);
    } catch (error) {
      console.error("Auth error:", error);
      res.status(500).send("Authentication failed");
    }
  });

  app.get("/api/auth/status", (req, res) => {
    const tokens = req.cookies.google_tokens;
    res.json({ isAuthenticated: !!tokens });
  });

  app.post("/api/auth/logout", (req, res) => {
    res.clearCookie("google_tokens", {
      httpOnly: true,
      secure: false,
      sameSite: "lax",
    });
    res.json({ success: true });
  });

  // Auth client helper — defined before any route that uses it
  const getAuthClient = (req: express.Request) => {
  const authHeader = req.headers.authorization;
  if (!authHeader) return null;
  const accessToken = authHeader.replace("Bearer ", "");
  const oauth2Client = getOAuth2Client(getRedirectUri());
  oauth2Client.setCredentials({ access_token: accessToken });
  return oauth2Client;
};

  // Profile route
  app.get("/api/auth/profile", async (req, res) => {
    const auth = getAuthClient(req);
    if (!auth) return res.status(401).json({ error: "Unauthorized" });
    try {
      const oauth2 = google.oauth2({ version: "v2", auth });
      const { data } = await oauth2.userinfo.get();
      res.json({
        name: data.name,
        email: data.email,
        picture: data.picture,
      });
    } catch (error) {
      console.error("Profile error:", error);
      res.status(500).json({ error: "Failed to fetch profile" });
    }
  });

  // Calendar Events
  app.get("/api/calendar/events", async (req, res) => {
    const auth = getAuthClient(req);
    if (!auth) return res.status(401).json({ error: "Unauthorized" });

    try {
      const calendar = google.calendar({ version: "v3", auth });
      const { timeMin, timeMax } = req.query;
      const response = await calendar.events.list({
        calendarId: "primary",
        timeMin: (timeMin as string) || new Date().toISOString(),
        timeMax: (timeMax as string) || undefined,
        singleEvents: true,
        orderBy: "startTime",
      });
      res.json(response.data.items);
    } catch (error) {
      console.error("Calendar list error:", error);
      res.status(500).json({ error: "Failed to fetch events" });
    }
  });

  // AI Chat Endpoint
  app.post("/api/chat", async (req, res) => {
    const auth = getAuthClient(req);
    if (!auth) return res.status(401).json({ error: "Unauthorized" });

    const { message, history } = req.body;
    if (!message) return res.status(400).json({ error: "No message provided" });

    try {
      const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY!);
      const model = genAI.getGenerativeModel({ 
        model: "gemini-2.0-flash",
        tools: [{
          functionDeclarations: [
            {
              name: "list_events",
              description: "List calendar events for a given time range",
              parameters: {
                type: SchemaType.OBJECT,
                properties: {
                  timeMin: { type: SchemaType.STRING, description: "ISO date string for start of range" },
                  timeMax: { type: SchemaType.STRING, description: "ISO date string for end of range" },
                }
              }
            },
            {
              name: "create_event",
              description: "Create a new calendar event",
              parameters: {
                type: SchemaType.OBJECT,
                properties: {
                  summary: { type: SchemaType.STRING },
                  location: { type: SchemaType.STRING },
                  description: { type: SchemaType.STRING },
                  start: { type: SchemaType.OBJECT, properties: { dateTime: { type: SchemaType.STRING }, timeZone: { type: SchemaType.STRING } } },
                  end: { type: SchemaType.OBJECT, properties: { dateTime: { type: SchemaType.STRING }, timeZone: { type: SchemaType.STRING } } },
                },
                required: ["summary", "start", "end"]
              }
            },
            {
              name: "delete_event",
              description: "Delete a calendar event by ID",
              parameters: {
                type: SchemaType.OBJECT,
                properties: {
                  eventId: { type: SchemaType.STRING }
                },
                required: ["eventId"]
              }
            }
          ]
        }]
      });

      const chat = model.startChat({ history });
      const result = await chat.sendMessage(message);
      const response = result.response;
      
      const calls = response.functionCalls();
      if (calls && calls.length > 0) {
        const toolResults = [];
        const calendar = google.calendar({ version: "v3", auth });

        for (const call of calls) {
          const args = call.args as any;
          if (call.name === "list_events") {
            const res = await calendar.events.list({
              calendarId: "primary",
              timeMin: args.timeMin || new Date().toISOString(),
              timeMax: args.timeMax || undefined,
              singleEvents: true,
              orderBy: "startTime",
            });
            toolResults.push({ name: call.name, response: { content: res.data.items } });
          } else if (call.name === "create_event") {
            const res = await calendar.events.insert({
              calendarId: "primary",
              requestBody: args,
            });
            toolResults.push({ name: call.name, response: { content: res.data } });
          } else if (call.name === "delete_event") {
            await calendar.events.delete({
              calendarId: "primary",
              eventId: args.eventId,
            });
            toolResults.push({ name: call.name, response: { content: "Event deleted successfully" } });
          }
        }

        const finalResult = await chat.sendMessage(toolResults.map(tr => ({
          functionResponse: tr
        })));
        res.json({ text: finalResult.response.text() });
      } else {
        res.json({ text: response.text() });
      }
    } catch (error) {
      console.error("Chat error:", error);
      res.status(500).json({ error: "AI processing failed" });
    }
  });

  // Vite middleware for development
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), "dist");
    app.use(express.static(distPath));
    app.get("*", (req, res) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });
}

startServer();