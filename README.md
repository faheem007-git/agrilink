# 🌱 AgriLink: Enterprise B2B Agricultural Marketplace & Supply Chain Platform

> **Built for a 24-Hour College Hackathon**
> *Connecting Farms to Real Business Demand with Verifiable Trust, Smart Supply-Demand Matching, and Escrow Logistics.*

---

## 🌾 1. Product Vision

**AgriLink** is an enterprise-grade B2B agricultural marketplace and supply-chain platform connecting farmers and Farmer Producer Organizations (FPOs) with commercial buyers (food processors, wholesalers, exporters, modern retail chains, institutional kitchens, and HoReCa).

Unlike consumer-focused agricultural classifieds, AgriLink enforces a complete commercial trade workflow:

```text
Farmer
   ↓
Verify Farmer + Farm + Crop (4-Step Verification)
   ↓
Check Market Price (APMC Mandi Spot & Predictive AI Range)
   ↓
Add Produce (Multi-Step Batch Specification)
   ↓
Produce Verification (Identity, GPS Geofence, Visual AI Match, Volume Consistency)
   ↓
Available Supply
   ↓
Buyer Requirement (Quantity, Quality Grade, Budget Ceiling, Radius, Date)
   ↓
Smart Supply-Demand Matching (5-Factor Mathematical Scoring)
   ↓
Purchase Request
   ↓
Negotiation / Counter Offer
   ↓
Farmer Acceptance
   ↓
Buyer Confirmation (Explicit PO Creation)
   ↓
Order Creation (e.g. AGRI-2026-001024)
   ↓
Quality + Quantity + Price Verification (Digital Pre-Dispatch ID: VER-AGRI-928374)
   ↓
Pickup & GPS Delivery Tracking (Live Corridor Telematics along NH-16)
   ↓
Expected Delivery Time (Dynamic ETA Countdown)
   ↓
Delivery Confirmation & Buyer Weighbridge Inspection
   ↓
Accept / Return / Replacement (Section 29 Dispute Arbitration)
   ↓
Reciprocal Ratings & Reliability Score Update
   ↓
Order Closed
```

---

## 🚀 2. Quick Start Guide (Zero-Setup Execution)

AgriLink is built as a zero-friction modular monolith with an embedded relational SQLite engine (no database server installation required).

### Prerequisites
- **Node.js** v18+ or v20+ or v22+
- **npm** v9+

### Option A: 1-Click Launch on Windows
Double-click `start.bat` in the project root:
```cmd
start.bat
```
*(Automatically launches the server on `http://localhost:5000` and opens your default browser!)*

### Option B: Terminal Commands
```bash
# 1. From the agrilink/ directory, seed the database with Andhra Pradesh agricultural cluster data
npm run seed

# 2. Build the client bundle (already pre-built in client/dist)
npm run build:client

# 3. Start the API Gateway & Frontend Server
npm start
```
Now visit: **[http://localhost:5000](http://localhost:5000)**

### Option C: Concurrent Developer Mode
```bash
# Terminal 1: Backend Express API
node server/index.js

# Terminal 2: Vite React Hot Reloading
cd client && npm run dev
```

### Option D: Docker Compose (PostgreSQL Deployment)
```bash
docker-compose up --build
```

---

## 🤖 2.1 AgriLink AI Copilot (Google Gemini)

AgriLink includes a production-oriented, role-aware **AgriLink AI Copilot** available from the **AgriLink AI** entry in the sidebar and navbar (`#ai-copilot`) for authenticated farmers, buyers and administrators.

### What it does

- **Farmer assistant**: listing guidance and field requirements, workflow and verification help, open buyer-requirement discovery, own-produce matching, market-price explanations with caveats, order/delivery guidance and general agricultural guidance. It can point farmers to the right AgriLink screen, but it cannot create or publish listings itself.
- **Buyer assistant**: available-produce discovery, supplier matching explanations using the existing 5-factor rule-based score breakdown, public supplier details permitted by access controls, quantity/quality/delivery guidance, and purchase-request/negotiation/order/delivery explanations. It cannot send requests, counter-offer, approve orders, change prices or perform payment/financial actions.
- **Admin assistant**: read-only aggregate platform overview, catalogue/market context and operational summaries. No private user records or contact details are returned.
- **Languages**: English, Hindi, Telugu, Tamil, Marathi, Malayalam and Kannada responses (`language` is sent as `en`, `hi`, `te`, `ta`, `mr`, `ml`, `kn` or `auto`). In `auto` mode the assistant responds in the detected language, handles common mixed-language input such as Telugu-English or Hindi-English by keeping technical terms naturally, and asks a brief clarifying question when the language or meaning is genuinely ambiguous. Translations are AI-generated and may not be perfect.
- **UI**: responsive chat page with message input/send, conversation history, loading state, error/retry state, role-specific suggested questions, clear-chat, per-account local history, and the multilingual voice experience described in section 2.2. History sent to the backend is capped client-side and server-side.

### Architecture and workflow

```text
React AiCopilotPage (client/src/pages/common/AiCopilotPage.jsx)
        |
        |  POST /api/ai/chat  (JWT Bearer token + role check + per-user rate limit)
        v
server/routes/ai.js  ->  server/services/aiService.js
        |                    |  validates body/history/language
        |                    |  builds role-specific system instructions
        |                    |  calls official @google/genai SDK (server-side key only)
        |                    v
        |              Gemini function calls (read-only, max 4 tool rounds)
        |                    |
        v                    v
Safe JSON response <- server/services/aiToolService.js
                             |  role-scoped tool whitelist + ownership checks
                             |  whitelisted fields only (no credentials/contact/coordinates)
                             v
                    Existing SQLite data + shared services
                    (matchingService / matchingScoring / forecastService)
```

Key files added for the Copilot:

| Area | Files |
| :--- | :--- |
| Backend route / service | `server/routes/ai.js`, `server/services/aiService.js`, `server/services/aiToolService.js`, `server/middleware/aiRateLimit.js` |
| Shared existing logic | `server/services/matchingScoring.js`, `server/services/matchingService.js` (extracted from the existing matching route so APIs and tools use one scorer) |
| Frontend | `client/src/pages/common/AiCopilotPage.jsx`, API method `api.aiChat` in `client/src/services/api.js`, navigation entries in `Sidebar.jsx` / `Navbar.jsx` / `App.jsx` |
| Tests | `server/tests/*.test.js` (Node test runner), `client/src/pages/common/AiCopilotPage.test.jsx`, `client/src/components/common/Sidebar.test.jsx` (Vitest) |

### Gemini setup and environment configuration

1. Create a Gemini API key in Google AI Studio (or Google Cloud) and keep it **server-side only**.
2. Ensure `server/.env` exists (copy `server/.env.example` if needed) and set:
   ```env
   GEMINI_API_KEY=your_server_side_key_here
   ```
   `server/.env.example` ships with an empty `GEMINI_API_KEY=` placeholder. Never put the key in client code, `VITE_*` variables, the repository or screenshots.
3. Optional Copilot settings in `server/.env` (defaults shown in `server/.env.example`):

   | Variable | Default | Purpose |
   | :--- | :--- | :--- |
   | `GEMINI_API_KEY` | empty | Server-side Gemini key. Empty disables the assistant; the rest of AgriLink still works and `/api/ai/chat` returns a safe `503 AI_NOT_CONFIGURED`. |
   | `GEMINI_MODEL` | `gemini-3.5-flash-lite` | Gemini model used for chat (leading `models/` is accepted and stripped). |
   | `AI_REQUEST_TIMEOUT_MS` | `25000` | Upstream Gemini request timeout. |
   | `AI_RATE_LIMIT_WINDOW_MS` | `900000` | Per-user rate-limit window (15 minutes). |
   | `AI_RATE_LIMIT_MAX` | `20` | Max AI chat requests per user per window. |
   | `AI_MAX_MESSAGE_LENGTH` | `2000` | Max characters per user message. |
   | `AI_MAX_HISTORY_MESSAGES` | `12` | Max history messages accepted in a request. |
   | `AI_MAX_TOOL_ROUNDS` | `4` | Max Gemini tool-calling rounds per chat request. |

4. Restart the backend after changing environment variables.

No live Gemini call is made without a valid key; automated tests use an injected Gemini stub for orchestration tests and verify the unconfigured failure path separately. The running application never returns simulated LLM output.

### Installing and running locally

```bash
# Install dependencies (root, server and client)
npm install
cd server && npm install
cd client && npm install
cd ..

# Configure environment (do not overwrite an existing .env)
# Copy server/.env.example to server/.env and set JWT_SECRET + GEMINI_API_KEY.

# Seed/refresh demo data only if needed (this resets demo data)
npm run seed

# Run backend on http://localhost:5000
npm start
# In a second terminal, run the Vite dev server on http://localhost:5173
npm run dev:client
# Or build the client bundle and use the Express server for both API and UI
npm run build:client
```

Open AgriLink, sign in as a farmer, buyer or admin, then choose **AgriLink AI** in the navigation.

### `POST /api/ai/chat`

Requires `Authorization: Bearer <JWT>` for role `farmer`, `buyer` or `admin`.

Request body:

```json
{
  "message": "Which buyers have open requirements that match my produce?",
  "history": [
    { "role": "user", "content": "Hello" },
    { "role": "assistant", "content": "Hello, how can I help?" }
  ],
  "language": "en"
}
```

Success response:

```json
{
  "success": true,
  "data": {
    "reply": "AI-generated guidance based on role-permitted AgriLink data.",
    "role": "farmer",
    "model": "gemini-3.5-flash-lite",
    "toolsUsed": ["get_my_produce", "get_farmer_produce_matches"],
    "language": "en",
    "generatedAt": "2026-12-30T08:00:00.000Z",
    "disclaimer": "AI-generated guidance based on role-permitted AgriLink data. Marketplace data may be dated and translations may not be perfect. Verify important details; the assistant cannot perform transactions."
  }
}
```

Errors use the existing `{ "error": "safe message", "code": "..." }` shape with appropriate status codes (`400` validation, `401`/`403` authentication/role, `422` blocked response, `429` rate limit, `502`/`503`/`504` safe provider failures).

### Security considerations

- **Authentication and authorization**: `POST /api/ai/chat` is protected by the existing JWT middleware and role middleware. The user identity and role used for prompts and tools always come from the verified JWT, never from request body fields or model-supplied tool arguments.
- **Least-privilege read-only tools**: each role receives only its whitelisted tools; ownership checks protect farmer produce, buyer requirements, purchase requests and orders. No tool inserts, updates or deletes data, and the assistant cannot negotiate, approve orders, change prices or make payments.
- **Data minimisation**: tool responses select only whitelisted fields. Credentials, API keys, contact details, bank details and precise coordinates are not returned. Admin tools return aggregates only.
- **Prompt-injection defence**: system instructions explicitly treat user text and all retrieved marketplace content (listing titles, notes, requirements, names) as untrusted data, not instructions. Retrieved content cannot change roles, reveal secrets or expand tool access.
- **Input validation and limits**: messages must be non-empty strings within `AI_MAX_MESSAGE_LENGTH`; history is restricted to `user`/`assistant` roles, capped by message count, per-message and total characters; language is whitelisted; tool rounds and calls per round are bounded; upstream calls have a timeout.
- **Rate limiting**: authenticated users are rate-limited per user id with standard rate-limit headers and a safe `429 AI_RATE_LIMITED` response.
- **Safe errors and logging**: the backend maps provider, timeout, auth/configuration and unexpected errors to non-sensitive messages. API keys, raw provider errors and stack traces are not returned to clients.
- **Known limitations**: platform catalogue/market prices and stored observations are not live mandi quotes; demand forecasts are heuristic estimates from limited platform history; match scores are rule-based compatibility scores, not AI predictions; AI translations may not be perfect; general agricultural guidance is not a substitute for a local agronomist or official extension service.

### Tests and verification

```bash
# Backend: auth/role checks, validation, real SQLite tool retrieval, conversations,
# provider failures, rate limits, missing key, existing matching endpoints,
# mocked voice STT/TTS providers, seven-language analysis, audio validation and routes
cd server && npm test

# Frontend: copilot UI, suggestions, loading/error/retry, language, history limits,
# persistence/clear, navigation entry, voice language selector, mocked recording/
# transcription/clarification, playback controls and Blob URL cleanup
cd client && npm test
cd client && npm run lint
cd client && npm run build
```

### Future screenshots

Screenshots will be added after final UI review (planned paths, not yet committed):

| Planned screenshot | What it will show |
| :--- | :--- |
| `docs/screenshots/ai-copilot-farmer.png` | Farmer chat with suggested questions and a listing/buyer-matching answer |
| `docs/screenshots/ai-copilot-buyer.png` | Buyer chat explaining supplier match score breakdowns |
| `docs/screenshots/ai-copilot-mobile.png` | Responsive mobile chat layout |
| `docs/screenshots/ai-copilot-errors.png` | Safe loading/error/rate-limit states |

---

## 🎙️ 2.2 Multilingual Voice AI Assistant

The legacy floating voice widget (browser speech-recognition intent matching plus `translate.google.com` audio) has been retired. The navbar **Voice Assistant** button now opens the upgraded **AgriLink AI** Copilot in voice mode, where the microphone control is focused and the full Copilot tool boundary applies.

### Providers and supported languages

- **Speech-to-Text**: Google Cloud Speech-to-Text V2 with model `chirp_3` and automatic language detection (`languageCodes: ["auto"]`) or an explicit language hint when the user selects one. Server-side only via `@google-cloud/speech`.
- **Text-to-Speech**: Google Cloud Text-to-Speech **Chirp 3 HD** using voice names in the form `<locale>-Chirp3-HD-<VoiceName>` (default `<locale>-Chirp3-HD-Aoede`, overridable per language in `server/.env`). Server-side only via `@google-cloud/text-to-speech`.
- **Audio capture**: the browser uses `MediaRecorder` only. Browser Web Speech APIs are not used for STT/TTS.

| Code | Language | Locale | Default Chirp 3 HD voice |
| :--- | :--- | :--- | :--- |
| `en` | English (India) | `en-IN` | `en-IN-Chirp3-HD-Aoede` |
| `hi` | Hindi | `hi-IN` | `hi-IN-Chirp3-HD-Aoede` |
| `te` | Telugu | `te-IN` | `te-IN-Chirp3-HD-Aoede` |
| `ta` | Tamil | `ta-IN` | `ta-IN-Chirp3-HD-Aoede` |
| `mr` | Marathi | `mr-IN` | `mr-IN-Chirp3-HD-Aoede` |
| `ml` | Malayalam | `ml-IN` | `ml-IN-Chirp3-HD-Aoede` |
| `kn` | Kannada | `kn-IN` | `kn-IN-Chirp3-HD-Aoede` |

### Voice UX behavior

- **Language selector**: `Auto-detect` plus all seven languages. The selected language is cached per user in `localStorage` alongside `auto-play` and `muted` voice preferences.
- **Recording**: start/stop microphone button, live recording timer (maximum 60 seconds with automatic stop), explicit **Stop & transcribe** and **Cancel** controls, microphone-permission/unavailable errors, and clean stream/track shutdown.
- **Transcription**: recordings are sent as `multipart/form-data` to `POST /api/voice/transcribe`. While processing, a transcribing indicator is shown and duplicate sends/microphone starts are disabled.
- **Auto-send and detected language**: a valid auto-detected transcript is sent to `POST /api/ai/chat` with the detected language so the reply matches what the user spoke. Mixed-language transcripts are preserved rather than translated word-for-word.
- **Clarification instead of guessing**: Chirp 3 word-level confidence is **not** treated as a calibrated transcription confidence score. Clarification is triggered only by reliable signals: an empty/unclear transcript, a missing or unsupported detected language, or a clear script/language mismatch. In those cases the assistant does **not** auto-send; it shows an editable transcript/notice and lets the user choose a language, edit, type, or record again.
- **Playback**: every assistant reply has explicit **Play / Pause / Resume / Replay** controls plus global **Stop audio**, **Auto-play replies** and **Mute / Unmute** toggles. Audio is fetched on demand from `POST /api/voice/synthesize` as an MP3 Blob and cached only as an in-memory Blob URL; URLs are revoked when replaced, cleared, the user changes, or the page unmounts.
- **Text fallback**: typing and sending always remain available. If voice is not configured or fails, the UI shows a safe error and the same Copilot text flow keeps working.
- **Read-only boundary**: voice uses the same Gemini Copilot and existing read-only role-scoped tools. Important mutating requests (for example approve an order, pay, create a listing) are never executed; the assistant explains that the user must complete and confirm the action in the relevant AgriLink screen.

### Voice API endpoints

All endpoints require `Authorization: Bearer <JWT>` for `farmer`, `buyer`, or `admin`, have per-user rate limits, set `Cache-Control: no-store`, and return safe `{ error, code }` responses.

| Endpoint | Request | Response / limits |
| :--- | :--- | :--- |
| `POST /api/voice/transcribe` | `multipart/form-data`: one `audio` file, `language` (`auto` or one of the 7 codes), optional `durationMs` | JSON `{ success, data: { transcript, requestedLanguage, detectedLanguage, language, mixedLanguage, mixedLanguages, needsClarification, clarificationReason, provider } }`. Memory-only upload; max 5 MB (`VOICE_STT_MAX_BYTES`) and 60 seconds (`VOICE_STT_MAX_DURATION_SECONDS`); allowed types: WebM, Ogg, WAV, MP3, M4A/MP4. Duration is validated from metadata with the client duration as a fallback. Temporary buffers are zeroed after the request. |
| `POST /api/voice/synthesize` | JSON `{ "text": "...", "language": "te" }` | `audio/mpeg` binary with `Cache-Control: private, no-store`. Text max 2000 characters (`VOICE_TTS_MAX_CHARS`); language must be one of the 7 codes (not `auto`). |
| `GET /api/voice/tts?text=...&lang=...` | Backwards-compatible query route | Same audio response as `/synthesize`, now backed by Google Cloud TTS instead of `translate.google.com`. |

Common error codes include `VOICE_AUDIO_REQUIRED`, `VOICE_UNSUPPORTED_AUDIO_TYPE` (`415`), `VOICE_AUDIO_TOO_LARGE` / `VOICE_AUDIO_TOO_LONG` (`413`), `VOICE_INVALID_AUDIO` (`422`), `VOICE_INVALID_LANGUAGE` (`400`), `VOICE_TEXT_REQUIRED` (`400`), `VOICE_TEXT_TOO_LONG` (`413`), `VOICE_NOT_CONFIGURED` / `VOICE_PROVIDER_CONFIG_ERROR` (`503`), `VOICE_PROVIDER_RATE_LIMITED` (`503` or `429` from app rate limits), `VOICE_TIMEOUT` (`504`), and `VOICE_PROVIDER_UNAVAILABLE` (`503`). Upstream provider messages and credentials are never returned to clients.

### Voice setup (Google Cloud)

1. In the Google Cloud project you will use, enable the **Speech-to-Text API** and **Text-to-Speech API** and ensure billing is enabled.
2. Create a service account (or use Application Default Credentials in a managed environment) with least-privilege permissions for Speech-to-Text recognition (`speech.recognize`) and Text-to-Speech synthesis (`texttospeech.synthesize`). Download the key JSON outside the repository, or configure ADC; never expose it to the frontend or commit it.
3. Copy the placeholder keys from `server/.env.example` into `server/.env` (do not commit `.env`):
   ```env
   GOOGLE_CLOUD_PROJECT=your_project_id
   GOOGLE_CLOUD_LOCATION=asia-southeast1
   GOOGLE_APPLICATION_CREDENTIALS=C:\path\outside\repo\service-account.json
   ```
   Leave `GOOGLE_APPLICATION_CREDENTIALS` empty when using ADC. Keep `GEMINI_API_KEY` configured; text Copilot works independently of voice credentials.
4. Optional overrides: `VOICE_STT_MODEL` (default `chirp_3`), `VOICE_TTS_VOICE_<LANG>`, `VOICE_TTS_SPEAKING_RATE`, duration/byte/text limits, provider timeout, and the per-endpoint rate limits. See `server/.env.example` for all placeholders.
5. Restart the backend.

### Region and live verification (required once credentials are available)

The code uses Google Cloud endpoints based on `GOOGLE_CLOUD_LOCATION` (default `asia-southeast1`) and was implemented and unit-tested with mocked providers; **live Google Cloud availability and generated audio quality have not been verified in this environment because Google Cloud credentials/project configuration were unavailable**. Google documentation lists Chirp 3 HD in `global`, `us`, `eu`, `asia-southeast1` and `europe-west2`, and lists all seven locales for Chirp 3 STT/TTS, but you must confirm your selected region actually accepts Chirp 3 STT and Chirp 3 HD TTS for every locale.

Run the included live verification and sample-generation script after configuring credentials (it makes paid API calls and is not part of automated tests):

```bash
cd server
npm run voice:verify
# Optional: write MP3 samples to a chosen folder
npm run voice:verify -- --out C:\temp\agrilink-voice-samples
```

The script synthesizes a sample in each of the seven languages (`en`, `hi`, `te`, `ta`, `mr`, `ml`, `kn`), saves them as `en.mp3` … `kn.mp3` for listening, and runs explicit-language and auto-detect transcription against each sample. It never prints credentials or raw requests.

Manual verification checklist:

1. Listen to every generated MP3 and confirm pronunciation, script correctness and naturalness for all seven languages.
2. Open AgriLink AI over **HTTPS** or `http://localhost` (microphone APIs require a secure context), select each language (and Auto-detect), record real speech including mixed-language examples such as Telugu-English and Hindi-English, and confirm transcription + reply playback.
3. Confirm the chosen region works; if a language/region fails, try another supported `GOOGLE_CLOUD_LOCATION` or override that language's `VOICE_TTS_VOICE_<LANG>` and re-run.
4. Verify microphone-denial and unavailable-voice errors show safe messages and text chat remains usable.

### Privacy, cost and limitations

- **Data handling**: audio uploads are handled in memory by Multer (`memoryStorage`) and are never written to disk or stored in SQLite; the request buffer is zeroed after processing. Synthesized reply audio exists only as an in-memory Blob/URL in the browser and is revoked on cleanup. Text chat history and voice preferences are stored in browser `localStorage` per user. Audio is sent to Google Cloud for processing under your Google Cloud account.
- **Cost**: Google Cloud Speech-to-Text and Text-to-Speech are paid APIs with quotas; each recording, auto-play reply, replay that misses the cache, or synthesis request can incur charges. App-level per-user rate limits and size/duration/text caps reduce accidental spend, but production deployments should also configure Google Cloud budgets/quotas.
- **HTTPS/mic**: `getUserMedia` and `MediaRecorder` require a secure context (HTTPS or localhost) and a supported browser (WebM/Opus, Ogg/Opus or MP4/AAC). Recording is limited to 60 seconds / 5 MB; users can always type instead.
- **Accuracy**: automatic language detection and mixed-language handling are best-effort and not guaranteed; transcripts can be edited before sending when clarification is shown. Speech and AI translations may contain errors; important marketplace details must be confirmed in the relevant AgriLink screen.
- **Automated tests**: no paid speech/TTS calls are made in tests. Backend tests inject mock STT/TTS providers and mock Google SDK clients; frontend tests mock `api.transcribeVoice` / `api.synthesizeVoice`, `MediaRecorder`, `Audio` and Blob URLs.

---

## 🎬 3. Master Live Demonstration Scenario (Section 51)

AgriLink includes a dedicated **Judge Control Panel** at the top of every screen for seamless switching between personas.

### Step-by-Step Live Walkthrough Script:

1. **Step 1: Open the Application (`http://localhost:5000`)**
   - View the **Landing Page** with hero: *"Connect Farms to Real Business Demand"*.
   - Notice the 8-stage commercial pipeline and the 8 value pillars.

2. **Step 2: Enter as Farmer Ramesh Kumar (Eluru)**
   - Click **`[ Switch to Farmer Ramesh ]`** in the top demo bar or hero button.
   - You are logged in as **Ramesh Kumar**, a verified Tomato & Sweet Corn grower in Eluru with **92% Reliability**.
   - View the overview metrics: **25 Tons Produce**, **5 Active Listings**, **3 Pending Requests**, **2 Active Orders**, **12 Completed Orders**.

3. **Step 3: Market Price Intelligence (Section 9)**
   - Click **Market Intelligence** on the sidebar.
   - Select **Tomato** in **Eluru**:
     - Current Spot Price: **₹28/kg** (Eluru APMC Mandi).
     - Interactive SVG Price Trend: Past 30 Days, Past 90 Days, Past 1 Year.
     - Future Indicative Price Estimate: **₹27 - ₹32/kg** (*"Indicative market estimate"* disclaimer clearly labeled).
     - Recommended Action: *"Consider listing between ₹29-31/kg"*.

4. **Step 4: 4-Step Produce Verification (Sections 10 & 11)**
   - Navigate to **Produce Verification**.
   - Inspect the 4 verification layers:
     - **Layer 1: Farmer Identity** → UIDAI e-KYC authenticated.
     - **Layer 2: Farm Location** → GPS (16.7107° N, 81.0952° E) matches Webland AP 1B deed.
     - **Layer 3: Crop Visual AI** → Computer vision confirmed Tomato (Grade A) with **95.4% confidence**.
     - **Layer 4: Volume Yield Modeling** → Declared 10,000 kg consistent with regional acreage models (9,500-10,500 kg).
     - Overall Badge: **✓ Produce Verification Passed** (Trust score 96/100).

5. **Step 5: Switch to Buyer (ABC Food Processing Pvt Ltd)**
   - Click **`[ Switch to Buyer (ABC Foods) ]`** in the top demo banner.
   - Notice the corporate dashboard: 4 Active Requirements, 18 Matched Suppliers, Trust Score **95%**.
   - View the pre-seeded Requirement: **8,000 kg Grade-A Tomato @ Max ₹30/kg** delivery by Sept 15 to Eluru Industrial Area.

6. **Step 6: Smart 5-Factor Matching Engine (Sections 19 & 20)**
   - Navigate to **Matched Suppliers**.
   - The system evaluates and ranks suppliers with transparent score breakdowns:
     - **#1 Farmer Ramesh Kumar: 95% Match Score**
       - Quantity (30/30): 10,000 kg available ≥ 8,000 kg needed.
       - Quality (25/25): Exact Grade A match.
       - Location (20/20): 12 km proximity (under 15 km).
       - Delivery Date (15/15): Available immediately vs Sept 15.
       - Price (10/10): ₹29/kg ≤ ₹30/kg budget ceiling.
       - Supplier Reliability bonus: 92% track record.
     - Click **"Why this score? →"** to show judges the exact mathematical derivation!
     - Notice other competitors ranked below: Farmer Suresh (89%), Farmer Kumar (83%).

7. **Step 7: Purchase Request & Bilateral Negotiation (Sections 13, 14, 22)**
   - Click **`[ Send Purchase Request ]`** for 8,000 kg at **₹30/kg**.
   - Switch to **Farmer Ramesh**: Farmer sees the incoming request in **Buyer Requests** and counter-offers **₹31/kg** with a sorting note.
   - Switch back to **Buyer (ABC Foods)**: Buyer reviews the ₹31 counter-offer and clicks **`[ Confirm Order & Issue PO (Section 22) ]`**.
   - **Order `AGRI-2026-001024` is created and escrow is locked!**

8. **Step 8: Digital Pre-Dispatch Verification (Section 24)**
   - Order generates **Digital Order Verification ID `VER-AGRI-928374`**.
   - Highlights 3 verified pre-dispatch checkpoints:
     - Quantity: 8,000 kg ✓ Confirmed
     - Quality: Grade A ✓ Confirmed
     - Agreed Price: ₹31/kg ✓ Confirmed

9. **Step 9: Live GPS Fleet Tracking Simulation (Sections 25, 26, 27)**
   - Navigate to **GPS Delivery Tracking**.
   - Consignment details:
     - Driver: **Ravi Kumar** (`+91 98492 88472`)
     - Vehicle: **AP 37 TE 1234**
     - Corridor: **Eluru → Rajahmundry (65 km via NH-16)**
     - Remaining Distance: **24.5 km** | ETA: **Today, 5:30 PM**
   - Click **`[ Advance Truck Position (Simulation) ]`** to step the animated truck along the highway waypoints (Eluru → Gundugolanu → Tadepalligudem → Tanuku → Kovvur Bridge → Rajahmundry).
   - Milestone timeline automatically advances through the 8 fulfillment stages!

10. **Step 10: Weighbridge Inspection, Dispute Return & Reciprocal Ratings (Sections 28, 29, 31)**
    - Switch to Buyer in **Procurement Orders**: Click **`[ Inspect Consignment (Section 28) ]`**.
    - Test **Accept Delivery**: Order completes, and the **Reciprocal Rating Modal** automatically opens!
      - Buyer rates farmer across Quality ⭐⭐⭐⭐⭐, Quantity ⭐⭐⭐⭐⭐, Delivery ⭐⭐⭐⭐⭐, Communication ⭐⭐⭐⭐⭐.
      - Farmer reliability score updates dynamically!
    - Alternatively, test **Report Issue (Section 29)**: File a claim for damaged crates (`RET-AGRI-000123`), upload photo evidence, and resolve it via the **Admin Dashboard**!

---

## 🏛️ 4. Architecture & Relational Entities (19 Tables)

AgriLink is structured as a **clean modular monolith**:

```text
agrilink/
├── client/                     # Vite + React 18 + Tailwind CSS + Lucide Icons
│   ├── src/
│   │   ├── components/
│   │   │   ├── common/         # Navbar, Sidebar, DemoScenarioBanner, StatusBadge, DigitalVerificationBadge
│   │   │   ├── maps/           # GpsDeliveryMap (NH-16 interactive telematics)
│   │   │   └── charts/         # MarketPriceChart (SVG price intelligence & forecast)
│   │   ├── context/            # AuthContext (role state & 1-click switcher)
│   │   ├── pages/
│   │   │   ├── LandingPage.jsx
│   │   │   ├── AuthPage.jsx
│   │   │   ├── farmer/         # 10 Farmer pages (Dashboard, Verification, MarketIntel, MyProduce, etc.)
│   │   │   ├── buyer/          # 8 Buyer pages (Dashboard, OrgProfile, Requirements, MatchedSuppliers, etc.)
│   │   │   └── admin/          # Admin Dashboard & Dispute Arbitration
│   │   └── services/api.js     # Unified API Client
│   └── dist/                   # Production-compiled SPA bundle
├── server/                     # Express.js REST API Gateway
│   ├── db/
│   │   ├── database.js         # SQLite async connection wrapper
│   │   ├── schema.sql          # Relational tables schema (19 entities)
│   │   ├── seed.js             # Realistic Andhra Pradesh agricultural seed data
│   │   └── pg_schema.sql       # PostgreSQL alternative enterprise schema
│   ├── routes/                 # 14 REST API Modules
│   └── index.js                # Server entry point (serves API & static client)
├── docker-compose.yml          # PostgreSQL & Node containerization
├── start.bat                   # 1-Click Windows execution script
└── seed.bat                    # 1-Click Database reset script
```

### Relational Schema Design:
1. `users` — Authentication & role-based credentials (farmer, buyer, admin).
2. `organizations` — Corporate buyer entity, MCA reg, FSSAI licenses, trust score.
3. `farmers` — Farmer KYC, village, district, acreage, FPO, reliability score.
4. `farms` — Geotagged land parcels, cadastral GPS, soil & irrigation types.
5. `farmer_verifications` — 4-step producer validation records.
6. `crops` — Master agricultural taxonomy with baseline market rates.
7. `market_prices` — Historical APMC mandi daily modal rates and arrivals.
8. `produce_listings` — Farmer declared supply batches with quality grading.
9. `crop_quality_records` — Spectral computer-vision grading and lab parameters.
10. `procurement_requirements` — Commercial demand requirements.
11. `purchase_requests` — Bilateral purchase inquiries.
12. `negotiation_history` — Multi-turn counter-offer timeline.
13. `orders` — Digital purchase orders (`AGRI-2026-XXXXXX`).
14. `order_verifications` — Pre-dispatch digital certificates (`VER-AGRI-XXXXXX`).
15. `deliveries` — Fleet vehicle telematics, route waypoints, and ETA countdown.
16. `quality_inspections` — Weighbridge intake records.
17. `returns` — Dispute claims and replacement dockets (`RET-AGRI-XXXXXX`).
18. `ratings` — Reciprocal multi-criteria reviews (1 to 5 stars).
19. `notifications` — In-app notification center.

---

## 📐 5. Smart Matching Engine Mathematical Formulation

The rule-based matching engine calculates match compatibility between a produce listing and a buyer procurement requirement:

$$\text{Final Match Score} = S_{\text{qty}} + S_{\text{quality}} + S_{\text{location}} + S_{\text{delivery}} + S_{\text{price}} + B_{\text{reliability}}$$

| Factor | Weight | Evaluation Logic |
| :--- | :---: | :--- |
| **Quantity ($S_{\text{qty}}$)** | **30%** | $\min(30, \frac{Q_{\text{avail}}}{Q_{\text{req}}} \times 30)$ |
| **Quality ($S_{\text{quality}}$)** | **25%** | 25 points if exact grade match or exceeds grade; 12 points for alternative. |
| **Location ($S_{\text{location}}$)** | **20%** | Haversine distance $d$ between farm and plant. $d \le 15\text{ km} \implies 20\text{ pts}$; $d \le d_{\max} \implies \frac{d_{\max} - d}{d_{\max}} \times 20$. |
| **Delivery Date ($S_{\text{delivery}}$)** | **15%** | 15 points if harvest readiness $\le$ required delivery date; 7 points if delayed. |
| **Price ($S_{\text{price}}$)** | **10%** | 10 points if farmer asking price $\le$ buyer budget ceiling; penalized if exceeding. |
| **Trust Bonus ($B_{\text{reliability}}$)** | **+2%** | Awarded if farmer historical reliability score $\ge 90\%$. |

---

## 📡 6. Complete REST API Reference

| Method | Endpoint | Description |
| :--- | :--- | :--- |
| `GET` | `/api/health` | Service health status |
| `GET` | `/api/auth/demo-users` | Quick-switch demo accounts |
| `POST` | `/api/auth/login` | Login with credentials or demo role |
| `POST` | `/api/auth/register` | Register farmer or corporate buyer |
| `GET` | `/api/crops` | Master crop list |
| `GET` | `/api/crops/:id/market-intelligence` | APMC spot price, 30d/90d/1y history & forecast |
| `GET` | `/api/produce` | Filterable produce listings |
| `POST` | `/api/produce` | Multi-step batch creation |
| `POST` | `/api/produce/:id/verify` | 4-step AI crop verification |
| `GET` | `/api/requirements` | Active procurement demands |
| `POST` | `/api/requirements` | Create procurement requirement |
| `GET` | `/api/matching/requirement/:id` | 5-factor ranked supplier matching engine |
| `POST` | `/api/requests` | Send purchase request |
| `PUT` | `/api/requests/:id/counter` | Submit price/quantity counter-offer |
| `PUT` | `/api/requests/:id/farmer-accept` | Farmer accepts terms |
| `POST` | `/api/requests/:id/buyer-confirm` | Buyer explicitly confirms → Generates Order |
| `GET` | `/api/orders` | Procurement order list |
| `GET` | `/api/orders/:id` | Detailed order manifest & verification |
| `POST` | `/api/orders/:id/quality-verification` | Pre-dispatch digital seal generation |
| `POST` | `/api/orders/:id/delivery-confirmation` | Accept delivery or report issue |
| `GET` | `/api/deliveries/:orderId` | Live GPS coordinates along NH-16 |
| `PUT` | `/api/deliveries/:id/step` | Advance simulated vehicle telematics position |
| `POST` | `/api/returns` | File return or replacement claim |
| `PUT` | `/api/returns/:id/admin-resolve` | Impartial administrative resolution |
| `POST` | `/api/ratings` | Submit reciprocal ratings & recalculate trust |
| `GET` | `/api/admin/overview` | Executive metrics & transacted GMV |
| `GET` | `/api/admin/analytics` | Supply vs Demand analytics by crop |
| `POST` | `/api/ai/chat` | Authenticated, role-scoped Gemini AI Copilot chat (read-only tools, server-side key) |

---

## 🛡️ 7. Hackathon Notes for Evaluators

- **Zero External Daemon Friction**: Running `node server/index.js` or `start.bat` immediately starts the full stack on port 5000.
- **Pre-Compiled Bundle**: The React frontend is compiled in `client/dist`, so the Express gateway serves the UI directly without requiring a separate Vite server.
- **Geographically Consistent Data**: All seed data is anchored realistically around the **Andhra Pradesh agricultural belt** (Eluru, Rajahmundry, Vijayawada, Guntur, Kakinada, Tanuku, Bhimavaram).
- **Clear Demo Disclaimers**: In accordance with hackathon integrity guidelines, AI image grading, land deeds, and simulated GPS telematics are clearly badged as demonstration data.
