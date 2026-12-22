require('dotenv').config();
const express = require('express');
const cors = require('cors');
const fs = require('fs');
const path = require('path');
const { GoogleGenAI } = require('@google/genai');

const app = express();
app.use(cors());
app.use(express.json());

const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });

// Helper: get path to client JSON file
function getClientPath(clientId = 'mira-fashion') {
  const safeId = clientId.replace(/[^a-zA-Z0-9_-]/g, '');
  return path.join(__dirname, 'clients', `${safeId}.json`);
}

// Helper: load client config
function getClientConfig(clientId = 'mira-fashion') {
  const filePath = getClientPath(clientId);
  if (!fs.existsSync(filePath)) return null;
  return JSON.parse(fs.readFileSync(filePath, 'utf-8'));
}

// Helper: save client config back to JSON
function saveClientConfig(clientId, config) {
  const filePath = getClientPath(clientId);
  fs.writeFileSync(filePath, JSON.stringify(config, null, 2), 'utf-8');
}

// In-memory analytics store
const analytics = {};
function trackEvent(clientId, type, text = '') {
  if (!analytics[clientId]) {
    analytics[clientId] = { totalChats: 0, whatsappClicks: 0, recentQueries: [] };
  }
  if (type === 'chat') {
    analytics[clientId].totalChats += 1;
    if (text) {
      analytics[clientId].recentQueries.unshift({
        text,
        time: new Date().toLocaleTimeString()
      });
      analytics[clientId].recentQueries = analytics[clientId].recentQueries.slice(0, 15);
    }
  } else if (type === 'whatsapp') {
    analytics[clientId].whatsappClicks += 1;
  }
}

// Rate limiter (20 req/min per IP)
const hits = new Map();
function rateLimit(req, res, next) {
  const ip = req.ip;
  const now = Date.now();
  const windowMs = 60 * 1000;
  const record = hits.get(ip) || { count: 0, start: now };
  if (now - record.start > windowMs) {
    record.count = 1;
    record.start = now;
  } else {
    record.count += 1;
  }
  hits.set(ip, record);
  if (record.count > 20) {
    return res.status(429).json({ error: 'Too many messages. Please wait a minute.' });
  }
  next();
}

// Health check
app.get('/', (req, res) => {
  res.json({ ok: true, service: 'Mira AI multi-client backend' });
});

// ============================================================
// PRODUCT MANAGEMENT ENDPOINTS (Used by Dashboard)
// ============================================================

// GET all products for a client
app.get('/api/products/:clientId', (req, res) => {
  const config = getClientConfig(req.params.clientId);
  if (!config) return res.status(404).json({ error: 'Client not found.' });
  res.json(config.catalog || []);
});

// POST add a new product with exact stock quantity
app.post('/api/products/:clientId', (req, res) => {
  const clientId = req.params.clientId;
  const config = getClientConfig(clientId);
  if (!config) return res.status(404).json({ error: 'Client not found.' });

  const { name, category, color, sizes, price, qty = 0 } = req.body;
  if (!name || !price) {
    return res.status(400).json({ error: 'Product name and price are required.' });
  }

  const stockQty = Math.max(0, parseInt(qty, 10) || 0);

  const newProduct = {
    name: name.trim(),
    category: (category || 'General').trim(),
    color: (color || 'Standard').trim(),
    sizes: (sizes || 'Free Size').trim(),
    price: price.trim(),
    qty: stockQty,
    inStock: stockQty > 0
  };

  if (!Array.isArray(config.catalog)) config.catalog = [];
  config.catalog.push(newProduct);
  saveClientConfig(clientId, config);

  res.status(201).json({ ok: true, product: newProduct, catalog: config.catalog });
});

// DELETE remove a product by index
app.delete('/api/products/:clientId/:index', (req, res) => {
  const clientId = req.params.clientId;
  const config = getClientConfig(clientId);
  if (!config) return res.status(404).json({ error: 'Client not found.' });

  const idx = parseInt(req.params.index, 10);
  if (isNaN(idx) || idx < 0 || idx >= (config.catalog || []).length) {
    return res.status(400).json({ error: 'Invalid product index.' });
  }

  config.catalog.splice(idx, 1);
  saveClientConfig(clientId, config);
  res.json({ ok: true, catalog: config.catalog });
});

// ============================================================
// CONFIG, CHAT & ANALYTICS ENDPOINTS
// ============================================================

app.get('/api/config/:clientId', (req, res) => {
  const config = getClientConfig(req.params.clientId);
  if (!config) return res.status(404).json({ error: 'Client not found.' });
  res.json({
    clientId: config.clientId,
    storeName: config.storeName,
    botName: config.botName,
    whatsappNumber: config.whatsappNumber,
    accentColor: config.accentColor
  });
});

app.post('/api/chat', rateLimit, async (req, res) => {
  try {
    const { message, lang = 'en', history = [], clientId = 'mira-fashion' } = req.body;
    if (!message || !message.trim()) {
      return res.status(400).json({ error: 'Message is required.' });
    }

    const config = getClientConfig(clientId);
    if (!config) return res.status(404).json({ error: 'Client configuration not found.' });

    trackEvent(clientId, 'chat', message);

    const systemPrompt = `You are ${config.botName}, a friendly, concise luxury personal shopping assistant for ${config.storeName}.
Always answer strictly using this product catalog:
${JSON.stringify(config.catalog)}

Rules:
- Reply in ${lang === 'ar' ? 'Arabic' : 'English'}.
- Quote exact prices in ${config.currency} from the catalog.
- Never invent products or prices not in the catalog.
- When a customer asks how many pieces are available, quote the exact "qty" number from the catalog (if qty is 0 or inStock is false, say it is currently out of stock).
- Keep replies short (2-4 sentences).
- Remember the conversation history! If the user says "yes" or wants to order after you offered WhatsApp, tell them to click the green "Order / Inquire on WhatsApp" button right below the chat.`;

    const conversation = Array.isArray(history)
      ? history
          .slice(-6)
          .map((m) => `${m.role === 'user' ? 'Customer' : config.botName}: ${m.text}`)
          .join('\n')
      : '';

    const fullPrompt = `${systemPrompt}\n\nConversation so far:\n${conversation}\nCustomer: ${message}\n${config.botName}:`;

    let response;
    try {
      response = await ai.models.generateContent({
        model: 'gemini-3.5-flash-lite',
        contents: fullPrompt
      });
    } catch (firstErr) {
      await new Promise((r) => setTimeout(r, 1000));
      response = await ai.models.generateContent({
        model: 'gemini-3.5-flash-lite',
        contents: fullPrompt
      });
    }

    res.json({ reply: response.text });
  } catch (err) {
    console.error('Chat API error:', err);
    res.status(500).json({ error: 'Sorry, the assistant is temporarily unavailable.' });
  }
});

app.post('/api/track-whatsapp', (req, res) => {
  const { clientId = 'mira-fashion' } = req.body;
  trackEvent(clientId, 'whatsapp');
  res.json({ ok: true });
});

function sendAnalytics(req, res) {
  const id = req.params.clientId;
  res.json(
    analytics[id] || { totalChats: 0, whatsappClicks: 0, recentQueries: [] }
  );
}

app.get('/api/analytics/:clientId', sendAnalytics);
app.get('/api/stats/:clientId', sendAnalytics);

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`Mira AI multi-client backend running on http://localhost:${PORT}`);
});