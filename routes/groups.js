// comrade-server/routes/groups.js
const express = require('express');
const router = express.Router();
const Group = require('../models/Group');

// --- 1. Create a new group ---
router.post('/create', async (req, res) => {
  try {
    const { name, members, createdBy, avatarUrl } = req.body;
    
    // Ensure the creator is part of the members list
    if (!members.includes(createdBy)) {
      members.push(createdBy);
    }

    const newGroup = new Group({
      name,
      members,
      createdBy,
      avatarUrl: avatarUrl || 'https://www.gravatar.com/avatar/?d=mp'
    });

    const savedGroup = await newGroup.save();
    res.status(201).json(savedGroup);
  } catch (err) {
    console.error("Error creating group:", err);
    res.status(500).json({ error: "Failed to create group", details: err.message });
  }
});

// --- 2. Get all groups for a specific user ---
router.get('/my-groups/:userId', async (req, res) => {
  try {
    const { userId } = req.params;
    // Find groups where the user's ID is in the members array
    const groups = await Group.find({ members: userId })
      .populate('members', 'name avatarUrl') // Populate members for the list UI
      .sort({ lastMessageTime: -1 });
      
    res.status(200).json(groups);
  } catch (err) {
    console.error("Error fetching groups:", err);
    res.status(500).json({ error: "Failed to fetch groups", details: err.message });
  }
});

// --- 3. Get Single Group Details ---
router.get('/:groupId', async (req, res) => {
  try {
    const group = await Group.findById(req.params.groupId)
      .populate('members', 'name avatarUrl phoneNumber') // Get full member details
      .populate('createdBy', 'name'); // Get admin name
      
    if (!group) {
        return res.status(404).json({ error: "Group not found" });
    }
    res.status(200).json(group);
  } catch (err) {
    res.status(500).json({ error: "Failed to fetch group details" });
  }
});

// --- 4. Update Group Details (Name/Avatar) - Admin Only ---
router.put('/:groupId', async (req, res) => {
    const { groupId } = req.params;
    const { name, avatarUrl, requestedByUserId } = req.body;

    try {
        const group = await Group.findById(groupId);
        if (!group) {
            return res.status(404).json({ error: "Group not found." });
        }

        // Security Check: Only the creator/admin can edit
        if (group.createdBy.toString() !== requestedByUserId) {
            return res.status(403).json({ error: "Only the group admin can edit this group." });
        }

        // Update fields if they were provided
        if (name) group.name = name;
        if (avatarUrl) group.avatarUrl = avatarUrl;
        
        const updatedGroup = await group.save();
        
        res.status(200).json(updatedGroup);

    } catch (err) {
        console.error("Error updating group:", err);
        res.status(500).json({ error: "Failed to update group." });
    }
});

// --- 5. Leave Group ---
router.post('/:groupId/leave', async (req, res) => {
  try {
    const { userId } = req.body;
    const group = await Group.findById(req.params.groupId);
    
    if (!group) return res.status(404).json({ error: "Group not found" });

    // Remove the user from the members array
    group.members = group.members.filter(member => member.toString() !== userId);
    
    // If no members left, delete the group (cleanup)
    if (group.members.length === 0) {
        await Group.findByIdAndDelete(req.params.groupId);
        return res.status(200).json({ message: "Group deleted (empty)" });
    }

    await group.save();
    res.status(200).json({ message: "Successfully left group" });
  } catch (err) {
    res.status(500).json({ error: "Failed to leave group" });
  }
});

// --- 6. Remove Member (Admin Only) ---
router.post('/:groupId/remove', async (req, res) => {
    const { groupId } = req.params;
    const { adminId, memberId } = req.body;

    try {
        const group = await Group.findById(groupId);
        if (!group) {
            return res.status(404).json({ error: "Group not found." });
        }

        // Security Check: Only admin can remove
        if (group.createdBy.toString() !== adminId) {
            return res.status(403).json({ error: "Only the group admin can remove members." });
        }

        // Prevent admin from removing themselves
        if (adminId === memberId) {
            return res.status(400).json({ error: "Admin cannot remove themselves." });
        }

        // Remove the member
        group.members = group.members.filter(member => member.toString() !== memberId);
        await group.save();

        // Populate members to return the updated list immediately
        const updatedGroup = await Group.findById(groupId).populate('members', 'name avatarUrl phoneNumber');

        res.status(200).json(updatedGroup);

    } catch (err) {
        console.error("Error removing member:", err);
        res.status(500).json({ error: "Failed to remove member." });
    }
});

// --- 7. Add Members (Admin Only) ---
router.post('/:groupId/add', async (req, res) => {
    const { groupId } = req.params;
    const { adminId, newMemberIds } = req.body; // Expecting array of IDs

    try {
        const group = await Group.findById(groupId);
        if (!group) return res.status(404).json({ error: "Group not found." });

        // Security Check
        if (group.createdBy.toString() !== adminId) {
            return res.status(403).json({ error: "Only the group admin can add members." });
        }

        if (!Array.isArray(newMemberIds) || newMemberIds.length === 0) {
            return res.status(400).json({ error: "No new members provided." });
        }

        // Filter out users who are ALREADY members
        const currentMemberIds = group.members.map(m => m.toString());
        const distinctNewMembers = newMemberIds.filter(id => !currentMemberIds.includes(id));

        if (distinctNewMembers.length === 0) {
            return res.status(400).json({ error: "Selected users are already in the group." });
        }

        // Add new members
        group.members.push(...distinctNewMembers);
        await group.save();

        // Return full group details
        const updatedGroup = await Group.findById(groupId)
            .populate('members', 'name avatarUrl phoneNumber')
            .populate('createdBy', 'name');

        res.status(200).json(updatedGroup);

    } catch (err) {
        console.error("Error adding members:", err);
        res.status(500).json({ error: "Failed to add members." });
    }
});

module.exports = router;