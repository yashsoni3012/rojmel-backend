const jwt = require('jsonwebtoken');
const crypto = require('crypto');

const generateToken = (id) => {
  return jwt.sign(
    {
      id,
      jti: crypto.randomUUID ? crypto.randomUUID() : Date.now() + '-' + Math.random(),
    },
    process.env.JWT_SECRET || 'your_super_secret_jwt_key',
    { expiresIn: '30d' }
  );
};

module.exports = generateToken;

