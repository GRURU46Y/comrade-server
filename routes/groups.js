// comrade-server/routes/groups.js
const express = require('express');
const router = express.Router();
const Group = require('../models/Group');

// --- Create a new group ---
router.post('/create', async (req, res) => {
  try {
    const { name, members, createdBy, avatarUrl } = req.body;
    
    if (!members.includes(createdBy)) {
      members.push(createdBy);
    }

    const newGroup = new Group({
      name,
      members,
      createdBy,
      avatarUrl: avatarUrl || undefined
    });

    const savedGroup = await newGroup.save();
    res.status(201).json(savedGroup);
  } catch (err) {
    res.status(500).json({ error: "Failed to create group", details: err.message });
  }
});

// --- Get all groups for a specific user ---
router.get('/my-groups/:userId', async (req, res) => {
  try {
    const { userId } = req.params;
    const groups = await Group.find({ members: userId })
      .populate('members', 'name avatarUrl') // <-- Populate members for the list
      .sort({ lastMessageTime: -1 });
      
    res.status(200).json(groups);
  } catch (err) {
    res.status(500).json({ error: "Failed to fetch groups", details: err.message });
  }
});

// --- NEW: Get details for a single group ---
router.get('/:groupId', async (req, res) => {
  try {
    const { groupId } = req.params;
    const group = await Group.findById(groupId)
      .populate('members', 'name avatarUrl phoneNumber') // <-- Get full member info
      .populate('createdBy', 'name'); // <-- Get creator's name
      
    if (!group) {
      return res.status(404).json({ error: "Group not found" });
    }
    res.status(200).json(group);
  } catch (err) {
    res.status(500).json({ error: "Failed to fetch group details" });
  }
});

// --- NEW: Leave a group ---
router.post('/:groupId/leave', async (req, res) => {
  try {
    const { groupId } = req.params;
    const { userId } = req.body; // User ID of the person leaving

    const group = await Group.findById(groupId);
    if (!group) {
      return res.status(404).json({ error: "Group not found" });
    }

    // Pull the user from the members array
    await Group.updateOne(
      { _id: groupId },
      { $pull: { members: userId } }
    );
    
    // Optional: If the creator leaves, re-assign creator?
    // Optional: If last member leaves, delete group?
    // For now, we just let them leave.

    res.status(200).json({ message: "Successfully left group" });
  } catch (err) {
    res.status(500).json({ error: "Failed to leave group" });
  }
});
// ... (inside comrade-server/routes/groups.js)

// --- NEW: Update Group Details (Name/Avatar) ---
router.put('/:groupId', async (req, res) => {
    const { groupId } = req.params;
    const { name, avatarUrl, requestedByUserId } = req.body;

    try {
        const group = await Group.findById(groupId);
        if (!group) {
            return res.status(404).json({ error: "Group not found." });
        }

        // --- Security Check: Only the creator can edit ---
        if (group.createdBy.toString() !== requestedByUserId) {
            return res.status(403).json({ error: "Only the group admin can edit this group." });
        }

        // Update fields if they were provided
        if (name) group.name = name;
        if (avatarUrl) group.avatarUrl = avatarUrl;
        
        const updatedGroup = await group.save();
        
        // TODO: Send a socket event to all group members to inform them of the update
        // io.to(groupId).emit('group-updated', { groupId, newName: updatedGroup.name, newAvatar: updatedGroup.avatarUrl });

        res.status(200).json(updatedGroup);

    } catch (err) {
        console.error("Error updating group:", err);
        res.status(500).json({ error: "Failed to update group details", details: err.message });
    }
});
// --- END NEW ---

module.exports = router;