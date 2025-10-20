// comrade-server/routes/users.js
const express = require('express');
const router = express.Router();
const User = require('../models/User'); // Ensure User model is imported

// --- Find users already registered based on phone numbers ---
// (This route remains unchanged)
router.post('/find', async (req, res) => {
  try {
    const { phoneNumbers } = req.body;
    // Basic validation
    if (!phoneNumbers || !Array.isArray(phoneNumbers)) {
      return res.status(400).json({ error: "Invalid input: phoneNumbers array is required." });
    }
    // Sanitize phone numbers (remove non-digits, handle potential '+' if needed)
    const sanitizedNumbers = phoneNumbers.map(num => num.replace(/\D/g, ''));

    // Find users whose phone number is in the provided list
    const users = await User.find({
      phoneNumber: { $in: sanitizedNumbers }
    }).select('name phoneNumber avatarUrl'); // Select fields to return

    res.status(200).json(users);
  } catch (err) {
    console.error("Error in /users/find:", err);
    res.status(500).json({ error: "Failed to find users", details: err.message });
  }
});

// --- Update user profile ---
// (This route remains unchanged)
router.put('/:userId', async (req, res) => {
    // ... (existing update logic) ...
     try {
         const { userId } = req.params;
         const { name, status, avatarUrl } = req.body;
         const updatedFields = {};
         if (name !== undefined) updatedFields.name = name;
         if (status !== undefined) updatedFields.status = status;
         if (avatarUrl !== undefined) updatedFields.avatarUrl = avatarUrl;

         const updatedUser = await User.findByIdAndUpdate(
             userId,
             { $set: updatedFields },
             { new: true, runValidators: true } // Return the updated document and run schema validators
         ).select('-password'); // Exclude password from the returned object

         if (!updatedUser) {
             return res.status(404).json({ error: 'User not found' });
         }
         res.status(200).json(updatedUser);
     } catch (err) {
         console.error("Error updating user:", err);
         res.status(500).json({ error: 'Failed to update user profile', details: err.message });
     }
});

// --- NEW: Search for users by name or phone number ---
router.get('/search', async (req, res) => {
    const { query, currentUserId } = req.query; // Get search query and current user's ID from query parameters

    // Basic validation
    if (!query || query.trim().length < 2) { // Require at least 2 characters to search
        return res.status(400).json({ error: "Search query must be at least 2 characters long." });
    }
    if (!currentUserId) {
         return res.status(400).json({ error: "Current user ID is required for search." });
    }

    try {
        const trimmedQuery = query.trim();
        // Create a regex for case-insensitive partial matching
        const searchRegex = new RegExp(trimmedQuery, 'i');

        // Search in 'name' OR 'phoneNumber' fields
        const users = await User.find({
            _id: { $ne: currentUserId }, // Exclude the current user from results
            $or: [
                { name: searchRegex },
                { phoneNumber: searchRegex } // Search phone number as well
            ]
        })
        .select('name phoneNumber avatarUrl') // Select fields to return
        .limit(20); // Limit results for performance

        console.log(`[User Search] Query: "${trimmedQuery}", Found: ${users.length} users.`);
        res.status(200).json(users);

    } catch (err) {
        console.error("Error in /users/search:", err);
        res.status(500).json({ error: "Failed to search users", details: err.message });
    }
});
// --- END NEW ROUTE ---

module.exports = router;