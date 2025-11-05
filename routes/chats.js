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

    if (!mongoose.Types.ObjectId.isValid(userId)) {
        return res.status(400).json({ error: "Invalid user ID format." });
    }
    const userObjectId = new mongoose.Types.ObjectId(userId);

    console.log(`[Chat Route] Fetching chats for user: ${userId}`);

    try {
        // 1. Fetch Groups the user is a member of
        console.log(`[Chat Route] Fetching groups...`);
        const groups = await Group.find({ members: userObjectId })
            .select('name avatarUrl members lastMessage lastMessageTime createdAt')
            .sort({ lastMessageTime: -1 });
        console.log(`[Chat Route] Found ${groups.length} groups.`);

        // 2. Fetch Direct Chat Conversations
        console.log(`[Chat Route] Aggregating direct messages...`);
        const directMessages = await Message.aggregate([
            {
                $match: {
                    isGroupChat: false,
                    conversationId: { $regex: userId }
                }
            },
            { $sort: { createdAt: -1 } },
            {
                $group: {
                    _id: "$conversationId",
                    lastMessageDoc: { $first: "$$ROOT" }
                }
            },
            { $replaceRoot: { newRoot: "$lastMessageDoc" } },
            { $sort: { createdAt: -1 } },
        ]);
        console.log(`[Chat Route] Found ${directMessages.length} latest direct messages.`);

        // 3. Process Direct Messages to get Partner Info
        console.log(`[Chat Route] Processing direct chat summaries...`);
        const partnerIdsToFetch = new Set();
        directMessages.forEach(msg => {
            const participantIds = msg.conversationId.split('_');
            const partnerId = participantIds.find(id => id !== userId);
            if (partnerId && mongoose.Types.ObjectId.isValid(partnerId)) {
                partnerIdsToFetch.add(partnerId);
            }
        });

        const partners = await User.find({
            _id: { $in: Array.from(partnerIdsToFetch).map(id => new mongoose.Types.ObjectId(id)) }
        }).select('name avatarUrl phoneNumber');

        const partnerMap = new Map(partners.map(p => [p._id.toString(), p]));

        const directChatSummaries = [];
        for (const msg of directMessages) {
            const participantIds = msg.conversationId.split('_');
            const partnerId = participantIds.find(id => id !== userId);
            const partner = partnerMap.get(partnerId);

            if (partner) {
                directChatSummaries.push({
                    _id: msg.conversationId,
                    isDirectChat: true,
                    partner: partner.toObject(),
                    name: partner.name,
                    avatarUrl: partner.avatarUrl,
                    lastMessage: msg.text,
                    lastMessageTime: msg.createdAt,
                    createdAt: msg.createdAt
                });
            } else {
                 console.warn(`[Chat Route] Partner details not found for ID: ${partnerId} in conversation ${msg.conversationId}`);
            }
        }
        console.log(`[Chat Route] Processed ${directChatSummaries.length} direct chat summaries.`);

        // 4. Combine Groups and Direct Chats
        let allChats = [
            ...groups.map(g => ({ ...g.toObject(), isGroupChat: true, isDirectChat: false, lastMessageTime: g.lastMessageTime || g.createdAt })),
            ...directChatSummaries.map(d => ({ ...d, isGroupChat: false, lastMessageTime: d.lastMessageTime || d.createdAt }))
        ];

        // --- 5. NEW: Get Unread Counts for ALL chats ---
        const allConvoIds = allChats.map(c => c._id.toString());
        console.log(`[Chat Route] Fetching unread counts for ${allConvoIds.length} conversations...`);

        const unreadCounts = await Message.aggregate([
            { 
              $match: { 
                  conversationId: { $in: allConvoIds }, // Match all chats for this user
                  senderId: { $ne: userObjectId },      // Sent by *someone else*
                  isRead: false                         // And is unread
              } 
            },
            { 
              $group: { 
                  _id: "$conversationId",               // Group by chat
                  count: { $sum: 1 }                    // Count the unread messages
              } 
            }
        ]);

        // Create a Map for fast lookup
        const unreadMap = new Map(unreadCounts.map(item => [item._id, item.count]));
        console.log(`[Chat Route] Found unread messages in ${unreadMap.size} chats.`);

        // Attach the unread count to each chat object
        allChats = allChats.map(chat => ({
            ...chat,
            unreadCount: unreadMap.get(chat._id.toString()) || 0 // Default to 0
        }));
        // --- END NEW ---

        // 6. Sort Combined List
        allChats.sort((a, b) => {
             const timeA = new Date(a.lastMessageTime || 0).getTime();
             const timeB = new Date(b.lastMessageTime || 0).getTime();
             if (timeB !== timeA) {
                 return timeB - timeA;
             }
             const createA = new Date(a.createdAt || 0).getTime();
             const createB = new Date(b.createdAt || 0).getTime();
             return createB - createA;
        });

        console.log(`[Chat Route] Returning ${allChats.length} combined chats with unread counts.`);
        res.status(200).json(allChats);

    } catch (err) {
        console.error(`[Chat Route] ❌ Error fetching chats for ${userId}:`, err);
        res.status(500).json({ error: "Failed to fetch chats", details: err.message });
    }
});

module.exports = router;