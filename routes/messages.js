// comrade-server/routes/messages.js
const express = require('express');
const router = express.Router();
const Message = require('../models/Message');
const mongoose = require('mongoose');

// --- Get message history for a conversation OR group ---
router.get('/:conversationId', async (req, res) => {
  const { conversationId } = req.params;
  console.log(`[History Route] Fetching history for conversationId: ${conversationId}`);

  try {
    const history = await Message.find({ conversationId })
      // Populate the sender of each message
      .populate({
         path: 'senderId',
         select: 'name avatarUrl',
      })
      // Populate the message being replied to
      .populate({
          path: 'repliedToMessageId',
          select: 'text senderId', // Get original text and sender ID
          populate: { // Nested populate to get the *original sender's* name
              path: 'senderId',
              select: 'name' // Just need the name for the reply quote
          }
      })
      // --- THIS IS THE NEW LINE ---
      .populate('reactions.userId', 'name') // Populate the user who reacted
      // ----------------------------
      .sort({ createdAt: -1 })
      .limit(50);

    console.log(`[History Route] Found ${history.length} messages in DB.`);

    // Filter out messages where primary population failed (senderId)
    const validHistory = history.filter(msg => msg.senderId && typeof msg.senderId === 'object');
    if (validHistory.length !== history.length) {
        console.warn(`[History Route] Filtered out ${history.length - validHistory.length} messages with invalid senderId.`);
    }

    console.log(`[History Route] Returning ${validHistory.length} valid messages.`);
    res.status(200).json(validHistory);

  } catch (err) {
    console.error(`[History Route] ❌ Error fetching history for ${conversationId}:`, err);
    res.status(500).json({ error: "Failed to fetch history", details: err.message });
  }
});

module.exports = router;