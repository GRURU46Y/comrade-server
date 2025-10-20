// comrade-server/routes/keys.js
const router = require('express').Router();
const KeyBundle = require('../models/KeyBundle');

// Publish keys (usually done once after registration/login)
router.post('/:userId', async (req, res) => {
  try {
    // Replace existing bundle if any
    await KeyBundle.findOneAndReplace({ userId: req.params.userId }, req.body, { upsert: true });
    res.status(200).json("Keys published.");
  } catch (err) { res.status(500).json(err); }
});

// Fetch keys to start a session (consumes one pre-key)
router.get('/:userId', async (req, res) => {
  try {
    const keyBundle = await KeyBundle.findOne({ userId: req.params.userId });
    if (!keyBundle || keyBundle.oneTimePreKeys.length === 0) {
      return res.status(404).json("Key bundle not found or unavailable.");
    }
    // Take one key
    const oneTimePreKey = keyBundle.oneTimePreKeys.pop();
    await keyBundle.save(); // Save the reduced array

    res.status(200).json({ // Send necessary public keys
        userId: keyBundle.userId,
        registrationId: keyBundle.registrationId,
        identityKey: keyBundle.identityKey,
        signedPreKey: keyBundle.signedPreKey,
        oneTimePreKey: oneTimePreKey,
    });
  } catch (err) { res.status(500).json(err); }
});

module.exports = router;