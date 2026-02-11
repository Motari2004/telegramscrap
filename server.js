import { TelegramClient, Api } from "telegram";
import { StringSession } from "telegram/sessions/index.js";
import express from "express";
import cors from "cors";

const app = express();
app.use(cors());
app.use(express.json());
app.use(express.static("public"));

// Configuration - Consider moving these to Render Environment Variables for security
const apiId = 38074028; 
const apiHash = "db286568b5fee52eb8543f8ab8825a6f";
const activeClients = {}; 

// --- LOGIN ROUTES ---
app.post("/api/send-code", async (req, res) => {
    try {
        const { phone } = req.body;
        const client = new TelegramClient(new StringSession(""), apiId, apiHash, { connectionRetries: 5 });
        await client.connect();
        activeClients[phone] = { client };
        await client.sendCode({ apiId, apiHash }, phone);
        res.json({ success: true });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

app.post("/api/verify", async (req, res) => {
    try {
        const { phone, code, password } = req.body;
        const { client } = activeClients[phone];
        await client.start({
            phoneNumber: async () => phone,
            phoneCode: async () => code,
            password: async () => password,
            onError: (err) => { throw err; }
        });
        const sessionString = client.session.save();
        delete activeClients[phone];
        res.json({ success: true, session: sessionString });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// --- SCRAPER LOGIC ---
app.post("/api/scrape", async (req, res) => {
    try {
        const { session, keywords } = req.body;
        const client = new TelegramClient(new StringSession(session), apiId, apiHash, { connectionRetries: 5 });
        await client.connect();

        let collected = new Map(); 
        const alphabet = ["", "a", "e", "i", "o", "u"];

        for (let baseKey of keywords) {
            for (let suffix of alphabet) {
                const query = `${baseKey.trim()} ${suffix}`.trim();
                const searchRes = await client.invoke(new Api.contacts.Search({ q: query, limit: 50 }));
                await processAndEnrich(client, searchRes.chats, collected);

                const msgRes = await client.invoke(new Api.messages.SearchGlobal({
                    q: query,
                    filter: new Api.InputMessagesFilterChatPhotos(),
                    limit: 20,
                    offsetId: 0, offsetPeer: new Api.InputPeerEmpty(),
                    minDate: 0, maxDate: 0
                }));
                await processAndEnrich(client, msgRes.chats, collected);
                await new Promise(r => setTimeout(r, 1500));
            }
        }
        res.json(Array.from(collected.values()));
    } catch (e) { 
        console.error("Scrape Error:", e);
        res.status(500).json({ error: e.message }); 
    }
});

async function processAndEnrich(client, chats, map) {
    for (let chat of chats) {
        if (chat.username && (chat.className === "Channel" || chat.megagroup)) {
            const link = `https://t.me/${chat.username}`;
            if (!map.has(link)) {
                try {
                    const fullInfo = await client.invoke(new Api.channels.GetFullChannel({ channel: chat.username }));
                    map.set(link, { 
                        title: chat.title, 
                        link, 
                        type: chat.megagroup ? "Group" : "Channel",
                        members: fullInfo.fullChat.participantsCount || "Public" 
                    });
                    await new Promise(r => setTimeout(r, 300));
                } catch (err) {
                    map.set(link, { title: chat.title, link, type: "Unknown", members: "N/A" });
                }
            }
        }
    }
}

// --- PORT LOGIC FOR RENDER & LOCAL ---
// Render automatically provides a PORT env variable (usually 10000).
// If it doesn't exist (local), it defaults to 3000.
const PORT = process.env.PORT || 3000;

app.listen(PORT, '0.0.0.0', () => {
    console.log(`
    🚀 Server Running!
    --------------------------------------
    Local Access:  http://localhost:${PORT}
    Network:       0.0.0.0:${PORT}
    Mode:          ${process.env.PORT ? 'RENDER/PRODUCTION' : 'LOCAL/DEVELOPMENT'}
    --------------------------------------
    `);
});