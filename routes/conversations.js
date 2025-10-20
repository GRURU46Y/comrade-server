const router = require('express').Router();
const Message = require('../models/Message');
const User = require('../models/User');

// --- GET ALL CONVERSATIONS FOR A USER (ENHANCED & ROBUST) ---
router.get('/:userId', async (req, res) => {
  try {
    // 1. Find all unique conversation IDs for the user
    const conversationIds = await Message.distinct('conversationId', {
      $or: [
        { conversationId: { $regex: `^${req.params.userId}_` } },
        { conversationId: { $regex: `_${req.params.userId}$` } }
      ]
    });

    // 2. For each conversation, fetch the full details
    let conversations = await Promise.all(
      conversationIds.map(async (convoId) => {
        const userIds = convoId.split('_');
        const otherUserId = userIds.find(uid => uid !== req.params.userId);

        // --- Safety Check 1: Ensure other user can be found ---
        if (!otherUserId) return null;

        const otherUser = await User.findById(otherUserId).select('name avatarUrl');
        const lastMessage = await Message.findOne({ conversationId: convoId }).sort({ createdAt: -1 });

        // --- Safety Check 2: Ensure both the user and a message exist ---
        // This prevents a crash if a user or message was deleted.
        if (!otherUser || !lastMessage) {
            return null;
        }

        return {
          id: convoId,
          otherUser: otherUser,
          lastMessage: lastMessage,
        };
      })
    );
    
    // 3. Filter out any null results from our safety checks
    conversations = conversations.filter(Boolean);

    // 4. Safely sort conversations by the most recent message
    conversations.sort((a, b) => {
      if (!a.lastMessage || !b.lastMessage) return 0;
      return new Date(b.lastMessage.createdAt) - new Date(a.lastMessage.createdAt);
    });

    res.status(200).json(conversations);
  } catch (err) {
    console.error("Error fetching conversations:", err);
    res.status(500).json(err); // Send a generic error response
  }
});

module.exports = router;
