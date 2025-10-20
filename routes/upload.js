// comrade-server/routes/upload.js
const router = require('express').Router();
const cloudinary = require('cloudinary').v2;
const multer = require('multer');

// --- CONFIGURE CLOUDINARY ---
// Make sure your credentials are correct
cloudinary.config({ 
  cloud_name: 'dxgvhmsny', 
  api_key: '111264293164747', 
  api_secret: '1xhdiam7GV_n5PcUpCo6K0Q_MKk' 
});


const storage = multer.memoryStorage();
const upload = multer({ storage });

// --- FILE UPLOAD ENDPOINT (UPDATED FOR AUDIO) ---
router.post('/', upload.single('file'), (req, res) => {
  if (!req.file) {
    return res.status(400).json({ msg: 'No file uploaded.' });
  }

  // --- THIS LOGIC IS UPDATED ---
  // Determine the resource type based on the file's mimetype
  let resource_type = 'image';
  if (req.file.mimetype.startsWith('video/')) {
    resource_type = 'video';
  } else if (req.file.mimetype.startsWith('audio/')) {
    resource_type = 'video'; // Cloudinary treats audio as a type of video for storage/transformation
  }
  // ---------------------------
  
  const uploadOptions = {
    folder: "comrade_chats",
    resource_type: resource_type,
  };

  cloudinary.uploader.upload_stream(
    uploadOptions, 
    (error, result) => {
      if (error) {
        console.error('Cloudinary Upload Error:', error);
        return res.status(500).json({ msg: 'Error uploading to Cloudinary', error });
      }
      res.status(200).json({ secure_url: result.secure_url });
    }
  ).end(req.file.buffer);
});

module.exports = router;