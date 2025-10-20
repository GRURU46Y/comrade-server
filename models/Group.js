// comrade-server/models/Group.js
const mongoose = require('mongoose');

const groupSchema = new mongoose.Schema({
  name: {
    type: String,
    required: true,
  },
  members: [{
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User'
  }],
  createdBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true,
  },
  avatarUrl: {
    type: String,
    default: 'https://www.gravatar.com/avatar/?d=mp' // A default group icon
  },
  lastMessage: {
    type: String,
    default: "No messages yet."
  },
  lastMessageTime: {
    type: Date,
    default: Date.now
  }
}, { timestamps: true });

const Group = mongoose.model('Group', groupSchema);
module.exports = Group;