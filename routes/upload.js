// comrade-server/routes/upload.js
require('dotenv').config(); // Make sure dotenv is configured early
const express = require('express');
const router = express.Router();
const cloudinary = require('cloudinary').v2;
const multer = require('multer');

// --- CONFIGURE CLOUDINARY ---
// Use environment variables for security
cloudinary.config({ 
  cloud_name: process.env.CLOUDINARY_CLOUD_NAME, 
  api_key: process.env.CLOUDINARY_API_KEY, 
  api_secret: process.env.CLOUDINARY_API_SECRET
});

// Check if Cloudinary config is loaded
if (!process.env.CLOUDINARY_CLOUD_NAME || !process.env.CLOUDINARY_API_KEY || !process.env.CLOUDINARY_API_SECRET) {
    console.error("❌ FATAL ERROR: Cloudinary credentials missing in .env file.");
    // Optionally exit or prevent route registration
    // process.exit(1);
} else {
    console.log("✅ Cloudinary configured successfully.");
}


// --- CONFIGURE MULTER ---
// Using memory storage - suitable for smaller files.
// Consider 'multer-storage-cloudinary' for direct streaming if needed.
const storage = multer.memoryStorage();
const upload = multer({
    storage: storage,
    limits: { fileSize: 10 * 1024 * 1024 }, // Example: Limit file size to 10MB
    fileFilter: (req, file, cb) => {
        // Optional: Add basic file type filtering based on mimetype
        if (file.mimetype.startsWith('image/') || file.mimetype.startsWith('video/') || file.mimetype.startsWith('audio/')) {
            cb(null, true); // Accept file
        } else {
            console.warn(`[Upload Route] Rejected file type: ${file.mimetype}`);
            cb(new Error('Invalid file type. Only images, videos, and audio are allowed.'), false); // Reject file
        }
    }
});

// --- FILE UPLOAD ENDPOINT ---
router.post('/', upload.single('file'), (req, res) => {
  console.log('[Upload Route] Received file upload request.');

  // Check if file exists after multer processing
  if (!req.file) {
    console.error('[Upload Route] No file provided or file rejected by filter.');
    // Multer might add an error object to req if fileFilter failed
    const errorMsg = req.multerError || 'No file uploaded or invalid file type.';
    return res.status(400).json({ error: errorMsg });
  }

  // Log file details received
  console.log('[Upload Route] File details:', {
      originalname: req.file.originalname,
      mimetype: req.file.mimetype,
      size: req.file.size,
  });

  // Determine Cloudinary resource type based on mimetype
  let resource_type = 'auto'; // Default: let Cloudinary guess
  if (req.file.mimetype.startsWith('image/')) {
    resource_type = 'image';
  } else if (req.file.mimetype.startsWith('video/')) {
    resource_type = 'video';
  } else if (req.file.mimetype.startsWith('audio/')) {
    // Cloudinary often handles audio transformations/storage under 'video' type
    resource_type = 'video';
    console.log(`[Upload Route] Treating audio file as Cloudinary resource_type: 'video'`);
  }

  const uploadOptions = {
    folder: "comrade_chats", // Organize uploads in Cloudinary
    resource_type: resource_type,
    // Optional: Add transformations here if needed (e.g., resizing images)
    // transformation: [{ width: 500, height: 500, crop: "limit" }]
  };

  console.log('[Upload Route] Uploading to Cloudinary with options:', uploadOptions);

  // Use upload_stream to upload from buffer
  const uploadStream = cloudinary.uploader.upload_stream(
    uploadOptions,
    (error, result) => {
      if (error) {
        console.error('[Upload Route] Cloudinary Upload Error:', error);
        return res.status(500).json({ error: 'Error uploading to Cloudinary', details: error.message });
      }

      // **Improved check**: Ensure result and secure_url exist
      if (!result || !result.secure_url) {
         console.error('[Upload Route] Cloudinary Upload Success but no secure_url in result:', result);
         return res.status(500).json({ error: 'Upload succeeded but failed to get URL' });
      }

      console.log('[Upload Route] Cloudinary upload successful:', result.secure_url);
      // Send back only the secure URL
      res.status(200).json({ secure_url: result.secure_url });
    }
  );

  // Pipe the buffer from memory storage into the Cloudinary stream
  uploadStream.end(req.file.buffer);
});

module.exports = router;