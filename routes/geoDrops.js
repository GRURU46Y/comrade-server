// comrade-server/routes/geoDrops.js
const express = require('express');
const router = express.Router();
const GeoDrop = require('../models/GeoDrop');
const User = require('../models/User'); // We need this to verify contacts

/**
 * @route   POST /api/geodrops
 * @desc    Create a new Encrypted Geo-Drop
 * @access  Private
 *
 * @body    {
 * "createdBy": "userId",
 * "recipientId": "friendId",
 * "location": { "latitude": 12.34, "longitude": 56.78 },
 * "encryptedUrl": "https://res.cloudinary.com/..."
 * }
 */
router.post('/', async (req, res) => {
  const { createdBy, recipientId, location, encryptedUrl } = req.body;

  // --- Validation ---
  if (!createdBy || !recipientId || !location || !encryptedUrl) {
    return res.status(400).json({ error: 'Missing required fields.' });
  }
  if (!location.latitude || !location.longitude) {
    return res.status(400).json({ error: 'Invalid location format.' });
  }

  try {
    // --- Security Check ---
    // Verify that the recipient is actually a contact of the creator.
    const creator = await User.findById(createdBy).select('contacts');
    if (!creator || !creator.contacts.includes(recipientId)) {
      return res.status(403).json({ error: 'Recipient is not in your contact list.' });
    }

    // Format the location into the GeoJSONPoint format
    const geoJsonLocation = {
      type: 'Point',
      coordinates: [location.longitude, location.latitude] // GeoJSON is [longitude, latitude]
    };

    const newGeoDrop = new GeoDrop({
      createdBy,
      recipientId,
      location: geoJsonLocation,
      encryptedUrl,
      isDiscovered: false
    });

    const savedDrop = await newGeoDrop.save();
    res.status(201).json(savedDrop);

  } catch (error) {
    console.error('❌ Error creating Geo-Drop:', error);
    res.status(500).json({ error: 'Server error while creating Geo-Drop.' });
  }
});

/**
 * @route   GET /api/geodrops/my-drops/:userId
 * @desc    Get all Geo-Drops created *by* a specific user
 * @access  Private
 */
router.get('/my-drops/:userId', async (req, res) => {
  const { userId } = req.params;

  try {
    // Find all drops created by this user
    const myDrops = await GeoDrop.find({ createdBy: userId })
      .populate('recipientId', 'name avatarUrl') // Show who it's for
      .sort({ createdAt: -1 });

    res.status(200).json(myDrops);

  } catch (error) {
    console.error(`❌ Error fetching Geo-Drops for user ${userId}:`, error);
    res.status(500).json({ error: 'Server error while fetching drops.' });
  }
});

module.exports = router;