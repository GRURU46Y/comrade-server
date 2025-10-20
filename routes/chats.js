// comrade-server/routes/chats.js
const express = require('express');
const router = express.Router();
const mongoose = require('mongoose');
const Group = require('../models/Group');
const Message = require('../models/Message');
const User = require('../models/User');

// --- GET All Chats (Groups and Direct) for a User ---
router.get('/my-chats/:userId', async (req, res) => {
    const { userId } = req.params;
    const userObjectId = new mongoose.Types.ObjectId(userId); // Convert userId to ObjectId for matching

    if (!mongoose.Types.ObjectId.isValid(userId)) {
        return res.status(400).json({ error: "Invalid user ID format." });
    }

    console.log(`[Chat Route] Fetching chats for user: ${userId}`);

    try {
        // 1. Fetch Groups the user is a member of
        console.log(`[Chat Route] Fetching groups...`);
        const groups = await Group.find({ members: userObjectId })
            .select('name avatarUrl members lastMessage lastMessageTime createdAt') // Include createdAt for sorting fallback
            .sort({ lastMessageTime: -1 });
        console.log(`[Chat Route] Found ${groups.length} groups.`);

        // 2. Fetch Direct Chat Conversations (Corrected Aggregation)
        console.log(`[Chat Route] Aggregating direct messages...`);
        const directMessages = await Message.aggregate([
            // Stage 1: Match direct messages involving the user
            {
                $match: {
                    isGroupChat: false,
                    // Match conversationId where the userId string is present
                    // This assumes the format 'userId1_userId2'
                    conversationId: { $regex: userId }
                }
            },
            // Stage 2: Sort messages within each potential conversation by date (newest first)
            { $sort: { createdAt: -1 } },
            // Stage 3: Group by conversationId to get the latest message for each chat
            {
                $group: {
                    _id: "$conversationId",          // Group by the unique conversation ID
                    lastMessageDoc: { $first: "$$ROOT" } // Get the entire document of the *first* message in the sorted group (which is the latest)
                }
            },
            // Stage 4: Replace the root document with the latest message details
            { $replaceRoot: { newRoot: "$lastMessageDoc" } },
            // Stage 5: Sort the distinct conversations by their latest message's time
            { $sort: { createdAt: -1 } },
            // Stage 6: Lookup sender info (optional but good for context if needed later)
            // { $lookup: { from: "users", localField: "senderId", foreignField: "_id", as: "senderInfo" } },
            // { $unwind: { path: "$senderInfo", preserveNullAndEmptyArrays: true } }
        ]);
        console.log(`[Chat Route] Found ${directMessages.length} latest direct messages.`);

        // 3. Process Direct Messages to get Partner Info and Format
        console.log(`[Chat Route] Processing direct chat summaries...`);
        const directChatSummaries = [];
        // Create a Set of partner IDs to fetch details efficiently
        const partnerIdsToFetch = new Set();
        directMessages.forEach(msg => {
            const participantIds = msg.conversationId.split('_');
            const partnerId = participantIds.find(id => id !== userId);
            if (partnerId && mongoose.Types.ObjectId.isValid(partnerId)) {
                partnerIdsToFetch.add(partnerId);
            }
        });

        // Fetch details for all unique partners in one go
        const partners = await User.find({
            _id: { $in: Array.from(partnerIdsToFetch).map(id => new mongoose.Types.ObjectId(id)) }
        }).select('name avatarUrl phoneNumber');

        // Create a map for quick lookup
        const partnerMap = new Map(partners.map(p => [p._id.toString(), p]));

        // Build the final summary objects
        for (const msg of directMessages) {
            const participantIds = msg.conversationId.split('_');
            const partnerId = participantIds.find(id => id !== userId);
            const partner = partnerMap.get(partnerId); // Get partner details from map

            if (partner) {
                directChatSummaries.push({
                    _id: msg.conversationId, // Use conversation ID as the chat ID
                    isDirectChat: true,      // Flag for frontend
                    partner: partner.toObject(), // Partner's full details
                    name: partner.name,        // Use partner's name for display
                    avatarUrl: partner.avatarUrl, // Partner's avatar
                    lastMessage: msg.text,
                    lastMessageTime: msg.createdAt,
                    createdAt: msg.createdAt // Add createdAt for sorting fallback
                });
            } else {
                 console.warn(`[Chat Route] Partner details not found for ID: ${partnerId} in conversation ${msg.conversationId}`);
            }
        }
        console.log(`[Chat Route] Processed ${directChatSummaries.length} direct chat summaries.`);

        // 4. Combine and Sort Groups and Direct Chats
        const allChats = [
            // Add flags and ensure consistent structure
            ...groups.map(g => ({ ...g.toObject(), isGroupChat: true, isDirectChat: false, lastMessageTime: g.lastMessageTime || g.createdAt })), // Use group createdAt as fallback sort time
            ...directChatSummaries.map(d => ({ ...d, isGroupChat: false, lastMessageTime: d.lastMessageTime || d.createdAt })) // Use message createdAt as fallback sort time
        ];

        // Sort combined list by lastMessageTime descending (most recent first)
        // Add secondary sort by createdAt if lastMessageTime is the same or missing
        allChats.sort((a, b) => {
             const timeA = new Date(a.lastMessageTime || 0).getTime();
             const timeB = new Date(b.lastMessageTime || 0).getTime();
             if (timeB !== timeA) {
                 return timeB - timeA;
             }
             // Secondary sort by creation time if last message time is identical or missing
             const createA = new Date(a.createdAt || 0).getTime();
             const createB = new Date(b.createdAt || 0).getTime();
             return createB - createA;
        });

        console.log(`[Chat Route] Returning ${allChats.length} combined chats.`);
        res.status(200).json(allChats);

    } catch (err) {
        console.error(`[Chat Route] ❌ Error fetching chats for ${userId}:`, err);
        // Send back the specific error message caught
        res.status(500).json({ error: "Failed to fetch chats", details: err.message });
    }
});

module.exports = router;