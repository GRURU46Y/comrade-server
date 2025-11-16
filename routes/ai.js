// comrade-server/routes/ai.js
const router = require('express').Router();
const User = require('../models/User');
const Message = require('../models/Message');

// --- 1. Real AI Helper Function (UPDATED) ---
// We now pass in the model name we want to use
const callGemini = async (modelName, promptOrBody, isRawBody = false) => {
  const API_KEY = process.env.AI_API_KEY;
  
  if (!API_KEY || API_KEY === 'AIzaSyAPU_wvm3jhxgw5t15sctwUI1pGv1c6vII') {
    console.warn("[AI] No API Key found. Returning simulation.");
    await new Promise(resolve => setTimeout(resolve, 500));
    return "I am a simulated AI. Please add a real API key to your .env file.";
  }
  
  // The URL is now dynamic based on the model we request
  const API_URL = `https://generativelanguage.googleapis.com/v1beta/models/${modelName}:generateContent?key=${API_KEY}`;
  
  const body = isRawBody 
    ? promptOrBody 
    : { contents: [{ parts: [{ text: promptOrBody }] }] };

  try {
    const response = await fetch(API_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });
    
    if (!response.ok) {
      const errData = await response.json();
      console.error(`❌ [AI] API Error for ${modelName}:`, JSON.stringify(errData, null, 2));
      throw new Error(`API Error: ${response.status} - ${errData.error.message}`);
    }
    
    const data = await response.json();
    
    if (!data.candidates || !data.candidates[0].content) {
         console.error("❌ [AI] Invalid response structure:", data);
         throw new Error("Invalid response from AI service.");
    }
    
    return data.candidates[0].content.parts[0].text;
  } catch (error) {
    console.error(`❌ [AI] Error calling ${modelName}:`, error);
    return "Sorry, I'm having trouble connecting to my brain right now.";
  }
};

// --- 2. Generate Text (for Geo-Notes/Status) ---
// Uses the FAST 'flash' model
router.post('/generate-text', async (req, res) => {
  const { prompt } = req.body;
  if (!prompt) return res.status(400).json({ error: 'Prompt is required.' });

  try {
    console.log(`[AI GenText] Received prompt: "${prompt}"`);
    const aiResponse = await callGemini("gemini-2.5-flash", prompt); // Use Flash
    res.status(200).json({ generatedText: aiResponse });
  } catch (error) {
    console.error('❌ Error in AI /generate-text route:', error);
    res.status(500).json({ error: 'Failed to generate AI response.' });
  }
});

// --- 3. AI Chatbot (with Memory) ---
// Uses the POWERFUL 'pro' model
router.post('/chat', async (req, res) => {
  const { conversationId, prompt, senderId } = req.body;
  const aiUserId = process.env.AI_USER_ID;

  if (!conversationId || !prompt || !senderId || !aiUserId) {
    return res.status(400).json({ error: 'Missing fields' });
  }

  try {
    const history = await Message.find({ conversationId })
      .sort({ createdAt: -1 })
      .limit(20) 
      .populate('senderId', 'name')
      .lean();
    
    const formattedHistory = history.reverse().map(msg => {
      const role = msg.senderId._id.toString() === aiUserId ? "model" : "user";
      return { role, parts: [{ text: msg.text }] };
    });

    const aiPromptBody = {
      contents: [
        ...formattedHistory,
        { role: "user", parts: [{ text: prompt }] }
      ]
    };
    
    console.log(`[AI Chat] Calling AI for ${conversationId} with ${history.length} messages of context...`);
    // Use the powerful 'pro' model for conversation
    const aiResponseText = await callGemini("gemini-2.5-pro", aiPromptBody, true); // true = rawBody

    const aiMessage = new Message({
      conversationId,
      senderId: aiUserId,
      text: aiResponseText,
      isGroupChat: false,
    });
    const savedAiMessage = await aiMessage.save();
    
    const populatedMessage = await Message.findById(savedAiMessage._id)
      .populate('senderId', 'name avatarUrl')
      .lean();

    res.status(200).json({ aiMessage: populatedMessage });

  } catch (error) {
    console.error('❌ Error in AI /chat route:', error);
    res.status(500).json({ error: 'Failed to get AI chat response.' });
  }
});

// --- 4. Smart Replies (Upgraded) ---
// Uses the FAST 'flash' model
router.get('/smart-replies/:conversationId', async (req, res) => {
  const { conversationId } = req.params;
  try {
    const messages = await Message.find({ conversationId })
      .sort({ createdAt: -1 })
      .limit(3)
      .select('text senderId')
      .lean();

    if (messages.length === 0) {
      return res.status(200).json([]); 
    }

    const lastMessage = messages[0].text;
    const prompt = `Based *only* on this last message: "${lastMessage}", give me 3 very short, one-or-two-word replies appropriate for a chat app. Return ONLY a JSON array of 3 strings, like ["Yes", "No", "Cool"].`;

    console.log(`[AI Smart Reply] Generating replies for ${conversationId}`);
    const aiResponse = await callGemini("gemini-2.5-flash", prompt); // Use Flash

    let replies = ["Okay", "Cool", "Got it"]; // Fallback
    try {
      const jsonMatch = aiResponse.match(/\[(.*?)\]/);
      if (jsonMatch) {
        replies = JSON.parse(jsonMatch[0]);
      }
    } catch (e) {
      console.error("Error parsing smart reply JSON:", e);
    }

    res.status(200).json(replies);
  } catch (error) {
    console.error('❌ Error in AI /smart-replies route:', error);
    res.status(500).json({ error: 'Failed to generate smart replies.' });
  }
});

// --- 5. Summarize Conversation (Upgraded) ---
// Uses the FAST 'flash' model
router.get('/summarize/:conversationId', async (req, res) => {
  const { conversationId } = req.params;
  try {
    const messages = await Message.find({ conversationId })
      .sort({ createdAt: -1 })
      .limit(50) 
      .populate('senderId', 'name')
      .select('text senderId createdAt')
      .lean();

    if (messages.length === 0) {
      return res.status(200).json({ summary: "No conversation history to summarize." });
    }

    const chatHistory = messages.reverse()
      .map(msg => `${msg.senderId.name}: ${msg.text}`)
      .join('\n');
      
    const prompt = `Please provide a brief bullet-point summary of the following chat conversation:\n\n${chatHistory}\n\nSummary:`;
    
    console.log(`[AI Summary] Summarizing ${conversationId}...`);
    const summary = await callGemini("gemini-2.5-flash", prompt); // Use Flash

    res.status(200).json({ summary });

  } catch (error) {
    console.error('❌ Error in AI /summarize route:', error);
    res.status(500).json({ error: 'Failed to generate summary.' });
  }
});

module.exports = router;