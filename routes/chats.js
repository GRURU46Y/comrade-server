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

    try {
        // 1. Fetch Groups the user is a member of
        const groups = await Group.find({ members: userObjectId })
            .select('name avatarUrl members lastMessage lastMessageTime createdAt')
            .sort({ lastMessageTime: -1 })
            .lean();

        // Add isGroupChat flag to groups
        const formattedGroups = groups.map(g => ({
            ...g,
            isGroupChat: true,
            conversationId: g._id.toString() // Use Group ID as conversation ID
        }));

        // 2. Fetch Direct Messages (1-on-1)
        // We use aggregation to find the last message of every conversation
        const directMessages = await Message.aggregate([
            {
                $match: {
                    isGroupChat: false,
                    conversationId: { $regex: userId } // Matches any convo containing the User ID
                }
            },
            { $sort: { createdAt: -1 } },
            {
                $group: {
                    _id: "$conversationId",
                    lastMessage: { $first: "$text" },
                    lastMessageTime: { $first: "$createdAt" },
                    messageType: { $first: "$messageType" },
                    senderId: { $first: "$senderId" },
                    isRead: { $first: "$isRead" }
                }
            }
        ]);

        // 3. Populate Partner Details for Direct Messages
        const formattedDirectChats = await Promise.all(directMessages.map(async (chat) => {
            const ids = chat._id.split('_');
            const partnerId = ids.find(id => id !== userId);
            
            if (!partnerId) return null;

            const partner = await User.findById(partnerId).select('name avatarUrl status');
            if (!partner) return null;

            return {
                _id: chat._id, // conversationId
                name: partner.name,
                avatarUrl: partner.avatarUrl,
                partner: partner,
                lastMessage: chat.lastMessage,
                lastMessageTime: chat.lastMessageTime,
                isGroupChat: false,
                isDirectChat: true
            };
        }));

        // Filter out nulls (deleted users)
        const validDirectChats = formattedDirectChats.filter(Boolean);

        // 4. Combine Both Lists
        let allChats = [...formattedGroups, ...validDirectChats];

        // 5. Calculate Unread Counts (Efficiently)
        const conversationIds = allChats.map(c => c.isGroupChat ? c._id.toString() : c._id);
        
        const unreadCounts = await Message.aggregate([
            {
              $match: {
                  conversationId: { $in: conversationIds },
                  senderId: { $ne: userObjectId }, // Messages NOT sent by me
                  isRead: false
              }
            },
            {
              $group: {
                  _id: "$conversationId",
                  count: { $sum: 1 }
              }
            }
        ]);

        // Map unread counts to chat objects
        const unreadMap = new Map(unreadCounts.map(item => [item._id, item.count]));
        
        allChats = allChats.map(chat => ({
            ...chat,
            unreadCount: unreadMap.get(chat._id.toString()) || 0
        }));

        // 6. Final Sort by Time (Newest First)
        allChats.sort((a, b) => {
             const timeA = new Date(a.lastMessageTime || 0).getTime();
             const timeB = new Date(b.lastMessageTime || 0).getTime();
             return timeB - timeA;
        });

        res.status(200).json(allChats);

    } catch (err) {
        console.error(`[Chat Route] Error:`, err);
        res.status(500).json({ error: "Failed to load chats" });
    }
});

// --- NEW: Delete a Conversation ---
router.delete('/:conversationId', async (req, res) => {
    const { conversationId } = req.params;
    try {
        console.log(`[Chats] Deleting conversation: ${conversationId}`);
        
        // 1. Delete all messages in this conversation
        await Message.deleteMany({ conversationId });
        
        // 2. If it is a group chat, we optionally leave the group object alone 
        // (so the user just clears their history) or we could remove them.
        // For this implementation, we primarily clear the message history.
        
        // If you want to fully remove a Group when "Deleting Chat",
        // you would check if it's a group ID and call Group.findByIdAndDelete.
        // But typically, deleting a chat just clears the local history/messages.

        res.status(200).json({ message: "Conversation deleted." });
    } catch (err) {
        console.error("Error deleting conversation:", err);
        res.status(500).json({ error: "Failed to delete conversation." });
    }
});

module.exports = router;