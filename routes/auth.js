// comrade-server/routes/auth.js
const router = require('express').Router();
const User = require('../models/User');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');

// --- SIGNUP ENDPOINT ---
router.post('/signup', async (req, res) => {
  try {
    const existingUser = await User.findOne({ phoneNumber: req.body.phoneNumber });
    if (existingUser) {
      return res.status(400).json("A user with this phone number already exists.");
    }
    const salt = await bcrypt.genSalt(10);
    const hashedPassword = await bcrypt.hash(req.body.password, salt);
    const newUser = new User({
      name: req.body.name,
      phoneNumber: req.body.phoneNumber,
      password: hashedPassword,
    });
    const user = await newUser.save();
    res.status(201).json(user);
  } catch (err) {
    res.status(500).json(err);
  }
});

// --- LOGIN ENDPOINT ---
router.post('/login', async (req, res) => {
  try {
    const user = await User.findOne({ phoneNumber: req.body.phoneNumber });
    if (!user) {
      return res.status(404).json("User not found.");
    }
    const validPassword = await bcrypt.compare(req.body.password, user.password);
    if (!validPassword) {
      return res.status(400).json("Wrong password.");
    }
    
    // Creates the token using the secure variable from your .env file
    const token = jwt.sign({ id: user._id }, process.env.JWT_SECRET); 

    const { password, ...otherDetails } = user._doc;
    
    res.status(200).json({ ...otherDetails, token });
  } catch (err) {
    res.status(500).json(err);
  }
});
// --- NEW: CHANGE PASSWORD ENDPOINT ---
router.post('/change-password', async (req, res) => {
  const { userId, currentPassword, newPassword } = req.body;

  if (!userId || !currentPassword || !newPassword) {
    return res.status(400).json({ error: 'Missing required fields.' });
  }

  try {
    // 1. Find the user
    const user = await User.findById(userId);
    if (!user) {
      return res.status(404).json({ error: 'User not found.' });
    }

    // 2. Check if the current password is correct
    const validPassword = await bcrypt.compare(currentPassword, user.password);
    if (!validPassword) {
      return res.status(401).json({ error: 'Incorrect current password.' });
    }

    // 3. Hash the new password
    const salt = await bcrypt.genSalt(10);
    const hashedNewPassword = await bcrypt.hash(newPassword, salt);

    // 4. Save the new password
    user.password = hashedNewPassword;
    await user.save();

    res.status(200).json({ message: 'Password changed successfully.' });

  } catch (err) {
    console.error("Error in /change-password:", err);
    res.status(500).json({ error: 'Server error while changing password.' });
  }
});
// --- END NEW ---

module.exports = router;