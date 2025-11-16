// comrade-server/routes/geoDrops.js
const express = require('express');
const router = express.Router();
const GeoDrop = require('../models/GeoDrop');
const User = require('../models/User');

/**
 * @route   POST /api/geodrops
 * @desc    Create a new Encrypted Geo-Drop
 */
router.post('/', async (req, res) => {
  const { createdBy, recipientId, location, encryptedUrl } = req.body;

  if (!createdBy || !recipientId || !location || !encryptedUrl) {
    return res.status(400).json({ error: 'Missing required fields.' });
  }
  if (!location.latitude || !location.longitude) {
    return res.status(400).json({ error: 'Invalid location format.' });
  }

  try {
    const creator = await User.findById(createdBy).select('contacts');
    // Security check: Ensure recipient is a contact (optional but recommended)
    if (!creator) { // || !creator.contacts.includes(recipientId)
      return res.status(403).json({ error: 'Invalid creator.' });
    }

    const geoJsonLocation = {
      type: 'Point',
      coordinates: [location.longitude, location.latitude]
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
 * @desc    Get all Geo-Drops created BY a specific user
 */
router.get('/my-drops/:userId', async (req, res) => {
  const { userId } = req.params;

  try {
    const myDrops = await GeoDrop.find({ createdBy: userId })
      .populate('recipientId', 'name avatarUrl')
      .sort({ createdAt: -1 });

    res.status(200).json(myDrops);
  } catch (error) {
    console.error('Error fetching my drops:', error);
    res.status(500).json({ error: 'Failed to fetch drops.' });
  }
});

/**
 * @route   DELETE /api/geodrops/:dropId
 * @desc    Delete a specific Geo-Drop
 */
router.delete('/:dropId', async (req, res) => {
  try {
    const drop = await GeoDrop.findByIdAndDelete(req.params.dropId);
    if (!drop) {
      return res.status(404).json({ error: "Drop not found." });
    }
    res.status(200).json({ message: "Drop deleted successfully." });
  } catch (err) {
    console.error("Error deleting drop:", err);
    res.status(500).json({ error: "Failed to delete drop." });
  }
});

module.exports = router;