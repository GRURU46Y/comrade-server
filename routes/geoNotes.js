// comrade-server/routes/geoNotes.js
const express = require('express'); // <-- THIS WAS THE FIX
const router = express.Router();
const GeoNote = require('../models/GeoNote');
const User = require('../models/User'); // We'll need this to verify contacts
const mongoose = require('mongoose');

/**
 * @route   POST /api/geonotes
 * @desc    Create a new Geo-Note
 * @access  Private
 *
 * @body    {
 * "createdBy": "userId",
 * "visibleTo": ["friendId1", "friendId2"],
 * "location": { "latitude": 12.34, "longitude": 56.78 },
 * "message": "This is a cool spot!"
 * }
 */
router.post('/', async (req, res) => {
  const { createdBy, visibleTo, location, message } = req.body;

  // --- Validation ---
  if (!createdBy || !visibleTo || !location || !message) {
    return res.status(400).json({ error: 'Missing required fields: createdBy, visibleTo, location, or message.' });
  }
  if (!location.latitude || !location.longitude) {
    return res.status(400).json({ error: 'Invalid location format. Expected { latitude, longitude }.' });
  }
  if (!Array.isArray(visibleTo)) {
    return res.status(400).json({ error: 'visibleTo must be an array of user IDs.' });
  }

  try {
    // Optional but recommended: Verify that the creator is only adding their own contacts
    const creator = await User.findById(createdBy).select('contacts');
    if (creator) {
      const contactSet = new Set(creator.contacts.map(id => id.toString()));
      for (const friendId of visibleTo) {
        if (!contactSet.has(friendId)) {
          return res.status(403).json({ error: `You can only share notes with your own contacts. User ${friendId} is not a contact.` });
        }
      }
    }

    // Format the location into the GeoJSONPoint format
    const geoJsonLocation = {
      type: 'Point',
      coordinates: [location.longitude, location.latitude] // GeoJSON is [longitude, latitude]
    };

    const newGeoNote = new GeoNote({
      createdBy,
      visibleTo,
      location: geoJsonLocation,
      message,
      discoveredBy: [] // Start with an empty array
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
 * @access  Private
 */
router.get('/my-notes/:userId', async (req, res) => {
  const { userId } = req.params;

  try {
    // Find all notes created by this user
    const myNotes = await GeoNote.find({ createdBy: userId })
      .populate('visibleTo', 'name avatarUrl') // Show who can see the note
      .populate('discoveredBy', 'name avatarUrl') // Show who has found it
      .sort({ createdAt: -1 });

    res.status(200).json(myNotes);

  } catch (error) {
    console.error(`❌ Error fetching Geo-Notes for user ${userId}:`, error);
    res.status(500).json({ error: 'Server error while fetching notes.' });
  }
});

module.exports = router;