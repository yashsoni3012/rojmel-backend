const ContactUs = require('../models/ContactUs');
const { BUSINESS_TYPES } = require('../models/ContactUs');
const { getPaginationParams, formatPagination } = require('../utils/paginationHelper');

// @desc    Get available Business Type dropdown options
// @route   GET /api/contact-us/business-types
// @access  Public
const getBusinessTypes = (req, res) => {
  res.status(200).json({
    success: true,
    data: BUSINESS_TYPES,
  });
};

// @desc    Submit a new Contact Us inquiry
// @route   POST /api/contact-us  or  POST /contact-us
// @access  Public
const submitContactUs = async (req, res) => {
  try {
    const {
      fullName,
      name,
      email,
      emailAddress,
      mobileNumber,
      mobile,
      phone,
      shopName,
      businessName,
      businessOrShopName,
      businessType,
      city,
      message,
      interestedToJoinRojmel,
      interestedToJoin,
      isInterestedToJoin,
      joinRojmel,
    } = req.body || {};

    const effectiveFullName = String(fullName || name || '').trim();
    const effectiveEmail = String(email || emailAddress || '').trim().toLowerCase();
    const effectiveMobile = String(mobileNumber || mobile || phone || '').trim();
    const effectiveShopName = String(shopName || businessName || businessOrShopName || '').trim();
    const effectiveBusinessType = String(businessType || 'Other').trim();
    const effectiveCity = String(city || '').trim();
    const effectiveMessage = String(message || '').trim();

    if (!effectiveFullName) {
      return res.status(400).json({
        success: false,
        message: 'Full name is required',
      });
    }

    if (!effectiveEmail) {
      return res.status(400).json({
        success: false,
        message: 'Email address is required',
      });
    }

    const emailRegex = /^\w+([.-]?\w+)*@\w+([.-]?\w+)*(\.\w{2,3})+$/;
    if (!emailRegex.test(effectiveEmail)) {
      return res.status(400).json({
        success: false,
        message: 'Please provide a valid email address',
      });
    }

    if (!effectiveMobile) {
      return res.status(400).json({
        success: false,
        message: 'Mobile number is required',
      });
    }

    const mobileClean = effectiveMobile.replace(/\D/g, '');
    if (mobileClean.length !== 10) {
      return res.status(400).json({
        success: false,
        message: 'Mobile number must be exactly 10 digits',
      });
    }

    if (!effectiveCity) {
      return res.status(400).json({
        success: false,
        message: 'City is required',
      });
    }

    if (!effectiveMessage) {
      return res.status(400).json({
        success: false,
        message: 'Message is required',
      });
    }

    // Determine interest status (Yes / No)
    let interestVal = 'Yes';
    const rawInterest = interestedToJoinRojmel ?? interestedToJoin ?? isInterestedToJoin ?? joinRojmel;

    if (rawInterest !== undefined && rawInterest !== null) {
      if (rawInterest === false || String(rawInterest).trim().toLowerCase() === 'no' || String(rawInterest).trim().toLowerCase() === 'false') {
        interestVal = 'No';
      }
    }

    const submission = await ContactUs.create({
      fullName: effectiveFullName,
      email: effectiveEmail,
      mobileNumber: mobileClean,
      shopName: effectiveShopName,
      businessType: effectiveBusinessType,
      city: effectiveCity,
      message: effectiveMessage,
      interestedToJoinRojmel: interestVal,
      status: 'pending',
    });

    res.status(201).json({
      success: true,
      message: 'Thank you for reaching out! Your message has been submitted successfully.',
      data: submission,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: 'Failed to submit contact message',
      error: error.message,
    });
  }
};

// @desc    Get all Contact Us submissions with pagination & filters
// @route   GET /api/contact-us
// @access  Public / Admin
const getContactUsList = async (req, res) => {
  try {
    const {
      search,
      status,
      city,
      businessType,
      interestedToJoinRojmel,
      page = 1,
      limit = 20,
      item_per_page,
      sortBy = '_id',
      order = 'desc',
    } = req.query || {};

    const filter = {};

    if (status) {
      filter.status = String(status).toLowerCase().trim();
    }

    if (city) {
      filter.city = new RegExp(String(city).trim(), 'i');
    }

    if (businessType) {
      filter.businessType = new RegExp(String(businessType).trim(), 'i');
    }

    if (interestedToJoinRojmel) {
      const lower = String(interestedToJoinRojmel).toLowerCase().trim();
      if (lower === 'no' || lower === 'false') {
        filter.interestedToJoinRojmel = 'No';
      } else {
        filter.interestedToJoinRojmel = 'Yes';
      }
    }

    if (search && String(search).trim() !== '') {
      const regex = new RegExp(String(search).trim(), 'i');
      filter.$or = [
        { fullName: regex },
        { email: regex },
        { mobileNumber: regex },
        { shopName: regex },
        { businessType: regex },
        { city: regex },
        { message: regex },
      ];
    }

    const { page: currentPage, limit: itemPerPage, skip } = getPaginationParams(req.query, 20);

    const sortOption = {};
    sortOption[sortBy] = order === 'asc' ? 1 : -1;

    const [items, totalItems] = await Promise.all([
      ContactUs.find(filter)
        .sort(sortOption)
        .skip(skip)
        .limit(itemPerPage),
      ContactUs.countDocuments(filter),
    ]);

    const pagInfo = formatPagination(totalItems, currentPage, itemPerPage);

    res.status(200).json({
      success: true,
      ...pagInfo,
      data: items,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: 'Failed to fetch contact inquiries',
      error: error.message,
    });
  }
};

// @desc    Get single Contact Us submission by ID
// @route   GET /api/contact-us/:id
// @access  Public / Admin
const getContactUsById = async (req, res) => {
  try {
    const id = Number(req.params.id);
    if (isNaN(id)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid inquiry ID',
      });
    }

    const item = await ContactUs.findById(id);
    if (!item) {
      return res.status(404).json({
        success: false,
        message: 'Contact inquiry not found',
      });
    }

    res.status(200).json({
      success: true,
      data: item,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: 'Failed to fetch contact inquiry',
      error: error.message,
    });
  }
};

// @desc    Update status or fields of Contact Us inquiry
// @route   PATCH /api/contact-us/:id
// @access  Protected / Admin
const updateContactUsStatus = async (req, res) => {
  try {
    const id = Number(req.params.id);
    if (isNaN(id)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid inquiry ID',
      });
    }

    const item = await ContactUs.findById(id);
    if (!item) {
      return res.status(404).json({
        success: false,
        message: 'Contact inquiry not found',
      });
    }

    const {
      status,
      shopName,
      businessName,
      businessType,
      city,
      message,
      interestedToJoinRojmel,
    } = req.body || {};

    if (status !== undefined) {
      const allowed = ['pending', 'contacted', 'resolved', 'closed'];
      const stLower = String(status).toLowerCase().trim();
      if (!allowed.includes(stLower)) {
        return res.status(400).json({
          success: false,
          message: `Status must be one of: ${allowed.join(', ')}`,
        });
      }
      item.status = stLower;
    }

    if (shopName !== undefined || businessName !== undefined) {
      item.shopName = String(shopName ?? businessName ?? '').trim();
    }

    if (businessType !== undefined) {
      item.businessType = businessType;
    }

    if (city !== undefined && String(city).trim() !== '') {
      item.city = String(city).trim();
    }

    if (message !== undefined && String(message).trim() !== '') {
      item.message = String(message).trim();
    }

    if (interestedToJoinRojmel !== undefined) {
      item.interestedToJoinRojmel = interestedToJoinRojmel;
    }

    await item.save();

    res.status(200).json({
      success: true,
      message: 'Contact inquiry updated successfully',
      data: item,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: 'Failed to update contact inquiry',
      error: error.message,
    });
  }
};

// @desc    Delete a Contact Us inquiry
// @route   DELETE /api/contact-us/:id
// @access  Protected / Admin
const deleteContactUs = async (req, res) => {
  try {
    const id = Number(req.params.id);
    if (isNaN(id)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid inquiry ID',
      });
    }

    const item = await ContactUs.findById(id);
    if (!item) {
      return res.status(404).json({
        success: false,
        message: 'Contact inquiry not found',
      });
    }

    await item.deleteOne();

    res.status(200).json({
      success: true,
      message: 'Contact inquiry deleted successfully',
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: 'Failed to delete contact inquiry',
      error: error.message,
    });
  }
};

module.exports = {
  getBusinessTypes,
  submitContactUs,
  getContactUsList,
  getContactUsById,
  updateContactUsStatus,
  deleteContactUs,
};
