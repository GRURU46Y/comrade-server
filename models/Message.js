// comrade-server/models/Message.js
const mongoose = require('mongoose');

const reactionSchema = new mongoose.Schema({
  emoji: {
    type: String,
    required: true,
  },
  userId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true,
  }
});

const messageSchema = new mongoose.Schema({
  conversationId: {
    type: String,
    required: true,
  },
  senderId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true,
  },
  text: { // For 'text'/'e2e', this is the message. For media/files, this is the URL.
    type: String,
    required: true,
  },
  
  // --- UPDATED: Added 'file' and 'e2e' types ---
  messageType: {
    type: String,
    default: 'text',
    // 'e2e' is for encrypted text, 'file' is for documents
    enum: ['text', 'image', 'video', 'audio', 'file', 'system', 'e2e'], 
  },
  // --- END UPDATED ---

  // --- NEW FIELDS for file handling ---
  fileName: {
    type: String,
    default: null,
  },
  fileSize: {
    type: Number, // Stored in bytes
    default: null,
  },
  // --- END NEW FIELDS ---

  isRead: {
    type: Boolean,
    default: false,
  },
  isGroupChat: {
    type: Boolean,
    default: false,
  },
  repliedToMessageId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Message',
    default: null,
  },
  isEdited: {
    type: Boolean,
    default: false,
  },
  reactions: [reactionSchema],
  
  isSystemMessage: {
    type: Boolean,
    default: false,
  }
}, { timestamps: true });

messageSchema.pre('save', function(next) {
  if (this.isSystemMessage && this.messageType !== 'system') {
    this.messageType = 'system';
  }
  next();
});

const Message = mongoose.model('Message', messageSchema);
module.exports = Message;