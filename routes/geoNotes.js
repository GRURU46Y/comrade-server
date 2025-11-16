// comrade-server/routes/geoNotes.js
const express = require('express');
const router = express.Router();
const GeoNote = require('../models/GeoNote');
const User = require('../models/User');
const mongoose = require('mongoose');

/**
 * @route   POST /api/geonotes
 * @desc    Create a new Geo-Note
 * @access  Private
 */
router.post('/', async (req, res) => {
  const { createdBy, visibleTo, location, message } = req.body;

  // --- Validation ---
  if (!createdBy || !visibleTo || !location || !message) {
    return res.status(400).json({ error: 'Missing required fields.' });
  }
  if (!location.latitude || !location.longitude) {
    return res.status(400).json({ error: 'Invalid location format.' });
  }
  if (!Array.isArray(visibleTo)) {
    return res.status(400).json({ error: 'visibleTo must be an array of user IDs.' });
  }

  try {
    // Verify the creator exists
    const creator = await User.findById(createdBy);
    if (!creator) {
      return res.status(404).json({ error: 'Creator user not found.' });
    }

    // Format the location into GeoJSON
    const geoJsonLocation = {
      type: 'Point',
      coordinates: [location.longitude, location.latitude]
    };

    const newGeoNote = new GeoNote({
      createdBy,
      visibleTo,
      location: geoJsonLocation,
      message,
      discoveredBy: [] 
    });

    const savedNote = await newGeoNote.save();
    res.status(201).json(savedNote);

  } catch (error) {
    console.error('❌ Error creating Geo-Note:', error);
    res.status(500).json({ error: 'Server error while creating Geo-Note.' });
  }
});

/**
 * @route   GET /api/geonotes/my-notes/:userId
 * @desc    Get all Geo-Notes created by a specific user
 */
router.get('/my-notes/:userId', async (req, res) => {
  const { userId } = req.params;

  try {
    const myNotes = await GeoNote.find({ createdBy: userId })
      .populate('visibleTo', 'name avatarUrl')
      .populate('discoveredBy', 'name avatarUrl')
      .sort({ createdAt: -1 });

    res.status(200).json(myNotes);
  } catch (error) {
    console.error('Error fetching my notes:', error);
    res.status(500).json({ error: 'Failed to fetch notes.' });
  }
});

/**
 * @route   DELETE /api/geonotes/:noteId
 * @desc    Delete a specific Geo-Note
 */
router.delete('/:noteId', async (req, res) => {
  try {
    const note = await GeoNote.findByIdAndDelete(req.params.noteId);
    if (!note) {
      return res.status(404).json({ error: "Note not found." });
    }
    res.status(200).json({ message: "Note deleted successfully." });
  } catch (err) {
    console.error("Error deleting note:", err);
    res.status(500).json({ error: "Failed to delete note." });
  }
});

module.exports = router;