// comrade-server/server.js
const http = require('http');
const express = require('express');
const mongoose = require('mongoose');
const { Server } = require('socket.io');
const cors = require('cors');
require('dotenv').config(); // Loads .env file variables
const { Expo } = require('expo-server-sdk'); // For Push Notifications
const haversine = require('haversine'); // For Safe Circle logic

// --- Import API Routes ---
const authRoutes = require('./routes/auth');
const chatRoutes = require('./routes/chats');
const conversationRoutes = require('./routes/conversations');
const groupRoutes = require('./routes/groups');
const keyRoutes = require('./routes/keys');
const messageRoutes = require('./routes/messages');
const userRoutes = require('./routes/users');
const uploadRoutes = require('./routes/upload');
const safeCircleRoutes = require('./routes/safeCircle'); // Feature: Safe Circle
const geoNoteRoutes = require('./routes/geoNotes'); // Feature: Geo-Note
const geoDropRoutes = require('./routes/geoDrops'); // Feature: Geo-Drop

// --- Import Mongoose Models ---
const User = require('./models/User');
const Message = require('./models/Message');
const Group = require('./models/Group');
const SafeCircle = require('./models/SafeCircle'); // Feature: Safe Circle
const GeoNote = require('./models/GeoNote'); // Feature: Geo-Note
const GeoDrop = require('./models/GeoDrop'); // Feature: Geo-Drop

// --- CONSTANTS ---
const INACTIVITY_THRESHOLD_MS = 10 * 60 * 1000; // 10 minutes
const CHECK_INTERVAL_MS = 60 * 1000; // 1 minute
const ARRIVAL_THRESHOLD_METERS = 25; // 25 meters (about 82 feet)
const GEONOTE_DISCOVERY_RADIUS_METERS = 100; // 15 meters (about 49 feet)
const GEODROP_DISCOVERY_RADIUS_METERS = 100; // 50 meters for Geo-Drops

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
app.use('/api/safecircle', safeCircleRoutes);
app.use('/api/geonotes', geoNoteRoutes);
app.use('/api/geodrops', geoDropRoutes); // <-- ADDED FOR GEO-DROPS
app.get('/health', (req, res) => {
  res.status(200).json({ status: "ok" });
});

// --- Real-time Socket.io Logic ---

const userSocketMap = new Map(); // <userId, socket.id>
const socketUserMap = new Map(); // <socket.id, userId>
const userLocationMap = new Map(); // <userId, { location, batteryInfo, status, name, avatarUrl, isOnline, lastSeen }>

// Stores active sessions for fast lookups: <creatorUserId, sessionData>
const activeSafeCircles = new Map(); 

// --- HELPER: Broadcast to Contacts (Security) ---
/**
 * Securely broadcasts an event only to a user's contacts.
 * @param {string} fromUserId - The user ID who is sending the update.
 * @param {string} event - The socket event name (e.g., 'location-update').
 * @param {object} data - The payload to send.
 */
async function broadcastToContacts(fromUserId, event, data) {
  try {
    const user = await User.findById(fromUserId).select('contacts').lean();
    
    if (!user || !user.contacts) {
      // console.log(`[broadcastToContacts] User ${fromUserId} has no contacts to broadcast to.`);
      return;
    }
    
    const contactIds = user.contacts.map(id => id.toString());

    for (const contactId of contactIds) {
      const contactSocketId = userSocketMap.get(contactId);
      if (contactSocketId) {
        io.to(contactSocketId).emit(event, data);
      }
    }
  } catch (error) {
    console.error(`❌ Error in broadcastToContacts for user ${fromUserId}:`, error);
  }
}

// --- HELPER: Notify Safe Circle Members ---
/**
 * Notifies all members of a Safe Circle about an event (e.g., disconnect, safe arrival)
 * and deactivates the session.
 * @param {string} creatorId - The user ID of the person being monitored.
 * @param {string} alertType - 'user-disconnect', 'inactive', 'safe-arrival'.
 * @param {object} payload - Extra data (e.g., lastKnownLocation).
 */
async function notifyCircleMembers(creatorId, alertType, payload) {
  const session = activeSafeCircles.get(creatorId);
  if (!session) return;

  console.log(`[Safe Circle] Notifying members of session ${session.sessionId} about ${alertType}.`);

  const alertPayload = {
    sessionId: session.sessionId,
    creatorId: creatorId,
    creatorName: session.createdBy.name,
    alertType: alertType,
    ...payload,
  };

  // Notify all online members
  for (const memberId of session.members) {
    const memberSocketId = userSocketMap.get(memberId.toString());
    if (memberSocketId) {
      io.to(memberSocketId).emit('safe-circle-alert', alertPayload);
    }
  }
  
  // Deactivate the session in memory and in the database
  activeSafeCircles.delete(creatorId);
  try {
    await SafeCircle.findByIdAndUpdate(session.sessionId, { $set: { isActive: false } });
    console.log(`[Safe Circle] Deactivated session ${session.sessionId} due to ${alertType}.`);
  } catch (dbError) {
    console.error(`[Safe Circle] Failed to update session ${session.sessionId} in DB:`, dbError);
  }
}
// --- END NEW HELPER ---


io.on('connection', (socket) => {
  console.log(`✅ User connected: ${socket.id}`);

  // --- Handle User Connection (MODIFIED) ---
  socket.on('add-user', async (userId) => {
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
        broadcastToContacts(userId, 'location-update', { userId, ...existingData });
    }

    // --- MODIFIED FOR SAFE CIRCLE ---
    try {
      const activeSession = await SafeCircle.findOne({ createdBy: userId, isActive: true })
        .populate('createdBy', 'name avatarUrl'); // Get creator's info
        
      if (activeSession) {
        console.log(`[Safe Circle] User ${userId} reconnected with active session ${activeSession._id}`);
        
        const lastKnownLocation = userLocationMap.has(userId) ? userLocationMap.get(userId).location : null;

        activeSafeCircles.set(userId, {
          sessionId: activeSession._id.toString(),
          members: activeSession.members.map(id => id.toString()),
          destination: activeSession.destination, // <-- Load destination
          lastKnownLocation: lastKnownLocation,
          lastMoved: Date.now(), // <-- Set lastMoved timestamp
          createdBy: { 
             name: activeSession.createdBy.name,
             avatarUrl: activeSession.createdBy.avatarUrl
          }
        });
      }
    } catch (err) {
      console.error(`[Safe Circle] Error checking active sessions for user ${userId}:`, err);
    }
    // --- END MODIFIED BLOCK ---
    
    broadcastToContacts(userId, 'user-status-change', {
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

      const newMessage = new Message({
        conversationId,
        senderId,
        text: message,
        isGroupChat,
        repliedToMessageId: repliedToMessageId || null
      });
      const savedMessage = await newMessage.save();

      const populatedMessage = await Message.findById(savedMessage._id)
        .populate('senderId', 'name avatarUrl')
        .populate({
          path: 'repliedToMessageId',
          select: 'text senderId',
          populate: { path: 'senderId', select: 'name' }
        });
      
      const populatedObject = populatedMessage.toObject();

      socket.emit('message-sent-confirmation', {
        tempId: tempId,
        savedMessage: populatedObject
      });

      if (isGroupChat) {
        const group = await Group.findById(conversationId).select('members name');
        if (group) {
          const members = group.members.filter(m => m.toString() !== senderId);
          const offlineMembers = members.filter(m => !userSocketMap.has(m.toString()));
          
          if (offlineMembers.length > 0) {
            sendPushNotifications(
              offlineMembers, 
              populatedObject.senderId.name,
              group.name,
              message
            );
          }
        }
        
        socket.to(conversationId).emit('receive-message', populatedObject);
        await Group.findByIdAndUpdate(conversationId, {
            lastMessage: message,
            lastMessageTime: savedMessage.createdAt
        });

      } else if (recipientSocketId) {
        io.to(recipientSocketId).emit('receive-message', populatedObject);
      } else {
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
      socket.emit('message-edited', { message: updatedObject });
      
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

  // --- Handle Message Reactions ---
  socket.on('react-to-message', async ({ messageId, userId, emoji, conversationId, isGroupChat, recipientId }) => {
    try {
      const message = await Message.findById(messageId);
      if (!message) return;

      const reactionIndex = message.reactions.findIndex(
        (reaction) => reaction.userId.toString() === userId && reaction.emoji === emoji
      );

      if (reactionIndex > -1) {
        message.reactions.splice(reactionIndex, 1);
      } else {
        message.reactions.push({ emoji, userId });
      }
      await message.save();

      const populatedMessage = await Message.findById(message._id)
        .populate('senderId', 'name avatarUrl')
        .populate({
          path: 'repliedToMessageId',
          select: 'text senderId',
          populate: { path: 'senderId', select: 'name' }
        })
        .populate('reactions.userId', 'name'); 

      if (!populatedMessage) return;
      const updatedMessageObject = populatedMessage.toObject();
      
      socket.emit('message-updated', { message: updatedMessageObject });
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
    }
  });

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
    callback({ isOnline, lastSeen: null });
  });

  // --- MODIFIED: Handle Map Location Sharing (FIXED) ---
  socket.on('update-location', async (data) => {
    const userId = socketUserMap.get(socket.id);
    if (!userId) return;

    // --- MODIFIED FOR SAFE CIRCLE (INACTIVITY & ARRIVAL) ---
    if (activeSafeCircles.has(userId)) {
      const session = activeSafeCircles.get(userId);
      const newLocation = data ? { latitude: data.latitude, longitude: data.longitude } : null;

      // --- 1. Check for Arrival ---
      if (newLocation && session.destination?.coordinates) {
        const destinationCoords = {
          latitude: session.destination.coordinates[1], // GeoJSON is [lon, lat]
          longitude: session.destination.coordinates[0]
        };
        
        const distanceToDest = haversine(newLocation, destinationCoords, { unit: 'meter' });

        if (distanceToDest <= ARRIVAL_THRESHOLD_METERS) {
          console.log(`[Safe Circle] User ${userId} has arrived at their destination!`);
          notifyCircleMembers(userId, 'safe-arrival', {
            message: `${session.createdBy.name} has arrived safely.`
          });
          // notifyCircleMembers already deactivates the session,
          // so the rest of this logic block will be skipped.
        }
      }

      // --- 2. Check for Inactivity (if still active) ---
      if (activeSafeCircles.has(userId)) { // Check again in case arrival was triggered
        let hasMoved = false;
        if (newLocation && session.lastKnownLocation) {
          const distance = haversine(session.lastKnownLocation, newLocation, { unit: 'meter' });
          if (distance > 20) { // Only count as "moved" if they travel > 20 meters
            hasMoved = true;
          }
        } else if (newLocation && !session.lastKnownLocation) {
          hasMoved = true;
        }
        
        if (hasMoved) {
          session.lastKnownLocation = newLocation;
          session.lastMoved = Date.now();
          activeSafeCircles.set(userId, session);
        }
      }
    }
    // --- END MODIFIED BLOCK ---
    
    // --- NEW: GEO-NOTE DISCOVERY LOGIC ---
    if (data) { // Only check if data (location) is present
      try {
        const userGeoJsonLocation = {
          type: "Point",
          coordinates: [data.longitude, data.latitude] // [lon, lat]
        };
        
        // Find notes near the user, that are visible to them,
        // and that they have NOT discovered yet.
        const notesFound = await GeoNote.find({
          location: {
            $near: {
              $geometry: userGeoJsonLocation,
              $maxDistance: GEONOTE_DISCOVERY_RADIUS_METERS
            }
          },
          visibleTo: userId,
          discoveredBy: { $ne: userId } // $ne = Not Equal (not in the array)
        }).populate('createdBy', 'name avatarUrl'); // Populate creator info

        if (notesFound.length > 0) {
          for (const note of notesFound) {
            console.log(`[Geo-Note] User ${userId} discovered note ${note._id}`);
            
            // 1. Notify the user
            io.to(socket.id).emit('receive-geo-note', note);
            
            // 2. Mark as discovered (using $addToSet to prevent duplicates)
            await GeoNote.updateOne(
              { _id: note._id },
              { $addToSet: { discoveredBy: userId } }
            );
          }
        }
      } catch (err) {
        console.error(`❌ Error during Geo-Note discovery for user ${userId}:`, err);
      }
    }
    // --- END GEO-NOTE LOGIC ---

    // --- NEW: GEO-DROP DISCOVERY LOGIC ---
    if (data) { // Only check if data (location) is present
      try {
        const userGeoJsonLocation = {
          type: "Point",
          coordinates: [data.longitude, data.latitude] // [lon, lat]
        };
        
        // Find drops near the user, for them, and not yet discovered
        const dropsFound = await GeoDrop.find({
          location: {
            $near: {
              $geometry: userGeoJsonLocation,
              $maxDistance: GEODROP_DISCOVERY_RADIUS_METERS
            }
          },
          recipientId: userId,
          isDiscovered: false
        }).populate('createdBy', 'name avatarUrl');

        if (dropsFound.length > 0) {
          for (const drop of dropsFound) {
            console.log(`[Geo-Drop] User ${userId} discovered drop ${drop._id}`);
            
            // 1. Notify the user
            io.to(socket.id).emit('receive-geo-drop', drop);
            
            // 2. Mark as discovered
            await GeoDrop.updateOne(
              { _id: drop._id },
              { $set: { isDiscovered: true } }
            );
          }
        }
      } catch (err) {
        console.error(`❌ Error during Geo-Drop discovery for user ${userId}:`, err);
      }
    }
    // --- END GEO-DROP LOGIC ---


    if (data) {
      // User is sharing or updating.
      const user = await User.findById(userId).select('name avatarUrl');
      if (!user) return; 

      const locationData = {
        location: { 
          latitude: data.latitude,
          longitude: data.longitude,
        },
        batteryInfo: data.batteryInfo, 
        status: data.status,         
        name: user.name,
        avatarUrl: user.avatarUrl,
        isOnline: true,
        lastSeen: null
      };
      
      userLocationMap.set(userId, locationData);
      broadcastToContacts(userId, 'location-update', { userId, ...locationData });

    } else {
      // User is manually turning off location (Ghost Mode)
      if (userLocationMap.has(userId)) {
          const existingData = userLocationMap.get(userId);
          existingData.isOnline = false; // Mark as offline
          existingData.lastSeen = new Date();
          userLocationMap.set(userId, existingData);
          broadcastToContacts(userId, 'location-update', { userId, ...existingData });
      }
    }
  });
  // --- END MODIFIED ---

  // --- NEW: Handle Battery Only Update ---
  socket.on('update-battery', async (batteryInfo) => {
    const userId = socketUserMap.get(socket.id);
    if (!userId || !userLocationMap.has(userId)) return;

    const existingData = userLocationMap.get(userId);
    existingData.batteryInfo = batteryInfo;
    
    userLocationMap.set(userId, existingData);
    broadcastToContacts(userId, 'location-update', { userId, ...existingData });
  });
  // --- END NEW ---

  // --- Handle Request All Locations ---
  socket.on('request-all-locations', async (callback) => {
    const userId = socketUserMap.get(socket.id);
    if (!userId) return callback({});

    try {
      const user = await User.findById(userId).select('contacts').lean();
      if (!user || !user.contacts) return callback({});
      
      const contactIds = new Set(user.contacts.map(id => id.toString()));

      const contactLocations = {};
      for (const [mapUserId, locationData] of userLocationMap.entries()) {
        if (contactIds.has(mapUserId)) {
          contactLocations[mapUserId] = locationData;
        }
      }
      
      callback(contactLocations);

    } catch (error) {
      console.error(`❌ Error on 'request-all-locations':`, error);
      callback({});
    }
  });

  // --- Handle Profile Info Update ---
  socket.on('update-user-info', async ({ name, avatarUrl, status }) => {
    const userId = socketUserMap.get(socket.id);
    if (!userId) return;

    if (userLocationMap.has(userId)) {
      const existingData = userLocationMap.get(userId);
      if (name !== undefined) existingData.name = name;
      if (avatarUrl !== undefined) existingData.avatarUrl = avatarUrl;
      if (status !== undefined) existingData.status = status;
      
      userLocationMap.set(userId, existingData);
      broadcastToContacts(userId, 'location-update', { userId, ...existingData });
    }
  });

  // --- NEW: Handle End Safe Circle ---
  socket.on('end-safe-circle', async (callback) => {
    const userId = socketUserMap.get(socket.id);
    if (!userId || !activeSafeCircles.has(userId)) {
      return callback({ success: false, error: 'No active session found.' });
    }
    
    const session = activeSafeCircles.get(userId);
    console.log(`[Safe Circle] User ${userId} manually ended session ${session.sessionId}`);
    
    await notifyCircleMembers(userId, 'safe-arrival', { message: 'Arrived safely.' });
    
    callback({ success: true });
  });
  // --- END NEW HANDLER ---

  // --- Handle User Disconnection (MODIFIED) ---
  socket.on('disconnect', () => {
    console.log(`🔌 User disconnected: ${socket.id}`);
    const userId = socketUserMap.get(socket.id);

    // --- ADDED FOR SAFE CIRCLE ---
    if (userId && activeSafeCircles.has(userId)) {
      const session = activeSafeCircles.get(userId);
      const lastKnownLocation = session.lastKnownLocation || (userLocationMap.has(userId) ? userLocationMap.get(userId).location : null);
      
      console.warn(`[Safe Circle] ALERT: Monitored user ${userId} disconnected! Notifying members.`);
      
      notifyCircleMembers(userId, 'user-disconnect', {
        lastKnownLocation: lastKnownLocation
      });
    }
    // --- END ADDED BLOCK ---

    if (userId) {
      userSocketMap.delete(userId);
      socketUserMap.delete(socket.id);
      
      const lastSeen = new Date();

      if (userLocationMap.has(userId)) {
          const existingData = userLocationMap.get(userId);
          existingData.isOnline = false;
          existingData.lastSeen = lastSeen;
          userLocationMap.set(userId, existingData);
          broadcastToContacts(userId, 'location-update', { userId, ...existingData });
      }

      broadcastToContacts(userId, 'user-status-change', {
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
            });
        }
    }

    if (messages.length === 0) {
      // console.log("[Push Notify] No valid push tokens found for recipients.");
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
      
      // --- ADDED: Start Safe Circle Inactivity Checker ---
      console.log(`[Safe Circle] Starting inactivity checker (runs every ${CHECK_INTERVAL_MS / 1000}s)`);
      
      setInterval(() => {
        const now = Date.now();
        for (const [userId, session] of activeSafeCircles.entries()) {
          
          if (now - session.lastMoved > INACTIVITY_THRESHOLD_MS) {
            
            console.warn(`[Safe Circle] ALERT: User ${userId} has been inactive for 10 minutes!`);
            
            notifyCircleMembers(userId, 'inactive', {
              lastKnownLocation: session.lastKnownLocation,
              message: `${session.createdBy.name} hasn't moved in over 10 minutes.`
            });
          }
        }
      }, CHECK_INTERVAL_MS);
      // --- END ADDED BLOCK ---

    });
  })
  .catch((err) => {
    console.error("❌ Failed to connect to MongoDB", err);
    process.exit(1);
  });