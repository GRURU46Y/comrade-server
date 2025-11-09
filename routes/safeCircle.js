// comrade-server/routes/safeCircle.js
const express = require('express');
const router = express.Router();
const SafeCircle = require('../models/SafeCircle');
const mongoose = require('mongoose');

/**
 * @route   POST /api/safecircle
 * @desc    Start a new Safe Circle session
 * @access  Private (assumed to be protected by auth middleware later)
 *
 * @body    {
 * "createdBy": "userId",
 * "members": ["friendId1", "friendId2"],
 * "destination": { "latitude": 12.34, "longitude": 56.78 }
 * }
 */
router.post('/', async (req, res) => {
  const { createdBy, members, destination } = req.body;

  // --- Validation ---
  if (!createdBy || !members || !destination) {
    return res.status(400).json({ error: 'Missing required fields: createdBy, members, or destination.' });
  }
  if (!destination.latitude || !destination.longitude) {
    return res.status(400).json({ error: 'Invalid destination format. Expected { latitude, longitude }.' });
  }
  if (!Array.isArray(members) || members.length === 0) {
    return res.status(400).json({ error: 'Members must be an array with at least one friend.' });
  }

  try {
    // 1. Format the destination into the GeoJSONPoint format for the database
    const destinationPoint = {
      type: 'Point',
      coordinates: [destination.longitude, destination.latitude] // GeoJSON is [longitude, latitude]
    };

    // 2. Create the new Safe Circle session
    const newSafeCircle = new SafeCircle({
      createdBy,
      members,
      destination: destinationPoint,
      isActive: true,
      // expiresAt is set by default in the model
    });

    // 3. Save it to the database
    const savedSession = await newSafeCircle.save();

    // 4. (Optional) TODO: We should also emit a socket event here
    // to the members' sockets to let them know they've been
    // added to a monitoring session.
    // For now, we'll just return the session data.

    res.status(201).json(savedSession);

  } catch (error) {
    console.error('❌ Error creating Safe Circle:', error);
    res.status(500).json({ error: 'Server error while starting Safe Circle.' });
  }
});

module.exports = router;