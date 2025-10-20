// comrade-server/server.js
require('dotenv').config();
const express = require('express');
const http = require('http');
const { Server } = require("socket.io");
const mongoose = require('mongoose');
const Message = require('./models/Message'); // Ensure Message model path is correct
const User = require('./models/User');     // Ensure User model path is correct
const Group = require('./models/Group');   // Ensure Group model path is correct

const app = express();
const server = http.createServer(app);
const io = new Server(server);

// --- Routes & Middleware ---
const authRoutes = require('./routes/auth');
const userRoutes = require('./routes/users');
const messageRoutes = require('./routes/messages');
const uploadRoutes = require('./routes/upload');
const groupRoutes = require('./routes/groups');
const chatRoutes = require('./routes/chats'); // <-- IMPORT NEW ROUTES

app.use(express.json()); // Middleware to parse JSON bodies

app.use('/api/auth', authRoutes);
app.use('/api/users', userRoutes);
app.use('/api/messages', messageRoutes);
app.use('/api/upload', uploadRoutes);
app.use('/api/groups', groupRoutes);
app.use('/api/chats', chatRoutes); // <-- USE NEW ROUTES

// --- DB Connection ---
const MONGO_URI = process.env.MONGO_URI;
if (!MONGO_URI) {
    console.error("❌ FATAL ERROR: MONGO_URI is not defined in .env file.");
    process.exit(1); // Exit if DB connection string is missing
}
mongoose.connect(MONGO_URI)
  .then(() => {
    console.log('✅ MongoDB Connected...');
    const PORT = process.env.PORT || 3000;
    server.listen(PORT, () => {
      console.log(`🚀 Server is running on port ${PORT}`);
    });
  })
  .catch(err => {
    console.error("❌ DATABASE CONNECTION FAILED:", err);
    process.exit(1); // Exit if DB connection fails
  });

// --- Socket.IO ---
const onlineUsers = {}; // Stores { userId: { socketId, location, name, avatarUrl } }

io.on('connection', (socket) => {
  console.log(`🔌 A user connected: ${socket.id}`);

  // --- Add User & Join Groups ---
  socket.on('add-user', async (userId) => {
    if (!userId) {
        console.warn(`[Socket ${socket.id}] Attempted 'add-user' with no userId.`);
        return;
    }
    try {
      // Validate userId format before DB query
      if (!mongoose.Types.ObjectId.isValid(userId)) {
          console.warn(`[Socket ${socket.id}] Invalid userId format received: ${userId}`);
          return;
      }
      const user = await User.findById(userId).select('name avatarUrl');
      if (!user) {
        console.log(`[Socket ${socket.id}] User ${userId} not found in DB.`);
        return;
      }

      console.log(`[Socket ${socket.id}] User ${userId} (${user.name}) registered.`);
      onlineUsers[userId] = {
        socketId: socket.id,
        location: null,
        name: user.name,
        avatarUrl: user.avatarUrl
      };
      socket.userId = userId; // Associate userId with this socket connection

      // Join rooms for user's groups
      const userGroups = await Group.find({ members: userId }).select('_id'); // Only fetch IDs
      userGroups.forEach(group => {
        const roomId = group._id.toString();
        socket.join(roomId);
        console.log(`[Socket ${socket.id}] User ${userId} joined group room: ${roomId}`);
      });
      console.log(`[Socket ${socket.id}] User ${user.name} joined ${userGroups.length} group rooms.`);

      // Broadcast online status
      io.emit('user-status-change', {
        userId,
        isOnline: true,
        name: user.name,
        avatarUrl: user.avatarUrl
      });

    } catch (err) {
      console.error(`[Socket ${socket.id}] Error during 'add-user' for ${userId}:`, err);
    }
  });

  // --- Check User Status ---
  socket.on('check-status', (userId, callback) => {
    if (typeof callback !== 'function') return; // Ignore if no callback provided
    const isOnline = !!onlineUsers[userId];
    callback({ isOnline });
  });

  // --- Update Location ---
  socket.on('update-location', (location) => {
    const userId = socket.userId; // Get userId associated with this socket
    if (userId && onlineUsers[userId] && location && typeof location.latitude === 'number' && typeof location.longitude === 'number') {
      onlineUsers[userId].location = location;
      // Broadcast location update to others
      socket.broadcast.emit('location-update', {
        userId: userId,
        location: location,
        name: onlineUsers[userId].name,
        avatarUrl: onlineUsers[userId].avatarUrl
      });
    } else {
        console.warn(`[Socket ${socket.id}] Invalid 'update-location' received. UserID: ${userId}, Location: ${JSON.stringify(location)}`);
    }
  });

  // --- Request All Locations ---
  socket.on('request-all-locations', (callback) => {
    if (typeof callback !== 'function') return;
    const userLocations = {};
    for (const userId in onlineUsers) {
      const user = onlineUsers[userId];
      if (user.location) { // Only send users who have shared a location
        userLocations[userId] = {
          location: user.location,
          name: user.name,
          avatarUrl: user.avatarUrl
        };
      }
    }
    callback(userLocations);
  });

  // --- Typing Indicators ---
  socket.on('typing', ({ to, isGroupChat }) => {
    const fromUserId = socket.userId;
    if (!fromUserId || !to) return; // Need sender and target

    if (isGroupChat) {
      // 'to' is the groupId (room name)
      socket.to(to).emit('user-typing', { from: fromUserId, conversationId: to }); // Send 'from' so client can ignore self
    } else {
      const recipientSocketId = onlineUsers[to]?.socketId;
      if (recipientSocketId) {
        io.to(recipientSocketId).emit('user-typing', { from: fromUserId }); // Send 'from'
      }
    }
  });

  socket.on('stop-typing', ({ to, isGroupChat }) => {
    const fromUserId = socket.userId;
    if (!fromUserId || !to) return;

     if (isGroupChat) {
      socket.to(to).emit('user-stop-typing', { from: fromUserId, conversationId: to }); // Send 'from'
    } else {
      const recipientSocketId = onlineUsers[to]?.socketId;
      if (recipientSocketId) {
        io.to(recipientSocketId).emit('user-stop-typing', { from: fromUserId }); // Send 'from'
      }
    }
  });

  // --- Send Message (Handles Direct & Group, including Replies) ---
  socket.on('send-message', async (data) => {
    console.log(`--- [Socket ${socket.id}] Received send-message ---`);
    console.log('Raw data received:', data);

    // More robust validation
    if (!data || !data.senderId || !data.to || !data.message || !data.tempId || typeof data.message !== 'string') {
        console.error(`❌ CRITICAL ERROR: Invalid message data received. Data: ${JSON.stringify(data)}`);
        if (data?.tempId) { socket.emit('message-send-error', { tempId: data.tempId, error: 'Invalid data sent to server' }); }
        return;
    }

    const { to, message, tempId, senderId, isGroupChat, repliedToMessageId } = data;
    let senderObjectId;

    try {
        // Validate senderId format
        if (!mongoose.Types.ObjectId.isValid(senderId)) {
             throw new Error(`Invalid sender ID format: ${senderId}`);
        }
        senderObjectId = new mongoose.Types.ObjectId(senderId);
        console.log(`Attempting to send message from ${senderObjectId} to ${to}. TempId: ${tempId}`);

        let conversationId;
        if (isGroupChat) {
            // 'to' is the groupId, validate it if necessary (e.g., check if group exists)
            if (!mongoose.Types.ObjectId.isValid(to)) {
                 throw new Error(`Invalid group ID format: ${to}`);
            }
            conversationId = to;
        } else {
            // 'to' is the recipientId, validate it
            if (!mongoose.Types.ObjectId.isValid(to)) {
                 throw new Error(`Invalid recipient ID format: ${to}`);
            }
            conversationId = [senderId, to].sort().join('_');
        }
        console.log(`Determined conversationId: ${conversationId}`);

        // Validate repliedToMessageId if present
        let replyIdObject = null;
        if (repliedToMessageId) {
            if (mongoose.Types.ObjectId.isValid(repliedToMessageId)) {
                 replyIdObject = new mongoose.Types.ObjectId(repliedToMessageId);
                 console.log(`Replying to message ObjectId: ${replyIdObject}`);
                 // Optional: Add a check here to ensure the repliedToMessageId exists and belongs to the same conversation
            } else {
                 console.warn(`Invalid repliedToMessageId format: ${repliedToMessageId}. Ignoring reply.`);
            }
        }

        const newMessage = new Message({
            conversationId,
            senderId: senderObjectId,
            text: message, // Assuming text validation happens on client or further up
            isGroupChat: isGroupChat || false,
            repliedToMessageId: replyIdObject // Save ObjectId or null
        });
        console.log('Created newMessage object:', newMessage);

        console.log('Attempting to save message...');
        const savedMessage = await newMessage.save();
        console.log('✅ Message saved successfully:', savedMessage._id);

        console.log('Attempting to populate sender and reply info...');
        // Re-fetch to populate correctly
        const populatedMessage = await Message.findById(savedMessage._id)
             .populate('senderId', 'name avatarUrl')
             .populate({
                 path: 'repliedToMessageId',
                 select: 'text senderId',
                 populate: { path: 'senderId', select: 'name' }
             });
        // Handle case where populate fails (e.g., deleted user/message)
        if (!populatedMessage || !populatedMessage.senderId) {
             console.error(`❌ Failed to populate message ${savedMessage._id}. Sender might be missing.`);
             // Decide how to handle this - maybe emit an error? For now, log and continue
             // Emit confirmation even if populate failed partially?
             socket.emit('message-sent-confirmation', { tempId, savedMessage: savedMessage.toObject() }); // Send unpopulated as fallback
             // Or emit error: socket.emit('message-send-error', { tempId, error: 'Failed to populate sender' });
        } else {
             console.log('✅ Info populated.');
             console.log(`Emitting message-sent-confirmation for tempId: ${tempId}`);
             socket.emit('message-sent-confirmation', { tempId, savedMessage: populatedMessage }); // Send populated

             // Emit 'receive-message' only AFTER successful confirmation emit
            if (isGroupChat) {
                console.log(`Updating group ${conversationId} last message`);
                await Group.findByIdAndUpdate(conversationId, { lastMessage: message.substring(0, 50), lastMessageTime: new Date() }, { timestamps: false }); // Avoid updating group updatedAt just for last msg
                console.log(`Emitting receive-message to group room ${conversationId}`);
                socket.to(conversationId).emit('receive-message', populatedMessage); // Emit populated message to group (excluding sender)
            } else {
                const recipientSocketId = onlineUsers[to]?.socketId;
                console.log(`Recipient ${to} socketId: ${recipientSocketId}`);
                if (recipientSocketId) {
                    console.log(`Emitting receive-message to recipient socket ${recipientSocketId}`);
                    io.to(recipientSocketId).emit('receive-message', populatedMessage); // Emit populated message to recipient
                } else { console.log(`Recipient ${to} is offline.`); }
            }
        }

    } catch (err) {
        console.error(`❌ ERROR during send-message for tempId ${tempId}:`, err);
        console.log(`Emitting message-send-error for tempId: ${tempId}`);
        socket.emit('message-send-error', { tempId: tempId, error: err.message || 'Unknown server error' });
    }
    console.log(`--- [Socket ${socket.id}] Finished send-message ---`);
  });
  // --- END SEND MESSAGE ---

  // --- Delete Message ---
  socket.on('delete-message', async ({ messageId, recipientId, isGroupChat, conversationId }) => {
    const userId = socket.userId;
    if (!userId || !messageId || !mongoose.Types.ObjectId.isValid(messageId)) {
        console.warn("Invalid delete request:", { messageId, userId });
        return;
    }
    try {
        // Optional: Verify the user deleting is the sender or admin?
        const messageToDelete = await Message.findOneAndDelete({ _id: messageId /*, senderId: userId */ }); // Find and delete

        if (!messageToDelete) {
             console.warn(`Message ${messageId} not found or already deleted.`);
             return; // Or emit specific error?
        }
        console.log(`Message ${messageId} deleted by user ${userId}.`);

        const targetConversationId = isGroupChat ? conversationId : messageToDelete.conversationId; // Use conversationId from deleted message for 1-on-1

        if (isGroupChat) {
            // Emit to the group room
             if (targetConversationId) {
                 io.to(targetConversationId).emit('message-deleted', { messageId });
                 console.log(`Emitted delete notification to group ${targetConversationId}`);
             }
        } else {
            // Emit back to sender for confirmation
            socket.emit('message-deleted', { messageId });
            // Emit to recipient if they are online
            const otherUserId = targetConversationId.replace(userId, '').replace('_', ''); // Simple way to get the other ID
             if (otherUserId) {
                 const recipientSocketId = onlineUsers[otherUserId]?.socketId;
                 if (recipientSocketId) {
                     io.to(recipientSocketId).emit('message-deleted', { messageId });
                     console.log(`Emitted delete notification to recipient ${otherUserId}`);
                 }
             }
        }
    } catch (err) {
        console.error(`Error deleting message ${messageId}:`, err);
        // Optionally emit an error back to the sender
        // socket.emit('delete-error', { messageId });
    }
  });

  // --- Mark as Read (1-on-1 only) ---
  socket.on('mark-as-read', async ({ conversationId, recipientId, isGroupChat }) => {
    const readerUserId = socket.userId;
    if (isGroupChat || !readerUserId || !conversationId || !recipientId) return; // Only for 1-on-1, need IDs

    try {
      // Mark messages sent *by the other user* (recipientId) as read by the current user (readerUserId)
      const updateResult = await Message.updateMany(
        {
           conversationId: conversationId,
           senderId: recipientId, // Messages *sent by* the other person
           isRead: false,
           // Optional: Add recipientId check here if you store recipients? For 1-on-1, conversationId implies recipients.
        },
        { $set: { isRead: true } }
      );

      if (updateResult.modifiedCount > 0) {
           console.log(`Marked ${updateResult.modifiedCount} messages as read for ${readerUserId} in convo ${conversationId}`);
           // Notify the *sender* of the messages (recipientId) that they've been read
           const senderSocketId = onlineUsers[recipientId]?.socketId;
           if (senderSocketId) {
               io.to(senderSocketId).emit('messages-read', { conversationId: conversationId });
           }
      }
    } catch (err) {
      console.error(`Error marking messages as read for ${readerUserId} in ${conversationId}:`, err);
    }
  });

  // --- Disconnect ---
  socket.on('disconnect', () => {
    const disconnectedUserId = socket.userId; // Get userId associated with this socket before deleting
    if (disconnectedUserId && onlineUsers[disconnectedUserId]) {
        const userName = onlineUsers[disconnectedUserId]?.name || 'Unknown';
        console.log(`🔌 User ${disconnectedUserId} (${userName}) disconnected. Socket: ${socket.id}`);

        // Broadcast offline status with last seen time
        io.emit('user-status-change', {
            userId: disconnectedUserId,
            isOnline: false,
            lastSeen: new Date()
        });

        // Remove user from online list
        delete onlineUsers[disconnectedUserId];
    } else {
         console.log(`[Socket ${socket.id}] Disconnected without a registered userId.`);
    }
  });

}); // End io.on('connection')