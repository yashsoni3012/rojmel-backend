const path = require('path');
const express = require('express');
const dotenv = require('dotenv');
const cors = require('cors');
const morgan = require('morgan');
const multer = require('multer');
const cookieParser = require('cookie-parser');
const connectDB = require('./config/db');
const categoryRoutes = require('./routes/categoryRoutes');
const incomeRoutes = require('./routes/incomeRoutes');
const expenseRoutes = require('./routes/expenseRoutes');
const petrolRoutes = require('./routes/petrolRoutes');
const savingsRoutes = require('./routes/savingsRoutes');
const subscriptionRoutes = require('./routes/subscriptionRoutes');
const dayByDayRoutes = require('./routes/dayByDayRoutes');
const authRoutes = require('./routes/authRoutes');
const adminRoutes = require('./routes/adminRoutes');
const contactUsRoutes = require('./routes/contactUsRoutes');
const { notFound, errorHandler } = require('./middleware/errorHandler');
const { formatDatesRecursively } = require('./utils/dateHelper');

// Load environment variables
dotenv.config();

// Connect to Database
connectDB();

const app = express();

// Trust first reverse proxy hop in production (e.g. Render/Nginx) without blindly trusting arbitrary X-Forwarded-For
const trustProxyHops =
  process.env.TRUST_PROXY_HOPS !== undefined
    ? Number(process.env.TRUST_PROXY_HOPS)
    : process.env.NODE_ENV === 'production'
    ? 1
    : 0;
app.set('trust proxy', trustProxyHops);

const upload = multer({
  limits: {
    fileSize: 50 * 1024 * 1024, // 50MB file size limit
    fieldSize: 50 * 1024 * 1024, // 50MB field size limit (for large base64 or form fields)
  },
});

// Middlewares
const allowedOrigins = [
  'http://localhost:5173',
  'http://localhost:5174',
  'http://127.0.0.1:5173',
  'http://127.0.0.1:5174',
];

app.use(
  cors({
    origin: function (origin, callback) {
      // Allow requests with no origin (Postman, mobile, curl) or localhost ports
      if (
        !origin ||
        allowedOrigins.includes(origin) ||
        origin.startsWith('http://localhost:') ||
        origin.startsWith('http://127.0.0.1:')
      ) {
        callback(null, true);
      } else {
        // Fallback allow so frontend dev is never blocked
        callback(null, true);
      }
    },
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With', 'Accept'],
    exposedHeaders: ['Retry-After'],
  })
);
app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ limit: '50mb', extended: true }));
app.use(cookieParser());
app.use(upload.any()); // Parses multipart/form-data for Postman form-data & file uploads
app.use('/uploads', express.static(path.join(__dirname, 'uploads')));

// Format API dates for the existing UI; analytics keeps ISO date-range values.
app.use((req, res, next) => {
  const originalJson = res.json.bind(res);
  res.json = function (body) {
    const isAnalyticsRoute =
      /^\/api\/(?:admin|users|vendors)\/analytics(?:\/|$)/.test(req.path);
    if (body && typeof body === 'object' && !isAnalyticsRoute) {
      body = formatDatesRecursively(body);
    }
    return originalJson(body);
  };
  next();
});

if (process.env.NODE_ENV === 'development') {
  app.use(morgan('dev'));
}

// API Endpoints Overview Handler
const apiEndpointsHandler = (req, res) => {
  res.status(200).json({
    success: true,
    message: 'Rojmel Backend API is running successfully',
    authApis: {
      register: '/api/auth/register',
      login: '/api/auth/login',
      logout: '/api/auth/logout',
      forgotPassword: '/api/auth/forgot-password',
      resetPassword: '/api/auth/reset-password/:token',
      changePassword: '/api/auth/change-password',
      profile: '/api/auth/profile',
    },
    adminRoutes: {
      login: '/api/admin/login',
      logout: '/api/admin/logout',
      forgotPassword: '/api/admin/forgot-password',
      verifyResetToken: '/api/admin/reset-password/:token',
      resetPassword: '/api/admin/reset-password/:token',
      getAllUsers: '/api/admin/all-users',
      getUserById: '/api/admin/all-users/:id',
      updateUserById: '/api/admin/all-users/:id',
      approveUserById: '/api/admin/all-users/:id/approve',
      deleteUserById: '/api/admin/all-users/:id',
      getAllVendors: '/api/admin/vendors',
      getVendorById: '/api/admin/vendors/:id',
      getAllSubscriptions: '/api/subscription/all',
      approveSubscription: '/api/subscription/approve/:id',
      activateSubscription: '/api/subscription/activate/:id',
      getProfile: '/api/admin/profile',
      updateProfile: '/api/admin/profile',
      changePassword: '/api/admin/change-password',
      analyticsOverview: '/api/admin/analytics/overview',
      analyticsPages: '/api/admin/analytics/pages',
      analyticsEvents: '/api/admin/analytics/events',
      analyticsTraffic: '/api/admin/analytics/traffic',
      analyticsAudience: '/api/admin/analytics/audience',
      analyticsNavigation: '/api/admin/analytics/navigation',
      analyticsRealtime: '/api/admin/analytics/realtime',
    },
    userRoutes: {
      categories: '/api/categories',
      incomes: '/api/incomes',
      expenses: '/api/expenses',
      petrol: '/api/petrol',
      savings: '/api/savings',
      dayByDay: '/api/day-by-day',
      subscriptionPlans: '/api/subscription/plans',
      mySubscription: '/api/subscription/my-subscription',
      purchaseSubscription: '/api/subscription/purchase',
      subscriptionHistory: '/api/subscription/history',
      incomeStats: '/api/incomes/stats/summary',
      expenseStats: '/api/expenses/stats/summary',
      petrolStats: '/api/petrol/stats/summary',
      savingsStats: '/api/savings/stats/summary',
      dayByDayStats: '/api/day-by-day/stats/summary',
      contactUs: '/api/contact-us',
      contactUsBusinessTypes: '/api/contact-us/business-types',
    },
  });
};

// Root & /api routes to show all available endpoints
app.get('/', apiEndpointsHandler);
app.get('/api', apiEndpointsHandler);

// API Routes
app.use('/api/auth', authRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/users', adminRoutes);
app.use('/api/vendors', adminRoutes);
app.use('/api/categories', categoryRoutes);
app.use('/api/incomes', incomeRoutes);
app.use('/api/expenses', expenseRoutes);
app.use('/api/petrol', petrolRoutes);
app.use('/api/petrols', petrolRoutes);
app.use('/api/savings', savingsRoutes);
app.use('/api/saving', savingsRoutes);
app.use('/api/subscription', subscriptionRoutes);
app.use('/api/subscriptions', subscriptionRoutes);
app.use('/api/day-by-day', dayByDayRoutes);
app.use('/api/daybyday', dayByDayRoutes);
app.use('/api/contact-us', contactUsRoutes);
app.use('/contact-us', contactUsRoutes);
app.use('/api/contact', contactUsRoutes);

// Error Handling Middlewares
app.use(notFound);
app.use(errorHandler);

const PORT = process.env.PORT || 5000;

if (process.env.NODE_ENV !== 'test') {
  app.listen(PORT, () => {
    console.log(`Server running in ${process.env.NODE_ENV || 'development'} mode on port ${PORT}`);
  });
}

module.exports = app;
