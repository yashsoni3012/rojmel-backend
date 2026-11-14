const fs = require('fs');
const path = require('path');
const dotenv = require('dotenv');
const nodemailer = require('nodemailer');

/**
 * Dynamically retrieves the freshest SMTP credentials from process.env or directly from .env file
 * This guarantees the latest .env changes are applied even if the server was not restarted.
 */
const getFreshSmtpCredentials = () => {
  // Try dotenv config with override
  dotenv.config({ override: true });

  let host = process.env.SMTP_HOST || 'smtp.gmail.com';
  let port = parseInt(process.env.SMTP_PORT, 10) || 587;
  let user = process.env.SMTP_EMAIL || process.env.EMAIL_USER;
  let rawPass = process.env.SMTP_PASSWORD || process.env.EMAIL_PASS;
  let fromName = process.env.FROM_NAME || 'Rojmel';
  let fromEmail = process.env.FROM_EMAIL || user || 'support@rojmel.app';

  // Fallback: Read directly from .env file on disk if env variables are empty
  if (!user || !rawPass) {
    try {
      const envPath = path.resolve(__dirname, '../.env');
      if (fs.existsSync(envPath)) {
        const envContent = fs.readFileSync(envPath, 'utf8');
        const parsed = dotenv.parse(envContent);

        host = parsed.SMTP_HOST || host;
        port = parseInt(parsed.SMTP_PORT, 10) || port;
        user = user || parsed.SMTP_EMAIL || parsed.EMAIL_USER;
        rawPass = rawPass || parsed.SMTP_PASSWORD || parsed.EMAIL_PASS;
        fromName = parsed.FROM_NAME || fromName;
        fromEmail = parsed.FROM_EMAIL || fromEmail;
      }
    } catch (e) {
      console.warn('[Rojmel SMTP] Warning reading .env file directly:', e.message);
    }
  }

  const pass = rawPass ? String(rawPass).trim().replace(/\s+/g, '') : '';

  return {
    host: String(host).trim(),
    port,
    user: (user || '').trim(),
    pass,
    fromName: String(fromName).trim(),
    fromEmail: (fromEmail || user || 'support@rojmel.app').trim(),
  };
};

/**
 * Creates and configures the Nodemailer transporter based on fresh settings
 */
const createTransporter = () => {
  const { host, port, user, pass } = getFreshSmtpCredentials();

  if (!user || !pass) {
    throw new Error(
      'SMTP credentials are not configured. Please set SMTP_EMAIL and SMTP_PASSWORD in your .env file.'
    );
  }

  const isGmail =
    host.toLowerCase().includes('gmail') ||
    process.env.SMTP_SERVICE === 'gmail';

  if (isGmail) {
    return nodemailer.createTransport({
      service: 'gmail',
      auth: {
        user,
        pass,
      },
      tls: {
        rejectUnauthorized: false,
      },
    });
  }

  return nodemailer.createTransport({
    host,
    port,
    secure: port === 465,
    auth: {
      user,
      pass,
    },
    tls: {
      rejectUnauthorized: false,
    },
  });
};

/**
 * Send an email using Nodemailer SMTP
 * @param {Object} options
 * @param {string} options.email - Recipient email address
 * @param {string} options.subject - Email subject
 * @param {string} options.html - HTML message body
 * @param {string} [options.text] - Plain text fallback
 */
const sendEmail = async (options) => {
  const recipient = (options.email || options.to || '').trim();

  if (!recipient) {
    throw new Error('Recipient email address is required');
  }

  const { fromName, fromEmail } = getFreshSmtpCredentials();
  const transporter = createTransporter();

  const mailOptions = {
    from: `"${fromName}" <${fromEmail}>`,
    to: recipient,
    subject: options.subject,
    text: options.text || options.subject,
    html: options.html,
  };

  const info = await transporter.sendMail(mailOptions);

  console.log(`[Rojmel SMTP] Email sent successfully to: ${recipient} (Message ID: ${info.messageId})`);

  return info;
};

module.exports = sendEmail;
