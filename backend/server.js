require('dotenv').config();
const express = require('express');
const cors = require('cors');
const OpenAI = require('openai');

const app = express();
const PORT = process.env.PORT || 8787;

app.use(cors());
app.use(express.json());

// Initialize OpenAI client (will be undefined if API key is missing)
let openai = null;
if (process.env.OPENAI_API_KEY) {
  openai = new OpenAI({
    apiKey: process.env.OPENAI_API_KEY
  });
} else {
  console.warn('Warning: OPENAI_API_KEY not set. Summarize endpoint will return errors.');
}

// Rate limiting: in-memory store
// Structure: { ip: { count: number, date: 'YYYY-MM-DD' } }
const rateLimitStore = {};

// Clean up old rate limit entries (older than 1 day)
function cleanupRateLimit() {
  const today = new Date().toISOString().split('T')[0];
  for (const ip in rateLimitStore) {
    if (rateLimitStore[ip].date !== today) {
      delete rateLimitStore[ip];
    }
  }
}

// Check rate limit for an IP
function checkRateLimit(ip) {
  const today = new Date().toISOString().split('T')[0];
  const maxRequests = 30;
  
  if (!rateLimitStore[ip] || rateLimitStore[ip].date !== today) {
    rateLimitStore[ip] = { count: 0, date: today };
  }
  
  rateLimitStore[ip].count++;
  return rateLimitStore[ip].count <= maxRequests;
}

// Cleanup on startup and every hour
cleanupRateLimit();
setInterval(cleanupRateLimit, 60 * 60 * 1000); // Every hour

// Root endpoint
app.get('/', (req, res) => {
  res.send('ok');
});

// Health check endpoint
app.get('/health', (req, res) => {
  res.json({ ok: true });
});

// Summarize endpoint
app.post('/summarize', async (req, res) => {
  try {
    // Check if summaries are disabled
    if (process.env.DISABLE_SUMMARY === 'true') {
      return res.status(503).json({ error: 'Summaries temporarily disabled' });
    }

    // Get client IP
    const clientIp = req.ip || req.connection.remoteAddress || req.headers['x-forwarded-for']?.split(',')[0] || 'unknown';
    
    // Check rate limit
    if (!checkRateLimit(clientIp)) {
      return res.status(429).json({ error: 'Daily limit reached' });
    }

    const { text } = req.body;

    // Validate input
    if (!text || typeof text !== 'string') {
      return res.status(400).json({ error: 'Text is required and must be a string' });
    }

    // Enforce max text length
    if (text.length > 12000) {
      return res.status(400).json({ error: 'Text exceeds maximum length of 12000 characters' });
    }

    // Cap text length (backend should also cap for safety)
    const cappedText = text.length > 12000 ? text.substring(0, 12000) : text;

    if (cappedText.trim().length === 0) {
      return res.status(400).json({ error: 'Text cannot be empty' });
    }

    // Log request: timestamp + url + text length
    const timestamp = new Date().toISOString();
    const url = req.url;
    const textLength = cappedText.length;
    console.log(`[${timestamp}] ${url} - Text length: ${textLength} chars`);

    // Check if OpenAI is configured
    if (!openai) {
      return res.status(500).json({
        error: 'OpenAI API key not configured',
        details: 'Please set OPENAI_API_KEY environment variable'
      });
    }

    // Call OpenAI
    const prompt = `Analyze the following webpage content and provide a structured summary. Follow these rules strictly:

1. TLDR: Provide exactly one sentence summarizing the main point.
2. Key points: List 3-5 bullet points with facts only from the content. Do not invent facts.
3. Why it matters: List 2-3 bullet points explaining significance based strictly on the content.
4. What to expect: Provide conservative inferences for 1 week, 1 month, and 1 year. Label these clearly as inferences. If there's not enough information, say "Not enough info" for that timeframe.

IMPORTANT RULES:
- Do not invent facts. Only use information from the provided content.
- If information is missing, do not fill gaps. Say "Not enough info" where needed.
- Keep "What to expect" conservative and clearly labeled as inference.

Return your response as a JSON object with this exact structure:
{
  "tldr": "one sentence summary",
  "key_points": ["fact 1", "fact 2", "fact 3"],
  "why_it_matters": ["point 1", "point 2"],
  "what_to_expect": {
    "1_week": "inference or 'Not enough info'",
    "1_month": "inference or 'Not enough info'",
    "1_year": "inference or 'Not enough info'"
  }
}

Content to analyze:
${cappedText}`;

    const completion = await openai.chat.completions.create({
      model: 'gpt-4o-mini',
      messages: [
        {
          role: 'system',
          content: 'You are a helpful assistant that provides structured summaries of web content. Always return valid JSON matching the exact schema requested.'
        },
        {
          role: 'user',
          content: prompt
        }
      ],
      temperature: 0.3,
      response_format: { type: 'json_object' }
    });

    const responseText = completion.choices[0].message.content;

    // Parse JSON response
    let parsedResponse;
    try {
      parsedResponse = JSON.parse(responseText);
    } catch (parseError) {
      console.error('Failed to parse OpenAI response:', parseError);
      console.error('Response was:', responseText);
      return res.status(500).json({ 
        error: 'Invalid JSON response from AI model',
        details: 'The model returned invalid JSON. Please try again.'
      });
    }

    // Validate response structure
    const requiredFields = ['tldr', 'key_points', 'why_it_matters', 'what_to_expect'];
    const missingFields = requiredFields.filter(field => !(field in parsedResponse));
    
    if (missingFields.length > 0) {
      return res.status(500).json({
        error: 'Invalid response structure from AI model',
        details: `Missing fields: ${missingFields.join(', ')}`
      });
    }

    // Validate what_to_expect structure
    if (!parsedResponse.what_to_expect || 
        typeof parsedResponse.what_to_expect !== 'object' ||
        !('1_week' in parsedResponse.what_to_expect) ||
        !('1_month' in parsedResponse.what_to_expect) ||
        !('1_year' in parsedResponse.what_to_expect)) {
      return res.status(500).json({
        error: 'Invalid what_to_expect structure from AI model',
        details: 'what_to_expect must contain 1_week, 1_month, and 1_year fields'
      });
    }

    // Return formatted response
    res.json({
      tldr: parsedResponse.tldr || 'Not enough info',
      key_points: Array.isArray(parsedResponse.key_points) ? parsedResponse.key_points : [],
      why_it_matters: Array.isArray(parsedResponse.why_it_matters) ? parsedResponse.why_it_matters : [],
      what_to_expect: {
        '1_week': parsedResponse.what_to_expect['1_week'] || 'Not enough info',
        '1_month': parsedResponse.what_to_expect['1_month'] || 'Not enough info',
        '1_year': parsedResponse.what_to_expect['1_year'] || 'Not enough info'
      }
    });

  } catch (error) {
    console.error('Error in /summarize:', error);
    
    if (error instanceof OpenAI.APIError) {
      return res.status(500).json({
        error: 'OpenAI API error',
        details: error.message
      });
    }

    res.status(500).json({
      error: 'Internal server error',
      details: error.message
    });
  }
});

app.listen(PORT, () => {
  console.log(`Server running on port ${PORT}`);
});
