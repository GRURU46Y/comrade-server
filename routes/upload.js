// comrade-server/routes/upload.js
require('dotenv').config(); // Make sure dotenv is configured early
const express = require('express');
const router = express.Router();
const cloudinary = require('cloudinary').v2;
const multer = require('multer');

// --- (CONFIGURE CLOUDINARY - unchanged) ---
cloudinary.config({ 
  cloud_name: process.env.CLOUDINARY_CLOUD_NAME, 
  api_key: process.env.CLOUDINARY_API_KEY, 
  api_secret: process.env.CLOUDINARY_API_SECRET
});
if (!process.env.CLOUDINARY_CLOUD_NAME) {
    console.error("❌ FATAL ERROR: Cloudinary credentials missing in .env file.");
} else {
    console.log("✅ Cloudinary configured successfully.");
}

// --- CONFIGURE MULTER (MODIFIED) ---
const storage = multer.memoryStorage();
const upload = multer({
    storage: storage,
    limits: { fileSize: 25 * 1024 * 1024 }, // Example: Limit file size to 25MB
    
    // --- MODIFIED: Removed the fileFilter to allow ALL file types ---
    // fileFilter: (req, file, cb) => { ... } // This block is removed
});
// --- END MODIFIED ---

// --- FILE UPLOAD ENDPOINT (MODIFIED) ---
router.post('/', upload.single('file'), (req, res) => {
  console.log('[Upload Route] Received file upload request.');

  if (!req.file) {
    console.error('[Upload Route] No file provided.');
    return res.status(400).json({ error: 'No file uploaded.' });
  }

  console.log('[Upload Route] File details:', {
      originalname: req.file.originalname,
      mimetype: req.file.mimetype,
      size: req.file.size,
  });

  // --- MODIFIED: Determine Cloudinary resource type ---
  let resource_type = 'auto'; // Default: let Cloudinary guess
  const mime = req.file.mimetype;
  if (mime.startsWith('image/')) {
    resource_type = 'image';
  } else if (mime.startsWith('video/')) {
    resource_type = 'video';
  } else if (mime.startsWith('audio/')) {
    resource_type = 'video'; // Cloudinary treats audio as video
  } else {
    // --- NEW: Treat all other types as 'raw' files (PDFs, ZIPs, etc.) ---
    resource_type = 'raw';
    console.log(`[Upload Route] Treating as 'raw' file.`);
  }
  // --- END MODIFIED ---

  const uploadOptions = {
    folder: "comrade_chats",
    resource_type: resource_type,
  };

  console.log('[Upload Route] Uploading to Cloudinary with options:', uploadOptions);

  const uploadStream = cloudinary.uploader.upload_stream(
    uploadOptions,
    (error, result) => {
      if (error) {
        console.error('[Upload Route] Cloudinary Upload Error:', error);
        return res.status(500).json({ error: 'Error uploading to Cloudinary', details: error.message });
      }

      if (!result || !result.secure_url) {
         console.error('[Upload Route] Cloudinary Upload Success but no secure_url in result:', result);
         return res.status(500).json({ error: 'Upload succeeded but failed to get URL' });
      }

      console.log('[Upload Route] Cloudinary upload successful:', result.secure_url);
      
      // --- MODIFIED: Return more file info ---
      // Send back URL, original name, and size in bytes
      res.status(200).json({ 
          secure_url: result.secure_url,
          original_filename: result.original_filename || req.file.originalname,
          bytes: result.bytes || req.file.size
      });
      // --- END MODIFIED ---
    }
  );

  uploadStream.end(req.file.buffer);
});

module.exports = router;