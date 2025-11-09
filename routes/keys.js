// comrade-server/routes/keys.js
const router = require('express').Router();
const Key = require('../models/Key'); // <-- 1. Use the new 'Key' model
const mongoose = require('mongoose');

// --- Publish a user's single public key ---
router.post('/:userId', async (req, res) => {
  const { userId } = req.params;
  const { publicKey } = req.body; // Expecting { "publicKey": "..." }

  if (!publicKey) {
    return res.status(400).json({ error: "publicKey is required." });
  }

  try {
    // Find and update (or create) the key for this user
    const updatedKey = await Key.findOneAndUpdate(
      { userId: new mongoose.Types.ObjectId(userId) }, // Find by userId
      { publicKey: publicKey }, // Set the new public key
      { upsert: true, new: true } // Create if it doesn't exist
    );
    
    res.status(201).json({ message: "Key published.", key: updatedKey });
  } catch (err) { 
    console.error("Error publishing key:", err);
    res.status(500).json(err); 
  }
});

// --- Fetch a user's public key ---
router.get('/:userId', async (req, res) => {
  const { userId } = req.params;

  try {
    const keyDoc = await Key.findOne({ userId: new mongoose.Types.ObjectId(userId) });
    
    if (!keyDoc) {
      // This is the 404 error you are seeing.
      // It will be fixed once the user logs in (from LoginScreen.js)
      // and their key is published via the POST route above.
      return res.status(404).json({ error: "Key bundle not found for this user." });
    }

    // Send back the simple key object
    res.status(200).json({ 
        userId: keyDoc.userId,
        publicKey: keyDoc.publicKey
    });
  } catch (err) { 
    console.error("Error fetching key:", err);
    res.status(500).json(err); 
  }
});

module.exports = router;