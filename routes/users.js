const express = require('express');
const router = express.Router();
const mongoose = require('mongoose');

// --- Import All Models ---
const User = require('../models/User');
const Message = require('../models/Message');
const Key = require('../models/Key');
const Group = require('../models/Group');
const GeoNote = require('../models/GeoNote');
const GeoDrop = require('../models/GeoDrop');
const SafeCircle = require('../models/SafeCircle');
const GhostSession = require('../models/GhostSession');
const Report = require('../models/Report'); // New Report model

// --- 1. Find users by phone numbers (Contact Sync) ---
router.post('/find', async (req, res) => {
  try {
    const { phoneNumbers } = req.body;
    if (!phoneNumbers || !Array.isArray(phoneNumbers)) {
      return res.status(400).json({ error: "Invalid input: phoneNumbers array is required." });
    }
    // Strip non-numeric characters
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

// --- 2. Search users by name or phone ---
router.get('/search', async (req, res) => {
    const { query, currentUserId } = req.query;

    if (!query || query.trim().length < 2) {
        return res.status(400).json({ error: "Search query must be at least 2 characters." });
    }

    try {
        const regex = new RegExp(query, 'i'); // Case-insensitive
        const users = await User.find({
            $and: [
                { _id: { $ne: currentUserId } }, // Exclude self
                {
                    $or: [
                        { name: regex },
                        { phoneNumber: regex }
                    ]
                }
            ]
        }).select('name phoneNumber avatarUrl');

        res.status(200).json(users);
    } catch (err) {
        res.status(500).json({ error: "Search failed" });
    }
});

// --- 3. Get my contacts (full details) ---
router.get('/my-contacts/:userId', async (req, res) => {
    try {
        const user = await User.findById(req.params.userId).populate('contacts', 'name phoneNumber avatarUrl status');
        if (!user) return res.status(404).json({ error: "User not found" });
        res.status(200).json(user.contacts);
    } catch (err) {
        res.status(500).json(err);
    }
});

// --- 4. Get my contact IDs (lightweight for map) ---
router.get('/my-contact-ids/:userId', async (req, res) => {
    try {
        const user = await User.findById(req.params.userId).select('contacts');
        if (!user) return res.status(404).json({ error: "User not found" });
        res.status(200).json(user.contacts);
    } catch (err) {
        res.status(500).json(err);
    }
});

// --- 5. Add a contact ---
router.post('/add-contact', async (req, res) => {
    const { userId, contactId } = req.body;
    
    if (userId === contactId) {
        return res.status(400).json({ error: "You cannot add yourself." });
    }

    try {
        const user = await User.findById(userId);
        const contact = await User.findById(contactId);

        if (!user || !contact) {
            return res.status(404).json({ error: "User or contact not found." });
        }

        if (!user.contacts.includes(contactId)) {
            user.contacts.push(contactId);
            await user.save();
            
            // Also add user to contact's list (mutual friendship)
            if (!contact.contacts.includes(userId)) {
                contact.contacts.push(userId);
                await contact.save();
            }
            
            // Create a system message to announce the connection
            const conversationId = [userId, contactId].sort().join('_');
            
            const existingMessage = await Message.findOne({ 
                conversationId, 
                isSystemMessage: true,
                text: 'You are now connected.'
            });

            if (!existingMessage) {
                const systemSenderId = process.env.AI_USER_ID || userId; 

                const systemMessage = new Message({
                    conversationId,
                    senderId: systemSenderId,
                    text: 'You are now connected.',
                    isGroupChat: false,
                    isSystemMessage: true 
                });
                await systemMessage.save();
            }

            return res.status(200).json(contact);
        } else {
            return res.status(400).json({ error: "User is already in contacts." });
        }
    } catch (err) {
        console.error("Add contact error:", err);
        res.status(500).json(err);
    }
});

// --- 6. Get User Profile (Public Info) ---
router.get('/:userId', async (req, res) => {
    try {
        const user = await User.findById(req.params.userId).select('name avatarUrl status phoneNumber');
        if (!user) return res.status(404).json({ error: "User not found" });
        res.status(200).json(user);
    } catch (err) {
        res.status(500).json(err);
    }
});

// --- 7. Update User Profile ---
router.put('/:userId', async (req, res) => {
     const { userId } = req.params;
     const { name, status, avatarUrl, discoveryRadius, locationBlockedContacts } = req.body;

     try {
         const updatedFields = {};
         if (name !== undefined) updatedFields.name = name;
         if (status !== undefined) updatedFields.status = status;
         if (avatarUrl !== undefined) updatedFields.avatarUrl = avatarUrl;
         
         if (discoveryRadius !== undefined) {
            const radius = parseInt(discoveryRadius, 10);
            if (radius >= 10 && radius <= 1000) {
                 updatedFields.discoveryRadius = radius;
            }
         }

         // Update Location Block List
         if (locationBlockedContacts !== undefined && Array.isArray(locationBlockedContacts)) {
            updatedFields.locationBlockedContacts = locationBlockedContacts;
         }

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

// --- 8. Save Push Token ---
router.post('/save-push-token', async (req, res) => {
    const { userId, token } = req.body;
    try {
        await User.findByIdAndUpdate(userId, { pushToken: token });
        res.status(200).json({ message: "Token updated" });
    } catch (err) {
        res.status(500).json(err);
    }
});

// --- 9. Block User ---
router.post('/block', async (req, res) => {
  const { userId, blockId } = req.body;
  try {
    await User.findByIdAndUpdate(userId, {
      $addToSet: { blockedUsers: blockId } 
    });
    res.status(200).json({ message: "User blocked." });
  } catch (err) {
    res.status(500).json(err);
  }
});

// --- 10. Unblock User ---
router.post('/unblock', async (req, res) => {
  const { userId, blockId } = req.body;
  try {
    await User.findByIdAndUpdate(userId, {
      $pull: { blockedUsers: blockId }
    });
    res.status(200).json({ message: "User unblocked." });
  } catch (err) {
    res.status(500).json(err);
  }
});

// --- 11. Report User ---
router.post('/report', async (req, res) => {
  const { reporter, reportedUser, reason, description } = req.body;

  if (!reporter || !reportedUser || !reason) {
    return res.status(400).json({ error: "Missing required fields." });
  }

  try {
    const newReport = new Report({
      reporter,
      reportedUser,
      reason,
      description
    });

    await newReport.save();
    
    console.log(`[Report] User ${reporter} reported ${reportedUser} for ${reason}`);
    res.status(201).json({ message: "Report submitted successfully." });

  } catch (err) {
    console.error("Report error:", err);
    res.status(500).json({ error: "Failed to submit report." });
  }
});

// --- 12. DELETE ACCOUNT ---
router.delete('/:userId', async (req, res) => {
  const { userId } = req.params;

  try {
    console.log(`[Delete Account] Starting cleanup for user: ${userId}`);

    // 1. Delete Encryption Keys
    await Key.findOneAndDelete({ userId });

    // 2. Delete Geo-Features created by user
    await GeoNote.deleteMany({ createdBy: userId });
    await GeoDrop.deleteMany({ createdBy: userId });
    
    // 3. End active Safe Circles
    await SafeCircle.deleteMany({ createdBy: userId });
    // Remove user from other people's Safe Circles
    await SafeCircle.updateMany(
      { members: userId },
      { $pull: { members: userId } }
    );

    // 4. Remove user from Groups
    await Group.updateMany(
      { members: userId },
      { $pull: { members: userId } }
    );

    // 5. Delete Ghost Sessions
    await GhostSession.deleteMany({ sharerId: userId });

    // 6. Delete the User profile itself
    const deletedUser = await User.findByIdAndDelete(userId);

    if (!deletedUser) {
      return res.status(404).json({ error: "User not found." });
    }

    console.log(`[Delete Account] Successfully deleted user ${userId}`);
    res.status(200).json({ message: "Account deleted successfully." });

  } catch (err) {
    console.error("[Delete Account] Error:", err);
    res.status(500).json({ error: "Failed to delete account." });
  }
});
// --- NEW: Get List of Blocked Users ---
router.get('/blocked-users/:userId', async (req, res) => {
  try {
    const user = await User.findById(req.params.userId).populate('blockedUsers', 'name avatarUrl phoneNumber');
    if (!user) return res.status(404).json({ error: "User not found" });
    res.status(200).json(user.blockedUsers);
  } catch (err) {
    console.error("Error fetching blocked users:", err);
    res.status(500).json({ error: "Failed to fetch blocked users" });
  }
});

module.exports = router;