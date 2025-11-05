// comrade-server/routes/users.js
const express = require('express');
const router = express.Router();
const User = require('../models/User'); // Ensure User model is imported
const Message = require('../models/Message'); // --- NEW: Import Message model ---
const mongoose = require('mongoose'); // --- NEW: Import Mongoose ---

// --- Find users already registered based on phone numbers ---
router.post('/find', async (req, res) => {
  try {
    const { phoneNumbers } = req.body;
    if (!phoneNumbers || !Array.isArray(phoneNumbers)) {
      return res.status(400).json({ error: "Invalid input: phoneNumbers array is required." });
    }
    const sanitizedNumbers = phoneNumbers.map(num => num.replace(/\D/g, ''));

    const users = await User.find({
      phoneNumber: { $in: sanitizedNumbers }
    }).select('name phoneNumber avatarUrl');

    res.status(200).json(users);
  } catch (err) {
    console.error("Error in /users/find:", err);
    res.status(500).json({ error: "Failed to find users", details: err.message });
  }
});

// --- Update user profile ---
router.put('/:userId', async (req, res) => {
     try {
         const { userId } = req.params;
         const { name, status, avatarUrl } = req.body;
         const updatedFields = {};
         if (name !== undefined) updatedFields.name = name;
         if (status !== undefined) updatedFields.status = status;
         if (avatarUrl !== undefined) updatedFields.avatarUrl = avatarUrl;

         const updatedUser = await User.findByIdAndUpdate(
             userId,
             { $set: updatedFields },
             { new: true, runValidators: true }
         ).select('-password');

         if (!updatedUser) {
             return res.status(404).json({ error: 'User not found' });
         }
         res.status(200).json(updatedUser);
     } catch (err) {
         console.error("Error updating user:", err);
         res.status(500).json({ error: 'Failed to update user profile', details: err.message });
     }
});

// --- Search for users by name or phone number ---
router.get('/search', async (req, res) => {
    const { query, currentUserId } = req.query;

    if (!query || query.trim().length < 2) {
        return res.status(400).json({ error: "Search query must be at least 2 characters long." });
    }
    if (!currentUserId) {
         return res.status(400).json({ error: "Current user ID is required for search." });
    }

    try {
        const trimmedQuery = query.trim();
        const searchRegex = new RegExp(trimmedQuery, 'i');

        const users = await User.find({
            _id: { $ne: currentUserId },
            $or: [
                { name: searchRegex },
                { phoneNumber: searchRegex }
            ]
        })
        .select('name phoneNumber avatarUrl')
        .limit(20);

        console.log(`[User Search] Query: "${trimmedQuery}", Found: ${users.length} users.`);
        res.status(200).json(users);

    } catch (err) {
        console.error("Error in /users/search:", err);
        res.status(500).json({ error: "Failed to search users", details: err.message });
    }
});

// --- Save Push Notification Token ---
router.post('/save-push-token', async (req, res) => {
    const { userId, token } = req.body;
    
    if (!userId || !token) {
        return res.status(400).json({ error: "User ID and token are required." });
    }
    
    try {
        await User.findByIdAndUpdate(userId, { $set: { pushToken: token } });
        console.log(`[Push Token] Saved token for user ${userId}`);
        res.status(200).json({ message: "Token saved successfully." });
    } catch (err) {
        console.error("[Push Token] Error saving token:", err);
        res.status(500).json({ error: "Failed to save push token." });
    }
});

// --- NEW: Lightweight route to get all contact IDs for the map ---
router.get('/my-contact-ids/:userId', async (req, res) => {
  const { userId } = req.params;
  if (!mongoose.Types.ObjectId.isValid(userId)) {
    return res.status(400).json({ error: "Invalid user ID format." });
  }

  try {
    // 1. Find all unique direct message conversation IDs for the user
    const conversationIds = await Message.distinct('conversationId', {
      isGroupChat: false,
      conversationId: { $regex: userId }
    });
    
    // 2. Map these IDs to the *other* user's ID
    const contactIds = conversationIds.map(convoId => {
      const ids = convoId.split('_');
      return ids.find(id => id !== userId);
    }).filter(Boolean); // Filter out any nulls/undefined

    console.log(`[Map Contacts] Found ${contactIds.length} contacts for user ${userId}`);
    res.status(200).json(contactIds);

  } catch (err) {
    console.error(`[Map Contacts] Error fetching contact IDs for ${userId}:`, err);
    res.status(500).json({ error: "Failed to fetch contact IDs", details: err.message });
  }
});
// --- END NEW ---

module.exports = router;