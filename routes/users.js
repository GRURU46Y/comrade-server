// comrade-server/routes/users.js
const express = require('express');
const router = express.Router();
const User = require('../models/User'); // Ensure User model is imported
const Message = require('../models/Message'); // Import Message model
const mongoose = require('mongoose'); // Import Mongoose

// ---
// SECTION 1: SPECIFIC ROUTES (must come first)
// ---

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
    
    // Allow token to be an empty string to clear it
    if (!userId || token === undefined) {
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

// --- Add contact via QR Code Scan ---
// This MUST come before any dynamic /:userId routes
router.post('/add-contact', async (req, res) => {
    const { userId, contactId } = req.body;

    if (!userId || !contactId) {
        return res.status(400).json({ error: 'Missing userId or contactId' });
    }

    if (userId === contactId) {
        return res.status(400).json({ error: "You can't add yourself" });
    }

    try {
        // Find both users
        const currentUser = await User.findById(userId);
        const contactUser = await User.findById(contactId);

        if (!currentUser || !contactUser) {
            return res.status(404).json({ error: 'One or both users not found' });
        }
        
        // This logic assumes your User model has a 'contacts' array
        // If not, you should add: contacts: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }] to your User.js model
        if (currentUser.contacts && currentUser.contacts.includes(contactId)) {
            console.log(`[add-contact] Users ${userId} and ${contactId} are already contacts.`);
            return res.status(200).json({
                _id: contactUser._id,
                name: contactUser.name,
                avatarUrl: contactUser.avatarUrl,
                message: 'Already contacts'
            });
        }
        
        // Add each user to the other's contact list
        await User.findByIdAndUpdate(userId, { 
            $addToSet: { contacts: contactId } 
        });
        await User.findByIdAndUpdate(contactId, { 
            $addToSet: { contacts: userId } 
        });

        // Create a system message to establish the chat link
        const conversationId = [userId, contactId].sort().join('_');
        const systemMessage = new Message({
            conversationId,
            senderId: null, 
            text: 'You are now connected.',
            isGroupChat: false,
            isSystemMessage: true 
        });
        await systemMessage.save();

        console.log(`[add-contact] Successfully connected ${userId} and ${contactId}.`);
        
        res.status(201).json({
            _id: contactUser._id,
            name: contactUser.name,
            avatarUrl: contactUser.avatarUrl
        });

    } catch (error) {
        console.error("Error in /add-contact:", error);
        res.status(500).json({ error: 'Server error while adding contact' });
    }
});


// ---
// SECTION 2: DYNAMIC ROUTES (must come last)
// ---

// --- Get all contact IDs for the map ---
// This route is dynamic, so it comes after specific routes
router.get('/my-contact-ids/:userId', async (req, res) => {
  const { userId } = req.params;
  if (!mongoose.Types.ObjectId.isValid(userId)) {
    return res.status(400).json({ error: "Invalid user ID format." });
  }

  try {
    // This logic must match server.js
    // It now reads from the 'contacts' array, which /add-contact updates
    const user = await User.findById(userId).select('contacts').lean();
    if (!user) {
        return res.status(404).json({ error: 'User not found' });
    }
    
    const contactIds = user.contacts || [];
    console.log(`[Map Contacts] Found ${contactIds.length} contacts for user ${userId}`);
    res.status(200).json(contactIds);

  } catch (err) {
    console.error(`[Map Contacts] Error fetching contact IDs for ${userId}:`, err);
    res.status(500).json({ error: "Failed to fetch contact IDs", details: err.message });
  }
});

// --- Update user profile ---
// This is the most "greedy" route, so it must be last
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

module.exports = router;