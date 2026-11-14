const fs = require('fs');
const path = require('path');

const UPLOADS_DIR = path.join(__dirname, '../uploads/profiles');

// Ensure directory exists
if (!fs.existsSync(UPLOADS_DIR)) {
  fs.mkdirSync(UPLOADS_DIR, { recursive: true });
}

/**
 * Deletes previous locally uploaded profile image if it exists
 */
const deleteOldLocalImage = (imageUrl) => {
  if (!imageUrl || typeof imageUrl !== 'string') return;
  try {
    if (imageUrl.includes('/uploads/profiles/')) {
      const filename = path.basename(imageUrl.split('?')[0]);
      const filePath = path.join(UPLOADS_DIR, filename);
      if (fs.existsSync(filePath)) {
        fs.unlinkSync(filePath);
      }
    }
  } catch (err) {
    console.warn('[Profile Image] Could not delete old image file:', err.message);
  }
};

/**
 * Processes incoming profileImage (Base64 string, file upload, or external URL)
 * and returns a clean, persistent URL (e.g. http://localhost:5000/uploads/profiles/profile-3-1794654506.jpg)
 */
const processProfileImage = (input, userId, req, existingImageUrl = null) => {
  // If explicitly requested to remove or null
  if (input === null || input === '' || input === 'null' || input === 'remove') {
    deleteOldLocalImage(existingImageUrl);
    return null;
  }

  // Base URL from request or fallback
  const protocol = req.protocol || 'http';
  const host = req.get ? req.get('host') : `localhost:${process.env.PORT || 5000}`;
  const baseUrl = `${protocol}://${host}`;

  // 1. Check if input is a Base64 data URI (e.g., data:image/jpeg;base64,...)
  if (typeof input === 'string' && input.startsWith('data:image/')) {
    const matches = input.match(/^data:image\/([a-zA-Z0-9+]+);base64,(.+)$/);
    if (matches && matches.length === 3) {
      deleteOldLocalImage(existingImageUrl);

      let ext = matches[1].toLowerCase();
      if (ext === 'jpeg') ext = 'jpg';
      if (ext.includes('+')) ext = ext.split('+')[0];

      const base64Data = matches[2];
      const buffer = Buffer.from(base64Data, 'base64');
      const filename = `profile-${userId}-${Date.now()}.${ext}`;
      const filePath = path.join(UPLOADS_DIR, filename);

      fs.writeFileSync(filePath, buffer);

      return `${baseUrl}/uploads/profiles/${filename}`;
    }
  }

  // 2. Check if a file was uploaded via multipart/form-data
  if (req.files && req.files.length > 0) {
    const file =
      req.files.find(
        (f) => f.fieldname === 'profileImage' || f.fieldname === 'image'
      ) || req.files[0];

    if (file && file.buffer) {
      deleteOldLocalImage(existingImageUrl);

      let ext =
        path.extname(file.originalname || '').replace('.', '').toLowerCase() ||
        'jpg';
      const filename = `profile-${userId}-${Date.now()}.${ext}`;
      const filePath = path.join(UPLOADS_DIR, filename);

      fs.writeFileSync(filePath, file.buffer);

      return `${baseUrl}/uploads/profiles/${filename}`;
    } else if (file && file.filename) {
      deleteOldLocalImage(existingImageUrl);
      return `${baseUrl}/uploads/profiles/${file.filename}`;
    }
  }

  // 3. If it's already an external HTTP / HTTPS URL
  if (
    typeof input === 'string' &&
    (input.startsWith('http://') || input.startsWith('https://'))
  ) {
    return input.trim();
  }

  return input;
};

module.exports = {
  processProfileImage,
  deleteOldLocalImage,
  UPLOADS_DIR,
};

