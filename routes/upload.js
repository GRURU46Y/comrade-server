// comrade-server/routes/upload.js
require('dotenv').config();
const express = require('express');
const router = express.Router();
const cloudinary = require('cloudinary').v2;
const multer = require('multer');

// Configure Cloudinary
cloudinary.config({ 
  cloud_name: process.env.CLOUDINARY_CLOUD_NAME, 
  api_key: process.env.CLOUDINARY_API_KEY, 
  api_secret: process.env.CLOUDINARY_API_SECRET
});

if (!process.env.CLOUDINARY_CLOUD_NAME) {
    console.error("❌ FATAL ERROR: Cloudinary credentials missing in .env file.");
}

// Configure Multer (Memory Storage)
const storage = multer.memoryStorage();
const upload = multer({
    storage: storage,
    limits: { fileSize: 25 * 1024 * 1024 }, // Limit to 25MB
    // Note: No fileFilter means we accept all file types (PDF, Doc, Zip, etc.)
});

// --- FILE UPLOAD ENDPOINT ---
router.post('/', upload.single('file'), (req, res) => {
  if (!req.file) {
    return res.status(400).json({ error: 'No file uploaded.' });
  }

  console.log(`[Upload] Received ${req.file.mimetype} (${req.file.size} bytes)`);

  // --- LOGIC: Determine Resource Type ---
  let resource_type = 'auto'; 
  const mime = req.file.mimetype;
  
  if (mime.startsWith('image/')) {
    resource_type = 'image';
  } else if (mime.startsWith('video/') || mime.startsWith('audio/')) {
    resource_type = 'video';
  } else {
    // For documents, zip files, etc., use 'raw'
    resource_type = 'raw';
  }

  const uploadStream = cloudinary.uploader.upload_stream(
    { 
      folder: "comrade_chats", 
      resource_type: resource_type 
    },
    (error, result) => {
      if (error) {
        console.error('[Upload] Cloudinary Error:', error);
        return res.status(500).json({ error: 'Upload failed', details: error.message });
      }

      // Success! Return the details needed for the Message model
      res.status(200).json({ 
          secure_url: result.secure_url,
          original_filename: result.original_filename || req.file.originalname,
          bytes: result.bytes || req.file.size
      });
    }
  );

  uploadStream.end(req.file.buffer);
});

module.exports = router;