// comrade-server/server.js
const http = require('http');
const express = require('express');
const mongoose = require('mongoose');
const { Server } = require('socket.io');
const cors = require('cors');
require('dotenv').config(); // Loads .env file variables
const { Expo } = require('expo-server-sdk'); // For Push Notifications

// --- Import API Routes ---
const authRoutes = require('./routes/auth');
const chatRoutes = require('./routes/chats');
const conversationRoutes = require('./routes/conversations');
const groupRoutes = require('./routes/groups');
const keyRoutes = require('./routes/keys');
const messageRoutes = require('./routes/messages');
const userRoutes = require('./routes/users');
const uploadRoutes = require('./routes/upload'); // For file uploads

// --- Import Mongoose Models ---
const User = require('./models/User');
const Message = require('./models/Message');
const Group = require('./models/Group');

// --- Server & App Initialization ---
const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: {
    origin: "*", // Allow all connections. For production, restrict this.
  },
  transports: ['websocket'], // Force WebSocket for mobile stability
});
const expo = new Expo(); // Initialize Expo SDK

// --- Middleware ---
app.use(cors()); // Enable CORS for all routes
app.use(express.json()); // Parse JSON request bodies

// --- API Route Mounting ---
app.use('/api/auth', authRoutes);
app.use('/api/chats', chatRoutes);
app.use('/api/conversations', conversationRoutes);
app.use('/api/groups', groupRoutes);
app.use('/api/keys', keyRoutes);
app.use('/api/messages', messageRoutes);
app.use('/api/users', userRoutes);
app.use('/api/upload', uploadRoutes);

// --- Real-time Socket.io Logic ---

const userSocketMap = new Map(); // <userId, socket.id>
const socketUserMap = new Map(); // <socket.id, userId>
const userLocationMap = new Map(); // <userId, { location, name, avatarUrl, status, isOnline, lastSeen }>

io.on('connection', (socket) => {
  console.log(`✅ User connected: ${socket.id}`);

  // --- Handle User Connection ---
  socket.on('add-user', (userId) => {
    if (!userId) return;
    console.log(`Adding user ${userId} with socket ${socket.id}`);
    userSocketMap.set(userId, socket.id);
    socketUserMap.set(socket.id, userId);

    // Also update their map status if they exist
    if (userLocationMap.has(userId)) {
        const existingData = userLocationMap.get(userId);
        existingData.isOnline = true;
        existingData.lastSeen = null;
        userLocationMap.set(userId, existingData);
    }
    
    socket.broadcast.emit('user-status-change', {
      userId: userId,
      isOnline: true,
    });
  });

  // --- Handle Messaging ---
  socket.on('send-message', async ({ to, message, tempId, senderId, isGroupChat, repliedToMessageId }) => {
    try {
      let conversationId;
      let recipientSocketId = null;
      let recipientId = null; 

      if (isGroupChat) {
        conversationId = to; // 'to' is the groupId
      } else {
        conversationId = [senderId, to].sort().join('_');
        recipientId = to; 
        recipientSocketId = userSocketMap.get(to);
      }

      // 1. Save message
      const newMessage = new Message({
        conversationId,
        senderId,
        text: message,
        isGroupChat,
        repliedToMessageId: repliedToMessageId || null
      });
      const savedMessage = await newMessage.save();

      // 2. Populate info
      const populatedMessage = await Message.findById(savedMessage._id)
        .populate('senderId', 'name avatarUrl')
        .populate({
          path: 'repliedToMessageId',
          select: 'text senderId',
          populate: { path: 'senderId', select: 'name' }
        });
      
      const populatedObject = populatedMessage.toObject();

      // 3. Send confirmation to sender
      socket.emit('message-sent-confirmation', {
        tempId: tempId,
        savedMessage: populatedObject
      });

      // 4. Send message to recipient(s)
      if (isGroupChat) {
        // Find offline members for push notifications
        const group = await Group.findById(conversationId).select('members name');
        if (group) {
          const members = group.members.filter(m => m.toString() !== senderId);
          const offlineMembers = members.filter(m => !userSocketMap.has(m.toString()));
          
          if (offlineMembers.length > 0) {
            sendPushNotifications(
              offlineMembers, 
              populatedObject.senderId.name, // Sender's name
              group.name, // Group name
              message
            );
          }
        }
        
        // Send to online members in the room
        socket.to(conversationId).emit('receive-message', populatedObject);
        // Update group last message
        await Group.findByIdAndUpdate(conversationId, {
            lastMessage: message,
            lastMessageTime: savedMessage.createdAt
        });

      } else if (recipientSocketId) {
        // Recipient is ONLINE
        io.to(recipientSocketId).emit('receive-message', populatedObject);
      } else {
        // Recipient is OFFLINE, send push notification
        console.log(`[Push Notify] User ${recipientId} is offline. Sending push.`);
        sendPushNotifications(
          [recipientId],
          populatedObject.senderId.name,
          populatedObject.senderId.name,
          message
        );
      }
    } catch (error) {
      console.error(`❌ Error on 'send-message':`, error);
      socket.emit('message-send-error', {
        tempId: tempId,
        error: error.message || "Failed to save message."
      });
    }
  });

  // --- Handle Message Deletion ---
  socket.on('delete-message', async ({ messageId, recipientId, isGroupChat, conversationId }) => {
    try {
      await Message.findByIdAndDelete(messageId);
      if (isGroupChat) {
        socket.to(conversationId).emit('message-deleted', { messageId });
      } else {
        const targetSocketId = userSocketMap.get(recipientId);
        if (targetSocketId) {
          io.to(targetSocketId).emit('message-deleted', { messageId });
        }
      }
    } catch (error) {
      console.error(`❌ Error on 'delete-message':`, error);
    }
  });

  // --- Handle Message Editing ---
  socket.on('edit-message', async ({ messageId, newText, conversationId, isGroupChat, recipientId }) => {
    try {
      const updatedMessage = await Message.findByIdAndUpdate(
        messageId,
        { $set: { text: newText, isEdited: true } },
        { new: true }
      )
      .populate('senderId', 'name avatarUrl')
      .populate({
          path: 'repliedToMessageId',
          select: 'text senderId',
          populate: { path: 'senderId', select: 'name' }
      });

      if (!updatedMessage) return;

      const updatedObject = updatedMessage.toObject();

      // Send to sender
      socket.emit('message-edited', { message: updatedObject });
      
      // Broadcast to others
      if (isGroupChat) {
        socket.to(conversationId).emit('message-edited', { message: updatedObject });
      } else {
        const targetSocketId = userSocketMap.get(recipientId);
        if (targetSocketId) {
          io.to(targetSocketId).emit('message-edited', { message: updatedObject });
        }
      }
    } catch (error) {
      console.error(`❌ Error on 'edit-message':`, error);
    }
  });

  // --- NEW: Handle Message Reactions ---
  socket.on('react-to-message', async ({ messageId, userId, emoji, conversationId, isGroupChat, recipientId }) => {
    try {
      const message = await Message.findById(messageId);
      if (!message) return;

      // Check if user has already reacted with this emoji
      const reactionIndex = message.reactions.findIndex(
        (reaction) => reaction.userId.toString() === userId && reaction.emoji === emoji
      );

      if (reactionIndex > -1) {
        // User has, so remove the reaction
        message.reactions.splice(reactionIndex, 1);
      } else {
        // User has not, so add the reaction
        message.reactions.push({ emoji, userId });
      }

      await message.save();

      // We need to populate the full message to send back
      const populatedMessage = await Message.findById(message._id)
        .populate('senderId', 'name avatarUrl')
        .populate({
          path: 'repliedToMessageId',
          select: 'text senderId',
          populate: { path: 'senderId', select: 'name' }
        })
        .populate('reactions.userId', 'name'); // <-- Populate user info in reactions

      if (!populatedMessage) return;

      const updatedMessageObject = populatedMessage.toObject();

      // Send the full, updated message object to everyone
      
      // 1. Send to the sender (this client)
      socket.emit('message-updated', { message: updatedMessageObject });

      // 2. Broadcast to others
      if (isGroupChat) {
        socket.to(conversationId).emit('message-updated', { message: updatedMessageObject });
      } else {
        const targetSocketId = userSocketMap.get(recipientId);
        if (targetSocketId) {
          io.to(targetSocketId).emit('message-updated', { message: updatedMessageObject });
        }
      }

    } catch (error) {
      console.error(`❌ Error on 'react-to-message':`, error);
      // You could optionally emit an error back to the sender
      // socket.emit('reaction-error', { messageId, error: error.message });
    }
  });
  // --- END NEW ---

  // --- Handle Read Receipts ---
  socket.on('mark-as-read', async ({ conversationId, recipientId }) => {
    try {
      await Message.updateMany(
        { conversationId: conversationId, senderId: recipientId, isRead: false },
        { $set: { isRead: true } }
      );
      const senderSocketId = userSocketMap.get(recipientId);
      if (senderSocketId) {
        io.to(senderSocketId).emit('messages-read', { convoId: conversationId });
      }
    } catch (error) {
      console.error(`❌ Error on 'mark-as-read':`, error);
    }
  });

  // --- Handle Typing Indicators ---
  socket.on('typing', ({ to, isGroupChat, fromName }) => {
    const fromUserId = socketUserMap.get(socket.id);
    if (isGroupChat) {
      socket.to(to).emit('user-typing', { from: fromUserId, conversationId: to, fromName });
    } else {
      const targetSocketId = userSocketMap.get(to);
      if (targetSocketId) {
        const conversationId = [fromUserId, to].sort().join('_');
        io.to(targetSocketId).emit('user-typing', { from: fromUserId, conversationId: conversationId, fromName });
      }
    }
  });

  socket.on('stop-typing', ({ to, isGroupChat }) => {
    const fromUserId = socketUserMap.get(socket.id);
    if (isGroupChat) {
      socket.to(to).emit('user-stop-typing', { from: fromUserId, conversationId: to });
    } else {
      const targetSocketId = userSocketMap.get(to);
      if (targetSocketId) {
        const conversationId = [fromUserId, to].sort().join('_');
        io.to(targetSocketId).emit('user-stop-typing', { from: fromUserId, conversationId: conversationId });
      }
    }
  });

  // --- Handle Group Room Subscriptions ---
  socket.on('join-group-room', ({ groupId }) => {
    console.log(`User ${socket.id} joining group room: ${groupId}`);
    socket.join(groupId);
  });

  socket.on('leave-group-room', ({ groupId }) => {
    console.log(`User ${socket.id} leaving group room: ${groupId}`);
    socket.leave(groupId);
  });

  // --- Handle User Status ---
  socket.on('check-status', (recipientId, callback) => {
    const isOnline = userSocketMap.has(recipientId);
    // lastSeen is not implemented in DB, so we just send online status
    callback({ isOnline, lastSeen: null });
  });

  // --- Handle Map Location Sharing ---
  socket.on('update-location', async (location) => {
    const userId = socketUserMap.get(socket.id);
    if (!userId) return;

    if (location) {
      // User is sharing or updating their location
      const user = await User.findById(userId).select('name avatarUrl status');
      if (user) {
        const locationData = {
          location,
          name: user.name,
          avatarUrl: user.avatarUrl,
          status: user.status, // Include the user's note/status
          isOnline: true,
          lastSeen: null
        };
        userLocationMap.set(userId, locationData);
        // Broadcast the full data object
        socket.broadcast.emit('location-update', { userId, ...locationData });
      }
    } else {
      // User is manually turning off location (Ghost Mode)
      if (userLocationMap.has(userId)) {
          const existingData = userLocationMap.get(userId);
          existingData.isOnline = false; // Mark as offline
          existingData.lastSeen = new Date();
          userLocationMap.set(userId, existingData);
          // Broadcast the offline status
          socket.broadcast.emit('location-update', { userId, ...existingData });
      }
    }
  });

  // --- Handle Request All Locations ---
  socket.on('request-all-locations', (callback) => {
    // Send the entire map state to the user who just joined
    callback(Object.fromEntries(userLocationMap));
  });

  // --- Handle Profile Info Update ---
  socket.on('update-user-info', async ({ name, avatarUrl, status }) => {
    const userId = socketUserMap.get(socket.id);
    if (!userId) return;

    // Update the map state in real-time
    if (userLocationMap.has(userId)) {
      const existingData = userLocationMap.get(userId);
      if (name !== undefined) existingData.name = name;
      if (avatarUrl !== undefined) existingData.avatarUrl = avatarUrl;
      if (status !== undefined) existingData.status = status; // Update the status/note
      
      userLocationMap.set(userId, existingData);
      // Broadcast all changes
      socket.broadcast.emit('location-update', { userId, ...existingData });
    }
  });

  // --- Handle User Disconnection ---
  socket.on('disconnect', () => {
    console.log(`🔌 User disconnected: ${socket.id}`);
    const userId = socketUserMap.get(socket.id);

    if (userId) {
      userSocketMap.delete(userId);
      socketUserMap.delete(socket.id);
      
      const lastSeen = new Date();

      // Instead of deleting from map, update their status to offline
      if (userLocationMap.has(userId)) {
          const existingData = userLocationMap.get(userId);
          existingData.isOnline = false;
          existingData.lastSeen = lastSeen;
          userLocationMap.set(userId, existingData);
          
          // Broadcast the location update with offline status
          socket.broadcast.emit('location-update', { userId, ...existingData });
      }

      // This broadcast is still useful for the ChatScreen header
      socket.broadcast.emit('user-status-change', {
        userId: userId,
        isOnline: false,
        lastSeen: lastSeen,
      });
    }
  });
});

// --- Function to send push notifications ---
const sendPushNotifications = async (userIds, title, subtitle, body) => {
    const users = await User.find({ _id: { $in: userIds } }).select('pushToken');
    const messages = [];

    // Shorten message if it's media
    let messageBody = body;
    if (body.includes('res.cloudinary.com/image')) messageBody = '📷 Photo';
    else if (body.includes('res.cloudinary.com/video')) messageBody = '📹 Video';
    else if (body.includes('res.cloudinary.com/audio')) messageBody = '🎤 Audio';
    
    for (const user of users) {
        if (user.pushToken && Expo.isExpoPushToken(user.pushToken)) {
            messages.push({
                to: user.pushToken,
                sound: 'default',
                title: title,
                subtitle: subtitle,
                body: messageBody,
                // data: { withSome: 'data' }, // Optional: send extra data
            });
        }
    }

    if (messages.length === 0) {
      console.log("[Push Notify] No valid push tokens found for recipients.");
      return;
    }

    const chunks = expo.chunkPushNotifications(messages);
    for (const chunk of chunks) {
        try {
            const ticketChunk = await expo.sendPushNotificationsAsync(chunk);
            console.log('[Push Notify] Tickets sent:', ticketChunk);
        } catch (error) {
            console.error('[Push Notify] Error sending chunk:', error);
        }
    }
};

// --- Database Connection & Server Start ---
const PORT = process.env.PORT || 3000;

mongoose.connect(process.env.MONGO_URI)
  .then(() => {
    console.log("🚀 Connected to MongoDB");
    server.listen(PORT, '0.0.0.0', () => { // Listen on all network interfaces
      console.log(`📡 Server running on http://0.0.0.0:${PORT}`);
    });
  })
  .catch((err) => {
    console.error("❌ Failed to connect to MongoDB", err);
    process.exit(1);
  });