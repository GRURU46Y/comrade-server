// comrade-server/routes/messages.js
const express = require('express');
const router = express.Router();
const Message = require('../models/Message');
const User = require('../models/User');
const mongoose = require('mongoose');

// --- 1. Create a New Message ---
router.post('/', async (req, res) => {
  const { 
    conversationId, senderId, text, messageType, 
    fileName, fileSize, isGroupChat, repliedToMessageId, to 
  } = req.body;

  try {
    // Check for blocked user
    if (!isGroupChat && to) {
      const recipient = await User.findById(to);
      if (recipient && recipient.blockedUsers && recipient.blockedUsers.includes(senderId)) {
        return res.status(403).json({ error: "You have been blocked by this user." });
      }
    }

    const newMessage = new Message({
      conversationId,
      senderId,
      text,
      messageType,
      fileName,
      fileSize,
      isGroupChat,
      repliedToMessageId
    });

    const savedMessage = await newMessage.save();
    
    // Populate sender info
    await savedMessage.populate('senderId', 'name avatarUrl');
    if (repliedToMessageId) {
        await savedMessage.populate({
            path: 'repliedToMessageId',
            select: 'text senderId',
            populate: { path: 'senderId', select: 'name' }
        });
    }

    res.status(200).json(savedMessage);
  } catch (err) {
    console.error("Error creating message:", err);
    res.status(500).json(err);
  }
});

// --- 2. Get Message History ---
router.get('/:conversationId', async (req, res) => {
  const { conversationId } = req.params;
  try {
    const history = await Message.find({ conversationId })
      .populate({ path: 'senderId', select: 'name avatarUrl' })
      .populate({
          path: 'repliedToMessageId',
          select: 'text senderId',
          populate: { path: 'senderId', select: 'name' }
      })
      .populate('reactions.userId', 'name') 
      .sort({ createdAt: -1 })
      .limit(50);

    const validHistory = history.filter(msg => msg.senderId && typeof msg.senderId === 'object');
    res.status(200).json(validHistory);
  } catch (err) {
    console.error(`[History Route] Error:`, err);
    res.status(500).json(err);
  }
});

// --- 3. Search Messages ---
router.get('/:conversationId/search', async (req, res) => {
  const { conversationId } = req.params;
  const { query } = req.query;

  if (!query || query.trim().length === 0) {
    return res.status(400).json({ error: "Search query is required" });
  }

  try {
    const results = await Message.find({
      conversationId: conversationId,
      messageType: 'text',
      text: { $regex: query, $options: 'i' } 
    })
    .populate('senderId', 'name avatarUrl')
    .sort({ createdAt: -1 })
    .limit(50);

    res.status(200).json(results);
  } catch (err) {
    res.status(500).json({ error: "Search failed" });
  }
});

// --- 4. Get Media Gallery (NEW) ---
router.get('/:conversationId/media', async (req, res) => {
  const { conversationId } = req.params;
  try {
    const media = await Message.find({ 
      conversationId,
      messageType: { $in: ['image', 'video'] } 
    })
    .select('text messageType fileName createdAt senderId') 
    .sort({ createdAt: -1 }); 

    res.status(200).json(media);
  } catch (err) {
    console.error(`[Media Gallery] Error:`, err);
    res.status(500).json({ error: "Failed to fetch media" });
  }
});

module.exports = router;