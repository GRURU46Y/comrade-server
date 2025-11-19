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
const safeCircleRoutes = require('./routes/safeCircle'); 
const geoNoteRoutes = require('./routes/geoNotes'); 
const geoDropRoutes = require('./routes/geoDrops'); 
const aiRoutes = require('./routes/ai'); 

// --- Import Mongoose Models ---
const User = require('./models/User');
const Message = require('./models/Message');
const Group = require('./models/Group');
const SafeCircle = require('./models/SafeCircle'); 
const GeoNote = require('./models/GeoNote'); 
const GeoDrop = require('./models/GeoDrop'); 
const GhostSession = require('./models/GhostSession');

// --- CONSTANTS ---
const INACTIVITY_THRESHOLD_MS = 10 * 60 * 1000; // 10 minutes
const CHECK_INTERVAL_MS = 60 * 1000; // 1 minute
const ARRIVAL_THRESHOLD_METERS = 25; // User must be within 25m of destination
const DEFAULT_DISCOVERY_RADIUS_METERS = 100; 
const PORT = process.env.PORT || 3000;
const AI_USER_ID = process.env.AI_USER_ID; 

// --- Server & App Initialization ---
const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: {
    origin: "*",
  },
  transports: ['websocket'], 
});
const expo = new Expo(); 

// --- Middleware ---
app.use(cors()); 
app.use(express.json()); 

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
app.use('/api/geodrops', geoDropRoutes);
app.use('/api/ai', aiRoutes); 
app.get('/health', (req, res) => {
  res.status(200).json({ status: "ok" });
});

// --- Real-time Socket.io Logic ---

const userSocketMap = new Map(); 
const socketUserMap = new Map(); 
const userLocationMap = new Map(); 
const userPreferencesMap = new Map(); 
const activeSafeCircles = new Map(); 

// --- Helper Functions ---
async function broadcastToContacts(fromUserId, event, data) {
  try {
    const user = await User.findById(fromUserId).select('contacts locationBlockedContacts');
    if (!user || !user.contacts) return;
    
    for (const contactId of user.contacts) {
      // Check if the sharer has blocked this contact from seeing their location
      const isBlocked = user.locationBlockedContacts.some(blockedId => blockedId.equals(contactId));
      if (isBlocked) {
        continue; // Skip this contact
      }

      const contactSocketId = userSocketMap.get(contactId.toString());
      if (contactSocketId) {
        io.to(contactSocketId).emit(event, data);
      }
    }
  } catch (error) {
    console.error(`❌ Error in broadcastToContacts for user ${fromUserId}:`, error);
  }
}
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
  for (const memberId of session.members) {
    const memberSocketId = userSocketMap.get(memberId.toString());
    if (memberSocketId) {
      io.to(memberSocketId).emit('safe-circle-alert', alertPayload);
    }
  }
  activeSafeCircles.delete(creatorId);
  try {
    await SafeCircle.findByIdAndUpdate(session.sessionId, { $set: { isActive: false } });
    console.log(`[Safe Circle] Deactivated session ${session.sessionId} due to ${alertType}.`);
  } catch (dbError) {
    console.error(`[Safe Circle] Failed to update session ${session.sessionId} in DB:`, dbError);
  }
}

async function findActiveGhostRecipients(sharerId) {
  const recipientSocketIds = new Set();
  try {
    const sessions = await GhostSession.find({ sharerId }).lean();
    if (sessions.length === 0) {
      return recipientSocketIds;
    }

    const allRecipientUserIds = new Set();
    for (const session of sessions) {
      for (const id of session.recipientIds) {
        allRecipientUserIds.add(id.toString());
      }
    }

    for (const userId of allRecipientUserIds) {
      const socketId = userSocketMap.get(userId);
      if (socketId) {
        recipientSocketIds.add(socketId);
      }
    }
  } catch (error) {
    console.error(`[Ghost Mode] Error finding recipients for ${sharerId}:`, error);
  }
  return recipientSocketIds;
}

// --- Main Socket Connection Handler ---
io.on('connection', (socket) => {
  console.log(`✅ User connected: ${socket.id}`);

  socket.on('add-user', async (userId) => {
    if (!userId) return;
    console.log(`Adding user ${userId} with socket ${socket.id}`);
    userSocketMap.set(userId, socket.id);
    socketUserMap.set(socket.id, userId);

    if (userLocationMap.has(userId)) {
        const existingData = userLocationMap.get(userId);
        existingData.isOnline = true;
        existingData.lastSeen = null;
        userLocationMap.set(userId, existingData);
        broadcastToContacts(userId, 'location-update', { userId, ...existingData });
    }

    try {
      const user = await User.findById(userId).select('discoveryRadius').lean();
      const radius = user?.discoveryRadius || DEFAULT_DISCOVERY_RADIUS_METERS;
      userPreferencesMap.set(userId, { discoveryRadius: radius });
      console.log(`[Prefs] Cached radius for ${userId}: ${radius}m`);
        
      const activeSession = await SafeCircle.findOne({ createdBy: userId, isActive: true })
        .populate('createdBy', 'name avatarUrl');
        
      if (activeSession) {
        console.log(`[Safe Circle] User ${userId} reconnected with active session ${activeSession._id}`);
        const lastKnownLocation = userLocationMap.has(userId) ? userLocationMap.get(userId).location : null;
        activeSafeCircles.set(userId, {
          sessionId: activeSession._id.toString(),
          members: activeSession.members.map(id => id.toString()),
          destination: activeSession.destination,
          lastKnownLocation: lastKnownLocation,
          lastMoved: Date.now(),
          createdBy: { 
             name: activeSession.createdBy.name,
             avatarUrl: activeSession.createdBy.avatarUrl
          }
        });
      }
    } catch (err) {
      console.error(`[Prefs/SafeCircle] Error checking active sessions/prefs for user ${userId}:`, err);
    }
    
    broadcastToContacts(userId, 'user-status-change', {
      userId: userId,
      isOnline: true,
    });
  });

  socket.on('send-message', async (payload) => {
    const { to, message, tempId, senderId, isGroupChat, repliedToMessageId, 
            messageType, fileName, fileSize } = payload;
            
    try {
      let conversationId;
      let recipientSocketId = null;
      let recipientId = null; 

      if (isGroupChat) {
        conversationId = to;
      } else {
        conversationId = [senderId, to].sort().join('_');
        recipientId = to; 
        recipientSocketId = userSocketMap.get(to);
      }

      // --- AI BOT INTERCEPTION ---
      if (recipientId === AI_USER_ID) {
        console.log(`[AI Bot] Intercepted message for AI from ${senderId}`);
        
        const userMessage = new Message({
          conversationId, senderId, text: message, messageType: 'text',
          isGroupChat: false, repliedToMessageId: repliedToMessageId || null
        });
        const savedUserMessage = await userMessage.save();
        
        const populatedUserMessage = await Message.findById(savedUserMessage._id)
          .populate('senderId', 'name avatarUrl')
          .populate({
            path: 'repliedToMessageId',
            select: 'text senderId messageType fileName',
            populate: { path: 'senderId', select: 'name' }
          });
        socket.emit('message-sent-confirmation', {
          tempId: tempId,
          savedMessage: populatedUserMessage.toObject()
        });

        const aiResponse = await fetch(`http://localhost:${PORT}/api/ai/chat`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            conversationId: conversationId,
            prompt: message,
            senderId: senderId
          })
        });
        
        const aiData = await aiResponse.json();
        if (!aiResponse.ok) throw new Error(aiData.error || 'AI response failed');
        socket.emit('receive-message', aiData.aiMessage);
        
        return; 
      }
      // --- END AI BOT INTERCEPTION ---

      // --- Block Check ---
      if (!isGroupChat) {
        const recipient = await User.findById(to);
        if (recipient && recipient.blockedUsers && recipient.blockedUsers.includes(senderId)) {
          console.warn(`[Message] Blocked: ${senderId} tried to message ${to}`);
          socket.emit('message-send-error', { tempId: tempId, error: "You have been blocked by this user." });
          return;
        }
      }
      // --- End Block Check ---

      const newMessage = new Message({
        conversationId,
        senderId,
        text: message,
        messageType: messageType || 'text', // Will be 'e2e' if encrypted
        fileName: fileName || null,
        fileSize: fileSize || null,
        isGroupChat,
        repliedToMessageId: repliedToMessageId || null
      });
      const savedMessage = await newMessage.save();

      const populatedMessage = await Message.findById(savedMessage._id)
        .populate('senderId', 'name avatarUrl')
        .populate({
          path: 'repliedToMessageId',
          select: 'text senderId messageType fileName',
          populate: { path: 'senderId', select: 'name' }
        });
      
      const populatedObject = populatedMessage.toObject();

      socket.emit('message-sent-confirmation', {
        tempId: tempId,
        savedMessage: populatedObject
      });

      // --- 1. CREATE A CLEAN MESSAGE PREVIEW ---
      let lastMessagePreview = message;
      if (messageType === 'e2e') {
         lastMessagePreview = '🔒 Encrypted Message';
      } else if (messageType === 'image') {
         lastMessagePreview = '📷 Photo';
      } else if (messageType === 'video') {
         lastMessagePreview = '📹 Video';
      } else if (messageType === 'audio') {
         lastMessagePreview = '🎤 Audio';
      } else if (messageType === 'file') {
         lastMessagePreview = `📎 ${fileName || 'File'}`;
      }
      // --- END FIX ---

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
              message,
              messageType // Pass the messageType here
            );
          }
        }
        
        socket.to(conversationId).emit('receive-message', populatedObject);
        await Group.findByIdAndUpdate(conversationId, {
            lastMessage: lastMessagePreview, // <-- 2. USE THE PREVIEW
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
          message,
          messageType // Pass the messageType here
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

  socket.on('start-ghost-session', async (data, callback) => {
    const sharerId = socketUserMap.get(socket.id);
    const { durationInMinutes, recipientId, groupId, conversationId } = data;

    if (!sharerId || !conversationId) return callback({ ok: false, error: 'Missing user or conversation ID.' });

    try {
      let recipientIds = [];
      let messageText = '';

      if (groupId) {
        const group = await Group.findById(groupId).select('members').lean();
        recipientIds = group.members.map(id => id.toString());
        messageText = `shared their live location with the group for ${durationInMinutes} minutes.`;
      } else if (recipientId) {
        recipientIds = [recipientId, sharerId]; 
        messageText = `shared their live location for ${durationInMinutes} minutes.`;
      } else {
        return callback({ ok: false, error: 'Missing recipientId or groupId.' });
      }

      const expiresAt = new Date(Date.now() + durationInMinutes * 60 * 1000);

      const newSession = new GhostSession({
        sharerId,
        recipientIds,
        groupId: groupId || null,
        expiresAt,
        conversationId
      });
      await newSession.save();

      const systemMessage = new Message({
        conversationId,
        senderId: sharerId,
        text: messageText,
        isGroupChat: !!groupId,
        isSystemMessage: true,
        messageType: 'system'
      });
      const savedMsg = await systemMessage.save();
      const populatedMsg = await Message.findById(savedMsg._id)
          .populate('senderId', 'name avatarUrl').lean();

      for (const id of recipientIds) {
        const socketId = userSocketMap.get(id);
        if (socketId) {
          io.to(socketId).emit('receive-message', populatedMsg);
        }
      }
      
      callback({ ok: true });
    } catch (error) {
      console.error('[Ghost Mode] Error starting session:', error);
      callback({ ok: false, error: error.message });
    }
  });

  socket.on('stop-ghost-session', async (data, callback) => {
    const sharerId = socketUserMap.get(socket.id);
    const { conversationId } = data;

    if (!sharerId || !conversationId) return callback({ ok: false, error: 'Missing user or conversation ID.' });

    try {
      const session = await GhostSession.findOneAndDelete({ sharerId, conversationId });
      
      if (!session) {
        return callback({ ok: true, message: 'No active session found.' });
      }

      const systemMessage = new Message({
        conversationId,
        senderId: sharerId,
        text: 'stopped sharing their live location.',
        isGroupChat: !!session.groupId,
        isSystemMessage: true,
        messageType: 'system'
      });
      const savedMsg = await systemMessage.save();
      const populatedMsg = await Message.findById(savedMsg._id)
          .populate('senderId', 'name avatarUrl').lean();

      for (const id of session.recipientIds) {
        const socketId = userSocketMap.get(id.toString());
        if (socketId) {
          io.to(socketId).emit('receive-message', populatedMsg);
        }
      }
      
      callback({ ok: true });
    } catch (error) {
      console.error('[Ghost Mode] Error stopping session:', error);
      callback({ ok: false, error: error.message });
    }
  });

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
          select: 'text senderId messageType fileName',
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
          select: 'text senderId messageType fileName',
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
  
  // --- 3. UPDATE MARK-AS-READ ---
  socket.on('mark-as-read', async ({ conversationId, recipientId }) => {
    try {
      // Use 'await' so we know the DB is updated before notifying the client
      await Message.updateMany(
        { conversationId: conversationId, senderId: recipientId, isRead: false },
        { $set: { isRead: true } }
      );
      
      const senderSocketId = userSocketMap.get(recipientId);
      if (senderSocketId) {
        io.to(senderSocketId).emit('messages-read', { convoId: conversationId });
      }
      
      // Notify the reader (client) that they have read the messages
      // This triggers the ContactsScreen update
      socket.emit('unread-count-updated', {
        conversationId: conversationId,
        unreadCount: 0 
      });

    } catch (error) {
      console.error(`❌ Error on 'mark-as-read':`, error);
    }
  });
  // --- END UPDATE ---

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

  socket.on('join-group-room', ({ groupId }) => {
    console.log(`User ${socket.id} joining group room: ${groupId}`);
    socket.join(groupId);
  });

  socket.on('leave-group-room', ({ groupId }) => {
    console.log(`User ${socket.id} leaving group room: ${groupId}`);
    socket.leave(groupId);
  });

  socket.on('check-status', (recipientId, callback) => {
    const isOnline = userSocketMap.has(recipientId);
    callback({ isOnline, lastSeen: null });
  });

  socket.on('update-location', async (data) => {
    const userId = socketUserMap.get(socket.id);
    if (!userId) return;

    if (activeSafeCircles.has(userId)) {
      const session = activeSafeCircles.get(userId);
      session.lastMoved = Date.now();
      session.lastKnownLocation = data ? { latitude: data.latitude, longitude: data.longitude } : null;
      activeSafeCircles.set(userId, session);

      if (data && session.destination) {
        const distanceToDest = haversine(
          { latitude: data.latitude, longitude: data.longitude },
          { latitude: session.destination.coordinates[1], longitude: session.destination.coordinates[0] }
        ) * 1000; // in meters

        if (distanceToDest < ARRIVAL_THRESHOLD_METERS) {
          console.log(`[Safe Circle] User ${userId} has arrived at destination!`);
          notifyCircleMembers(userId, 'safe-arrival', { message: 'Arrived safely.' });
        }
      }
    }
    
    if (data) {
      const userPrefs = userPreferencesMap.get(userId) || { discoveryRadius: DEFAULT_DISCOVERY_RADIUS_METERS };
      const userDiscoveryRadius = userPrefs.discoveryRadius;
      try {
        const userGeoJsonLocation = { type: "Point", coordinates: [data.longitude, data.latitude] };
        const notesFound = await GeoNote.find({
          location: { $near: { $geometry: userGeoJsonLocation, $maxDistance: userDiscoveryRadius } },
          visibleTo: userId,
          discoveredBy: { $ne: userId }
        }).populate('createdBy', 'name avatarUrl');
        for (const note of notesFound) {
          io.to(socket.id).emit('receive-geo-note', note);
          await GeoNote.updateOne({ _id: note._id }, { $addToSet: { discoveredBy: userId } });
        }
      } catch (err) { console.error(`❌ Error during Geo-Note discovery:`, err); }
      
      try {
        const userGeoJsonLocation = { type: "Point", coordinates: [data.longitude, data.latitude] };
        const dropsFound = await GeoDrop.find({
          location: { $near: { $geometry: userGeoJsonLocation, $maxDistance: userDiscoveryRadius } },
          recipientId: userId,
          isDiscovered: false
        }).populate('createdBy', 'name avatarUrl');
        for (const drop of dropsFound) {
          io.to(socket.id).emit('receive-geo-drop', drop);
          await GeoDrop.updateOne({ _id: drop._id }, { $set: { isDiscovered: true } });
        }
      } catch (err) { console.error(`❌ Error during Geo-Drop discovery:`, err); }
    }

    if (data) {
      const user = await User.findById(userId).select('name avatarUrl');
      if (!user) return; 
      const locationData = {
        location: { latitude: data.latitude, longitude: data.longitude },
        batteryInfo: data.batteryInfo, status: data.status,         
        name: user.name, avatarUrl: user.avatarUrl,
        isOnline: true, lastSeen: null
      };
      userLocationMap.set(userId, locationData);
      broadcastToContacts(userId, 'location-update', { userId, ...locationData });
    } else {
      if (userLocationMap.has(userId)) {
          const existingData = userLocationMap.get(userId);
          existingData.isOnline = false;
          existingData.lastSeen = new Date();
          userLocationMap.set(userId, existingData);
          broadcastToContacts(userId, 'location-update', { userId, ...existingData });
      }
    }

    if (data) {
      const recipientSocketIds = await findActiveGhostRecipients(userId);
      if (recipientSocketIds.size > 0) {
        const ghostData = {
          userId: userId,
          location: { latitude: data.latitude, longitude: data.longitude }
        };
        for (const socketId of recipientSocketIds) {
          if (socketId !== socket.id) { 
            io.to(socketId).emit('ghost-location-update', ghostData);
          }
        }
      }
    }
  });

  socket.on('update-battery', async (batteryInfo) => {
    const userId = socketUserMap.get(socket.id);
    if (!userId || !userLocationMap.has(userId)) return;
    const existingData = userLocationMap.get(userId);
    existingData.batteryInfo = batteryInfo;
    userLocationMap.set(userId, existingData);
    broadcastToContacts(userId, 'location-update', { userId, ...existingData });
  });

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

  socket.on('update-user-info', async ({ name, avatarUrl, status, discoveryRadius }) => {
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
    
    if (discoveryRadius !== undefined) {
      if (userPreferencesMap.has(userId)) {
        const prefs = userPreferencesMap.get(userId);
        prefs.discoveryRadius = discoveryRadius;
        userPreferencesMap.set(userId, prefs);
      } else {
        userPreferencesMap.set(userId, { discoveryRadius: discoveryRadius });
      }
      console.log(`[Prefs] Updated discovery radius for ${userId} to ${discoveryRadius}m`);
    }
  });

  socket.on('notify-safecircle-members', async ({ members, sessionData }) => {
    const creatorId = socketUserMap.get(socket.id);
    if (!creatorId) return;
    const creator = await User.findById(creatorId).select('name avatarUrl').lean();
    if (!creator) return;
    const notificationPayload = { ...sessionData, createdBy: creator };
    console.log(`[Safe Circle] Notifying ${members.length} members for session ${sessionData.sessionId}`);
    for (const memberId of members) {
      const memberSocketId = userSocketMap.get(memberId.toString());
      if (memberSocketId) {
        console.log(`[Safe Circle] ...sending to online member ${memberId}`);
        io.to(memberSocketId).emit('added-to-safecircle', notificationPayload);
      } else {
        console.log(`[Safe Circle] ...member ${memberId} is offline.`);
        // TODO: Send push notification
      }
    }
  });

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

  socket.on('disconnect', () => {
    console.log(`🔌 User disconnected: ${socket.id}`);
    const userId = socketUserMap.get(socket.id);

    if (userId && activeSafeCircles.has(userId)) {
      const session = activeSafeCircles.get(userId);
      const lastKnownLocation = session.lastKnownLocation || (userLocationMap.has(userId) ? userLocationMap.get(userId).location : null);
      console.warn(`[Safe Circle] ALERT: Monitored user ${userId} disconnected! Notifying members.`);
      notifyCircleMembers(userId, 'user-disconnect', {
        lastKnownLocation: lastKnownLocation
      });
    }

    if (userId) {
      userSocketMap.delete(userId);
      socketUserMap.delete(socket.id);
      userPreferencesMap.delete(userId);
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

// --- Push Notification Function ---
const sendPushNotifications = async (userIds, title, subtitle, body, messageType = 'text') => {
    const users = await User.find({ _id: { $in: userIds } }).select('pushToken');
    const messages = [];

    let messageBody = body;
    if (messageType === 'image') messageBody = '📷 Photo';
    else if (messageType === 'video') messageBody = '📹 Video';
    else if (messageType === 'audio') messageBody = '🎤 Audio';
    else if (messageType === 'file') messageBody = '📎 File';
    // --- THIS IS THE FIX FOR NOTIFICATIONS ---
    else if (messageType === 'e2e') messageBody = '🔒 Encrypted Message';
    // --- END FIX ---
    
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
mongoose.connect(process.env.MONGO_URI)
  .then(() => {
    console.log("🚀 Connected to MongoDB");
    server.listen(PORT, '0.0.0.0', () => {
      console.log(`📡 Server running on http://0.0.0.0:${PORT}`);
      
      // Start Safe Circle Inactivity Checker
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
    });
  })
  .catch((err) => {
    console.error("❌ Failed to connect to MongoDB", err);
    process.exit(1);
  });